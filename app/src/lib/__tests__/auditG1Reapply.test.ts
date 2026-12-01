/**
 * 2026-12-01 audit (aq1/aq3), G1: an applicant the organizer rejected could not apply again
 * with the same account, because its own stale verified name answered 409 to the claim the
 * app sends before request_join. Also, the names of rejected, removed or departed applicants
 * stayed in what invite holders read. Real typed data, handlers and service on FakeChain.
 */
import { describe, expect, it } from "vitest";
import { normalizeFelt } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import { MemoryDisplayNameStore, StarknetCircleService } from "../chain/starknetCircleService";
import type { ContractCall } from "../contract/callBuilder";
import {
  handleClaim,
  handleRegister,
  handleReleaseClaim,
  type MetadataDeps,
} from "../metadata/handlers";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { CHAIN_ID, FakeChain, FakeSigner, installVault, signTyped, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const CAROL = "0xca201";
const CAROL_KEY = "0xca2015eed";
const DAVE = "0xda7e";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;

async function setup(phase = 0) {
  const chain = new FakeChain();
  chain.addAccount(ORG, ORG_KEY);
  installVault(chain, { organizer: ORG, roster: [ORG], phase });
  const pending = new Set<string>();
  const members = new Set<string>([normalizeFelt(ORG)]);
  const state = { failing: false };
  const answer = (set: Set<string>) => (cd: string[]) => {
    if (state.failing) throw new Error("rpc down");
    return set.has(normalizeFelt(cd[0])) ? ["0x1"] : ["0x0"];
  };
  chain.setView(VAULT, "is_pending", answer(pending));
  chain.setView(VAULT, "is_member", answer(members));
  const clock = { now: NOW };
  const store = new MemoryMetadataStore();
  const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store, now: () => clock.now };
  const fields = {
    name: "Our susu",
    homeTimezone: "UTC",
    localTime: "12:00",
    inviteCodeHash: await sha256Hex(CODE),
    organizerName: "Ada",
  };
  const td = buildCircleActionTypedData({
    chainId: CHAIN_ID,
    action: "register",
    vault: normalizeFelt(VAULT),
    fields,
    issuedAt: NOW,
  });
  const registered = await handleRegister(
    { vault: VAULT, ...fields, address: ORG, issuedAt: NOW, signature: signTyped(td, ORG, ORG_KEY) },
    deps
  );
  expect(registered.status).toBe(200);
  return { chain, pending, members, state, clock, store, deps };
}

async function claimBody(address: string, key: string, displayName: string, issuedAt: number) {
  const td = buildCircleActionTypedData({
    chainId: CHAIN_ID,
    action: "claim",
    vault: normalizeFelt(VAULT),
    fields: { displayName, inviteCodeHash: await sha256Hex(CODE) },
    issuedAt,
  });
  return { inviteCode: CODE, address, displayName, issuedAt, signature: signTyped(td, address, key) };
}

async function claimsOf(store: MemoryMetadataStore) {
  return (await store.get(VAULT))!.claims;
}

