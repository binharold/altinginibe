import { afterEach, describe, expect, it } from "vitest";
import { GET, POST } from "../../app/api/paymaster/route";
import { getWalletConfig } from "../wallet";

describe("paymaster security boundary", () => {
  const originalPaymasterKey = process.env.PAYMASTER_API_KEY;
  const originalAppId = process.env.NEXT_PUBLIC_STARKZAP_APP_ID;

  afterEach(() => {
    if (originalPaymasterKey === undefined) {
      delete process.env.PAYMASTER_API_KEY;
    } else {
      process.env.PAYMASTER_API_KEY = originalPaymasterKey;
    }

    if (originalAppId === undefined) {
      delete process.env.NEXT_PUBLIC_STARKZAP_APP_ID;
    } else {
      process.env.NEXT_PUBLIC_STARKZAP_APP_ID = originalAppId;
    }
  });

  it("returns 501 from /api/paymaster when PAYMASTER_API_KEY is unset", async () => {
    delete process.env.PAYMASTER_API_KEY;

    const getRes = await GET();
    expect(getRes.status).toBe(501);

    const postRes = await POST();
    expect(postRes.status).toBe(501);
  });

  it("never exposes PAYMASTER_API_KEY in client wallet config and falls back to mock", () => {
    process.env.PAYMASTER_API_KEY = "super-secret-server-key";
    delete process.env.NEXT_PUBLIC_STARKZAP_APP_ID;

    const config = getWalletConfig();
    expect(config.usingMockFallback).toBe(true);
    expect(config.paymasterProxyPath).toBe("/api/paymaster");
    expect(JSON.stringify(config)).not.toContain("super-secret-server-key");
  });
});
