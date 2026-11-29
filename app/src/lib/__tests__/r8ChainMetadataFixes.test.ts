/**
 * Regression tests for the R8 owner review (A-2, A-3, A-4): bounded is_pending reads,
 * claim freshness and on-chain binding, and is_valid_signature RPC errors as 503.
 * Real typed data and handlers; the chain is the in-memory FakeChain.
 */
import { RpcError } from "starknet";
import { describe, expect, it } from "vitest";
import { normalizeFelt } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import { isContractRejectionError } from "../chain/rpc";
import {
  MAX_ISSUED_AT_LEAD_SECONDS,
  MAX_UNCLAIMED_PENDING_CHECKS,
  PENDING_CHECK_CHUNK_SIZE,
  pendingCheckCandidates,
  StarknetCircleService,
} from "../chain/starknetCircleService";
import {
  handleClaim,
  handleRegister,
  MAX_UNVERIFIED_CLAIMS_PER_CIRCLE,
  UNVERIFIED_CLAIM_TTL_SECONDS,
  type MetadataDeps,
} from "../metadata/handlers";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import {
  buildCircleActionTypedData,
  sha256Hex,
  SIGNATURE_MAX_AGE_SECONDS,
  SIGNATURE_MAX_FUTURE_SKEW_SECONDS,
} from "../metadata/typedData";
import type { CircleMetadataView } from "../metadata/types";
import { SignatureCheckUnavailableError, verifyAccountSignature } from "../metadata/verify";
import {
  CHAIN_ID,
  FakeChain,
  FakeSigner,
  felt,
  installVault,
  selector,
  signTyped,
  TEST_CONFIG,
  VAULT,
} from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;

// ------------------------------------------------------------------ helpers

/** Vault where only `pending` addresses are pending and only the roster are members. */
function linkedChain(opts: { pending?: Set<string>; roster?: string[] } = {}) {
  const chain = new FakeChain();
  chain.addAccount(ORG, ORG_KEY);
  installVault(chain, { organizer: ORG, roster: opts.roster ?? [ORG] });
  const pending = opts.pending ?? new Set<string>();
  chain.setView(VAULT, "is_pending", (cd) => (pending.has(normalizeFelt(cd[0])) ? ["0x1"] : ["0x0"]));
  return { chain, pending };
}

