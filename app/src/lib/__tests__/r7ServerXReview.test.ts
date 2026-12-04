// R7 cross-review (server side): fixes found while reviewing ai-panel/e95d89ce-1-2.
// See docs/reviews/R7-xreview-server-headers.md for the finding ids (X-n).
import { RpcError, RpcProvider } from "starknet";
import { beforeEach, describe, expect, it } from "vitest";
import { normalizeFelt } from "../chain/config";
import { createChainRpc } from "../chain/rpc";
import {
  displayNameKey,
  handleAddInviteCode,
  handleClaim,
  handleRegister,
  handleReleaseClaim,
  handleView,
  INVITE_CODE_TTL_SECONDS,
  type MetadataDeps,
  type VaultLimitKind,
} from "../metadata/handlers";
import { limitVault, toResponse } from "../metadata/server";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { MemoryRateLimiter, METADATA_RELEASE_PER_ACCOUNT, METADATA_WRITE_PER_ACCOUNT, METADATA_WRITE_PER_VAULT } from "../rateLimit";
import { CHAIN_ID, FakeChain, installVault, signTyped, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const CAROL = "0xca201";
const CAROL_KEY = "0xca201eed";
const GHOST = "0x6057";
const CODE = "0123456789abcdef0123456789abcdef";
const WRONG_CODE = "ffffffffffffffffffffffffffffffff";
const NOW = 1_900_000_000;

async function registerBody(issuedAt = NOW) {
  const fields = {
    name: "Our susu",
    homeTimezone: "Africa/Lagos",
    localTime: "12:00",
    inviteCodeHash: await sha256Hex(CODE),
    organizerName: "Ada",
  };
  const td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields, issuedAt });
  return { vault: VAULT, ...fields, address: ORG, issuedAt, signature: signTyped(td, ORG, ORG_KEY) };
}

async function claimBody(address: string, key: string, displayName: string, issuedAt = NOW, inviteCode = CODE) {
  const td = buildCircleActionTypedData({
    chainId: CHAIN_ID,
    action: "claim",
    vault: normalizeFelt(VAULT),
    fields: { displayName, inviteCodeHash: await sha256Hex(inviteCode) },
    issuedAt,
  });
  return { inviteCode, address, displayName, issuedAt, signature: signTyped(td, address, key) };
}

/** Wires the real per-vault limiter (server.ts limitVault) on a private in-memory limiter. */
function withVaultLimit(deps: MetadataDeps, limiter = new MemoryRateLimiter()) {
  const calls: VaultLimitKind[] = [];
  deps.limitVault = (kind, vault, subject) => {
    calls.push(kind);
    return limitVault(kind, vault, { limiter, nowMs: NOW * 1000, subject });
  };
  return calls;
}

