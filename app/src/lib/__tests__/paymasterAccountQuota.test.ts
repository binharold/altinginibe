import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SN_SEPOLIA_CHAIN_ID } from "../contract/network";
import {
  getDefaultSignatureCheck,
  handlePaymasterPost,
  QUOTA_STORE_UNAVAILABLE,
  resetPaymasterRateLimiter,
  type AccountSignatureCheck,
  type PaymasterQuotaOptions,
} from "../paymasterHandler";
import { InMemoryRateLimiter, type PaymasterPolicyDeps } from "../paymasterPolicy";
import { MemoryRateLimiter, PAYMASTER_EXECUTE_OVERALL, PAYMASTER_EXECUTE_PER_ACCOUNT, RedisRateLimiter } from "../rateLimit";
import {
  buildBody,
  CONTRIBUTE_BUNDLE,
  CONTRIBUTION,
  executeBody,
  FACTORY,
  FORWARDER,
  TOKEN,
  USER,
  VAULT,
} from "./fixtures/snip29";

// Owner review R8 A-8: an authenticated per-account quota for sponsored executions.

const deps: PaymasterPolicyDeps = {
  factoryAddress: FACTORY,
  usdcTokenAddress: TOKEN,
  chainId: SN_SEPOLIA_CHAIN_ID,
  outsideExecutionCallers: [FORWARDER],
  isCircle: async (addr) => BigInt(addr) === BigInt(VAULT),
  getVaultContribution: async (addr) =>
    BigInt(addr) === BigInt(VAULT) ? BigInt(CONTRIBUTION) : null,
};

const OTHER_USER = "0x5a11e5b0b0c0ffee9999";
const LIMIT = PAYMASTER_EXECUTE_PER_ACCOUNT.limit;