async function registered(chain: FakeChain, clock: { now: number }) {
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
  const res = await handleRegister(
    { vault: VAULT, ...fields, address: ORG, issuedAt: clock.now, signature: signTyped(td, ORG, ORG_KEY) },
    deps
  );
  expect(res.status).toBe(200);
  return { store, deps };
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

function rpcError(code: number, message: string): RpcError {
  return new RpcError({ code, message } as never, "starknet_call", {});
}

// ------------------------------------------------------------------ A-2

describe("R8 A-2: is_pending reads are bounded and chunked", () => {
  function spamChain(spam: number, extra: string[] = []) {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG, roster: [ORG] });
    const real = new Set(extra.map(normalizeFelt));
    chain.events = [
      ...extra.slice(0, 1).map((a) => ({ fromAddress: VAULT, keys: [selector("JoinRequested"), a], data: [] })),
      ...Array.from({ length: spam }, (_, i) => ({
        fromAddress: VAULT,
        keys: [selector("JoinRequested"), felt(0x5000 + i)],
        data: [],
      })),
      ...extra.slice(1).map((a) => ({ fromAddress: VAULT, keys: [selector("JoinRequested"), a], data: [] })),
    ];
    // Every spammer is pending too (worst case); in-flight is_pending calls are tracked.
    let inFlight = 0;
    let maxInFlight = 0;
    let total = 0;
    const base = chain.callContract.bind(chain);
    chain.callContract = async (call) => {
      if (call.entrypoint !== "is_pending") return base(call);
      total += 1;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 0));
      inFlight -= 1;
      return ["0x1"];
    };
    const warnings: string[] = [];
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => null,
      metadata: new InProcessMetadataClient({
        config: TEST_CONFIG,
        rpc: chain,
        store: new MemoryMetadataStore(),
        now: () => NOW,
      }),
      keyring: new MemoryInviteKeyring(),
      now: () => NOW,
      warn: (m) => warnings.push(m),
    });
    return { service, stats: () => ({ inFlight, maxInFlight, total }), warnings, real };
  }

  function viewWithClaims(addresses: string[]): CircleMetadataView {
    return {
      vault: normalizeFelt(VAULT),
      name: "Our susu",
      homeTimezone: "UTC",
      localTime: "12:00",
      organizer: normalizeFelt(ORG),
      claims: addresses.map((a) => ({
        address: normalizeFelt(a),
        displayName: `M${a}`,
        verified: true,
        source: "signature" as const,
      })),
    };
  }

  it("exports the agreed bounds", () => {
    expect(PENDING_CHECK_CHUNK_SIZE).toBe(20);
    expect(MAX_UNCLAIMED_PENDING_CHECKS).toBe(20);
  });

  it("500 spam requesters: at most 20 is_pending calls in flight and a bounded total, one warning", async () => {
    const { service, stats, warnings } = spamChain(500);
    const details = await service.readDetails(VAULT, null);
    expect(stats().maxInFlight).toBeLessThanOrEqual(PENDING_CHECK_CHUNK_SIZE);
    expect(stats().total).toBe(MAX_UNCLAIMED_PENDING_CHECKS);
    expect(details.members.filter((m) => m.status === "pending")).toHaveLength(MAX_UNCLAIMED_PENDING_CHECKS);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/480 unclaimed join request/);
    // No addresses in the log.
    expect(warnings[0]).not.toMatch(/0x/);
  });

  it("a claimed real requester is still found among the spam (claimed first, chunked)", async () => {
    const REAL_OLD = "0xdea1";
    const REAL_NEW = "0xdea2";
    const { service, stats } = spamChain(500, [REAL_OLD, REAL_NEW]);
    const details = await service.readDetails(VAULT, viewWithClaims([ORG, REAL_OLD, REAL_NEW]));
    const pending = details.members.filter((m) => m.status === "pending").map((m) => m.address);
    expect(pending).toContain(normalizeFelt(REAL_OLD));
    expect(pending).toContain(normalizeFelt(REAL_NEW));
    expect(stats().total).toBe(2 + MAX_UNCLAIMED_PENDING_CHECKS);
    expect(stats().maxInFlight).toBeLessThanOrEqual(PENDING_CHECK_CHUNK_SIZE);
  });

  it("unclaimed requesters are kept newest request first", () => {
    const events = Array.from({ length: 30 }, (_, i) => ({
      fromAddress: VAULT,
      keys: [selector("JoinRequested"), felt(0x9000 + i)],
      data: [],
    }));
    const { candidates, dropped } = pendingCheckCandidates(events, [normalizeFelt(ORG)], new Map());
    expect(dropped).toBe(10);
    // The 20 newest (indexes 10..29), returned in first-request order.
    expect(candidates).toEqual(Array.from({ length: 20 }, (_, i) => normalizeFelt(felt(0x9000 + 10 + i))));
  });

  it("small case: same result as before (order, roster excluded, duplicates once, no warning)", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG, roster: [ORG] });
    chain.events = [
      { fromAddress: VAULT, keys: [selector("JoinRequested"), ORG], data: [] },
      { fromAddress: VAULT, keys: [selector("JoinRequested"), "0xc0"], data: [] },
      { fromAddress: VAULT, keys: [selector("JoinRequested"), BOB], data: [] },
      { fromAddress: VAULT, keys: [selector("JoinRequested"), "0xc0"], data: [] },
    ];
    chain.setView(VAULT, "is_pending", (cd) => (normalizeFelt(cd[0]) === normalizeFelt(BOB) ? ["0x0"] : ["0x1"]));
    const warnings: string[] = [];
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => null,
      metadata: new InProcessMetadataClient({
        config: TEST_CONFIG,
        rpc: chain,
        store: new MemoryMetadataStore(),
        now: () => NOW,
      }),
      keyring: new MemoryInviteKeyring(),
      now: () => NOW,
      warn: (m) => warnings.push(m),
    });
    const details = await service.readDetails(VAULT, null);
    expect(details.members.map((m) => [m.address, m.status])).toEqual([
      [normalizeFelt(ORG), "approved"],
      ["0xc0", "pending"],
    ]);
    expect(chain.reads.filter((r) => r.entrypoint === "is_pending")).toHaveLength(2);
    expect(warnings).toEqual([]);
  });
});

// ------------------------------------------------------------------ A-3

