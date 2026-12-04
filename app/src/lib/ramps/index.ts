// Licensed on/off-ramp rail (RFP: "licensed ramp partners"; docs/RAMPS.md). Provider-agnostic:
// the app only hands the user over to a licensed partner's hosted page. It never touches
// fiat, card or bank details, never holds funds, never needs an API secret, and never signs
// for the user. Off by default; NEXT_PUBLIC_RAMP_PROVIDER picks a provider at build time.
import type { Address } from "../types";

export type RampDirection = "buy" | "sell";

export interface RampRequest {
  direction: RampDirection;
  /** The member's own Starknet account: the partner pays in to it, or the member pays out from it. */
  walletAddress: Address;
  /** Optional suggested amount in US dollars (digits with up to 2 decimals). */
  amountUsd?: string;
}

/**
 * What the app does after the member taps "Add money" or "Cash out":
 * - `url`: open the partner's hosted page in a new tab (https only, allow-listed host);
 * - `testFaucet`: testnet only, mint test USDC to the member's own wallet;
 * - `unavailable`: show why (an i18n key in the `ramps` namespace).
 */
export type RampHandoff =
  | { kind: "url"; url: string }
  | { kind: "testFaucet" }
  | { kind: "unavailable"; reasonKey: "sellNotOnTestnet" | "directionNotSupported" };

export interface RampProvider {
  id: string;
  /** Shown to the member: the licensed partner's own name. */
  displayName: string;
  directions: readonly RampDirection[];
  handoff(request: RampRequest): RampHandoff;
}

/** Testnet demo partner: "Add money" mints test USDC; "Cash out" explains that it needs a partner. */
export const MOCK_RAMP_PROVIDER: RampProvider = {
  id: "mock",
  displayName: "Test money (demo)",
  directions: ["buy", "sell"],
  handoff(request) {
    return request.direction === "buy" ? { kind: "testFaucet" } : { kind: "unavailable", reasonKey: "sellNotOnTestnet" };
  },
};

/** Providers this build can use. A licensed partner adds an adapter here (docs/RAMPS.md, section 5). */
const PROVIDERS: Readonly<Record<string, RampProvider>> = { mock: MOCK_RAMP_PROVIDER };

/**
 * Public `NEXT_PUBLIC_RAMP_PROVIDER`: empty (default) shows no ramp buttons; `mock` shows the
 * testnet demo. Anything unknown is treated as off, so a typo never shows a broken button.
 */
export function selectRampProvider(value: string | undefined): RampProvider | null {
  const id = value?.trim().toLowerCase() ?? "";
  if (!id) return null;
  return Object.prototype.hasOwnProperty.call(PROVIDERS, id) ? PROVIDERS[id] : null;
}

/** Literal env access so Next.js inlines the build-time value in the client bundle. */
export function configuredRampProvider(): RampProvider | null {
  return selectRampProvider(process.env.NEXT_PUBLIC_RAMP_PROVIDER);
}

/**
 * The link to a partner's hosted page. Only https URLs on the partner's allow-listed hosts; the
 * parameters carry the member's own address and the asset, never a secret. An adapter calls this
 * with its documented parameter names.
 */
export function hostedRampUrl(
  base: string,
  params: Readonly<Record<string, string | undefined>>,
  allowedHosts: readonly string[]
): string {
  const url = new URL(base);
  if (url.protocol !== "https:") throw new Error("A ramp partner page must use https");
  if (url.username || url.password) throw new Error("A ramp partner URL must not carry credentials");
  if (url.port) throw new Error("A ramp partner URL must use the default https port");
  if (!allowedHosts.map((h) => h.toLowerCase()).includes(url.hostname.toLowerCase())) {
    throw new Error(`Ramp host ${url.hostname} is not allow-listed`);
  }
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") url.searchParams.set(key, value);
  }
  return url.toString();
}

/** Digits with up to two decimals, at most 1,000,000 dollars; anything else is dropped. */
export function normalizeAmountUsd(value: string | undefined): string | undefined {
  const trimmed = value?.trim() ?? "";
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(trimmed)) return undefined;
  const n = Number(trimmed);
  return n > 0 && n <= 1_000_000 ? trimmed : undefined;
}
