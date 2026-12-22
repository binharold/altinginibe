// Ramp Network hosted-page adapter (https://docs.rampnetwork.com/web/quick-start-hosted).
//
// Official documentation verified 2026-12-22 (see docs/RAMPS.md section 3.2):
// - Hosted URL redirect: https://app.rampnetwork.com/ (no server-side secret or URL signing).
// - Required parameters: hostApiKey (public client-side identifier), hostAppName, hostLogoUrl.
// - Unified query parameters (https://docs.rampnetwork.com/search-params-migration):
//   enabledFlows=ONRAMP, defaultFlow=ONRAMP, enabledCryptoAssets=STARKNET_USDC,
//   outAsset=STARKNET_USDC, userAddress=<member's Starknet address>, and optional
//   inAsset=USD + inAssetValue=<cents without decimals>.
// - Asset contract verified via https://api.rampnetwork.com/api/host-api/v3/assets:
//   STARKNET_USDC -> 0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb
//   (Circle native USDC on Starknet Mainnet, 6 decimals).
// - Buy (on-ramp) ONLY: https://api.rampnetwork.com/api/host-api/v3/offramp/assets lists zero
//   Starknet assets, and https://support.rampnetwork.com/en/articles/892049-supported-cryptoassets-and-networks
//   marks Starknet USDC Sell as unsupported.
// - Mainnet ONLY: https://api.dev.ramp-network.org/api/host-api/v3/assets lists only Starknet ETH
//   (not USDC), and https://docs.rampnetwork.com/testing-environment does not list Starknet Sepolia.
//   This adapter strictly refuses "devnet" and "sepolia" so a testnet user is NEVER sent to a
//   real-money page.
// - Country coverage in target corridors (https://support.rampnetwork.com/en/articles/892048-where-can-i-use-ramp-network):
//   GB, AE, PH supported (buy-only). PK, SA, QA, BH, OM are not supported by Ramp Network.
//   KW appears on Ramp Network's global list, but is omitted here pending local legal counsel
//   (docs/RAMPS.md section 4.1; docs/LEGAL_QUESTIONS.md).
import { checkRampAvailability, type RampCountryCoverage } from "./corridors";
import {
  hostedRampUrl,
  isValidStarknetAddress,
  normalizeAmountUsd,
  usdToMinorUnits,
  type RampProvider,
} from "./shared";

export const RAMP_NETWORK_HOST = "app.rampnetwork.com";
export const RAMP_NETWORK_ALLOWED_HOSTS = [RAMP_NETWORK_HOST] as const;
export const RAMP_NETWORK_BASE_URL = `https://${RAMP_NETWORK_HOST}/`;
export const RAMP_NETWORK_ASSET = "STARKNET_USDC";

/** Verified target-corridor countries where Ramp Network supports Starknet native USDC (buy only). */
export const RAMP_NETWORK_COUNTRY_COVERAGE: RampCountryCoverage = {
  GB: ["buy"],
  AE: ["buy"],
  PH: ["buy"],
};

const PUBLIC_APP_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

export interface RampNetworkConfig {
  /** Public client-side Ramp Network `hostApiKey` (from NEXT_PUBLIC_RAMP_NETWORK_APP_ID). */
  appId?: string;
  /** Public https app origin (from NEXT_PUBLIC_APP_URL) used to build the required `hostLogoUrl`. */
  appUrl?: string;
  /** Public brand name for the required `hostAppName` parameter (default "Crewturn"). */
  appName?: string;
}

function parsePublicAppId(raw: string | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  return PUBLIC_APP_ID_RE.test(trimmed) ? trimmed : null;
}

function buildHttpsLogoUrl(appUrl: string | undefined): string | null {
  const trimmed = appUrl?.trim() ?? "";
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
      return null;
    }
    return `${parsed.origin}/icons/icon-192.svg`;
  } catch {
    return null;
  }
}

export function createRampNetworkProvider(config: RampNetworkConfig = {}): RampProvider {
  const appId = parsePublicAppId(config.appId);
  const logoUrl = buildHttpsLogoUrl(config.appUrl);
  const appName = config.appName?.trim() || "Crewturn";

  const provider: RampProvider = {
    id: "ramp-network",
    displayName: "Ramp Network",
    directions: ["buy"],
    supportedNetworks: ["mainnet"],
    countryCoverage: RAMP_NETWORK_COUNTRY_COVERAGE,
    isConfigured: Boolean(appId && logoUrl),
    handoff(request) {
      const check = checkRampAvailability(provider, {
        direction: request.direction,
        network: request.network,
        country: request.country,
      });
      if (!check.available) {
        return { kind: "unavailable", reasonKey: check.reasonKey };
      }
      if (!isValidStarknetAddress(request.walletAddress)) {
        throw new Error("Ramp handoff requires a valid 0x-prefixed Starknet wallet address");
      }
      const amount = normalizeAmountUsd(request.amountUsd);
      const cents = amount ? usdToMinorUnits(amount) : undefined;
      // Never pass user country in the redirect URL (privacy & non-trust rule).
      const url = hostedRampUrl(
        RAMP_NETWORK_BASE_URL,
        {
          hostApiKey: appId!,
          hostAppName: appName,
          hostLogoUrl: logoUrl!,
          enabledFlows: "ONRAMP",
          defaultFlow: "ONRAMP",
          enabledCryptoAssets: RAMP_NETWORK_ASSET,
          outAsset: RAMP_NETWORK_ASSET,
          userAddress: request.walletAddress.trim(),
          ...(cents ? { inAsset: "USD", inAssetValue: cents } : {}),
        },
        RAMP_NETWORK_ALLOWED_HOSTS
      );
      return { kind: "url", url };
    },
  };

  return provider;
}
