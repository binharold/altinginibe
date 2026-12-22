/**
 * Licensed ramp rail: off by default, the testnet demo never moves money anywhere but the member's
 * own wallet, a live partner adapter refuses wrong networks / missing config / unsupported
 * directions / unsupported countries, never leaks user country into URLs, and uses https on an
 * exact allow-listed host with no credentials.
 */
import { describe, expect, it } from "vitest";
import { resolveRampRailState } from "../../components/WalletBar";
import {
  checkRampAvailability,
  createRampNetworkProvider,
  hostedRampUrl,
  MOCK_RAMP_PROVIDER,
  normalizeAmountUsd,
  normalizeIsoCountry,
  RAMP_NETWORK_ALLOWED_HOSTS,
  RAMP_NETWORK_ASSET,
  RAMP_NETWORK_HOST,
  selectRampProvider,
  supportedCountriesForDirection,
  usdToMinorUnits,
  type RampProvider,
} from "../ramps";
import { pageScriptPolicy } from "../securityHeaders";

const WALLET = "0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcde";
const PUBLIC_APP_ID = "pk_pub_ramp_123456";
const APP_URL = "https://crewturn.example";

describe("ramp provider selection", () => {
  it("is off unless a known provider is configured", () => {
    expect(selectRampProvider(undefined)).toBeNull();
    expect(selectRampProvider("")).toBeNull();
    expect(selectRampProvider("  ")).toBeNull();
    expect(selectRampProvider("moonpay")).toBeNull();
    expect(selectRampProvider("due")).toBeNull();
    expect(selectRampProvider("banxa")).toBeNull();
    expect(selectRampProvider("__proto__")).toBeNull();
    expect(selectRampProvider("constructor")).toBeNull();
    expect(selectRampProvider(" MOCK ")).toBe(MOCK_RAMP_PROVIDER);
    expect(selectRampProvider("ramp-network")?.id).toBe("ramp-network");
    expect(selectRampProvider(" RAMP-NETWORK ")?.id).toBe("ramp-network");
  });

  it("the testnet demo adds test money to the member's own wallet and refuses cash-out or mainnet", () => {
    expect(MOCK_RAMP_PROVIDER.handoff({ direction: "buy", walletAddress: WALLET, network: "devnet" })).toEqual({
      kind: "testFaucet",
    });
    expect(MOCK_RAMP_PROVIDER.handoff({ direction: "buy", walletAddress: WALLET, network: "sepolia" })).toEqual({
      kind: "testFaucet",
    });
    // Backwards-compatible default when network is omitted on mock.
    expect(MOCK_RAMP_PROVIDER.handoff({ direction: "buy", walletAddress: WALLET })).toEqual({
      kind: "testFaucet",
    });
    expect(MOCK_RAMP_PROVIDER.handoff({ direction: "sell", walletAddress: WALLET, network: "devnet" })).toEqual({
      kind: "unavailable",
      reasonKey: "sellNotOnTestnet",
    });
    expect(MOCK_RAMP_PROVIDER.handoff({ direction: "buy", walletAddress: WALLET, network: "mainnet" })).toEqual({
      kind: "unavailable",
      reasonKey: "networkNotSupported",
    });
  });
});

