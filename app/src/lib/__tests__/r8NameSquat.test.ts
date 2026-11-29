/**
 * R8 round 3 (cross-review Finding 3, owner A-3 "Sorun 3"): a verified, on-chain-linked
 * claim evicts another address's unverified claim on the same display name. Verified and
 * seed holders still keep their names; unverified writers never evict anyone.
 * Real typed data and handlers; the chain is the in-memory FakeChain.
 */
import { describe, expect, it } from "vitest";
import { normalizeFelt } from "../chain/config";
import {
  handleClaim,
  handleRegister,
  UNVERIFIED_CLAIM_TTL_SECONDS,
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
const BAD = "0xbad1";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;

function linkedChain() {
  const chain = new FakeChain();
  chain.addAccount(ORG, ORG_KEY);
  installVault(chain, { organizer: ORG, roster: [ORG] });
  const pending = new Set<string>();
  chain.setView(VAULT, "is_pending", (cd) => (pending.has(normalizeFelt(cd[0])) ? ["0x1"] : ["0x0"]));
  /** Deploys `address` and makes it pending on chain (request_join sent). */
  const link = (address: string, key: string) => {
    chain.addAccount(address, key);
    pending.add(normalizeFelt(address));
  };
  return { chain, link };
}

function registerFields(inviteCodeHash: string, organizerName: string) {
  return { name: "Our susu", homeTimezone: "UTC", localTime: "12:00", inviteCodeHash, organizerName };
}

async function register(deps: MetadataDeps, organizerName: string, issuedAt: number) {
  const fields = registerFields(await sha256Hex(CODE), organizerName);
  const td = buildCircleActionTypedData({
    chainId: CHAIN_ID,
    action: "register",
    vault: normalizeFelt(VAULT),
    fields,
    issuedAt,
  });
  return handleRegister(
    { vault: VAULT, ...fields, address: ORG, issuedAt, signature: signTyped(td, ORG, ORG_KEY) },
    deps
  );
}

async function setup() {
  const { chain, link } = linkedChain();
  const clock = { now: NOW };
  const store = new MemoryMetadataStore();
  const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store, now: () => clock.now };
  expect((await register(deps, "Ada", NOW)).status).toBe(200);
  return { chain, link, clock, store, deps };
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

async function claims(store: MemoryMetadataStore) {
  return (await store.get(VAULT))!.claims;
}

async function unverifiedCount(store: MemoryMetadataStore) {
  return Object.values(await claims(store)).filter((c) => !c.verified && c.source === "unverifiable").length;
}

describe("R8 F3: a verified claim evicts another address's unverified squat", () => {
  it("unverified 0xbad1 holds 'Bob'; verified 0xb0b claims 'Bob' -> 200, squat removed, slot freed", async () => {
    const { link, clock, store, deps } = await setup();
    // 0xbad1 is not deployed: its claim is stored unverified.
    expect(await handleClaim(VAULT, await claimBody(BAD, "0x666", "Bob", NOW + 1), deps)).toEqual({
      status: 200,
      body: { verified: false },
    });
    expect(await unverifiedCount(store)).toBe(1);

    link(BOB, BOB_KEY);
    clock.now = NOW + 5;
    expect(await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW + 5), deps)).toEqual({
      status: 200,
      body: { verified: true },
    });
    const after = await claims(store);
    expect(after[normalizeFelt(BAD)]).toBeUndefined();
    expect(after[normalizeFelt(BOB)]).toMatchObject({ displayName: "Bob", verified: true, source: "signature" });
    expect(await unverifiedCount(store)).toBe(0);

    // The squatter cannot take the name back.
    clock.now = NOW + 10;
    const retake = await handleClaim(VAULT, await claimBody(BAD, "0x666", "Bob", NOW + 10), deps);
    expect(retake.status).toBe(409);
    expect(retake.body).toMatchObject({ code: "NAME_TAKEN" });
    expect((await claims(store))[normalizeFelt(BAD)]).toBeUndefined();
  });

  it("the renew-forever squat (Finding 3 step 4) no longer blocks the real member", async () => {
    const { link, clock, store, deps } = await setup();
    // 0xbad1 renews its unverified 'Bob' just before each TTL expiry, for hours.
    for (let i = 0; i < 4; i += 1) {
      clock.now = NOW + 1 + i * (UNVERIFIED_CLAIM_TTL_SECONDS - 60);
      const r = await handleClaim(VAULT, await claimBody(BAD, "0x666", "Bob", clock.now), deps);
      expect(r).toEqual({ status: 200, body: { verified: false } });
    }
    expect((await claims(store))[normalizeFelt(BAD)]).toMatchObject({ displayName: "Bob", verified: false });

    link(BOB, BOB_KEY);
    clock.now += 30;
    const r = await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", clock.now), deps);
    expect(r).toEqual({ status: 200, body: { verified: true } });
    expect((await claims(store))[normalizeFelt(BAD)]).toBeUndefined();
  });

  it("a verified holder still blocks another verified claimant -> 409", async () => {
    const { link, store, deps } = await setup();
    link(BOB, BOB_KEY);
    link(CAROL, CAROL_KEY);
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW + 1), deps)).status).toBe(200);
    const r = await handleClaim(VAULT, await claimBody(CAROL, CAROL_KEY, " BOB ", NOW + 2), deps);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: "NAME_TAKEN" });
    expect((await claims(store))[normalizeFelt(BOB)]).toMatchObject({ displayName: "Bob", verified: true });
    expect((await claims(store))[normalizeFelt(CAROL)]).toBeUndefined();
  });

  it("a seed holder still blocks a verified claimant -> 409", async () => {
    const { link, store, deps } = await setup();
    await store.update(VAULT, (current) => {
      current!.claims[normalizeFelt(CAROL)] = {
        address: normalizeFelt(CAROL),
        displayName: "Bob",
        verified: false,
        source: "seed",
        claimedAt: NOW,
      };
      return { record: current, result: null };
    });
    link(BOB, BOB_KEY);
    const r = await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW + 1), deps);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: "NAME_TAKEN" });
    expect((await claims(store))[normalizeFelt(CAROL)]).toMatchObject({ source: "seed" });
  });

  it("an unverified claimant still gets 409 against an unverified holder", async () => {
    const { store, deps } = await setup();
    expect((await handleClaim(VAULT, await claimBody(BAD, "0x666", "Bob", NOW + 1), deps)).status).toBe(200);
    // 0xb0b is not linked (not deployed): its claim is unverified and evicts nobody.
    const r = await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW + 2), deps);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: "NAME_TAKEN" });
    expect((await claims(store))[normalizeFelt(BAD)]).toMatchObject({ displayName: "Bob" });
    expect(await unverifiedCount(store)).toBe(1);
  });

  it("a failed verified claim (replay) evicts nobody", async () => {
    const { link, clock, store, deps } = await setup();
    link(BOB, BOB_KEY);
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bobby", NOW + 5), deps)).status).toBe(200);
    expect((await handleClaim(VAULT, await claimBody(BAD, "0x666", "Bob", NOW + 6), deps)).status).toBe(200);
    clock.now = NOW + 6;
    // Replayed (older) issued_at for Bob: rejected before any eviction.
    const r = await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW + 5), deps);
    expect(r.status).toBe(409);
    expect((await claims(store))[normalizeFelt(BAD)]).toMatchObject({ displayName: "Bob" });
  });

  it("the organizer (register) also evicts an unverified squat on its name, but not a verified one", async () => {
    const { link, clock, store, deps } = await setup();
    expect((await handleClaim(VAULT, await claimBody(BAD, "0x666", "Grace", NOW + 1), deps)).status).toBe(200);
    clock.now = NOW + 10;
    expect((await register(deps, "Grace", NOW + 10)).status).toBe(200);
    const after = await claims(store);
    expect(after[normalizeFelt(BAD)]).toBeUndefined();
    expect(after[normalizeFelt(ORG)]).toMatchObject({ displayName: "Grace", verified: true });
    expect(await unverifiedCount(store)).toBe(0);

    link(BOB, BOB_KEY);
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW + 11), deps)).status).toBe(200);
    clock.now = NOW + 20;
    const r = await register(deps, "Bob", NOW + 20);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: "NAME_TAKEN" });
  });
});
