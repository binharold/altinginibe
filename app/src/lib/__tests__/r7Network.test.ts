import { describe, expect, it } from "vitest";
import { isForbiddenMainnetToken, resolveTestnetUsdcAddress } from "../contract/network";

const mainnetTokens = {
  "bridged USDC.e": "0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8",
  "native USDC": "0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb",
};

describe("testnet token configuration", () => {
  it.each(Object.entries(mainnetTokens))("refuses mainnet %s by felt value", (_, address) => {
    const digits = BigInt(address).toString(16);
    for (const variant of [address, `0x${digits}`, `0x000${digits.toUpperCase()}`]) {
      expect(isForbiddenMainnetToken(variant)).toBe(true);
      expect(() => resolveTestnetUsdcAddress({
        NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
        NEXT_PUBLIC_USDC_TOKEN_ADDRESS: variant,
      })).toThrow(/Mainnet USDC address is forbidden/);
    }
  });

  it("accepts the project's deployed Sepolia MockUSDC", () => {
    const address = "0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0";
    expect(isForbiddenMainnetToken(address)).toBe(false);
    expect(resolveTestnetUsdcAddress({
      NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
      NEXT_PUBLIC_USDC_TOKEN_ADDRESS: address,
    })).toBe(address);
  });
});
