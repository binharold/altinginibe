/**
 * Licensed ramp rail: off by default, the testnet demo never moves money anywhere but the member's
 * own wallet, and a partner link is https on an allow-listed host with no credentials.
 */
import { describe, expect, it } from "vitest";
import {
  hostedRampUrl,
  MOCK_RAMP_PROVIDER,
  normalizeAmountUsd,
  selectRampProvider,
} from "../ramps";

const WALLET = "0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcde";

describe("ramp provider selection", () => {
  it("is off unless a known provider is configured", () => {
    expect(selectRampProvider(undefined)).toBeNull();
    expect(selectRampProvider("")).toBeNull();
    expect(selectRampProvider("  ")).toBeNull();
    expect(selectRampProvider("moonpay")).toBeNull();
    expect(selectRampProvider("__proto__")).toBeNull();
    expect(selectRampProvider("constructor")).toBeNull();
    expect(selectRampProvider(" MOCK ")).toBe(MOCK_RAMP_PROVIDER);
  });

  it("the testnet demo adds test money to the member's own wallet and never offers a cash-out", () => {
    expect(MOCK_RAMP_PROVIDER.handoff({ direction: "buy", walletAddress: WALLET })).toEqual({ kind: "testFaucet" });
    expect(MOCK_RAMP_PROVIDER.handoff({ direction: "sell", walletAddress: WALLET })).toEqual({
      kind: "unavailable",
      reasonKey: "sellNotOnTestnet",
    });
  });
});

describe("partner links", () => {
  it("builds an https link on an allow-listed host with the member's own address", () => {
    const url = hostedRampUrl(
      "https://partner.example/buy",
      { address: WALLET, asset: "USDC", network: "STARKNET", amount: undefined, empty: "" },
      ["partner.example"]
    );
    expect(url).toBe(`https://partner.example/buy?address=${WALLET}&asset=USDC&network=STARKNET`);
  });

  it("refuses http, credentials in the URL and hosts that are not allow-listed", () => {
    expect(() => hostedRampUrl("http://partner.example/", {}, ["partner.example"])).toThrow();
    expect(() => hostedRampUrl("https://user:pass@partner.example/", {}, ["partner.example"])).toThrow();
    expect(() => hostedRampUrl("https://partner.example.evil/", {}, ["partner.example"])).toThrow();
    expect(() => hostedRampUrl("javascript:alert(1)", {}, ["partner.example"])).toThrow();
  });

  it("keeps a suggested amount only when it is a plain dollar amount", () => {
    expect(normalizeAmountUsd("25")).toBe("25");
    expect(normalizeAmountUsd("25.50")).toBe("25.50");
    expect(normalizeAmountUsd("0")).toBeUndefined();
    expect(normalizeAmountUsd("1e3")).toBeUndefined();
    expect(normalizeAmountUsd("25.505")).toBeUndefined();
    expect(normalizeAmountUsd("2000000")).toBeUndefined();
    expect(normalizeAmountUsd(undefined)).toBeUndefined();
  });
});