function post(body: unknown): Request {
  return new Request("http://localhost:3000/api/paymaster", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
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

// Generous per-instance limiters so only the per-account quota can refuse.
function send(body: unknown, quota: PaymasterQuotaOptions) {
  return handlePaymasterPost(
    post(body),
    deps,
    new InMemoryRateLimiter(10_000, 60_000),
    undefined,
    new InMemoryRateLimiter(10_000, 60_000),
    quota
  );
}

function valid(): AccountSignatureCheck {
  return vi.fn(async () => "valid" as const);
}

describe("R8 A-8: authenticated per-account quota for sponsored executions", () => {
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

  it("allows 100 sponsored executions per account per day, then refuses with Retry-After", async () => {
    expect(PAYMASTER_EXECUTE_PER_ACCOUNT).toMatchObject({ limit: 100, windowSeconds: 86_400 });
    const fetchSpy = okUpstream();
    const verifySignature = valid();
    const quota = { accountLimiter: new MemoryRateLimiter(), verifySignature };
    for (let i = 0; i < LIMIT; i += 1) {
      expect((await send(executeBody(CONTRIBUTE_BUNDLE()), quota)).status).toBe(200);
    }
    const refused = await send(executeBody(CONTRIBUTE_BUNDLE()), quota);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect(await refused.json()).toEqual({
      error: "This account has reached today's limit of sponsored transactions. Try again tomorrow.",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(LIMIT);
    // The same account written differently shares the bucket.
    const respelled = await send(
      executeBody(CONTRIBUTE_BUNDLE(), { user: "0x0005A11E5B0B0C0FFEE1234" }),
      quota
    );
    expect(respelled.status).toBe(429);
    // Another account has its own budget.
    expect((await send(executeBody(CONTRIBUTE_BUNDLE(), { user: OTHER_USER }), quota)).status).toBe(200);
    expect(verifySignature).toHaveBeenCalledWith(
      `0x${BigInt(USER).toString(16)}`,
      expect.objectContaining({ primaryType: expect.any(String) }),
      ["0x1a2b", "0x3c4d"]
    );
  });

  it("refuses a signature the account does not confirm and never counts it", async () => {
    const fetchSpy = okUpstream();
    for (const verdict of ["invalid", "unverifiable"] as const) {
      const accountLimiter = new MemoryRateLimiter();
      const consume = vi.spyOn(accountLimiter, "consume");
      const res = await send(executeBody(CONTRIBUTE_BUNDLE()), {
        accountLimiter,
        verifySignature: async () => verdict,
      });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "The account did not confirm this signature." });
      expect(consume).not.toHaveBeenCalled();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("answers 503 when the signature check is unavailable, without counting or forwarding", async () => {
    const fetchSpy = okUpstream();
    const accountLimiter = new MemoryRateLimiter();
    const consume = vi.spyOn(accountLimiter, "consume");
    const res = await send(executeBody(CONTRIBUTE_BUNDLE()), {
      accountLimiter,
      verifySignature: async () => {
        throw new Error("rpc down");
      },
    });
    expect(res.status).toBe(503);
    expect(consume).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does not check or count quotes (buildTransaction)", async () => {
    okUpstream();
    const accountLimiter = new MemoryRateLimiter();
    const consume = vi.spyOn(accountLimiter, "consume");
    const verifySignature = valid();
    const res = await send(buildBody(CONTRIBUTE_BUNDLE()), { accountLimiter, verifySignature });
    expect(res.status).toBe(200);
    expect(verifySignature).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
  });

  it("checks and counts nothing while sponsorship is not configured", async () => {
    vi.stubEnv("PAYMASTER_API_KEY", "");
    const fetchSpy = okUpstream();
    const verifySignature = valid();
    const chainLookup = vi.spyOn(deps, "isCircle");
    const res = await send(executeBody(CONTRIBUTE_BUNDLE()), {
      accountLimiter: new MemoryRateLimiter(),
      verifySignature,
    });
    expect(res.status).toBe(501);
    expect(chainLookup).not.toHaveBeenCalled();
    expect(verifySignature).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("never checks requests the policy rejected", async () => {
    const verifySignature = valid();
    const res = await send(executeBody([{ contractAddress: USER, entrypoint: "transfer", calldata: [] }]), {
      accountLimiter: new MemoryRateLimiter(),
      verifySignature,
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(verifySignature).not.toHaveBeenCalled();
  });
});

describe("default signature check", () => {
  it("simulated mode accepts outside production only", async () => {
    expect(await getDefaultSignatureCheck({ NEXT_PUBLIC_WALLET_MODE: "mock", NODE_ENV: "test" })(USER, {} as never, [])).toBe(
      "valid"
    );
    expect(await getDefaultSignatureCheck({ NODE_ENV: "development" })(USER, {} as never, [])).toBe("valid");
    expect(
      await getDefaultSignatureCheck({ NEXT_PUBLIC_WALLET_MODE: "mock", NODE_ENV: "production" })(USER, {} as never, [])
    ).toBe("unverifiable");
  });

  it("a chain mode without configuration verifies nothing (fail closed)", async () => {
    const check = getDefaultSignatureCheck({
      NEXT_PUBLIC_WALLET_MODE: "starkzap",
      NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
    });
    expect(await check(USER, {} as never, ["0x1"])).toBe("unverifiable");
  });
});

// Codex review, finding 3: the per-account budget must be counted in the shared store; without
// it (no Redis, or a Redis error) sponsored executions pause instead of counting per instance.
describe("Codex finding 3: the sponsorship quota never falls back to per-instance counts", () => {
  const NETLIFY_ENV = {
    PAYMASTER_API_KEY: "test-secret-key",
    PAYMASTER_URL: "https://paymaster.example.invalid/rpc",
    HOSTING_PLATFORM_BUILD_MARKER: "netlify",
  };

  function sendOn(env: Record<string, string | undefined>, body: unknown, quota: PaymasterQuotaOptions) {
    return handlePaymasterPost(
      post(body),
      deps,
      new InMemoryRateLimiter(10_000, 60_000),
      env,
      new InMemoryRateLimiter(10_000, 60_000),
      quota
    );
  }

  /** A Redis REST double: INCR per key, or failing on every call. */
  function redis(mode: "ok" | "down", counts = new Map<string, number>()) {
    const fetchImpl = (async (_url: unknown, init?: { body?: string }) => {
      if (mode === "down") throw new Error("connect ECONNREFUSED");
      const [, , , key] = JSON.parse(String(init?.body)) as string[];
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return new Response(JSON.stringify({ result: next }), { status: 200 });
    }) as typeof fetch;
    return new RedisRateLimiter({ url: "https://redis.example.invalid", token: "t", fetch: fetchImpl, log: () => {} });
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("on Netlify without Redis, sponsored executions answer 503 and never reach the upstream", async () => {
    const fetchSpy = okUpstream();
    const res = await sendOn(NETLIFY_ENV, executeBody(CONTRIBUTE_BUNDLE()), {
      accountLimiter: new MemoryRateLimiter(),
      verifySignature: valid(),
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: QUOTA_STORE_UNAVAILABLE });
    expect(fetchSpy).not.toHaveBeenCalled();
    // Quotes cost nothing and are not affected.
    expect((await sendOn(NETLIFY_ENV, buildBody(CONTRIBUTE_BUNDLE()), { verifySignature: valid() })).status).toBe(200);
  });

  it("a Redis failure pauses sponsored executions instead of counting in memory", async () => {
    const fetchSpy = okUpstream();
    const res = await sendOn(NETLIFY_ENV, executeBody(CONTRIBUTE_BUNDLE()), {
      accountLimiter: redis("down"),
      verifySignature: valid(),
    });
    expect(res.status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("with Redis up, the shared count enforces the daily budget", async () => {
    const fetchSpy = okUpstream();
    const quota = { accountLimiter: redis("ok"), verifySignature: valid() };
    for (let i = 0; i < LIMIT; i += 1) {
      expect((await sendOn(NETLIFY_ENV, executeBody(CONTRIBUTE_BUNDLE()), quota)).status).toBe(200);
    }
    expect((await sendOn(NETLIFY_ENV, executeBody(CONTRIBUTE_BUNDLE()), quota)).status).toBe(429);
    expect(fetchSpy).toHaveBeenCalledTimes(LIMIT);
  });

  it("enforces a shared overall execution limit across accounts and instances", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const fetchSpy = okUpstream();
    const counts = new Map<string, number>();
    const quotas = [redis("ok", counts), redis("ok", counts)].map((accountLimiter) => ({
      accountLimiter,
      verifySignature: valid(),
    }));
    for (let i = 0; i < PAYMASTER_EXECUTE_OVERALL.limit; i += 1) {
      const user = i % 2 === 0 ? USER : OTHER_USER;
      expect((await sendOn(
        NETLIFY_ENV, executeBody(CONTRIBUTE_BUNDLE(), { user }), quotas[i % 2]
      )).status).toBe(200);
    }
    const refused = await sendOn(NETLIFY_ENV, executeBody(CONTRIBUTE_BUNDLE()), quotas[1]);
    expect(refused.status).toBe(429);
    expect(fetchSpy).toHaveBeenCalledTimes(PAYMASTER_EXECUTE_OVERALL.limit);
  });

  it("only an explicitly self-hosted development run may count in memory", async () => {
    okUpstream();
    const local = { ...NETLIFY_ENV, HOSTING_PLATFORM_BUILD_MARKER: "", PAYMASTER_ALLOW_SELF_HOSTED: "1" };
    expect(
      (await sendOn(local, executeBody(CONTRIBUTE_BUNDLE()), { accountLimiter: new MemoryRateLimiter(), verifySignature: valid() })).status
    ).toBe(200);
    const production = { ...local, NODE_ENV: "production" };
    expect(
      (await sendOn(production, executeBody(CONTRIBUTE_BUNDLE()), { accountLimiter: new MemoryRateLimiter(), verifySignature: valid() })).status
    ).toBe(503);
    const vercel = { ...local, VERCEL: "1" };
    expect(
      (await sendOn(vercel, executeBody(CONTRIBUTE_BUNDLE()), { accountLimiter: new MemoryRateLimiter(), verifySignature: valid() })).status
    ).toBe(503);
  });
});
