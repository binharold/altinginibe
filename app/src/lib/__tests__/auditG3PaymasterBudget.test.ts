/**
 * 2026-12-01 audit (aq1/aq3) G3 and aq2 Bulgu 8 for the paymaster proxy:
 * - one shared, fail-closed daily budget for sponsored executions across every account and
 *   instance, counted only after the account's own quota passed;
 * - per-instance memory counts only for a local trial (never a production build);
 * - a passive or disabled proxy answers before the policy check spends RPC reads.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SN_SEPOLIA_CHAIN_ID } from "../contract/network";
import {
  DAILY_BUDGET_REACHED,
  DEFAULT_PAYMASTER_DAILY_EXECUTIONS,
  handlePaymasterPost,
  isLocalTrialQuota,
  MAX_PAYMASTER_DAILY_EXECUTIONS,
  QUOTA_STORE_UNAVAILABLE,
  readPaymasterDailyBudget,
  resetPaymasterRateLimiter,
  type PaymasterQuotaOptions,
} from "../paymasterHandler";
import { InMemoryRateLimiter, type PaymasterPolicyDeps } from "../paymasterPolicy";
import { MemoryRateLimiter, PAYMASTER_EXECUTE_PER_ACCOUNT, RedisRateLimiter } from "../rateLimit";
import {
  CONTRIBUTE_BUNDLE,
  CONTRIBUTION,
  executeBody,
  FACTORY,
  FORWARDER,
  TOKEN,
  VAULT,
} from "./fixtures/snip29";

const ACCOUNT_B = "0x5a11e5b0b0c0ffee9999";
const ACCOUNT_C = "0x5a11e5b0b0c0ffee7777";

function policyDeps(): PaymasterPolicyDeps & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    factoryAddress: FACTORY,
    usdcTokenAddress: TOKEN,
    chainId: SN_SEPOLIA_CHAIN_ID,
    outsideExecutionCallers: [FORWARDER],
    isCircle: async (addr) => {
      reads.push(`isCircle:${addr}`);
      return BigInt(addr) === BigInt(VAULT);
    },
    getVaultContribution: async (addr) => {
      reads.push(`contribution:${addr}`);
      return BigInt(addr) === BigInt(VAULT) ? BigInt(CONTRIBUTION) : null;
    },
  };
}

function post(body: unknown): Request {
  return new Request("http://localhost:3000/api/paymaster", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function send(body: unknown, quota: PaymasterQuotaOptions, deps = policyDeps()) {
  return handlePaymasterPost(
    post(body),
    deps,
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

describe("G3: one shared daily budget for sponsored executions", () => {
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

  it("reads the budget as a whole number in range, else the default", () => {
    expect(readPaymasterDailyBudget({})).toBe(DEFAULT_PAYMASTER_DAILY_EXECUTIONS);
    expect(readPaymasterDailyBudget({ PAYMASTER_DAILY_EXECUTION_BUDGET: " 40 " })).toBe(40);
    expect(readPaymasterDailyBudget({ PAYMASTER_DAILY_EXECUTION_BUDGET: "0" })).toBe(0);
    for (const bad of ["-1", "1.5", "1e3", "abc", "", `${MAX_PAYMASTER_DAILY_EXECUTIONS + 1}`, "9999999"]) {
      expect(readPaymasterDailyBudget({ PAYMASTER_DAILY_EXECUTION_BUDGET: bad })).toBe(
        DEFAULT_PAYMASTER_DAILY_EXECUTIONS
      );
    }
  });

  it("refuses every account once the shared budget is used up", async () => {
    vi.stubEnv("PAYMASTER_DAILY_EXECUTION_BUDGET", "3");
    const fetchSpy = okUpstream();
    const quota = { accountLimiter: new MemoryRateLimiter(), verifySignature: valid };
    expect((await send(executeBody(CONTRIBUTE_BUNDLE()), quota)).status).toBe(200);
    expect((await send(executeBody(CONTRIBUTE_BUNDLE()), quota)).status).toBe(200);
    expect((await send(executeBody(CONTRIBUTE_BUNDLE(), { user: ACCOUNT_B }), quota)).status).toBe(200);
    const refused = await send(executeBody(CONTRIBUTE_BUNDLE(), { user: ACCOUNT_C }), quota);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: DAILY_BUDGET_REACHED });
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("an account over its own quota never uses up the shared budget", async () => {
    const perAccount = PAYMASTER_EXECUTE_PER_ACCOUNT.limit;
    vi.stubEnv("PAYMASTER_DAILY_EXECUTION_BUDGET", String(perAccount + 1));
    okUpstream();
    const quota = { accountLimiter: new MemoryRateLimiter(), verifySignature: valid };
    for (let i = 0; i < perAccount; i += 1) {
      expect((await send(executeBody(CONTRIBUTE_BUNDLE()), quota)).status).toBe(200);
    }
    // Refused by the account's own quota: not counted against the shared budget.
    for (let i = 0; i < 5; i += 1) {
      expect((await send(executeBody(CONTRIBUTE_BUNDLE()), quota)).status).toBe(429);
    }
    expect((await send(executeBody(CONTRIBUTE_BUNDLE(), { user: ACCOUNT_B }), quota)).status).toBe(200);
    const full = await send(executeBody(CONTRIBUTE_BUNDLE(), { user: ACCOUNT_C }), quota);
    expect(full.status).toBe(429);
    expect(await full.json()).toEqual({ error: DAILY_BUDGET_REACHED });
  });

  it("counts the shared budget in Redis and fails closed when Redis fails on it", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      throw new Error("the paymaster must not be called");
    });
    const keys: string[] = [];
    const redis = new RedisRateLimiter({
      url: "https://redis.example.invalid",
      token: "t",
      log: () => undefined,
      fetch: (async (_url: string, init: RequestInit) => {
        const key = JSON.parse(String(init.body))[3] as string;
        keys.push(key);
        if (key.includes("paymaster:execute:overall")) return new Response("down", { status: 500 });
        return new Response(JSON.stringify({ result: 1 }), { status: 200 });
      }) as typeof fetch,
    });
    const res = await send(executeBody(CONTRIBUTE_BUNDLE()), { accountLimiter: redis, verifySignature: valid });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: QUOTA_STORE_UNAVAILABLE });
    expect(keys.map((k) => k.split(":")[3])).toEqual(["paymaster", "paymaster", "paymaster"]);
    expect(keys[0]).toContain("paymaster:execute:nonce");
    expect(keys[1]).toContain("paymaster:execute:account");
    expect(keys[2]).toContain("paymaster:execute:overall");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("memory counts are a local trial only: a production build without Redis refuses executions", async () => {
    const fetchSpy = okUpstream();
    expect(isLocalTrialQuota({ PAYMASTER_ALLOW_SELF_HOSTED: "1", NODE_ENV: "development" })).toBe(true);
    expect(isLocalTrialQuota({ PAYMASTER_ALLOW_SELF_HOSTED: "1", NODE_ENV: "production" })).toBe(false);
    expect(isLocalTrialQuota({ NODE_ENV: "development" })).toBe(false);
    vi.stubEnv("NODE_ENV", "production");
    const res = await send(executeBody(CONTRIBUTE_BUNDLE()), {
      accountLimiter: new MemoryRateLimiter(),
      verifySignature: valid,
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: QUOTA_STORE_UNAVAILABLE });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("Bulgu 8: a passive or disabled proxy answers before any RPC read", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("no API key or URL: 501 without reading the vault", async () => {
    vi.stubEnv("PAYMASTER_ALLOW_SELF_HOSTED", "1");
    vi.stubEnv("PAYMASTER_API_KEY", "");
    vi.stubEnv("PAYMASTER_URL", "");
    const deps = policyDeps();
    const res = await send(executeBody(CONTRIBUTE_BUNDLE()), { verifySignature: valid }, deps);
    expect(res.status).toBe(501);
    expect(deps.reads).toEqual([]);
  });

  it("self-hosted without the opt-in: 503 without reading the vault", async () => {
    vi.stubEnv("PAYMASTER_ALLOW_SELF_HOSTED", "");
    vi.stubEnv("PAYMASTER_API_KEY", "test-secret-key");
    vi.stubEnv("PAYMASTER_URL", "https://paymaster.example.invalid/rpc");
    const deps = policyDeps();
    const res = await send(executeBody(CONTRIBUTE_BUNDLE()), { verifySignature: valid }, deps);
    expect(res.status).toBe(503);
    expect(deps.reads).toEqual([]);
  });

  it("a configured proxy still runs the full policy (reads the vault)", async () => {
    vi.stubEnv("PAYMASTER_ALLOW_SELF_HOSTED", "1");
    vi.stubEnv("PAYMASTER_API_KEY", "test-secret-key");
    vi.stubEnv("PAYMASTER_URL", "https://paymaster.example.invalid/rpc");
    okUpstream();
    const deps = policyDeps();
    const res = await send(
      executeBody(CONTRIBUTE_BUNDLE()),
      { accountLimiter: new MemoryRateLimiter(), verifySignature: valid },
      deps
    );
    expect(res.status).toBe(200);
    expect(deps.reads.length).toBeGreaterThan(0);
  });
});