describe("R8 A-3: claim freshness and on-chain binding", () => {
  it("issued_at: +31 s rejected, +30 s accepted, -600 s accepted, -601 s rejected", async () => {
    expect(SIGNATURE_MAX_FUTURE_SKEW_SECONDS).toBe(30);
    expect(SIGNATURE_MAX_AGE_SECONDS).toBe(600);
    const { chain } = linkedChain({ pending: new Set([normalizeFelt(BOB)]) });
    chain.addAccount(BOB, BOB_KEY);
    const clock = { now: NOW };
    const { deps } = await registered(chain, clock);
    clock.now = NOW + 1_000;
    const at = (d: number) => claimBody(BOB, BOB_KEY, "Bob", clock.now + d);
    expect((await handleClaim(VAULT, await at(31), deps)).status).toBe(401);
    expect((await handleClaim(VAULT, await at(-601), deps)).status).toBe(401);
    expect((await handleClaim(VAULT, await at(-600), deps)).status).toBe(200);
    expect((await handleClaim(VAULT, await at(30), deps)).status).toBe(200);
  });

  it("the future skew applies to organizer writes too (register +31 s -> 401)", async () => {
    const { chain } = linkedChain();
    const store = new MemoryMetadataStore();
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store, now: () => NOW };
    const fields = {
      name: "Our susu",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizerName: "Ada",
    };
    const sign = (issuedAt: number) =>
      signTyped(
        buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields, issuedAt }),
        ORG,
        ORG_KEY
      );
    const reg = (issuedAt: number) =>
      handleRegister({ vault: VAULT, ...fields, address: ORG, issuedAt, signature: sign(issuedAt) }, deps);
    expect((await reg(NOW + 31)).status).toBe(401);
    expect((await reg(NOW + 30)).status).toBe(200);
  });

  it("client lead stays below the server skew", () => {
    expect(MAX_ISSUED_AT_LEAD_SECONDS).toBeLessThan(SIGNATURE_MAX_FUTURE_SKEW_SECONDS);
    expect(MAX_ISSUED_AT_LEAD_SECONDS).toBe(SIGNATURE_MAX_FUTURE_SKEW_SECONDS - 10);
  });

  it("a future-dated unverified squatter claim no longer blocks the owner's verified claim", async () => {
    const { chain, pending } = linkedChain();
    const clock = { now: NOW };
    const { store, deps } = await registered(chain, clock);
    // Bob's account is not deployed yet: anyone may put an unverified claim on it.
    const squat = await claimBody(BOB, "0x666", "Mallory", NOW + 30);
    const r1 = await handleClaim(VAULT, squat, deps);
    expect(r1).toEqual({ status: 200, body: { verified: false } });
    // Bob deploys, sends request_join, and claims with the current second (older issued_at).
    chain.addAccount(BOB, BOB_KEY);
    pending.add(normalizeFelt(BOB));
    const r2 = await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW + 1), deps);
    expect(r2).toEqual({ status: 200, body: { verified: true } });
    expect((await store.get(VAULT))!.claims[normalizeFelt(BOB)]).toMatchObject({
      displayName: "Bob",
      verified: true,
      source: "signature",
      issuedAt: NOW + 1,
    });
    // The replay guard still holds for verified -> verified.
    const r3 = await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW + 1), deps);
    expect(r3.status).toBe(409);
  });

  it("unverified -> unverified keeps the replay guard", async () => {
    const { chain } = linkedChain();
    const clock = { now: NOW };
    const { deps } = await registered(chain, clock);
    expect((await handleClaim(VAULT, await claimBody(BOB, "0x1", "Bob", NOW + 5), deps)).status).toBe(200);
    expect((await handleClaim(VAULT, await claimBody(BOB, "0x2", "Bob", NOW + 2), deps)).status).toBe(409);
  });

  it("a valid signature from a non-member, non-pending account is stored unverified, counts toward the cap and expires", async () => {
    const { chain } = linkedChain();
    const clock = { now: NOW };
    const { store, deps } = await registered(chain, clock);
    const keys = Array.from({ length: MAX_UNVERIFIED_CLAIMS_PER_CIRCLE + 1 }, (_, i) => ({
      address: felt(0xd00 + i),
      key: felt(0xbeef00 + i),
    }));
    for (const k of keys) chain.addAccount(k.address, k.key);
    for (let i = 0; i < MAX_UNVERIFIED_CLAIMS_PER_CIRCLE; i += 1) {
      const res = await handleClaim(VAULT, await claimBody(keys[i].address, keys[i].key, `Guest ${i}`, NOW), deps);
      expect(res).toEqual({ status: 200, body: { verified: false } });
    }
    const stored = (await store.get(VAULT))!.claims[normalizeFelt(keys[0].address)];
    expect(stored).toMatchObject({ verified: false, source: "unverifiable" });
    // The cap counts them: one more deployed-but-unlinked account is refused.
    const over = keys[MAX_UNVERIFIED_CLAIMS_PER_CIRCLE];
    expect((await handleClaim(VAULT, await claimBody(over.address, over.key, "Late", NOW), deps)).status).toBe(429);
    // After the TTL they are pruned and free the slots.
    clock.now = NOW + UNVERIFIED_CLAIM_TTL_SECONDS + 1;
    const res = await handleClaim(VAULT, await claimBody(over.address, over.key, "Late", clock.now), deps);
    expect(res).toEqual({ status: 200, body: { verified: false } });
    const claims = (await store.get(VAULT))!.claims;
    expect(claims[normalizeFelt(keys[0].address)]).toBeUndefined();
  });

  it("becomes verified once is_pending is true", async () => {
    const { chain, pending } = linkedChain();
    chain.addAccount(BOB, BOB_KEY);
    const clock = { now: NOW };
    const { store, deps } = await registered(chain, clock);
    expect(await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW), deps)).toEqual({
      status: 200,
      body: { verified: false },
    });
    pending.add(normalizeFelt(BOB));
    expect(await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW + 1), deps)).toEqual({
      status: 200,
      body: { verified: true },
    });
    expect((await store.get(VAULT))!.claims[normalizeFelt(BOB)]).toMatchObject({ verified: true, source: "signature" });
  });

  it("is_member also links (members who exited after start stay members)", async () => {
    const { chain } = linkedChain({ roster: [ORG, BOB] });
    chain.addAccount(BOB, BOB_KEY);
    const clock = { now: NOW };
    const { deps } = await registered(chain, clock);
    expect(await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW), deps)).toEqual({
      status: 200,
      body: { verified: true },
    });
  });

  it("the organizer is allowed before any request_join", async () => {
    const { chain } = linkedChain({ roster: [] });
    const clock = { now: NOW };
    const { store, deps } = await registered(chain, clock);
    expect(await handleClaim(VAULT, await claimBody(ORG, ORG_KEY, "Ada", NOW + 1), deps)).toEqual({
      status: 200,
      body: { verified: true },
    });
    expect((await store.get(VAULT))!.claims[normalizeFelt(ORG)]).toMatchObject({ verified: true });
  });

  it.each(["is_member", "is_pending", "organizer"])("a %s RPC error gives 503 and stores nothing", async (entrypoint) => {
    const { chain } = linkedChain();
    chain.addAccount(BOB, BOB_KEY);
    const clock = { now: NOW };
    const { store, deps } = await registered(chain, clock);
    const before = JSON.stringify(await store.get(VAULT));
    chain.setView(VAULT, entrypoint, () => {
      throw new TypeError("fetch failed");
    });
    const res = await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW), deps);
    expect(res.status).toBe(503);
    expect(JSON.stringify(await store.get(VAULT))).toBe(before);
  });

  it("join flow: a deployed account claims, sends request_join, and the background re-claim makes it verified", async () => {
    const { chain, pending } = linkedChain();
    chain.addAccount(BOB, BOB_KEY);
    const clock = { now: NOW };
    const { store, deps } = await registered(chain, clock);
    const signer = new FakeSigner(BOB, chain, BOB_KEY, (calls) => {
      if (calls.some((c) => c.entrypoint === "request_join")) pending.add(normalizeFelt(BOB));
    });
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, CODE);
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: new InProcessMetadataClient(deps),
      keyring,
      now: () => clock.now,
      sleep: async () => {
        clock.now += 1;
      },
    });
    await service.requestJoin(VAULT, { address: BOB, displayName: "Bob" });
    const outcome = await service.pendingNameReclaimForTests();
    expect(outcome).toMatchObject({ status: "verified" });
    expect((await store.get(VAULT))!.claims[normalizeFelt(BOB)]).toMatchObject({
      displayName: "Bob",
      verified: true,
      source: "signature",
    });
  });
});

