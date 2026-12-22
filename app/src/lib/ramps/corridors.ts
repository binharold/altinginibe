// Data-driven country/corridor availability for licensed ramp providers (docs/RAMPS.md).
//
// SECURITY BOUNDARY: Country checks here are UI availability guidance ONLY so the app can show
// honest "not available here yet" text instead of a broken button. Client-supplied country values
// are NEVER trusted for security or compliance, and are NEVER sent to any partner URL or backend.
// Geo-blocking (IN, GH, ZA by default) is enforced independently by the server/edge country gate
// (src/lib/countryBlock.ts) and by each licensed partner's own KYC and compliance controls.
import type { SupportedNetwork } from "../contract/network";

export type RampDirection = "buy" | "sell";

/**
 * Starknet networks a ramp adapter may declare. Mainnet is disabled in the MVP app config
 * (src/lib/contract/network.ts), but adapters still model it explicitly so a mainnet-only
 * real-money partner refuses testnet ("devnet" | "sepolia") fail-closed.
 */
export type RampNetwork = SupportedNetwork | "mainnet";

/**
 * Target corridor countries from the StarkWare RFP and docs/RAMPS.md (ISO 3166-1 alpha-2):
 * UK (GB) <-> Pakistan (PK) and Gulf (AE, SA, QA, KW, BH, OM) <-> Philippines (PH).
 */
export const TARGET_CORRIDOR_COUNTRIES = [
  "GB",
  "PK",
  "AE",
  "SA",
  "QA",
  "KW",
  "BH",
  "OM",
  "PH",
] as const;

export type TargetCorridorCountry = (typeof TARGET_CORRIDOR_COUNTRIES)[number];

/**
 * Product-blocked defaults (AGENTS.md red line 7). Kept here purely as a UI belt-and-suspenders
 * guard so no ramp adapter ever reports a default-blocked country as available; real enforcement
 * stays in the server/edge country gate and partner KYC.
 */
const DEFAULT_PRODUCT_BLOCKED = new Set(["IN", "GH", "ZA"]);

const ISO_ALPHA2_RE = /^[A-Z]{2}$/;

/**
 * Per-country availability map for a ramp provider:
 * - `"all"`: no per-country restriction (used by the testnet demo).
 * - `Record<ISO2, readonly RampDirection[]>`: explicit allow-list mapping uppercase ISO 3166-1
 *   alpha-2 country codes to the verified directions supported for native Starknet USDC there.
 *   Any country not in the map is treated as unsupported (fail closed).
 */
export type RampCountryCoverage = "all" | Readonly<Record<string, readonly RampDirection[]>>;

export type RampUnavailableReason =
  | "sellNotOnTestnet"
  | "directionNotSupported"
  | "networkNotSupported"
  | "notConfigured"
  | "notAvailableInCountry";

export interface RampAvailabilitySubject {
  directions: readonly RampDirection[];
  supportedNetworks: readonly RampNetwork[];
  countryCoverage: RampCountryCoverage;
  isConfigured: boolean;
}

export interface RampAvailabilityQuery {
  direction: RampDirection;
  network?: RampNetwork | null;
  /** Optional display-only ISO 3166-1 alpha-2 country code. Never sent anywhere or trusted for security. */
  country?: string | null;
}

export type RampAvailabilityResult =
  | { available: true }
  | { available: false; reasonKey: RampUnavailableReason };

/** Normalizes an ISO 3166-1 alpha-2 code (e.g. "gb" -> "GB"); anything else returns null. */
export function normalizeIsoCountry(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toUpperCase();
  return ISO_ALPHA2_RE.test(code) ? code : null;
}

/**
 * Checks whether a provider can handle a given direction on the active network and (optionally)
 * for a given country. Fails closed on missing configuration, mismatched network, unsupported
 * direction, invalid country input, default-blocked country, or an unlisted country.
 */
export function checkRampAvailability(
  provider: RampAvailabilitySubject,
  query: RampAvailabilityQuery
): RampAvailabilityResult {
  if (!provider.isConfigured) {
    return { available: false, reasonKey: "notConfigured" };
  }
  if (!query.network || !provider.supportedNetworks.includes(query.network)) {
    return { available: false, reasonKey: "networkNotSupported" };
  }
  if (!provider.directions.includes(query.direction)) {
    return { available: false, reasonKey: "directionNotSupported" };
  }
  if (query.country !== undefined && query.country !== null && query.country !== "") {
    const code = normalizeIsoCountry(query.country);
    if (!code || DEFAULT_PRODUCT_BLOCKED.has(code)) {
      return { available: false, reasonKey: "notAvailableInCountry" };
    }
    if (provider.countryCoverage !== "all") {
      if (!Object.prototype.hasOwnProperty.call(provider.countryCoverage, code)) {
        return { available: false, reasonKey: "notAvailableInCountry" };
      }
      const allowed = provider.countryCoverage[code];
      if (!allowed || !allowed.includes(query.direction)) {
        return { available: false, reasonKey: "notAvailableInCountry" };
      }
    }
  }
  return { available: true };
}

/**
 * Lists the ISO 3166-1 alpha-2 country codes for which a provider declares support for a given
 * direction (excluding default product-blocked countries), or `"all"` when unrestricted.
 */
export function supportedCountriesForDirection(
  provider: Pick<RampAvailabilitySubject, "directions" | "countryCoverage">,
  direction: RampDirection
): "all" | readonly string[] {
  if (!provider.directions.includes(direction)) return [];
  if (provider.countryCoverage === "all") return "all";
  return Object.entries(provider.countryCoverage)
    .filter(
      ([code, dirs]) =>
        ISO_ALPHA2_RE.test(code) &&
        !DEFAULT_PRODUCT_BLOCKED.has(code) &&
        dirs.includes(direction)
    )
    .map(([code]) => code)
    .sort();
}