describe("Ramp Network adapter (mainnet buy-only, public hostApiKey)", () => {
  const configured = selectRampProvider("ramp-network", {
    NEXT_PUBLIC_RAMP_NETWORK_APP_ID: PUBLIC_APP_ID,
    NEXT_PUBLIC_APP_URL: APP_URL,
  })!;

  it("is unavailable when the public app ID or https app URL is missing or invalid", () => {
    const cases = [
      selectRampProvider("ramp-network", {}),
      selectRampProvider("ramp-network", { NEXT_PUBLIC_APP_URL: APP_URL }),
      selectRampProvider("ramp-network", { NEXT_PUBLIC_RAMP_NETWORK_APP_ID: PUBLIC_APP_ID }),
      selectRampProvider("ramp-network", {
        NEXT_PUBLIC_RAMP_NETWORK_APP_ID: "bad key with spaces",
        NEXT_PUBLIC_APP_URL: APP_URL,
      }),
      selectRampProvider("ramp-network", {
        NEXT_PUBLIC_RAMP_NETWORK_APP_ID: PUBLIC_APP_ID,
        NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      }),
      selectRampProvider("ramp-network", {
        NEXT_PUBLIC_RAMP_NETWORK_APP_ID: PUBLIC_APP_ID,
        NEXT_PUBLIC_APP_URL: "https://user:pass@crewturn.example",
      }),
      selectRampProvider("ramp-network", {
        NEXT_PUBLIC_RAMP_NETWORK_APP_ID: PUBLIC_APP_ID,
        NEXT_PUBLIC_APP_URL: "https://crewturn.example:8443",
      }),
    ];
    for (const provider of cases) {
      expect(provider).not.toBeNull();
      expect(provider!.isConfigured).toBe(false);
      expect(
        provider!.handoff({ direction: "buy", walletAddress: WALLET, network: "mainnet", country: "GB" })
      ).toEqual({ kind: "unavailable", reasonKey: "notConfigured" });
    }
  });

  it("strictly refuses devnet, sepolia, and omitted network so testnet users never reach a real-money page", () => {
    expect(configured.isConfigured).toBe(true);
    expect(configured.supportedNetworks).toEqual(["mainnet"]);
    for (const network of ["devnet", "sepolia", undefined, null] as const) {
      expect(
        configured.handoff({ direction: "buy", walletAddress: WALLET, network, country: "GB" })
      ).toEqual({ kind: "unavailable", reasonKey: "networkNotSupported" });
    }
  });

  it("only supports buy (on-ramp) and refuses sell (off-ramp)", () => {
    expect(configured.directions).toEqual(["buy"]);
    expect(
      configured.handoff({ direction: "sell", walletAddress: WALLET, network: "mainnet", country: "GB" })
    ).toEqual({ kind: "unavailable", reasonKey: "directionNotSupported" });
  });

  it("builds a documented https hosted URL on the exact allow-listed host without leaking country", () => {
    expect(RAMP_NETWORK_ALLOWED_HOSTS).toEqual([RAMP_NETWORK_HOST]);
    const handoff = configured.handoff({
      direction: "buy",
      walletAddress: WALLET,
      network: "mainnet",
      country: "GB",
      amountUsd: "25.50",
    });
    expect(handoff.kind).toBe("url");
    if (handoff.kind !== "url") return;

    const parsed = new URL(handoff.url);
    expect(parsed.protocol).toBe("https:");
    expect(parsed.hostname).toBe("app.rampnetwork.com");
    expect(parsed.port).toBe("");
    expect(parsed.username).toBe("");
    expect(parsed.password).toBe("");
    expect(parsed.searchParams.get("hostApiKey")).toBe(PUBLIC_APP_ID);
    expect(parsed.searchParams.get("hostAppName")).toBe("Crewturn");
    expect(parsed.searchParams.get("hostLogoUrl")).toBe("https://crewturn.example/icons/icon-192.svg");
    expect(parsed.searchParams.get("enabledFlows")).toBe("ONRAMP");
    expect(parsed.searchParams.get("defaultFlow")).toBe("ONRAMP");
    expect(parsed.searchParams.get("enabledCryptoAssets")).toBe(RAMP_NETWORK_ASSET);
    expect(parsed.searchParams.get("outAsset")).toBe(RAMP_NETWORK_ASSET);
    expect(parsed.searchParams.get("userAddress")).toBe(WALLET);
    expect(parsed.searchParams.get("inAsset")).toBe("USD");
    expect(parsed.searchParams.get("inAssetValue")).toBe("2550");

    // Never transmit user country to the ramp provider.
    for (const key of parsed.searchParams.keys()) {
      expect(key.toLowerCase()).not.toContain("country");
    }
    expect(handoff.url).not.toContain("GB");
  });

  it("uses the white-label brand name when provided and omits invalid amounts", () => {
    const branded = createRampNetworkProvider({
      appId: PUBLIC_APP_ID,
      appUrl: "https://partner.example/some/path?ignored=1",
      appName: "Oraan Circles",
    });
    const handoff = branded.handoff({
      direction: "buy",
      walletAddress: WALLET,
      network: "mainnet",
      amountUsd: "not-a-number",
    });
    expect(handoff.kind).toBe("url");
    if (handoff.kind !== "url") return;
    const parsed = new URL(handoff.url);
    expect(parsed.searchParams.get("hostAppName")).toBe("Oraan Circles");
    expect(parsed.searchParams.get("hostLogoUrl")).toBe("https://partner.example/icons/icon-192.svg");
    expect(parsed.searchParams.has("inAsset")).toBe(false);
    expect(parsed.searchParams.has("inAssetValue")).toBe(false);
  });

  it("rejects malformed wallet addresses", () => {
    expect(() =>
      configured.handoff({ direction: "buy", walletAddress: "not-a-felt", network: "mainnet" })
    ).toThrow(/Starknet wallet address/);
    expect(() =>
      configured.handoff({ direction: "buy", walletAddress: "", network: "mainnet" })
    ).toThrow(/Starknet wallet address/);
  });

  it("requires no CSP origin exceptions because hosted redirects open in a separate tab", () => {
    const policy = pageScriptPolicy("AAAAAAAAAAAAAAAAAAAAAA==");
    expect(policy).not.toContain(RAMP_NETWORK_HOST);
  });
});