// ------------------------------------------------------------------ A-4

describe("R8 A-4: is_valid_signature errors are told apart", () => {
  function td() {
    return buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "claim",
      vault: normalizeFelt(VAULT),
      fields: { displayName: "Bob", inviteCodeHash: "0".repeat(64) },
      issuedAt: NOW,
    });
  }

  it("classifies only CONTRACT_ERROR (40) and ENTRYPOINT_NOT_FOUND (21) as the contract's answer", () => {
    expect(isContractRejectionError(rpcError(40, "Contract error"))).toBe(true);
    expect(isContractRejectionError(rpcError(21, "Requested entrypoint does not exist"))).toBe(true);
    expect(isContractRejectionError({ baseError: { code: 40 } })).toBe(true);
    expect(isContractRejectionError(rpcError(20, "Contract not found"))).toBe(false);
    expect(isContractRejectionError(rpcError(-32603, "Internal error"))).toBe(false);
    expect(isContractRejectionError(new TypeError("fetch failed"))).toBe(false);
    expect(isContractRejectionError(new Error("40"))).toBe(false);
    expect(isContractRejectionError(null)).toBe(false);
  });

  it("revert -> invalid; network, timeout, 5xx, other RPC errors -> SignatureCheckUnavailableError", async () => {
    const chain = new FakeChain();
    chain.classHashes.set(normalizeFelt(BOB), "0xacc");
    const set = (err: unknown) =>
      chain.setView(BOB, "is_valid_signature", () => {
        throw err;
      });
    set(rpcError(40, "Contract error"));
    await expect(verifyAccountSignature(chain, BOB, td(), ["0x1", "0x2"])).resolves.toBe("invalid");
    set(rpcError(21, "Requested entrypoint does not exist"));
    await expect(verifyAccountSignature(chain, BOB, td(), ["0x1", "0x2"])).resolves.toBe("invalid");
    for (const failure of [
      new TypeError("fetch failed"),
      new Error("Request timed out"),
      new Error("HTTP 502 Bad Gateway"),
      rpcError(-32603, "Internal error"),
      rpcError(63, "Unexpected error"),
    ]) {
      set(failure);
      await expect(verifyAccountSignature(chain, BOB, td(), ["0x1", "0x2"])).rejects.toBeInstanceOf(
        SignatureCheckUnavailableError
      );
    }
    // A non-VALID answer is still invalid.
    chain.setView(BOB, "is_valid_signature", ["0x0"]);
    await expect(verifyAccountSignature(chain, BOB, td(), ["0x1", "0x2"])).resolves.toBe("invalid");
  });

  it("handler: revert -> 401, network error -> 503, nothing stored on 503", async () => {
    const { chain } = linkedChain({ pending: new Set([normalizeFelt(BOB)]) });
    chain.classHashes.set(normalizeFelt(BOB), "0xacc");
    const clock = { now: NOW };
    const { store, deps } = await registered(chain, clock);
    const body = await claimBody(BOB, BOB_KEY, "Bob", NOW);
    chain.setView(BOB, "is_valid_signature", () => {
      throw rpcError(40, "Contract error");
    });
    expect((await handleClaim(VAULT, body, deps)).status).toBe(401);
    const before = JSON.stringify(await store.get(VAULT));
    chain.setView(BOB, "is_valid_signature", () => {
      throw new TypeError("fetch failed");
    });
    expect((await handleClaim(VAULT, body, deps)).status).toBe(503);
    expect(JSON.stringify(await store.get(VAULT))).toBe(before);
    expect((await store.get(VAULT))!.claims[normalizeFelt(BOB)]).toBeUndefined();
  });

  it("the background re-claim retries a 503 and then succeeds", async () => {
    const { chain } = linkedChain({ pending: new Set([normalizeFelt(BOB)]) });
    chain.addAccount(BOB, BOB_KEY);
    const clock = { now: NOW };
    const { store, deps } = await registered(chain, clock);
    const healthy = chain.views.get(`${normalizeFelt(BOB)}:is_valid_signature`)!;
    let calls = 0;
    chain.setView(BOB, "is_valid_signature", (cd) => {
      calls += 1;
      if (calls === 1) throw new TypeError("fetch failed");
      return healthy(cd);
    });
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, CODE);
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => new FakeSigner(BOB, chain, BOB_KEY),
      metadata: new InProcessMetadataClient(deps),
      keyring,
      now: () => clock.now,
      sleep: async () => {
        clock.now += 1;
      },
    });
    const outcome = await service.reclaimVerifiedName(VAULT, "Bob", [0, 0, 0]);
    expect(outcome).toEqual({ status: "verified", attempts: 2 });
    expect((await store.get(VAULT))!.claims[normalizeFelt(BOB)]).toMatchObject({ verified: true });
  });
});
