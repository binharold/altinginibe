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
import {
  MemoryRateLimiter,
  PAYMASTER_CREATE_CIRCLE_PER_ACCOUNT,
  PAYMASTER_EXECUTE_PER_ACCOUNT,
  RedisRateLimiter,
} from "../rateLimit";
import {
  CONTRIBUTE_BUNDLE,
  CONTRIBUTION,
  CREATE_CIRCLE,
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
    expect(keys.map((k) => k.split(":")[3])).toEqual(["paymaster", "paymaster", "paymaster", "paymaster"]);
    expect(keys[0]).toContain("paymaster:execute:nonce");
    expect(keys[1]).toContain("paymaster:execute:account");
    expect(keys[2]).toContain("paymaster:execute:overall");
    // 2026-12-04 audit: the refused execution hands the account's count back (never the nonce).
    expect(keys[3]).toBe(keys[1]);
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

describe("2026-12-04: per-account circle creations and refunds on a definite upstream refusal", () => {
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

  it("caps sponsored circle creations per account, without touching its other executions", async () => {
    okUpstream();
    const quota = { accountLimiter: new MemoryRateLimiter(), verifySignature: valid };
    for (let i = 0; i < PAYMASTER_CREATE_CIRCLE_PER_ACCOUNT.limit; i += 1) {
      expect((await send(executeBody(CREATE_CIRCLE()), quota)).status).toBe(200);
    }
    const refused = await send(executeBody(CREATE_CIRCLE()), quota);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    // The same account still contributes, and another account may still create.
    expect((await send(executeBody(CONTRIBUTE_BUNDLE()), quota)).status).toBe(200);
    expect((await send(executeBody(CREATE_CIRCLE(), { user: ACCOUNT_B }), quota)).status).toBe(200);
  });

  it("refunds the account quota and shared budget when the upstream definitely refuses", async () => {
    vi.stubEnv("PAYMASTER_DAILY_EXECUTION_BUDGET", "2");
    const quota = { accountLimiter: new MemoryRateLimiter(), verifySignature: valid };
    const refusal = vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 2, error: { code: 163, message: "no" } }), {
        status: 200,
      })
    );
    for (let i = 0; i < 5; i += 1) {
      expect((await send(executeBody(CONTRIBUTE_BUNDLE()), quota)).status).toBe(200);
    }
    refusal.mockImplementation(async () => new Response("bad request", { status: 400 }));
    for (let i = 0; i < 5; i += 1) {
      expect((await send(executeBody(CONTRIBUTE_BUNDLE()), quota)).status).toBe(502);
    }
    // Ten refused executions used none of the budget of 2.
    okUpstream();
    expect((await send(executeBody(CONTRIBUTE_BUNDLE()), quota)).status).toBe(200);
    expect((await send(executeBody(CONTRIBUTE_BUNDLE(), { user: ACCOUNT_B }), quota)).status).toBe(200);
    const full = await send(executeBody(CONTRIBUTE_BUNDLE(), { user: ACCOUNT_C }), quota);
    expect(full.status).toBe(429);
    expect(await full.json()).toEqual({ error: DAILY_BUDGET_REACHED });
  });

  it("never refunds the nonce: a refused execution cannot be replayed", async () => {
    const quota = { accountLimiter: new MemoryRateLimiter(), verifySignature: valid };
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("bad gateway", { status: 502 }));
    const body = executeBody(CONTRIBUTE_BUNDLE());
    expect((await send(body, quota)).status).toBe(502);
    const replay = okUpstream();
    const before = replay.mock.calls.length;
    expect((await send(body, quota)).status).toBe(409);
    expect(replay.mock.calls.length).toBe(before);
  });

  it("keeps the charge on an upstream 5xx: the transaction may have gone out", async () => {
    vi.stubEnv("PAYMASTER_DAILY_EXECUTION_BUDGET", "1");
    const quota = { accountLimiter: new MemoryRateLimiter(), verifySignature: valid };
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("gateway timeout", { status: 504 }));
    expect((await send(executeBody(CONTRIBUTE_BUNDLE()), quota)).status).toBe(502);
    okUpstream();
    const full = await send(executeBody(CONTRIBUTE_BUNDLE(), { user: ACCOUNT_B }), quota);
    expect(full.status).toBe(429);
    expect(await full.json()).toEqual({ error: DAILY_BUDGET_REACHED });
  });

  it("keeps the charge when the upstream outcome is unknown (timeout or malformed reply)", async () => {
    vi.stubEnv("PAYMASTER_DAILY_EXECUTION_BUDGET", "1");
    const quota = { accountLimiter: new MemoryRateLimiter(), verifySignature: valid };
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("not json", { status: 200 }));
    const unknown = await send(executeBody(CONTRIBUTE_BUNDLE()), quota);
    expect(unknown.status).not.toBe(200);
    okUpstream();
    const full = await send(executeBody(CONTRIBUTE_BUNDLE(), { user: ACCOUNT_B }), quota);
    expect(full.status).toBe(429);
    expect(await full.json()).toEqual({ error: DAILY_BUDGET_REACHED });
  });
});

describe("2026-12-04: rate limiter release", () => {
  const rule = { scope: "test:release", limit: 2, windowSeconds: 60 };

  it("memory: a released hit can be used again, never below zero", async () => {
    const limiter = new MemoryRateLimiter();
    expect((await limiter.consume([{ rule, id: "a" }], 0)).allowed).toBe(true);
    expect((await limiter.consume([{ rule, id: "a" }], 0)).allowed).toBe(true);
    expect((await limiter.consume([{ rule, id: "a" }], 0)).allowed).toBe(false);
    await limiter.release([{ rule, id: "a" }], 0);
    await limiter.release([{ rule, id: "a" }], 0);
    await limiter.release([{ rule, id: "a" }], 0);
    await limiter.release([{ rule, id: "a" }], 0);
    expect((await limiter.consume([{ rule, id: "a" }], 0)).allowed).toBe(true);
    expect((await limiter.consume([{ rule, id: "a" }], 0)).allowed).toBe(true);
    expect((await limiter.consume([{ rule, id: "a" }], 0)).allowed).toBe(false);
  });

  it("redis: release sends the guarded DECR script and never throws on a store failure", async () => {
    const bodies: string[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      bodies.push(String(init?.body));
      return new Response(JSON.stringify({ result: 0 }), { status: 200 });
    }) as unknown as typeof fetch;
    const limiter = new RedisRateLimiter({ url: "https://redis.example.invalid", token: "t", fetch: fetchImpl });
    await limiter.release([{ rule, id: "a" }], 0);
    expect(bodies).toHaveLength(1);
    expect(JSON.parse(bodies[0])[1]).toContain("DECR");

    const down = (async () => new Response("down", { status: 500 })) as unknown as typeof fetch;
    const failing = new RedisRateLimiter({ url: "https://redis.example.invalid", token: "t", fetch: down });
    await expect(failing.release([{ rule, id: "a" }], 0)).resolves.toBeUndefined();
  });
});
