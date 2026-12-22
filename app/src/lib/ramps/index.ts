// Licensed on/off-ramp rail (RFP: "licensed ramp partners"; docs/RAMPS.md). Provider-agnostic:
// the app only hands the user over to a licensed partner's hosted page. It never touches
// fiat, card or bank details, never holds funds, never needs an API secret, and never signs
// for the user. Off by default; NEXT_PUBLIC_RAMP_PROVIDER picks a provider at build time.
import { BRAND } from "../brand";
import { checkRampAvailability } from "./corridors";
import { createRampNetworkProvider } from "./rampNetwork";
import type { RampProvider } from "./shared";

export {
  checkRampAvailability,
  normalizeIsoCountry,
  supportedCountriesForDirection,
  TARGET_CORRIDOR_COUNTRIES,
  type RampAvailabilityQuery,
  type RampAvailabilityResult,
  type RampAvailabilitySubject,
  type RampCountryCoverage,
  type RampDirection,
  type RampNetwork,
  type RampUnavailableReason,
  type TargetCorridorCountry,
} from "./corridors";
export {
  createRampNetworkProvider,
  RAMP_NETWORK_ALLOWED_HOSTS,
  RAMP_NETWORK_ASSET,
  RAMP_NETWORK_BASE_URL,
  RAMP_NETWORK_COUNTRY_COVERAGE,
  RAMP_NETWORK_HOST,
  type RampNetworkConfig,
} from "./rampNetwork";
export {
  hostedRampUrl,
  isValidStarknetAddress,
  normalizeAmountUsd,
  usdToMinorUnits,
  type RampHandoff,
  type RampProvider,
  type RampRequest,
} from "./shared";

/** Testnet demo partner: "Add money" mints test USDC; "Cash out" explains that it needs a partner. */
export const MOCK_RAMP_PROVIDER: RampProvider = {
  id: "mock",
  displayName: "Test money (demo)",
  directions: ["buy", "sell"],
  supportedNetworks: ["devnet", "sepolia"],
  countryCoverage: "all",
  isConfigured: true,
  handoff(request) {
    // Allow omitted network for mock-only callers, but strictly refuse mainnet.
    const network = request.network ?? "devnet";
    const check = checkRampAvailability(MOCK_RAMP_PROVIDER, {
      direction: request.direction,
      network,
      country: request.country,
    });
    if (!check.available) {
      return { kind: "unavailable", reasonKey: check.reasonKey };
    }
    return request.direction === "buy"
      ? { kind: "testFaucet" }
      : { kind: "unavailable", reasonKey: "sellNotOnTestnet" };
  },
};

export interface RampProviderEnv {
  /** Public client-side Ramp Network `hostApiKey` (never a secret). */
  NEXT_PUBLIC_RAMP_NETWORK_APP_ID?: string;
  /** Public https app URL used for partner branding (`hostLogoUrl`). */
  NEXT_PUBLIC_APP_URL?: string;
  /** Optional brand name override (defaults to BRAND.name ?? "Crewturn"). */
  brandName?: string | null;
}

type ProviderFactory = (env: RampProviderEnv) => RampProvider;

/** Providers this build can use. A licensed partner adds an adapter here (docs/RAMPS.md, section 5). */
const PROVIDER_FACTORIES: Readonly<Record<string, ProviderFactory>> = {
  mock: () => MOCK_RAMP_PROVIDER,
  "ramp-network": (env) =>
    createRampNetworkProvider({
      appId: env.NEXT_PUBLIC_RAMP_NETWORK_APP_ID,
      appUrl: env.NEXT_PUBLIC_APP_URL,
      appName: env.brandName ?? BRAND.name ?? "Crewturn",
    }),
};

/**
 * Public `NEXT_PUBLIC_RAMP_PROVIDER`: empty (default) shows no ramp buttons; `mock` shows the
 * testnet demo; `ramp-network` builds the Ramp Network adapter (mainnet buy-only, requires public
 * `NEXT_PUBLIC_RAMP_NETWORK_APP_ID` and https `NEXT_PUBLIC_APP_URL`). Anything unknown is treated
 * as off, so a typo never shows a broken button.
 */
export function selectRampProvider(
  value: string | undefined,
  env: RampProviderEnv = {}
): RampProvider | null {
  const id = value?.trim().toLowerCase() ?? "";
  if (!id) return null;
  if (!Object.prototype.hasOwnProperty.call(PROVIDER_FACTORIES, id)) return null;
  return PROVIDER_FACTORIES[id](env);
}

/** Literal env accesses so Next.js inlines the build-time values in the client bundle. */
export function configuredRampProvider(): RampProvider | null {
  return selectRampProvider(process.env.NEXT_PUBLIC_RAMP_PROVIDER, {
    NEXT_PUBLIC_RAMP_NETWORK_APP_ID: process.env.NEXT_PUBLIC_RAMP_NETWORK_APP_ID,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  });
}