describe("X-1: per-vault limits are counted only after cheap checks, in separate buckets", () => {
  let chain: FakeChain;
  let deps: MetadataDeps;

  beforeEach(async () => {
    chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    deps = { config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => NOW };
    expect((await handleRegister(await registerBody(), deps)).status).toBe(200);
  });

  it("an outsider without the invite code cannot use up a circle's claim or view budget", async () => {
    const calls = withVaultLimit(deps);
    for (let i = 0; i < METADATA_WRITE_PER_VAULT.limit * 3; i += 1) {
      expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW, WRONG_CODE), deps)).status).toBe(404);
      expect((await handleView(VAULT, { inviteCode: WRONG_CODE }, deps)).status).toBe(404);
    }
    expect(calls).toEqual([]);
    expect(await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob"), deps)).toEqual({ status: 200, body: { verified: true } });
  });

  it("invalid organizer signatures cannot use the authenticated vault quota", async () => {
    const calls = withVaultLimit(deps);
    const signed = await registerBody(NOW + 1);
    for (let i = 0; i < 22; i += 1) {
      expect((await handleRegister({ ...signed, signature: ["0x1", "0x2"] }, deps)).status).toBe(401);
    }
    expect(calls).toEqual([]);
    expect((await handleRegister(signed, deps)).status).toBe(200);
    expect(calls).toEqual(["organizer"]);
  });

  it("replaces only the selected extra link and rejects both revoked and expired codes", async () => {
    const extra = "11111111111111111111111111111111";
    const replacement = "22222222222222222222222222222222";
    const previousInviteCodeHash = await sha256Hex(extra);
    const addFields = { inviteCodeHash: previousInviteCodeHash };
    const add = buildCircleActionTypedData({
      chainId: CHAIN_ID, action: "add_code", vault: VAULT, fields: addFields, issuedAt: NOW + 1,
    });
    expect((await handleAddInviteCode(VAULT, {
      ...addFields, address: ORG, issuedAt: NOW + 1, signature: signTyped(add, ORG, ORG_KEY),
    }, deps)).status).toBe(200);
    expect((await handleView(VAULT, { inviteCode: extra }, deps)).status).toBe(200);

    const fields = { previousInviteCodeHash, inviteCodeHash: await sha256Hex(replacement) };
    const rotate = buildCircleActionTypedData({
      chainId: CHAIN_ID, action: "rotate_code", vault: VAULT, fields, issuedAt: NOW + 2,
    });
    const signed = { ...fields, address: ORG, issuedAt: NOW + 2, signature: signTyped(rotate, ORG, ORG_KEY) };
    expect((await handleAddInviteCode(VAULT, signed, deps)).status).toBe(401);
    expect((await handleAddInviteCode(VAULT, signed, deps, "rotate_code")).status).toBe(200);
    expect((await handleView(VAULT, { inviteCode: extra }, deps)).status).toBe(404);
    expect((await handleView(VAULT, { inviteCode: CODE }, deps)).status).toBe(200);
    expect((await handleView(VAULT, { inviteCode: replacement }, deps)).status).toBe(200);
    deps.now = () => NOW + INVITE_CODE_TTL_SECONDS;
    expect((await handleView(VAULT, { inviteCode: CODE }, deps)).status).toBe(404);
    expect((await handleView(VAULT, { inviteCode: replacement }, deps)).status).toBe(404);
  });

  it("counts verified claims per (vault, account): over the limit gives 429 + Retry-After", async () => {
    const limiter = new MemoryRateLimiter();
    const calls = withVaultLimit(deps, limiter);
    for (let i = 0; i < METADATA_WRITE_PER_ACCOUNT.limit; i += 1) {
      expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW - 300 + i), deps)).status).toBe(200);
    }
    const res = await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW), deps);
    expect(res.status).toBe(429);
    expect(calls.every((kind) => kind === "claimAccount")).toBe(true);
    const http = toResponse(res);
    expect(http.status).toBe(429);
    expect(Number(http.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(http.headers.get("cache-control")).toBe("no-store");
    // Another member of the same circle is not affected by Bob's bucket.
    chain.addAccount(CAROL, CAROL_KEY);
    expect(await handleClaim(VAULT, await claimBody(CAROL, CAROL_KEY, "Carol", NOW), deps)).toEqual({
      status: 200,
      body: { verified: true },
    });
  });

  it("keeps the verified claim quota available when the cleanup quota is full", async () => {
    const limiter = new MemoryRateLimiter();
    withVaultLimit(deps, limiter);
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW - 1), deps)).status).toBe(200);

    for (let i = 0; i < METADATA_RELEASE_PER_ACCOUNT.limit; i += 1) {
      await limitVault("releaseAccount", VAULT, { limiter, subject: normalizeFelt(BOB), nowMs: NOW * 1000 });
    }

    const release = await handleReleaseClaim(VAULT, { inviteCode: CODE, address: BOB }, deps);
    expect(release.status).toBe(429);
    expect(await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bobby"), deps)).toEqual({
      status: 200,
      body: { verified: true },
    });
  });

  it("PR #34 review: a flood of releases through the handler uses only the release bucket", async () => {
    const calls = withVaultLimit(deps);
    expect(await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW - 10), deps)).toEqual({
      status: 200,
      body: { verified: true },
    });
    // An address without a releasable name costs no quota at all.
    for (let i = 0; i < METADATA_RELEASE_PER_ACCOUNT.limit * 2; i += 1) {
      expect(await handleReleaseClaim(VAULT, { inviteCode: CODE, address: CAROL }, deps)).toEqual({
        status: 200,
        body: { released: false },
      });
    }
    expect(calls).toEqual(["claimAccount"]);
    // Releases for Bob, who is still pending on chain: the name stays, only the release bucket fills.
    let last = 200;
    for (let i = 0; i < METADATA_RELEASE_PER_ACCOUNT.limit * 3; i += 1) {
      last = (await handleReleaseClaim(VAULT, { inviteCode: CODE, address: BOB }, deps)).status;
    }
    expect(last).toBe(429);
    expect(new Set(calls.slice(1))).toEqual(new Set(["releaseAccount"]));
    expect(await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bobby", NOW), deps)).toEqual({
      status: 200,
      body: { verified: true },
    });
  });

  it("audit #4: an invite holder flooding unverified claims cannot block a member's verified claim", async () => {
    const limiter = new MemoryRateLimiter();
    withVaultLimit(deps, limiter);
    let capped: Awaited<ReturnType<typeof handleClaim>> | undefined;
    for (let i = 0; i < METADATA_WRITE_PER_VAULT.limit * 2; i += 1) {
      // Undeployed random addresses: accepted as unverified without a checkable signature.
      const ghost = `0x${(0x9000 + i).toString(16)}`;
      const res = await handleClaim(VAULT, await claimBody(ghost, "0x1234", `G${i}`, NOW), deps);
      if (res.status === 429) capped = res;
    }
    expect(capped?.status).toBe(429);
    expect((capped?.body as { code?: string }).code).toBe("UNVERIFIED_CAP");
    // The real member's verified claim uses its own (vault, account) bucket.
    expect(await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW), deps)).toEqual({
      status: 200,
      body: { verified: true },
    });
  });

  it("counts views per (vault, client): one client cannot use up another client's view budget", async () => {
    withVaultLimit(deps);
    let last = 200;
    for (let i = 0; i < 1000 && last === 200; i += 1) {
      last = (await handleView(VAULT, { inviteCode: CODE }, deps, "client-a")).status;
    }
    expect(last).toBe(429);
    expect((await handleView(VAULT, { inviteCode: CODE }, deps, "client-b")).status).toBe(200);
  });
});