describe("G1: a rejected applicant can apply again", () => {
  it("same account, same name: the stale verified name is replaced, then verified again", async () => {
    const { chain, pending, clock, store, deps } = await setup();
    chain.addAccount(BOB, BOB_KEY);
    pending.add(normalizeFelt(BOB));
    expect(await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Sam", NOW + 1), deps)).toEqual({
      status: 200,
      body: { verified: true },
    });
    pending.delete(normalizeFelt(BOB)); // the organizer rejects the request
    clock.now = NOW + 10;
    // The app claims before request_join: unverified, no longer a 409.
    expect(await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Sam", NOW + 10), deps)).toEqual({
      status: 200,
      body: { verified: false },
    });
    expect((await claimsOf(store))[normalizeFelt(BOB)]).toMatchObject({
      displayName: "Sam",
      verified: false,
      source: "unverifiable",
    });
    pending.add(normalizeFelt(BOB)); // request_join again
    clock.now = NOW + 20;
    expect(await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Sam", NOW + 20), deps)).toEqual({
      status: 200,
      body: { verified: true },
    });
  });

  it("with another name: the old name is free for someone else", async () => {
    const { chain, pending, clock, deps } = await setup();
    chain.addAccount(BOB, BOB_KEY);
    pending.add(normalizeFelt(BOB));
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Sam", NOW + 1), deps)).status).toBe(200);
    pending.delete(normalizeFelt(BOB));
    clock.now = NOW + 10;
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Samuel", NOW + 10), deps)).status).toBe(200);
    chain.addAccount(CAROL, CAROL_KEY);
    pending.add(normalizeFelt(CAROL));
    clock.now = NOW + 11;
    expect(await handleClaim(VAULT, await claimBody(CAROL, CAROL_KEY, "Sam", NOW + 11), deps)).toEqual({
      status: 200,
      body: { verified: true },
    });
  });

  it("a replayed old signature never replaces the verified name", async () => {
    const { chain, pending, clock, deps } = await setup();
    chain.addAccount(BOB, BOB_KEY);
    const first = await claimBody(BOB, BOB_KEY, "Sam", NOW + 1);
    expect((await handleClaim(VAULT, first, deps)).status).toBe(200);
    // Still unverified (not linked yet): the verified re-claim comes after request_join.
    pending.add(normalizeFelt(BOB));
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Sam", NOW + 2), deps)).status).toBe(200);
    pending.delete(normalizeFelt(BOB));
    clock.now = NOW + 10;
    const replay = await handleClaim(VAULT, first, deps);
    expect(replay).toEqual({ status: 409, body: { error: "Stale or replayed signature." } });
  });

  it("without a link check (account not found on-chain) the verified name stays protected", async () => {
    const { chain, pending, clock, store, deps } = await setup();
    chain.addAccount(BOB, BOB_KEY);
    pending.add(normalizeFelt(BOB));
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Sam", NOW + 1), deps)).status).toBe(200);
    chain.classHashes.delete(normalizeFelt(BOB));
    clock.now = NOW + 10;
    const answer = await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Other", NOW + 10), deps);
    expect(answer).toEqual({ status: 409, body: { error: "A verified name already exists for this account." } });
    expect((await claimsOf(store))[normalizeFelt(BOB)]).toMatchObject({ displayName: "Sam", verified: true });
  });
});

describe("G1: the names of unlinked applicants are released", () => {
  it("drops the name of a rejected applicant", async () => {
    const { chain, pending, store, deps } = await setup();
    chain.addAccount(BOB, BOB_KEY);
    pending.add(normalizeFelt(BOB));
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Sam", NOW + 1), deps)).status).toBe(200);
    expect(await handleReleaseClaim(VAULT, { inviteCode: CODE, address: BOB }, deps)).toEqual({
      status: 200,
      body: { released: false },
    });
    pending.delete(normalizeFelt(BOB));
    expect(await handleReleaseClaim(VAULT, { inviteCode: CODE, address: BOB }, deps)).toEqual({
      status: 200,
      body: { released: true },
    });
    expect((await claimsOf(store))[normalizeFelt(BOB)]).toBeUndefined();
  });

  it("never touches the organizer or unverified names, and costs no RPC call for them", async () => {
    const { chain, clock, store, deps } = await setup();
    clock.now = NOW + 3;
    // DAVE is not deployed: its claim is unverified and expires on its own.
    const dave = { inviteCode: CODE, address: DAVE, displayName: "Dave", issuedAt: NOW + 3, signature: ["0x1", "0x2"] };
    expect(await handleClaim(VAULT, dave, deps)).toEqual({ status: 200, body: { verified: false } });
    const reads = chain.reads.length;
    for (const address of [ORG, DAVE, CAROL]) {
      expect(await handleReleaseClaim(VAULT, { inviteCode: CODE, address }, deps)).toEqual({
        status: 200,
        body: { released: false },
      });
    }
    expect(chain.reads.length).toBe(reads);
    const after = await claimsOf(store);
    expect(after[normalizeFelt(ORG)]).toBeDefined();
    expect(after[normalizeFelt(DAVE)]).toBeDefined();
  });

  it("a wrong invite code is a 404, a bad address a 400, an RPC failure a 503 that keeps the name", async () => {
    const { chain, pending, state, store, deps } = await setup();
    chain.addAccount(BOB, BOB_KEY);
    pending.add(normalizeFelt(BOB));
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Sam", NOW + 1), deps)).status).toBe(200);
    pending.delete(normalizeFelt(BOB));
    const wrong = await handleReleaseClaim(VAULT, { inviteCode: "f".repeat(32), address: BOB }, deps);
    expect(wrong.status).toBe(404);
    expect((await handleReleaseClaim(VAULT, { inviteCode: CODE, address: "bob" }, deps)).status).toBe(400);
    state.failing = true;
    expect((await handleReleaseClaim(VAULT, { inviteCode: CODE, address: BOB }, deps)).status).toBe(503);
    expect((await claimsOf(store))[normalizeFelt(BOB)]).toBeDefined();
  });
});