describe("country and corridor awareness", () => {
  const rampNetwork = createRampNetworkProvider({
    appId: PUBLIC_APP_ID,
    appUrl: APP_URL,
  });

  it("normalizes ISO 3166-1 alpha-2 codes strictly", () => {
    expect(normalizeIsoCountry("gb")).toBe("GB");
    expect(normalizeIsoCountry(" ph ")).toBe("PH");
    expect(normalizeIsoCountry("")).toBeNull();
    expect(normalizeIsoCountry("UKK")).toBeNull();
    expect(normalizeIsoCountry("12")).toBeNull();
    expect(normalizeIsoCountry("__proto__")).toBeNull();
    expect(normalizeIsoCountry(null)).toBeNull();
  });

  it("declares Ramp Network corridor availability accurately and fails closed on unsupported countries", () => {
    expect(supportedCountriesForDirection(rampNetwork, "buy")).toEqual(["AE", "GB", "PH"]);
    expect(supportedCountriesForDirection(rampNetwork, "sell")).toEqual([]);
    expect(supportedCountriesForDirection(MOCK_RAMP_PROVIDER, "buy")).toBe("all");

    for (const cc of ["GB", "gb", "AE", "PH"]) {
      expect(
        checkRampAvailability(rampNetwork, { direction: "buy", network: "mainnet", country: cc })
      ).toEqual({ available: true });
    }
    for (const cc of ["PK", "SA", "QA", "KW", "BH", "OM", "ZZ", "US", "IN", "GH", "ZA", "bad", "__proto__"]) {
      expect(
        checkRampAvailability(rampNetwork, { direction: "buy", network: "mainnet", country: cc })
      ).toEqual({ available: false, reasonKey: "notAvailableInCountry" });
    }
  });

  it("never reports default-blocked countries (IN, GH, ZA) as available even if a provider lists them", () => {
    const custom: RampProvider = {
      id: "custom",
      displayName: "Custom Partner",
      directions: ["buy", "sell"],
      supportedNetworks: ["mainnet"],
      countryCoverage: {
        GB: ["buy", "sell"],
        PK: ["buy"],
        IN: ["buy", "sell"],
        GH: ["buy"],
        ZA: ["buy", "sell"],
      },
      isConfigured: true,
      handoff: () => ({ kind: "unavailable", reasonKey: "directionNotSupported" }),
    };
    expect(supportedCountriesForDirection(custom, "buy")).toEqual(["GB", "PK"]);
    expect(supportedCountriesForDirection(custom, "sell")).toEqual(["GB"]);
    for (const blocked of ["IN", "GH", "ZA"]) {
      expect(
        checkRampAvailability(custom, { direction: "buy", network: "mainnet", country: blocked })
      ).toEqual({ available: false, reasonKey: "notAvailableInCountry" });
    }
    // Direction-specific per country: PK supports buy, not sell.
    expect(checkRampAvailability(custom, { direction: "buy", network: "mainnet", country: "PK" })).toEqual({
      available: true,
    });
    expect(checkRampAvailability(custom, { direction: "sell", network: "mainnet", country: "PK" })).toEqual({
      available: false,
      reasonKey: "notAvailableInCountry",
    });
  });

  it("drives WalletBar ramp state honestly without broken buttons", () => {
    // Mock on devnet: matches app/e2e/ramps.spec.ts (no country picker, buy & sell buttons).
    expect(resolveRampRailState(MOCK_RAMP_PROVIDER, "devnet", null)).toEqual({
      status: "ready",
      showCountrySelector: false,
      canBuy: true,
      canSell: true,
      buyOnly: false,
    });

    // Unconfigured Ramp Network: honest notConfigured message, no buttons.
    const unconfigured = createRampNetworkProvider({});
    expect(resolveRampRailState(unconfigured, "mainnet", "GB")).toEqual({
      status: "unavailable",
      unavailableReason: "notConfigured",
      showCountrySelector: false,
      canBuy: false,
      canSell: false,
      buyOnly: false,
    });

    // Configured Ramp Network on Sepolia/devnet: refuses testnet, no buttons.
    expect(resolveRampRailState(rampNetwork, "sepolia", "GB")).toEqual({
      status: "unavailable",
      unavailableReason: "networkNotSupported",
      showCountrySelector: false,
      canBuy: false,
      canSell: false,
      buyOnly: false,
    });

    // Configured Ramp Network on mainnet in Pakistan: honest "not available in this country yet", no buttons.
    expect(resolveRampRailState(rampNetwork, "mainnet", "PK")).toEqual({
      status: "unavailable",
      unavailableReason: "notAvailableInCountry",
      showCountrySelector: true,
      canBuy: false,
      canSell: false,
      buyOnly: true,
    });

    // Configured Ramp Network on mainnet in UK: buy button only + buyOnly flag.
    expect(resolveRampRailState(rampNetwork, "mainnet", "GB")).toEqual({
      status: "ready",
      showCountrySelector: true,
      canBuy: true,
      canSell: false,
      buyOnly: true,
    });
  });
});

describe("partner links and amount helpers", () => {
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

  it("keeps a suggested amount only when it is a plain dollar amount and converts to exact cents", () => {
    expect(normalizeAmountUsd("25")).toBe("25");
    expect(normalizeAmountUsd("25.50")).toBe("25.50");
    expect(normalizeAmountUsd("0")).toBeUndefined();
    expect(normalizeAmountUsd("1e3")).toBeUndefined();
    expect(normalizeAmountUsd("25.505")).toBeUndefined();
    expect(normalizeAmountUsd("2000000")).toBeUndefined();
    expect(normalizeAmountUsd(undefined)).toBeUndefined();

    expect(usdToMinorUnits("25")).toBe("2500");
    expect(usdToMinorUnits("25.5")).toBe("2550");
    expect(usdToMinorUnits("25.50")).toBe("2550");
    expect(usdToMinorUnits("0.05")).toBe("5");
    expect(usdToMinorUnits("19.99")).toBe("1999");
  });
});
