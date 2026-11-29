import { hash } from "starknet";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../../app/api/paymaster/route";
import {
  FIXTURE_FACTORY_ADDRESS,
  FIXTURE_MOCK_USDC_ADDRESS,
  FORBIDDEN_MAINNET_USDC_ADDRESS,
  resolveSupportedNetwork,
  resolveTestnetUsdcAddress,
} from "../contract/network";
import { DEFAULT_VAULT_ADDRESS, MOCK_USDC_ADDRESS } from "../mock";
import {
  handlePaymasterPost,
  resetPaymasterRateLimiter,
} from "../paymasterHandler";
import {
  InMemoryRateLimiter,
  PAYMASTER_MAX_BODY_BYTES,
  type PaymasterPolicyDeps,
} from "../paymasterPolicy";
import {
  getWalletConfig,
  resetMockSession,
  signInWithEmail,
  signInWithPasskey,
} from "../wallet";

function makeRpcRequest(
  body: unknown,
  headers: Record<string, string> = {}
): Request {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  return new Request("http://localhost:3000/api/paymaster", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "203.0.113.10",
      ...headers,
    },
    body: payload,
  });
}

describe("paymaster proxy policy & security boundary (A-01, A-02, A-03, A-16)", () => {
  const originalKey = process.env.PAYMASTER_API_KEY;
  const originalUrl = process.env.PAYMASTER_URL;

  const deps: PaymasterPolicyDeps = {
    factoryAddress: FIXTURE_FACTORY_ADDRESS,
    usdcTokenAddress: FIXTURE_MOCK_USDC_ADDRESS,
    isCircle: async (addr) =>
      addr.toLowerCase() === DEFAULT_VAULT_ADDRESS.toLowerCase(),
    getVaultContribution: async (addr) =>
      addr.toLowerCase() === DEFAULT_VAULT_ADDRESS.toLowerCase()
        ? BigInt("100000000")
        : null,
  };

  beforeEach(() => {
    vi.stubEnv("PAYMASTER_ALLOW_SELF_HOSTED", "1");
    resetPaymasterRateLimiter();
    resetMockSession();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    if (originalKey === undefined) delete process.env.PAYMASTER_API_KEY;
    else process.env.PAYMASTER_API_KEY = originalKey;

    if (originalUrl === undefined) delete process.env.PAYMASTER_URL;
    else process.env.PAYMASTER_URL = originalUrl;
  });

  it("GET /api/paymaster returns plain { sponsored } without env var names (A-16)", async () => {
    delete process.env.PAYMASTER_API_KEY;
    delete process.env.PAYMASTER_URL;

    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ sponsored: false });
    expect(JSON.stringify(json)).not.toContain("PAYMASTER_API_KEY");
  });

  it("Test 1: returns 501 when PAYMASTER_API_KEY is unset and leaks no key or upstream URL", async () => {
    delete process.env.PAYMASTER_API_KEY;
    process.env.PAYMASTER_URL = "https://secret-upstream.paymaster.invalid/rpc";

    const req = makeRpcRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "paymaster_executeTransaction",
      params: {
        calls: [
          {
            contractAddress: FIXTURE_FACTORY_ADDRESS,
            entrypoint: "create_circle",
            calldata: ["5", "100000000", "1"],
          },
        ],
      },
    });

    const res = await handlePaymasterPost(req, deps);
    expect(res.status).toBe(501);
    const text = await res.text();
    expect(text).not.toContain("PAYMASTER_API_KEY");
    expect(text).not.toContain("secret-upstream.paymaster.invalid");
  });

  it("Test 2: rejects request bodies over size limit with 413 before parsing", async () => {
    const oversized = "x".repeat(PAYMASTER_MAX_BODY_BYTES + 100);
    const req = makeRpcRequest(oversized);

    const res = await handlePaymasterPost(req, deps);
    expect(res.status).toBe(413);
  });

  it("Test 3: rejects JSON-RPC methods outside the allowlist with 400", async () => {
    const req = makeRpcRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "starknet_addInvokeTransaction",
      params: { calls: [] },
    });

    const res = await handlePaymasterPost(req, deps);
    expect(res.status).toBe(400);
  });

  it("Test 4: rejects non-allowlisted contracts, unverified vaults, transfer/transfer_from, bad approve, and oversized multicalls with zero upstream fetch calls", async () => {
    process.env.PAYMASTER_API_KEY = "test-secret-key-xyz";
    process.env.PAYMASTER_URL = "https://paymaster.example.invalid/rpc";
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const invalidCases = [
      // Unknown contract
      [
        {
          contractAddress: "0x0999999",
          entrypoint: "contribute",
          calldata: ["1"],
        },
      ],
      // Unverified vault (is_circle === false)
      [
        {
          contractAddress: "0x04f1000000000000000000000000000000000000000000000000000000009999",
          entrypoint: "request_join",
          calldata: [],
        },
      ],
      // ERC-20 transfer
      [
        {
          contractAddress: FIXTURE_MOCK_USDC_ADDRESS,
          entrypoint: "transfer",
          calldata: ["0x01", "100000000", "0"],
        },
      ],
      // ERC-20 transfer_from
      [
        {
          contractAddress: FIXTURE_MOCK_USDC_ADDRESS,
          entrypoint: "transfer_from",
          calldata: ["0x01", "0x02", "100000000", "0"],
        },
      ],
      // Approve with wrong amount (!= 100000000)
      [
        {
          contractAddress: FIXTURE_MOCK_USDC_ADDRESS,
          entrypoint: "approve",
          calldata: [DEFAULT_VAULT_ADDRESS, "200000000", "0"],
        },
        {
          contractAddress: DEFAULT_VAULT_ADDRESS,
          entrypoint: "contribute",
          calldata: ["1"],
        },
      ],
      // Approve with wrong spender (!= vault)
      [
        {
          contractAddress: FIXTURE_MOCK_USDC_ADDRESS,
          entrypoint: "approve",
          calldata: ["0x0bad", "100000000", "0"],
        },
        {
          contractAddress: DEFAULT_VAULT_ADDRESS,
          entrypoint: "contribute",
          calldata: ["1"],
        },
      ],
      // Oversized multicall (> 2 calls)
      [
        {
          contractAddress: FIXTURE_MOCK_USDC_ADDRESS,
          entrypoint: "approve",
          calldata: [DEFAULT_VAULT_ADDRESS, "100000000", "0"],
        },
        {
          contractAddress: DEFAULT_VAULT_ADDRESS,
          entrypoint: "contribute",
          calldata: ["1"],
        },
        {
          // F2: the final payer's bundle may release the SAME round only.
          contractAddress: DEFAULT_VAULT_ADDRESS,
          entrypoint: "release_payout",
          calldata: ["2"],
        },
      ],
      [
        {
          contractAddress: FIXTURE_MOCK_USDC_ADDRESS,
          entrypoint: "approve",
          calldata: [DEFAULT_VAULT_ADDRESS, "100000000", "0"],
        },
        {
          contractAddress: DEFAULT_VAULT_ADDRESS,
          entrypoint: "contribute",
          calldata: ["1"],
        },
        {
          contractAddress: DEFAULT_VAULT_ADDRESS,
          entrypoint: "release_payout",
          calldata: ["1"],
        },
        {
          contractAddress: DEFAULT_VAULT_ADDRESS,
          entrypoint: "release_payout",
          calldata: ["1"],
        },
      ],
    ];

    for (const calls of invalidCases) {
      const req = makeRpcRequest({
        jsonrpc: "2.0",
        id: 1,
        method: "paymaster_executeTransaction",
        params: { calls },
      });
      const res = await handlePaymasterPost(req, deps);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("allows valid [approve(vault, exact), contribute(r)] on a verified circle", async () => {
    process.env.PAYMASTER_API_KEY = "test-secret-key-xyz";
    process.env.PAYMASTER_URL = "https://paymaster.example.invalid/rpc";

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: true } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );

    const req = makeRpcRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "paymaster_executeTransaction",
      params: {
        calls: [
          {
            contractAddress: FIXTURE_MOCK_USDC_ADDRESS,
            entrypoint: "approve",
            calldata: [DEFAULT_VAULT_ADDRESS, "100000000", "0"],
          },
          {
            contractAddress: DEFAULT_VAULT_ADDRESS,
            entrypoint: "contribute",
            calldata: ["2"],
          },
        ],
      },
    });

    const res = await handlePaymasterPost(req, deps);
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("allows the final payer's [approve, contribute(r), release_payout(r)] bundle, also with hex selectors", async () => {
    process.env.PAYMASTER_API_KEY = "test-secret-key-xyz";
    process.env.PAYMASTER_URL = "https://paymaster.example.invalid/rpc";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: true } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );
    const bundle = (useSelectors: boolean) => [
      {
        contractAddress: FIXTURE_MOCK_USDC_ADDRESS,
        entrypoint: useSelectors ? hash.getSelectorFromName("approve") : "approve",
        calldata: [DEFAULT_VAULT_ADDRESS, "100000000", "0"],
      },
      {
        contractAddress: DEFAULT_VAULT_ADDRESS,
        entrypoint: useSelectors ? hash.getSelectorFromName("contribute") : "contribute",
        calldata: ["3"],
      },
      {
        contractAddress: DEFAULT_VAULT_ADDRESS,
        entrypoint: useSelectors ? hash.getSelectorFromName("release_payout") : "release_payout",
        calldata: ["0x3"],
      },
    ];
    for (const useSelectors of [false, true]) {
      const res = await handlePaymasterPost(
        makeRpcRequest({
          jsonrpc: "2.0",
          id: 1,
          method: "paymaster_executeTransaction",
          params: { calls: bundle(useSelectors) },
        }),
        deps
      );
      expect(res.status).toBe(200);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("Test 5: enforces per-IP rate limit and returns 429", async () => {
    const tightLimiter = new InMemoryRateLimiter(2, 60_000);
    const makeValid = () =>
      makeRpcRequest({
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
      });

    delete process.env.PAYMASTER_API_KEY;
    expect((await handlePaymasterPost(makeValid(), deps, tightLimiter)).status).toBe(501);
    expect((await handlePaymasterPost(makeValid(), deps, tightLimiter)).status).toBe(501);
    expect((await handlePaymasterPost(makeValid(), deps, tightLimiter)).status).toBe(429);
  });

  it("Test 6: redacts PAYMASTER_API_KEY and PAYMASTER_URL from upstream errors and console logs", async () => {
    const secretKey = "pm_live_super_secret_987654321";
    const secretUrl = "https://private-paymaster.example.invalid/v1";
    process.env.PAYMASTER_API_KEY = secretKey;
    process.env.PAYMASTER_URL = secretUrl;

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        `Upstream auth failed for key=${secretKey} at ${secretUrl}`,
        { status: 500 }
      )
    );
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const req = makeRpcRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "paymaster_executeTransaction",
      params: {
        calls: [
          {
            contractAddress: FIXTURE_FACTORY_ADDRESS,
            entrypoint: "create_circle",
            calldata: ["5", "100000000", "1"],
          },
        ],
      },
    });

    const res = await handlePaymasterPost(req, deps);
    expect(res.status).toBe(502);
    const bodyText = await res.text();
    expect(bodyText).not.toContain(secretKey);
    expect(bodyText).not.toContain(secretUrl);

    expect(errorSpy).toHaveBeenCalled();
    const logged = errorSpy.mock.calls.flat().join(" ");
    expect(logged).not.toContain(secretKey);
    expect(logged).not.toContain(secretUrl);
  });

  it("Test 9 & 10 (A-01): refuses mock wallet in production without opt-in and returns authMethod='mock' on mock sign-in", async () => {
    expect(() =>
      getWalletConfig({
        NODE_ENV: "production",
        NEXT_PUBLIC_WALLET_MODE: "mock",
        NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
      })
    ).toThrow(/mock wallet mode is disabled in production/i);

    const allowedStaging = getWalletConfig({
      NODE_ENV: "production",
      NEXT_PUBLIC_WALLET_MODE: "mock",
      NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
      ALLOW_MOCK_IN_PRODUCTION: "1",
    });
    expect(allowedStaging.isMockMode).toBe(true);
    expect(allowedStaging.mode).toBe("mock");

    const emailSession = await signInWithEmail("test@example.com");
    expect(emailSession.authMethod).toBe("mock");
    expect(emailSession.simulated).toBe(true);

    const passkeySession = await signInWithPasskey("Amina");
    expect(passkeySession.authMethod).toBe("mock");
    expect(passkeySession.simulated).toBe(true);
  });

  it("A-02: never uses Starknet mainnet or mainnet USDC address as default", () => {
    expect(MOCK_USDC_ADDRESS.toLowerCase()).not.toBe(
      FORBIDDEN_MAINNET_USDC_ADDRESS.toLowerCase()
    );
    expect(() =>
      resolveSupportedNetwork({ NEXT_PUBLIC_STARKNET_NETWORK: "mainnet" })
    ).toThrow(/mainnet/i);
    expect(() =>
      resolveTestnetUsdcAddress({
        NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
        NEXT_PUBLIC_USDC_TOKEN_ADDRESS: FORBIDDEN_MAINNET_USDC_ADDRESS,
      })
    ).toThrow(/mainnet usdc/i);
    expect(resolveTestnetUsdcAddress({ NEXT_PUBLIC_STARKNET_NETWORK: "devnet" })).toBe(
      FIXTURE_MOCK_USDC_ADDRESS
    );
  });
});
