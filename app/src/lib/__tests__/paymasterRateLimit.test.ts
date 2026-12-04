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
  isRunningOnNetlify,
  resetPaymasterRateLimiter,
  SHARED_RATE_LIMIT_KEY,
} from "../paymasterHandler";
import {
  InMemoryRateLimiter,
  type PaymasterPolicyDeps,
} from "../paymasterPolicy";
import { MemoryRateLimiter } from "../rateLimit";
import { NETLIFY_ENV, netlifyEdgeHeaders } from "./fixtures/netlify";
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

  it("R5-C-04: Netlify (build-time marker) is the only trusted platform; old Vercel variables enable nothing", () => {
    expect(isRunningOnNetlify(NETLIFY_ENV)).toBe(true);
    const others: Array<Record<string, string>> = [
      {},
      { VERCEL: "1" },
      { VERCEL_ENV: "production" },
      { NETLIFY: "true" },
    ];
    for (const env of others) {
      expect(isRunningOnNetlify(env)).toBe(false);
      expect(isPaymasterSponsorshipAllowed(env)).toBe(false);
    }
  });

  it("R5-C-04: ignores client forwarding headers everywhere, including under the old VERCEL=1", () => {
    const req = makeValidRequest({
      "x-forwarded-for": "198.51.100.1",
      "x-real-ip": "203.0.113.99",
      "x-vercel-forwarded-for": "192.0.2.5",
    });
    const envs: Array<Record<string, string>> = [
      {},
      { VERCEL: "1" },
      { VERCEL_ENV: "production" },
      { ...NETLIFY_ENV },
    ];
    for (const env of envs) {
      expect(getPaymasterClientKey(req, env)).toBe(SHARED_RATE_LIMIT_KEY);
    }
  });

  it("R5-C-04: on Netlify, accepts only a single valid IPv4/IPv6 from the edge-bound meta", () => {
    const keyFor = (ip: string) =>
      getPaymasterClientKey(makeValidRequest(netlifyEdgeHeaders({ ip })), NETLIFY_ENV);
    expect(keyFor("198.51.100.10")).toBe("198.51.100.10");
    expect(keyFor("2001:db8::1")).toBe("2001:db8::1");
    for (const badIp of [
      "",
      "not-an-ip",
      "999.999.999.999",
      "198.51.100.10:8080",
      "198.51.100.10,",
      "198.51.100.10, 10.0.0.1",
    ]) {
      expect(keyFor(badIp)).toBe(SHARED_RATE_LIMIT_KEY);
    }
    // Missing meta falls back to the shared bucket.
    expect(getPaymasterClientKey(makeValidRequest({}), NETLIFY_ENV)).toBe(SHARED_RATE_LIMIT_KEY);
  });

  it("R5-C-04: off Netlify, rotating spoofed IP headers share one bucket and trigger 429", async () => {
    const limiter = new InMemoryRateLimiter(2, 60_000);
    const offPlatformEnv = { VERCEL: "1", VERCEL_ENV: "production" };

    const r1 = await handlePaymasterPost(
      makeValidRequest({ "x-forwarded-for": "198.51.100.1" }),
      deps,
      limiter,
      offPlatformEnv
    );
    const r2 = await handlePaymasterPost(
      makeValidRequest({ "x-forwarded-for": "198.51.100.2" }),
      deps,
      limiter,
      offPlatformEnv
    );
    const r3 = await handlePaymasterPost(
      makeValidRequest({ "x-real-ip": "203.0.113.77" }),
      deps,
      limiter,
      offPlatformEnv
    );

    expect(r1.status).toBe(503);
    expect(r2.status).toBe(503);
    expect(r3.status).toBe(429);
  });

  it("R5-C-04: on Netlify, a valid edge IP isolates per-IP buckets and still triggers 429 per client", async () => {
    const limiter = new InMemoryRateLimiter(2, 60_000);
    const send = async (ip: string) =>
      (await handlePaymasterPost(makeValidRequest(netlifyEdgeHeaders({ ip })), deps, limiter, NETLIFY_ENV)).status;

    // Client A exhausts its bucket.
    expect(await send("198.51.100.10")).toBe(501);
    expect(await send("198.51.100.10")).toBe(501);
    expect(await send("198.51.100.10")).toBe(429);
    // Client B has its own bucket and also hits 429 after 2 requests.
    expect(await send("203.0.113.20")).toBe(501);
    expect(await send("203.0.113.20")).toBe(501);
    expect(await send("203.0.113.20")).toBe(429);
  });

  it("R5-C-05: enforces the overall sponsor cap across distinct valid IPs on Netlify", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), { status: 200 })
    );
    const configured = {
      ...NETLIFY_ENV,
      PAYMASTER_API_KEY: "test-secret-key-xyz",
      PAYMASTER_URL: "https://paymaster.example.invalid/rpc",
    };
    const perIpLimiter = new InMemoryRateLimiter(5, 60_000);
    const overallLimiter = new InMemoryRateLimiter(2, 60_000);
    const send = async (ip: string) =>
      (
        await handlePaymasterPost(
          makeValidRequest(netlifyEdgeHeaders({ ip })),
          deps,
          perIpLimiter,
          configured,
          overallLimiter,
          { overallLimiter: new MemoryRateLimiter() }
        )
      ).status;

    expect(await send("198.51.100.1")).toBe(200);
    expect(await send("198.51.100.2")).toBe(200);
    expect(await send("198.51.100.3")).toBe(429);
  });

  it("2026-12-04 F-A: refused or unconfigured requests never use up the overall cap", async () => {
    const perIpLimiter = new InMemoryRateLimiter(1_000, 60_000);
    const overallLimiter = new InMemoryRateLimiter(2, 60_000);
    const shared = new MemoryRateLimiter();
    const junk = (ip: string) =>
      new Request("http://localhost:3000/api/paymaster", {
        method: "POST",
        headers: { "content-type": "application/json", ...netlifyEdgeHeaders({ ip }) },
        body: "{not json",
      });
    // Many distinct IPs flood the proxy with malformed and unconfigured requests ...
    for (let i = 0; i < 50; i += 1) {
      const ip = `198.51.100.${i + 1}`;
      expect((await handlePaymasterPost(junk(ip), deps, perIpLimiter, NETLIFY_ENV, overallLimiter, { overallLimiter: shared })).status).toBe(400);
      expect(
        (await handlePaymasterPost(makeValidRequest(netlifyEdgeHeaders({ ip })), deps, perIpLimiter, NETLIFY_ENV, overallLimiter, { overallLimiter: shared })).status
      ).toBe(501);
    }
    // ... yet a real, policy-valid quote still gets through.
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), { status: 200 })
    );
    const configured = {
      ...NETLIFY_ENV,
      PAYMASTER_API_KEY: "test-secret-key-xyz",
      PAYMASTER_URL: "https://paymaster.example.invalid/rpc",
    };
    const ok = await handlePaymasterPost(
      makeValidRequest(netlifyEdgeHeaders({ ip: "203.0.113.7" })),
      deps,
      perIpLimiter,
      configured,
      overallLimiter,
      { overallLimiter: shared }
    );
    expect(ok.status).toBe(200);
  });

  it("test-runner flags alone cannot enable sponsorship", () => {
    expect(isPaymasterSponsorshipAllowed({ NODE_ENV: "test", VITEST: "true" })).toBe(false);
  });

  it("R5-C-05: refuses off-Netlify sponsorship with 503 JSON error without server-only opt-in", async () => {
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

  it("R5-C-05: allows off-Netlify sponsorship when PAYMASTER_ALLOW_SELF_HOSTED='1' and keeps shared cap", async () => {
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
