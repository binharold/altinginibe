/**
 * R8 round 5 F3 (client side): another address's UNVERIFIED claim on a display name must
 * not stop a real member's join. Before request_join the member's own claim is always
 * unverified, so the server answers 409 NAME_TAKEN; the client then reads the claim list
 * and continues only when every other holder is unverified. The verified re-claim after
 * request_join evicts the squatter (server rule R8 round 3 F3). Real handlers and typed
 * data; the chain is the in-memory FakeChain.
 */
import { describe, expect, it } from "vitest";
import { normalizeFelt } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { handleClaim, handleRegister, type MetadataDeps } from "../metadata/handlers";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { MetadataError, type CircleMetadataClient, type CircleMetadataView } from "../metadata/types";
import { CHAIN_ID, FakeChain, FakeSigner, installVault, signTyped, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const CAROL = "0xca201";
const CAROL_KEY = "0xca2015eed";
const MALLORY = "0xbad1"; // never deployed: its claims can only be unverified
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;

async function setup() {
  const chain = new FakeChain();
  chain.addAccount(ORG, ORG_KEY);
  chain.addAccount(BOB, BOB_KEY);
  chain.addAccount(CAROL, CAROL_KEY);
  installVault(chain, { organizer: ORG, roster: [ORG] });
  const pending = new Set<string>();
  chain.setView(VAULT, "is_pending", (cd) => (pending.has(normalizeFelt(cd[0])) ? ["0x1"] : ["0x0"]));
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
    issuedAt: clock.now,
  });
  const reg = await handleRegister(
    { vault: VAULT, ...fields, address: ORG, issuedAt: clock.now, signature: signTyped(td, ORG, ORG_KEY) },
    deps
  );
  expect(reg.status).toBe(200);
  return { chain, pending, clock, store, deps };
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

function bobService(
  env: Awaited<ReturnType<typeof setup>>,
  metadata: CircleMetadataClient = new InProcessMetadataClient(env.deps)
) {
  const signer = new FakeSigner(BOB, env.chain, BOB_KEY, (calls) => {
    if (calls.some((c) => c.entrypoint === "request_join")) env.pending.add(normalizeFelt(BOB));
  });
  const keyring = new MemoryInviteKeyring();
  keyring.set(VAULT, CODE);
  const service = new StarknetCircleService({
    config: TEST_CONFIG,
    rpc: env.chain,
    getSigner: () => signer,
    metadata,
    keyring,
    now: () => env.clock.now,
    sleep: async () => {
      env.clock.now += 1;
    },
    warn: () => undefined,
  });
  const requestJoinSent = () =>
    signer.executed.some((calls) => calls.some((c) => c.entrypoint === "request_join"));
  return { service, requestJoinSent };
}

describe("R8 round 5 F3: join continues past another address's unverified name squat", () => {
  it("unverified squatter -> request_join is sent and the verified re-claim evicts the squatter", async () => {
    const env = await setup();
    const squat = await handleClaim(VAULT, await claimBody(MALLORY, "0x666", " BOB ", NOW), env.deps);
    expect(squat).toEqual({ status: 200, body: { verified: false } });
    const { service, requestJoinSent } = bobService(env);

    await service.requestJoin(VAULT, { address: BOB, displayName: "Bob" });

    expect(requestJoinSent()).toBe(true);
    expect(await service.pendingNameReclaimForTests()).toMatchObject({ status: "verified" });
    const claims = (await env.store.get(VAULT))!.claims;
    expect(claims[normalizeFelt(BOB)]).toMatchObject({ displayName: "Bob", verified: true, source: "signature" });
    expect(claims[normalizeFelt(MALLORY)]).toBeUndefined();
  });

  it("verified holder -> NAME_TAKEN error and no request_join", async () => {
    const env = await setup();
    env.pending.add(normalizeFelt(CAROL));
    const held = await handleClaim(VAULT, await claimBody(CAROL, CAROL_KEY, "Bob", NOW), env.deps);
    expect(held).toEqual({ status: 200, body: { verified: true } });
    const { service, requestJoinSent } = bobService(env);

    const err = await service.requestJoin(VAULT, { address: BOB, displayName: "Bob" }).catch((e) => e);

    expect(err).toBeInstanceOf(MetadataError);
    expect(err).toMatchObject({ status: 409, code: "NAME_TAKEN" });
    expect(requestJoinSent()).toBe(false);
    expect(service.pendingNameReclaimForTests()).toBeNull();
    expect((await env.store.get(VAULT))!.claims[normalizeFelt(CAROL)]).toMatchObject({ verified: true });
  });

  it("mixed holders (one unverified, one seed) -> error and no request_join", async () => {
    const env = await setup();
    await handleClaim(VAULT, await claimBody(MALLORY, "0x666", "Bob", NOW), env.deps);
    const inner = new InProcessMetadataClient(env.deps);
    const metadata: CircleMetadataClient = {
      register: (b) => inner.register(b),
      claim: (v, b) => inner.claim(v, b),
      addInviteCode: (v, b) => inner.addInviteCode(v, b),
      view: async (v, c): Promise<CircleMetadataView | null> => {
        const real = await inner.view(v, c);
        return real && {
          ...real,
          claims: [...real.claims, { address: "0x5eed01", displayName: "bob", verified: false, source: "seed" }],
        };
      },
    };
    const { service, requestJoinSent } = bobService(env, metadata);
    const err = await service.requestJoin(VAULT, { address: BOB, displayName: "Bob" }).catch((e) => e);
    expect(err).toMatchObject({ status: 409, code: "NAME_TAKEN" });
    expect(requestJoinSent()).toBe(false);
  });

  it.each([
    ["view throws", async () => {
      throw new TypeError("fetch failed");
    }],
    ["view returns null", async () => null],
    ["view has no claims array", async () => ({ claims: undefined }) as unknown as CircleMetadataView],
  ])("claim list unavailable (%s) -> error and no request_join", async (_label, view) => {
    const env = await setup();
    await handleClaim(VAULT, await claimBody(MALLORY, "0x666", "Bob", NOW), env.deps);
    const inner = new InProcessMetadataClient(env.deps);
    const metadata: CircleMetadataClient = {
      register: (b) => inner.register(b),
      claim: (v, b) => inner.claim(v, b),
      addInviteCode: (v, b) => inner.addInviteCode(v, b),
      view: view as CircleMetadataClient["view"],
    };
    const { service, requestJoinSent } = bobService(env, metadata);
    const err = await service.requestJoin(VAULT, { address: BOB, displayName: "Bob" }).catch((e) => e);
    expect(err).toMatchObject({ status: 409, code: "NAME_TAKEN" });
    expect(requestJoinSent()).toBe(false);
  });

  it("other claim errors are unchanged (no list read, no request_join)", async () => {
    const env = await setup();
    let viewCalls = 0;
    const inner = new InProcessMetadataClient(env.deps);
    const metadata: CircleMetadataClient = {
      register: (b) => inner.register(b),
      claim: async () => {
        throw new MetadataError(429, "Too many requests.");
      },
      addInviteCode: (v, b) => inner.addInviteCode(v, b),
      view: async (v, c) => {
        viewCalls += 1;
        return inner.view(v, c);
      },
    };
    const { service, requestJoinSent } = bobService(env, metadata);
    const err = await service.requestJoin(VAULT, { address: BOB, displayName: "Bob" }).catch((e) => e);
    expect(err).toMatchObject({ status: 429 });
    expect(viewCalls).toBe(0);
    expect(requestJoinSent()).toBe(false);
  });
});
