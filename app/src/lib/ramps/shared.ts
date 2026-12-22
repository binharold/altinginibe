// Shared ramp types and URL/amount helpers (no provider-specific imports, preventing cycles).
import type { Address } from "../types";
import type {
  RampCountryCoverage,
  RampDirection,
  RampNetwork,
  RampUnavailableReason,
} from "./corridors";

export interface RampRequest {
  direction: RampDirection;
  /** The member's own Starknet account: the partner pays in to it, or the member pays out from it. */
  walletAddress: Address;
  /** Active Starknet network; adapters refuse any network they do not support. */
  network?: RampNetwork | null;
  /** Optional display-only ISO 3166-1 alpha-2 country code. Never sent in partner URLs. */
  country?: string | null;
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
  | { kind: "unavailable"; reasonKey: RampUnavailableReason };

export interface RampProvider {
  id: string;
  /** Shown to the member: the licensed partner's own name. */
  displayName: string;
  directions: readonly RampDirection[];
  /** Starknet networks this adapter supports (never send a testnet user to a real-money page). */
  supportedNetworks: readonly RampNetwork[];
  /** Per-country direction availability for honest UI guidance (never trusted for security). */
  countryCoverage: RampCountryCoverage;
  /** False when required public build config (e.g. publishable app ID) is missing or invalid. */
  isConfigured: boolean;
  handoff(request: RampRequest): RampHandoff;
}

const STARKNET_ADDRESS_RE = /^0x[0-9a-fA-F]{1,64}$/;

export function isValidStarknetAddress(value: string | null | undefined): boolean {
  return typeof value === "string" && STARKNET_ADDRESS_RE.test(value.trim());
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

/** Converts a normalized USD string ("25", "25.5", "25.50") to integer cents without float drift. */
export function usdToMinorUnits(normalizedUsd: string): string {
  const [whole, frac = ""] = normalizedUsd.split(".");
  const cents = BigInt(whole) * BigInt(100) + BigInt(frac.padEnd(2, "0"));
  return cents.toString();
}