describe("G1: the app releases and re-applies", () => {
  async function appSetup(phase = 0) {
    const s = await setup(phase);
    s.chain.addAccount(BOB, BOB_KEY);
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, CODE);
    const onExecute = (calls: ContractCall[]) => {
      for (const call of calls) {
        const member = normalizeFelt(call.calldata[0] ?? "0x0");
        if (call.entrypoint === "reject_request" || call.entrypoint === "remove_member") {
          s.pending.delete(member);
          s.members.delete(member);
        }
        if (call.entrypoint === "request_join") s.pending.add(normalizeFelt(BOB));
        if (call.entrypoint === "leave" && phase === 0) s.members.delete(normalizeFelt(BOB));
      }
    };
    const signers = {
      org: new FakeSigner(ORG, s.chain, ORG_KEY, onExecute),
      bob: new FakeSigner(BOB, s.chain, BOB_KEY, onExecute),
    };
    const current = { signer: signers.org as FakeSigner };
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: s.chain,
      getSigner: () => current.signer,
      metadata: new InProcessMetadataClient(s.deps),
      keyring,
      now: () => s.clock.now,
      sleep: async () => undefined,
      displayNames: new MemoryDisplayNameStore(),
      warn: () => undefined,
    });
    return { ...s, service, signers, current };
  }

  it("rejecting a request releases the applicant's name in the background", async () => {
    const { pending, store, deps, service } = await appSetup();
    pending.add(normalizeFelt(BOB));
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Sam", NOW + 1), deps)).status).toBe(200);
    await service.rejectRequest(VAULT, BOB);
    expect(await service.pendingNameReleaseForTests()).toBe(true);
    expect((await claimsOf(store))[normalizeFelt(BOB)]).toBeUndefined();
  });

  it("leaving while Forming releases the name; leaving after start does not ask", async () => {
    const forming = await appSetup(0);
    forming.members.add(normalizeFelt(BOB));
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Sam", NOW + 1), forming.deps)).status).toBe(200);
    forming.current.signer = forming.signers.bob;
    await forming.service.leaveCircle(VAULT, BOB);
    expect(await forming.service.pendingNameReleaseForTests()).toBe(true);
    expect((await claimsOf(forming.store))[normalizeFelt(BOB)]).toBeUndefined();

    const active = await appSetup(1);
    active.members.add(normalizeFelt(BOB));
    active.current.signer = active.signers.bob;
    await active.service.leaveCircle(VAULT, BOB);
    expect(active.service.pendingNameReleaseForTests()).toBeNull();
  });

  it("a rejected member joins again from the app; the name ends up verified", async () => {
    const { pending, clock, store, deps, service, signers, current } = await appSetup();
    pending.add(normalizeFelt(BOB));
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Sam", NOW + 1), deps)).status).toBe(200);
    pending.delete(normalizeFelt(BOB));
    clock.now = NOW + 30;
    current.signer = signers.bob;
    await service.requestJoin(VAULT, { address: BOB, displayName: "Sam" });
    expect(signers.bob.executed.map((calls) => calls.map((c) => c.entrypoint))).toEqual([["request_join"]]);
    expect(await service.pendingNameReclaimForTests()).toEqual({ status: "verified", attempts: 1 });
    expect((await claimsOf(store))[normalizeFelt(BOB)]).toMatchObject({ displayName: "Sam", verified: true });
  });
});
