import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FIXTURE_FACTORY_ADDRESS,
  FIXTURE_MOCK_USDC_ADDRESS,
} from "../contract/network";
import { DEFAULT_VAULT_ADDRESS } from "../mock";
import {
  getPaymasterClientKey,
  handlePaymasterPost,
  isRunningOnVercel,
  SHARED_RATE_LIMIT_KEY,
} from "../paymasterHandler";
import {
  InMemoryRateLimiter,
  type PaymasterPolicyDeps,
} from "../paymasterPolicy";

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
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "paymaster_buildTransaction",
      params: {
        calls: [
          {
            contractAddress: FIXTURE_FACTORY_ADDRESS,
            entrypoint: "create_circle",
            calldata: ["5", "100000000", "1"],
          },
        ],
      },
    }),
  });
}

describe("F2R-09: paymaster rate-limiter client key & Vercel trust boundary", () => {
  const originalKey = process.env.PAYMASTER_API_KEY;
  const originalUrl = process.env.PAYMASTER_URL;

  beforeEach(() => {
    delete process.env.PAYMASTER_API_KEY;
    delete process.env.PAYMASTER_URL;
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.PAYMASTER_API_KEY;
    else process.env.PAYMASTER_API_KEY = originalKey;

    if (originalUrl === undefined) delete process.env.PAYMASTER_URL;
    else process.env.PAYMASTER_URL = originalUrl;
  });

  it("detects Vercel via VERCEL or VERCEL_ENV (matching metadata/storeConfig)", () => {
    expect(isRunningOnVercel({})).toBe(false);
    expect(isRunningOnVercel({ VERCEL: "", VERCEL_ENV: "   " })).toBe(false);
    expect(isRunningOnVercel({ VERCEL: "1" })).toBe(true);
    expect(isRunningOnVercel({ VERCEL_ENV: "production" })).toBe(true);
    expect(isRunningOnVercel({ VERCEL_ENV: "preview" })).toBe(true);
  });

  it("off Vercel, ignores spoofed forwarding headers and uses one shared bucket key", () => {
    const reqA = makeValidRequest({ "x-forwarded-for": "198.51.100.1" });
    const reqB = makeValidRequest({ "x-forwarded-for": "198.51.100.2" });
    const reqC = makeValidRequest({ "x-real-ip": "203.0.113.99" });
    const reqD = makeValidRequest({ "x-vercel-forwarded-for": "192.0.2.5" });

    expect(getPaymasterClientKey(reqA, {})).toBe(SHARED_RATE_LIMIT_KEY);
    expect(getPaymasterClientKey(reqB, {})).toBe(SHARED_RATE_LIMIT_KEY);
    expect(getPaymasterClientKey(reqC, {})).toBe(SHARED_RATE_LIMIT_KEY);
    expect(getPaymasterClientKey(reqD, {})).toBe(SHARED_RATE_LIMIT_KEY);
  });

  it("on Vercel, keys on platform-overwritten x-forwarded-for or x-real-ip and fails closed if absent", () => {
    const vercelEnv = { VERCEL: "1" };
    const vercelEnvOnly = { VERCEL_ENV: "production" };

    expect(
      getPaymasterClientKey(
        makeValidRequest({ "x-forwarded-for": "198.51.100.10, 10.0.0.1" }),
        vercelEnv
      )
    ).toBe("198.51.100.10");

    expect(
      getPaymasterClientKey(
        makeValidRequest({ "x-real-ip": "203.0.113.42" }),
        vercelEnvOnly
      )
    ).toBe("203.0.113.42");

    expect(
      getPaymasterClientKey(makeValidRequest({}), vercelEnv)
    ).toBe(SHARED_RATE_LIMIT_KEY);
  });

  it("off Vercel, rotating spoofed x-forwarded-for / x-real-ip headers shares one bucket and triggers 429", async () => {
    const limiter = new InMemoryRateLimiter(2, 60_000);
    const offVercelEnv = {};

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

    expect(r1.status).toBe(501);
    expect(r2.status).toBe(501);
    expect(r3.status).toBe(429);
  });

  it("on Vercel, platform header isolates per-IP buckets and still triggers 429 per client", async () => {
    const limiter = new InMemoryRateLimiter(2, 60_000);
    const vercelEnv = { VERCEL_ENV: "production" };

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
});
