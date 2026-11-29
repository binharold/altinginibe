import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FIXTURE_FACTORY_ADDRESS,
  FIXTURE_MOCK_USDC_ADDRESS,
} from "../contract/network";
import { DEFAULT_VAULT_ADDRESS } from "../mock";
import {
  getPaymasterClientKey,
  handlePaymasterGet,
  handlePaymasterPost,
  isPaymasterSponsorshipAllowed,
  isRunningOnVercel,
  resetPaymasterRateLimiter,
  SHARED_RATE_LIMIT_KEY,
} from "../paymasterHandler";
import {
  InMemoryRateLimiter,
  type PaymasterPolicyDeps,
} from "../paymasterPolicy";
import { buildBody, CREATE_CIRCLE } from "./fixtures/snip29";

const deps: PaymasterPolicyDeps = {
  factoryAddress: FIXTURE_FACTORY_ADDRESS,
  usdcTokenAddress: FIXTURE_MOCK_USDC_ADDRESS,
  isCircle: async (addr) =>
    addr.toLowerCase() === DEFAULT_VAULT_ADDRESS.toLowerCase(),
  getVaultContribution: async () => BigInt("100000000"),
};

function makeValidRequest(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost:3000/api/paymaster", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(buildBody(CREATE_CIRCLE())),
  });
}

