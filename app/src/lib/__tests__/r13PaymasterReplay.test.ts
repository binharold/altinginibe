/**
 * R13-1 (security review of main, 2026-12-01): a sponsored execution's typed data and signature
 * are public on-chain once it ran, and the account keeps confirming that signature until
 * execute_before. Replaying it to the proxy must not use up the account's daily quota or the
 * deployment's shared budget: each signed execution (account + SNIP-9 nonce) counts once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SN_SEPOLIA_CHAIN_ID } from "../contract/network";
import {
  DAILY_BUDGET_REACHED,
  EXECUTION_ALREADY_SUBMITTED,
  handlePaymasterPost,
  outsideExecutionNonce,
  resetPaymasterRateLimiter,
  type PaymasterQuotaOptions,
} from "../paymasterHandler";
import {
  InMemoryRateLimiter,
  PAYMASTER_MAX_EXECUTE_BEFORE_WINDOW_SECONDS,
  type PaymasterPolicyDeps,
} from "../paymasterPolicy";
import {
  MemoryRateLimiter,
  PAYMASTER_EXECUTE_PER_ACCOUNT,
  PAYMASTER_EXECUTE_PER_NONCE,
  RedisRateLimiter,
} from "../rateLimit";
import {
  CONTRIBUTE_BUNDLE,
  CONTRIBUTION,
  executeBody,
  FACTORY,
  FORWARDER,
  nextNonce,
  TOKEN,
  USER,
  VAULT,
} from "./fixtures/snip29";

const ACCOUNT_B = "0x5a11e5b0b0c0ffee9999";

function policyDeps(): PaymasterPolicyDeps {
  return {
    factoryAddress: FACTORY,
    usdcTokenAddress: TOKEN,
    chainId: SN_SEPOLIA_CHAIN_ID,
    outsideExecutionCallers: [FORWARDER],
    isCircle: async (addr) => BigInt(addr) === BigInt(VAULT),
    getVaultContribution: async (addr) => (BigInt(addr) === BigInt(VAULT) ? BigInt(CONTRIBUTION) : null),
  };
}

function send(body: unknown, quota: PaymasterQuotaOptions) {
  return handlePaymasterPost(
    new Request("http://localhost:3000/api/paymaster", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    policyDeps(),
    new InMemoryRateLimiter(10_000, 60_000),
    undefined,
    new InMemoryRateLimiter(10_000, 60_000),
    quota
  );
}

function okUpstream() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(
    async () =>
      new Response(JSON.stringify({ jsonrpc: "2.0", id: 2, result: { transaction_hash: "0x1" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
  );
}

const valid = async () => "valid" as const;

describe("R13-1: each signed sponsored execution counts once", () => {
  beforeEach(() => {
    resetPaymasterRateLimiter();
    vi.stubEnv("PAYMASTER_ALLOW_SELF_HOSTED", "1");
    vi.stubEnv("PAYMASTER_API_KEY", "test-secret-key");
    vi.stubEnv("PAYMASTER_URL", "https://paymaster.example.invalid/rpc");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("the rule outlasts every execute_before the policy accepts, and allows one use", () => {
    expect(PAYMASTER_EXECUTE_PER_NONCE.limit).toBe(1);
    expect(PAYMASTER_EXECUTE_PER_NONCE.windowSeconds).toBeGreaterThan(PAYMASTER_MAX_EXECUTE_BEFORE_WINDOW_SECONDS);
  });

  it("a replay returns the saved hash without resubmitting or spending budget", async () => {
    vi.stubEnv("PAYMASTER_DAILY_EXECUTION_BUDGET", "2");
    const fetchSpy = okUpstream();
    const quota = { accountLimiter: new MemoryRateLimiter(), verifySignature: valid };
    const signed = executeBody(CONTRIBUTE_BUNDLE());
    expect((await send(signed, quota)).status).toBe(200);
    for (let i = 0; i < 5; i += 1) {
      const replay = await send(signed, quota);
      expect(replay.status).toBe(200);
      expect(await replay.json()).toMatchObject({ result: { transaction_hash: "0x1" } });
      expect(replay.headers.get("cache-control")).toBe("no-store");
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    // The replays used up nothing: the budget of 2 still has room for one new execution.
    expect((await send(executeBody(CONTRIBUTE_BUNDLE()), quota)).status).toBe(200);
    const full = await send(executeBody(CONTRIBUTE_BUNDLE(), { user: ACCOUNT_B }), quota);
    expect(full.status).toBe(429);
    expect(await full.json()).toEqual({ error: DAILY_BUDGET_REACHED });
  });

  it("replays cannot use up the account's own quota", async () => {
    okUpstream();
    const quota = { accountLimiter: new MemoryRateLimiter(), verifySignature: valid };
    const signed = executeBody(CONTRIBUTE_BUNDLE());
    expect((await send(signed, quota)).status).toBe(200);
    for (let i = 0; i < PAYMASTER_EXECUTE_PER_ACCOUNT.limit + 5; i += 1) {
      expect((await send(signed, quota)).status).toBe(200);
    }
    expect((await send(executeBody(CONTRIBUTE_BUNDLE()), quota)).status).toBe(200);
  });

  it("checks the account nonce after an ambiguous transport failure and never resubmits", async () => {
    const upstream = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("connection reset"));
    const checkNonceUnused = vi.fn(async () => false);
    const quota = { accountLimiter: new MemoryRateLimiter(), verifySignature: valid, checkNonceUnused };
    const signed = executeBody(CONTRIBUTE_BUNDLE());
    expect((await send(signed, quota)).status).toBe(502);
    const replay = await send(signed, quota);
    expect(replay.status).toBe(409);
    expect(await replay.json()).not.toEqual({ error: EXECUTION_ALREADY_SUBMITTED });
    expect(checkNonceUnused).toHaveBeenCalledTimes(1);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it("is counted only after the account confirmed the signature, so nobody can burn a nonce", async () => {
    const fetchSpy = okUpstream();
    const accountLimiter = new MemoryRateLimiter();
    const nonce = nextNonce();
    const forged = await send(executeBody(CONTRIBUTE_BUNDLE(), { nonce }), {
      accountLimiter,
      verifySignature: async () => "invalid",
    });
    expect(forged.status).toBe(401);
    const real = await send(executeBody(CONTRIBUTE_BUNDLE(), { nonce }), { accountLimiter, verifySignature: valid });
    expect(real.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("nonces are per account, and other spellings of a used nonce are the same nonce", async () => {
    const upstream = okUpstream();
    const quota = { accountLimiter: new MemoryRateLimiter(), verifySignature: valid };
    const executeBefore = Math.floor(Date.now() / 1000) + 3_600;
    const sendNonce = (nonce: string, user?: string, end = executeBefore) =>
      send(executeBody(CONTRIBUTE_BUNDLE(), { nonce, user, executeBefore: end }), quota);
    expect((await sendNonce("0xabc")).status).toBe(200);
    expect((await sendNonce("0xabc", ACCOUNT_B)).status).toBe(200);
    expect((await sendNonce("0x0000ABC")).status).toBe(200);
    expect((await sendNonce("2748")).status).toBe(200);
    expect((await sendNonce("0xabc", undefined, executeBefore + 5)).status).toBe(409);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it("SNIP-9 v1 typed data (lowercase nonce key) is guarded the same way", async () => {
    okUpstream();
    const quota = { accountLimiter: new MemoryRateLimiter(), verifySignature: valid };
    const signed = executeBody(CONTRIBUTE_BUNDLE(), { version: "1" });
    expect((await send(signed, quota)).status).toBe(200);
    expect((await send(signed, quota)).status).toBe(200);
  });

  it("counts the nonce in Redis first, and a Redis refusal stops before the account quota", async () => {
    const fetchSpy = okUpstream();
    const keys: string[] = [];
    const reads: string[] = [];
    const redis = new RedisRateLimiter({
      url: "https://redis.example.invalid",
      token: "t",
      log: () => undefined,
      fetch: (async (_url: string, init: RequestInit) => {
        const [command, value, , key] = JSON.parse(String(init.body)) as string[];
        if (command === "GET") {
          reads.push(value);
          return Response.json({ result: null });
        }
        keys.push(key);
        // Another instance already counted this nonce.
        return new Response(JSON.stringify({ result: key.includes("paymaster:execute:nonce") ? 2 : 1 }), {
          status: 200,
        });
      }) as typeof fetch,
    });
    const res = await send(executeBody(CONTRIBUTE_BUNDLE()), { accountLimiter: redis, verifySignature: valid });
    expect(res.status).toBe(409);
    expect(keys).toHaveLength(1);
    expect(reads).toEqual([`${keys[0]}:result`]);
    expect(keys[0]).toContain("paymaster:execute:nonce");
    // The id is hashed: neither the account nor the nonce reaches Redis in clear text.
    expect(keys[0]).not.toContain(USER.slice(2));
    expect(fetchSpy).not.toHaveBeenCalledWith("https://paymaster.example.invalid/rpc", expect.anything());
  });

  it("reads the canonical nonce from either typed data revision", () => {
    expect(outsideExecutionNonce({ message: { Nonce: "0x5eee" } })).toBe("0x5eee");
    expect(outsideExecutionNonce({ message: { nonce: "0x1" } })).toBe("0x1");
    expect(outsideExecutionNonce({ message: { Nonce: "5" } })).toBeNull();
    expect(outsideExecutionNonce({ message: {} })).toBeNull();
    expect(outsideExecutionNonce(null)).toBeNull();
  });
});
