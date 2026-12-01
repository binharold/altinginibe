/**
 * Codex review, finding 1: a claim that was chain-linked when written (pending request) used to
 * keep its display name and a slot forever after the organizer rejected the request. A blocked
 * write now re-checks the blocking holders on-chain and releases those that are no longer a
 * member or pending. Linked holders, the organizer and seed claims stay; RPC failures release
 * nothing. Real typed data and handlers on the in-memory FakeChain.
 */
import { describe, expect, it } from "vitest";
import { normalizeFelt } from "../chain/config";
import {
  handleClaim,
  handleRegister,
  MAX_CLAIMS_PER_CIRCLE,
  type MetadataDeps,
} from "../metadata/handlers";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { CHAIN_ID, FakeChain, installVault, signTyped, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const CAROL = "0xca201";
const CAROL_KEY = "0xca2015eed";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;

function setupChain() {
  const chain = new FakeChain();
  chain.addAccount(ORG, ORG_KEY);
  installVault(chain, { organizer: ORG, roster: [ORG] });
  const pending = new Set<string>();
  const failing = new Set<string>();
  const view = (cd: string[]) => {
    const who = normalizeFelt(cd[0]);
    if (failing.has(who)) throw new Error("rpc down");
    return pending.has(who) ? ["0x1"] : ["0x0"];
  };
  chain.setView(VAULT, "is_pending", view);
  chain.setView(VAULT, "is_member", (cd) => {
    const who = normalizeFelt(cd[0]);
    if (failing.has(who)) throw new Error("rpc down");
    return who === normalizeFelt(ORG) ? ["0x1"] : ["0x0"];
  });
  return {
    chain,
    /** Deploys `address` and sends its request_join (pending on chain). */
    request(address: string, key: string) {
      chain.addAccount(address, key);
      pending.add(normalizeFelt(address));
    },
    /** The organizer rejects the request: it is no longer pending. */
    reject(address: string) {
      pending.delete(normalizeFelt(address));
    },
    failFor(address: string) {
      failing.add(normalizeFelt(address));
    },
  };
}

async function setup() {
  const c = setupChain();
  const clock = { now: NOW };
  const store = new MemoryMetadataStore();
  const deps: MetadataDeps = { config: TEST_CONFIG, rpc: c.chain, store, now: () => clock.now };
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
  return { ...c, clock, store, deps };
}

async function claim(deps: MetadataDeps, address: string, key: string, displayName: string, issuedAt: number) {
  const td = buildCircleActionTypedData({
    chainId: CHAIN_ID,
    action: "claim",
    vault: normalizeFelt(VAULT),
    fields: { displayName, inviteCodeHash: await sha256Hex(CODE) },
    issuedAt,
  });
  return handleClaim(
    VAULT,
    { inviteCode: CODE, address, displayName, issuedAt, signature: signTyped(td, address, key) },
    deps
  );
}

async function claimsOf(store: MemoryMetadataStore) {
  return (await store.get(VAULT))!.claims;
}

describe("Codex finding 1: names of rejected applicants are released", () => {
  it("a rejected applicant's verified name goes to the next linked member", async () => {
    const { request, reject, clock, store, deps } = await setup();
    request(BOB, BOB_KEY);
    expect(await claim(deps, BOB, BOB_KEY, "Sam", NOW + 1)).toEqual({ status: 200, body: { verified: true } });
    reject(BOB);
    request(CAROL, CAROL_KEY);
    clock.now = NOW + 5;
    expect(await claim(deps, CAROL, CAROL_KEY, "Sam", NOW + 5)).toEqual({ status: 200, body: { verified: true } });
    const after = await claimsOf(store);
    expect(after[normalizeFelt(BOB)]).toBeUndefined();
    expect(after[normalizeFelt(CAROL)]).toMatchObject({ displayName: "Sam", verified: true });
  });

  it("allows the signed owner of a rejected claim to reapply", async () => {
    const { request, reject, clock, store, deps } = await setup();
    request(BOB, BOB_KEY);
    expect((await claim(deps, BOB, BOB_KEY, "Sam", NOW + 1)).status).toBe(200);
    reject(BOB);
    clock.now = NOW + 5;
    expect((await claim(deps, BOB, BOB_KEY, "Sam", NOW + 1)).status).toBe(409);
    expect(await claim(deps, BOB, BOB_KEY, "Sam", NOW + 5)).toEqual({
      status: 200,
      body: { verified: false },
    });
    expect((await claimsOf(store))[normalizeFelt(BOB)]).toMatchObject({ source: "unverifiable" });
    request(BOB, BOB_KEY);
    expect(await claim(deps, BOB, BOB_KEY, "Sam", NOW + 6)).toEqual({
      status: 200,
      body: { verified: true },
    });
  });

  it("a holder that is still pending or a member keeps its name", async () => {
    const { request, clock, store, deps } = await setup();
    request(BOB, BOB_KEY);
    expect((await claim(deps, BOB, BOB_KEY, "Sam", NOW + 1)).status).toBe(200);
    request(CAROL, CAROL_KEY);
    clock.now = NOW + 5;
    const taken = await claim(deps, CAROL, CAROL_KEY, "Sam", NOW + 5);
    expect(taken.status).toBe(409);
    expect(taken.body).toMatchObject({ code: "NAME_TAKEN" });
    expect((await claimsOf(store))[normalizeFelt(BOB)]).toMatchObject({ displayName: "Sam" });
  });

  it("the organizer's name is never released", async () => {
    const { request, clock, store, deps } = await setup();
    request(CAROL, CAROL_KEY);
    clock.now = NOW + 5;
    const taken = await claim(deps, CAROL, CAROL_KEY, "Ada", NOW + 5);
    expect(taken.status).toBe(409);
    expect((await claimsOf(store))[normalizeFelt(ORG)]).toMatchObject({ displayName: "Ada" });
  });

  it("an RPC failure while re-checking releases nothing (the 409 stands)", async () => {
    const { request, reject, failFor, clock, store, deps } = await setup();
    request(BOB, BOB_KEY);
    expect((await claim(deps, BOB, BOB_KEY, "Sam", NOW + 1)).status).toBe(200);
    reject(BOB);
    failFor(BOB);
    request(CAROL, CAROL_KEY);
    clock.now = NOW + 5;
    expect((await claim(deps, CAROL, CAROL_KEY, "Sam", NOW + 5)).status).toBe(409);
    expect((await claimsOf(store))[normalizeFelt(BOB)]).toBeDefined();
  });

  it("a full record frees the slots of rejected applicants instead of refusing new members", async () => {
    const { chain, request, reject, clock, store, deps } = await setup();
    // Fill the record up to the cap with linked applicants (1 organizer + 63 members).
    const spam: string[] = [];
    for (let i = 0; i < MAX_CLAIMS_PER_CIRCLE - 1; i += 1) {
      const address = `0x5${(1000 + i).toString(16)}`;
      const key = `0x77${(1000 + i).toString(16)}`;
      request(address, key);
      clock.now = NOW + 10 + i;
      expect((await claim(deps, address, key, `Spam ${i}`, clock.now)).status).toBe(200);
      spam.push(address);
    }
    expect(Object.keys(await claimsOf(store))).toHaveLength(MAX_CLAIMS_PER_CIRCLE);
    // While they are all linked, a new member is refused (unchanged behaviour).
    request(CAROL, CAROL_KEY);
    clock.now = NOW + 500;
    expect((await claim(deps, CAROL, CAROL_KEY, "Carol", NOW + 500)).status).toBe(429);
    // The organizer rejects the spam requests; the next claim releases the oldest ones.
    for (const address of spam) reject(address);
    clock.now = NOW + 600;
    expect(await claim(deps, CAROL, CAROL_KEY, "Carol", NOW + 600)).toEqual({ status: 200, body: { verified: true } });
    const after = await claimsOf(store);
    expect(Object.keys(after).length).toBeLessThanOrEqual(MAX_CLAIMS_PER_CIRCLE);
    expect(after[normalizeFelt(CAROL)]).toMatchObject({ displayName: "Carol", verified: true });
    expect(after[normalizeFelt(ORG)]).toBeDefined();
    expect(after[normalizeFelt(spam[0])]).toBeUndefined();
    expect(chain).toBeDefined();
  });
});