describe("R5-C-04 & R5-C-05: paymaster IP trust boundary & self-hosted sponsorship guard", () => {
  const originalKey = process.env.PAYMASTER_API_KEY;
  const originalUrl = process.env.PAYMASTER_URL;

  beforeEach(() => {
    resetPaymasterRateLimiter();
    vi.restoreAllMocks();
    delete process.env.PAYMASTER_API_KEY;
    delete process.env.PAYMASTER_URL;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalKey === undefined) delete process.env.PAYMASTER_API_KEY;
    else process.env.PAYMASTER_API_KEY = originalKey;

    if (originalUrl === undefined) delete process.env.PAYMASTER_URL;
    else process.env.PAYMASTER_URL = originalUrl;
  });

  it("R5-C-04: detects Vercel ONLY when VERCEL === '1' exactly (matching country gate)", () => {
    expect(isRunningOnVercel({ VERCEL: "1" })).toBe(true);
    expect(isRunningOnVercel({})).toBe(false);
    expect(isRunningOnVercel({ VERCEL: "0" })).toBe(false);
    expect(isRunningOnVercel({ VERCEL: "true" })).toBe(false);
    expect(isRunningOnVercel({ VERCEL: " 1 " })).toBe(false);
    expect(isRunningOnVercel({ VERCEL: "" })).toBe(false);
    expect(isRunningOnVercel({ VERCEL_ENV: "preview" })).toBe(false);
    expect(isRunningOnVercel({ VERCEL_ENV: "production" })).toBe(false);
    expect(
      isRunningOnVercel({ VERCEL: "0", VERCEL_ENV: "production" })
    ).toBe(false);
  });

  it("R5-C-04: ignores forwarding headers when VERCEL='0' or only VERCEL_ENV=preview is set", () => {
    const req = makeValidRequest({
      "x-forwarded-for": "198.51.100.1",
      "x-real-ip": "203.0.113.99",
    });

    expect(getPaymasterClientKey(req, {})).toBe(SHARED_RATE_LIMIT_KEY);
    expect(getPaymasterClientKey(req, { VERCEL: "0" })).toBe(
      SHARED_RATE_LIMIT_KEY
    );
    expect(getPaymasterClientKey(req, { VERCEL_ENV: "preview" })).toBe(
      SHARED_RATE_LIMIT_KEY
    );
    expect(getPaymasterClientKey(req, { VERCEL_ENV: "production" })).toBe(
      SHARED_RATE_LIMIT_KEY
    );
    expect(
      getPaymasterClientKey(
        makeValidRequest({ "x-vercel-forwarded-for": "192.0.2.5" }),
        { VERCEL: "0" }
      )
    ).toBe(SHARED_RATE_LIMIT_KEY);
  });

  it("R5-C-04: on VERCEL='1', accepts only a single valid IPv4/IPv6; rejects multi-value and invalid IPs", () => {
    const vercelEnv = { VERCEL: "1" };

    // Valid single IPv4 & IPv6 via x-forwarded-for
    expect(
      getPaymasterClientKey(
        makeValidRequest({ "x-forwarded-for": "198.51.100.10" }),
        vercelEnv
      )
    ).toBe("198.51.100.10");

    expect(
      getPaymasterClientKey(
        makeValidRequest({ "x-forwarded-for": "2001:db8::1" }),
        vercelEnv
      )
    ).toBe("2001:db8::1");

    // Valid single IP via x-real-ip when x-forwarded-for is absent
    expect(
      getPaymasterClientKey(
        makeValidRequest({ "x-real-ip": "203.0.113.42" }),
        vercelEnv
      )
    ).toBe("203.0.113.42");

    // Multi-value x-forwarded-for falls back to shared bucket (even if x-real-ip is set)
    expect(
      getPaymasterClientKey(
        makeValidRequest({
          "x-forwarded-for": "198.51.100.10, 10.0.0.1",
          "x-real-ip": "198.51.100.10",
        }),
        vercelEnv
      )
    ).toBe(SHARED_RATE_LIMIT_KEY);

    // Invalid IPs fall back to shared bucket
    for (const badIp of [
      "",
      "not-an-ip",
      "999.999.999.999",
      "198.51.100.10:8080",
      "198.51.100.10,",
    ]) {
      expect(
        getPaymasterClientKey(
          makeValidRequest({ "x-forwarded-for": badIp, "x-real-ip": "203.0.113.42" }),
          vercelEnv
        )
      ).toBe(SHARED_RATE_LIMIT_KEY);

      expect(
        getPaymasterClientKey(
          makeValidRequest({ "x-real-ip": badIp }),
          vercelEnv
        )
      ).toBe(SHARED_RATE_LIMIT_KEY);
    }

    // Missing headers fall back to shared bucket
    expect(
      getPaymasterClientKey(makeValidRequest({}), vercelEnv)
    ).toBe(SHARED_RATE_LIMIT_KEY);
  });

  it("R5-C-04: off Vercel, rotating spoofed IP headers shares one bucket and triggers 429", async () => {
    const limiter = new InMemoryRateLimiter(2, 60_000);
    const offVercelEnv = { VERCEL: "0", VERCEL_ENV: "preview" };

    const r1 = await handlePaymasterPost(
      makeValidRequest({ "x-forwarded-for": "198.51.100.1" }),
      deps,
      limiter,
      offVercelEnv
    );
    const r2 = await handlePaymasterPost(
      makeValidRequest({ "x-forwarded-for": "198.51.100.2" }),
      deps,
      limiter,
      offVercelEnv
    );
    const r3 = await handlePaymasterPost(
      makeValidRequest({ "x-real-ip": "203.0.113.77" }),
      deps,
      limiter,
      offVercelEnv
    );

    expect(r1.status).toBe(503);
    expect(r2.status).toBe(503);
    expect(r3.status).toBe(429);
  });

  it("R5-C-04: on VERCEL='1', valid single IP isolates per-IP buckets and still triggers 429 per client", async () => {
    const limiter = new InMemoryRateLimiter(2, 60_000);
    const vercelEnv = { VERCEL: "1" };

    // Client A exhausts its bucket
    expect(
      (
        await handlePaymasterPost(
          makeValidRequest({ "x-forwarded-for": "198.51.100.10" }),
          deps,
          limiter,
          vercelEnv
        )
      ).status
    ).toBe(501);
    expect(
      (
        await handlePaymasterPost(
          makeValidRequest({ "x-forwarded-for": "198.51.100.10" }),
          deps,
          limiter,
          vercelEnv
        )
      ).status
    ).toBe(501);
    expect(
      (
        await handlePaymasterPost(
          makeValidRequest({ "x-forwarded-for": "198.51.100.10" }),
          deps,
          limiter,
          vercelEnv
        )
      ).status
    ).toBe(429);

    // Client B has its own bucket and also hits 429 after 2 requests
    expect(
      (
        await handlePaymasterPost(
          makeValidRequest({ "x-forwarded-for": "203.0.113.20" }),
          deps,
          limiter,
          vercelEnv
        )
      ).status
    ).toBe(501);
    expect(
      (
        await handlePaymasterPost(
          makeValidRequest({ "x-real-ip": "203.0.113.20" }),
          deps,
          limiter,
          vercelEnv
        )
      ).status
    ).toBe(501);
    expect(
      (
        await handlePaymasterPost(
          makeValidRequest({ "x-forwarded-for": "203.0.113.20" }),
          deps,
          limiter,
          vercelEnv
        )
      ).status
    ).toBe(429);
  });

  it("R5-C-05: enforces the overall sponsor cap across distinct valid IPs on VERCEL='1'", async () => {
    const perIpLimiter = new InMemoryRateLimiter(5, 60_000);
    const overallLimiter = new InMemoryRateLimiter(2, 60_000);
    const vercelEnv = { VERCEL: "1" };

    expect(
      (
        await handlePaymasterPost(
          makeValidRequest({ "x-forwarded-for": "198.51.100.1" }),
          deps,
          perIpLimiter,
          vercelEnv,
          overallLimiter
        )
      ).status
    ).toBe(501);
    expect(
      (
        await handlePaymasterPost(
          makeValidRequest({ "x-forwarded-for": "198.51.100.2" }),
          deps,
          perIpLimiter,
          vercelEnv,
          overallLimiter
        )
      ).status
    ).toBe(501);
    expect(
      (
        await handlePaymasterPost(
          makeValidRequest({ "x-forwarded-for": "198.51.100.3" }),
          deps,
          perIpLimiter,
          vercelEnv,
          overallLimiter
        )
      ).status
    ).toBe(429);
  });

  it("test-runner flags alone cannot enable sponsorship", () => {
    expect(isPaymasterSponsorshipAllowed({ NODE_ENV: "test", VITEST: "true" })).toBe(false);
  });

  it("R5-C-05: refuses off-Vercel sponsorship with 503 JSON error without server-only opt-in", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const selfHostedEnv = {
      NODE_ENV: "production",
      PAYMASTER_API_KEY: "test-secret-key-xyz",
      PAYMASTER_URL: "https://paymaster.example.invalid/rpc",
      // NEXT_PUBLIC_ must never enable sponsorship
      NEXT_PUBLIC_PAYMASTER_ALLOW_SELF_HOSTED: "1",
    };

    expect(isPaymasterSponsorshipAllowed(selfHostedEnv)).toBe(false);

    const getRes = handlePaymasterGet(selfHostedEnv);
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({ sponsored: false });

    const postRes = await handlePaymasterPost(
      makeValidRequest({ "x-forwarded-for": "198.51.100.10" }),
      deps,
      new InMemoryRateLimiter(5, 60_000),
      selfHostedEnv
    );
    expect(postRes.status).toBe(503);
    const body = (await postRes.json()) as { error?: string };
    expect(typeof body.error).toBe("string");
    expect(body.error).toMatch(/self-hosted/i);
    // Must not leak env var names or credentials
    const raw = JSON.stringify(body);
    expect(raw).not.toContain("PAYMASTER_ALLOW_SELF_HOSTED");
    expect(raw).not.toContain("PAYMASTER_API_KEY");
    expect(raw).not.toContain("PAYMASTER_URL");
    expect(raw).not.toContain(selfHostedEnv.PAYMASTER_URL);
    expect(raw).not.toContain("test-secret-key-xyz");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("R5-C-05: allows off-Vercel sponsorship when PAYMASTER_ALLOW_SELF_HOSTED='1' and keeps shared cap", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(
        JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: true } }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );
    const optedInEnv = {
      NODE_ENV: "development",
      PAYMASTER_ALLOW_SELF_HOSTED: "1",
      PAYMASTER_API_KEY: "test-secret-key-xyz",
      PAYMASTER_URL: "https://paymaster.example.invalid/rpc",
    };

    expect(isPaymasterSponsorshipAllowed(optedInEnv)).toBe(true);

    const getRes = handlePaymasterGet(optedInEnv);
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({ sponsored: true });

    const limiter = new InMemoryRateLimiter(2, 60_000);
    const r1 = await handlePaymasterPost(
      makeValidRequest({ "x-forwarded-for": "198.51.100.1" }),
      deps,
      limiter,
      optedInEnv
    );
    const r2 = await handlePaymasterPost(
      makeValidRequest({ "x-forwarded-for": "198.51.100.2" }),
      deps,
      limiter,
      optedInEnv
    );
    const r3 = await handlePaymasterPost(
      makeValidRequest({ "x-forwarded-for": "198.51.100.3" }),
      deps,
      limiter,
      optedInEnv
    );

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe("R7 D-1: InMemoryRateLimiter stays bounded", () => {
  it("prunes expired buckets once per window so the map does not grow forever", () => {
    const limiter = new InMemoryRateLimiter(2, 1_000);
    for (let i = 0; i < 500; i += 1) limiter.check(`ip-${i}`, 0);
    expect(limiter.size).toBe(500);
    // Next window: every old bucket has expired and is dropped.
    limiter.check("fresh", 1_000);
    expect(limiter.size).toBe(1);
  });

  it("caps tracked keys and evicts the oldest bucket first", () => {
    const limiter = new InMemoryRateLimiter(1, 60_000, 3);
    for (const key of ["a", "b", "c", "d"]) expect(limiter.check(key, 0)).toBe(true);
    expect(limiter.size).toBe(3);
    // "a" was evicted (fresh bucket); "d" is still limited.
    expect(limiter.check("d", 1)).toBe(false);
    expect(limiter.check("a", 1)).toBe(true);
  });

  it("still enforces the limit inside a window and renews after it", () => {
    const limiter = new InMemoryRateLimiter(2, 1_000);
    expect(limiter.check("k", 0)).toBe(true);
    expect(limiter.check("k", 10)).toBe(true);
    expect(limiter.check("k", 20)).toBe(false);
    expect(limiter.check("k", 1_000)).toBe(true);
  });
});