describe("X-5: invisible characters cannot make a look-alike duplicate name", () => {
  it("drops zero-width and other default-ignorable characters from the comparison key", () => {
    for (const variant of ["Ada\u200B", "A\u00ADda", "\u2060Ada", "Ada\uFEFF", "A\u200Dda", "Ada\uFE0F"]) {
      expect(displayNameKey(variant)).toBe(displayNameKey("Ada"));
    }
    expect(displayNameKey("Ada　Lovelace")).toBe(displayNameKey("ada lovelace"));
  });

  it("refuses a zero-width look-alike of a taken name (Bulgu 4: refused as an invalid name)", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => NOW };
    expect((await handleRegister(await registerBody(), deps)).status).toBe(200);
    const res = await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Ad\u200Ba"), deps);
    expect(res).toEqual({ status: 400, body: { error: "Invalid name." } });
    expect((await deps.store.get(VAULT))!.claims[BOB]).toBeUndefined();
  });
});

describe("name uniqueness under concurrency", () => {
  it("two simultaneous claims of the same name: exactly one wins", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    chain.addAccount(CAROL, CAROL_KEY);
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => NOW };
    expect((await handleRegister(await registerBody(), deps)).status).toBe(200);
    const results = await Promise.all([
      handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Sam"), deps),
      handleClaim(VAULT, await claimBody(CAROL, CAROL_KEY, " sam "), deps),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const record = (await deps.store.get(VAULT))!;
    const holders = Object.values(record.claims).filter((c) => displayNameKey(c.displayName) === "sam");
    expect(holders).toHaveLength(1);
  });
});

/** A real starknet.js RpcProvider whose node answers getClassHashAt with `error`. */
function providerFailingClassHash(error: { code: number; message: string }): RpcProvider {
  const baseFetch = async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as unknown;
    const answer = (req: { id: number; method: string }) => ({
      jsonrpc: "2.0",
      id: req.id,
      ...(req.method === "starknet_getClassHashAt"
        ? { error }
        : req.method === "starknet_chainId"
          ? { result: CHAIN_ID }
          : { result: "0.9.0" }),
    });
    const out = Array.isArray(body) ? body.map(answer) : answer(body as { id: number; method: string });
    return new Response(JSON.stringify(out), { headers: { "content-type": "application/json" } });
  };
  return new RpcProvider({ nodeUrl: "http://127.0.0.1:1/rpc", batch: 0, baseFetch: baseFetch as typeof fetch });
}

describe("verify.ts through the handler with the INSTALLED starknet RpcError", () => {
  it("code 20 stores an unverified claim; any other RPC code answers 503 and stores nothing", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    chain.addAccount(ORG, ORG_KEY);
    const store = new MemoryMetadataStore();
    const base: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store, now: () => NOW };
    expect((await handleRegister(await registerBody(), base)).status).toBe(200);

    for (const code of [24, 63, -32603]) {
      const real = createChainRpc(providerFailingClassHash({ code, message: "boom" }));
      const err = await real.getClassHashAt(GHOST).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(RpcError);
      const res = await handleClaim(VAULT, await claimBody(GHOST, "0x777", "Ghost"), { ...base, rpc: real });
      expect(res.status).toBe(503);
      expect((await store.get(VAULT))!.claims[normalizeFelt(GHOST)]).toBeUndefined();
    }

    const notFound = createChainRpc(providerFailingClassHash({ code: 20, message: "Contract not found" }));
    expect(await handleClaim(VAULT, await claimBody(GHOST, "0x777", "Ghost"), { ...base, rpc: notFound })).toEqual({
      status: 200,
      body: { verified: false },
    });
    expect((await store.get(VAULT))!.claims[normalizeFelt(GHOST)]).toMatchObject({ verified: false, source: "unverifiable" });
  });
});
