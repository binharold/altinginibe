import { publicEnv } from "./chain/config";
import {
  resolveSupportedNetwork,
  type SupportedNetwork,
} from "./contract/network";
import type { Address } from "./types";

export type AuthMethod = "email" | "passkey" | "mock";
export type WalletMode = "mock" | "devnet" | "starkzap";

export interface WalletSession {
  address: Address;
  displayName: string;
  email?: string;
  authMethod: AuthMethod;
  gaslessEnabled: boolean;
  simulated: boolean;
}

export interface WalletConfig {
  mode: WalletMode;
  isMockMode: boolean;
  network: SupportedNetwork;
  rpcUrl: string | null;
  /** Same-origin server proxy route; PAYMASTER_API_KEY is never exposed to the browser. */
  paymasterProxyPath: string;
}

export const MOCK_USER_ADDRESS: Address =
  "0x02a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c02";

const DEFAULT_MOCK_SESSION: WalletSession = {
  address: MOCK_USER_ADDRESS,
  displayName: "You (Amina)",
  email: "amina@example.com",
  authMethod: "mock",
  gaslessEnabled: true,
  simulated: true,
};

let activeSession: WalletSession = { ...DEFAULT_MOCK_SESSION };

function parseWalletMode(
  env: Record<string, string | undefined>
): WalletMode {
  const raw = env.NEXT_PUBLIC_WALLET_MODE?.trim().toLowerCase();
  if (!raw) {
    // Explicit default in local dev is mock; production check below refuses mock without opt-in.
    return "mock";
  }
  if (raw === "mock" || raw === "devnet" || raw === "starkzap") {
    return raw;
  }
  throw new Error(
    `Invalid NEXT_PUBLIC_WALLET_MODE "${raw}". Expected "mock", "devnet" or "starkzap".`
  );
}

/**
 * Reads public client-side wallet configuration from NEXT_PUBLIC_* env vars only.
 * Secret credentials such as PAYMASTER_API_KEY are read exclusively on the server
 * in /api/paymaster and are never exposed to the browser.
 *
 * Security (A-01):
 * - Never silently falls back to mock in production.
 * - Throws when NODE_ENV === "production" and mode is "mock", unless
 *   ALLOW_MOCK_IN_PRODUCTION=1 is explicitly set at build time on a supported testnet
 *   (devnet/sepolia); next.config.ts passes it to the browser bundle.
 * - Always rejects mainnet during MVP.
 */
export function getWalletConfig(
  env: Record<string, string | undefined> = typeof window === "undefined"
    ? // The mock opt-in is the build-time value on the server too, so server and browser agree.
      { ...process.env, ALLOW_MOCK_IN_PRODUCTION: publicEnv().ALLOW_MOCK_IN_PRODUCTION }
    : publicEnv()
): WalletConfig {
  const network = resolveSupportedNetwork(env);
  const mode = parseWalletMode(env);
  const rpcUrl = env.NEXT_PUBLIC_STARKNET_RPC_URL?.trim() || null;

  const isProduction = env.NODE_ENV === "production";
  const isNextBuildPhase = env.NEXT_PHASE === "phase-production-build";
  const allowMockInProd = env.ALLOW_MOCK_IN_PRODUCTION === "1";

  if (mode === "mock" && isProduction && !allowMockInProd && !isNextBuildPhase) {
    throw new Error(
      'Mock wallet mode is disabled in production. Set NEXT_PUBLIC_WALLET_MODE="starkzap" or explicitly opt in with ALLOW_MOCK_IN_PRODUCTION=1 on devnet/sepolia.'
    );
  }

  // The devnet local test wallet must never be selectable on a public network.
  if (mode === "devnet" && network !== "devnet") {
    throw new Error(
      'NEXT_PUBLIC_WALLET_MODE="devnet" requires NEXT_PUBLIC_STARKNET_NETWORK="devnet".'
    );
  }
  // Starkzap's Cartridge strategy needs no app ID or API key (verified 2026-11-29 in
  // docs.starknet.io/build/starkzap and starkzap@4.0.1 SDKConfig), so none is required.

  return {
    mode,
    isMockMode: mode === "mock",
    network,
    rpcUrl,
    paymasterProxyPath: "/api/paymaster",
  };
}

export function getCurrentUser(): WalletSession {
  return activeSession;
}

export function resetMockSession(): void {
  activeSession = { ...DEFAULT_MOCK_SESSION };
}

/**
 * TODO(Starkzap): Replace mock email sign-in with Starkzap SDK email onboarding
 * and server-proxied AVNU/Cartridge paymaster sponsorship (/api/paymaster).
 * In mock mode, always reports authMethod: "mock" and simulated: true (A-01).
 */
export async function signInWithEmail(
  email: string,
  displayName?: string
): Promise<WalletSession> {
  const cleanEmail = email.trim() || "member@example.com";
  const inferredName =
    displayName?.trim() || cleanEmail.split("@")[0] || "Member";

  activeSession = {
    address: MOCK_USER_ADDRESS,
    displayName: inferredName,
    email: cleanEmail,
    authMethod: "mock",
    gaslessEnabled: true,
    simulated: true,
  };

  return activeSession;
}

/**
 * TODO(Starkzap): Replace mock passkey sign-in with Starkzap SDK WebAuthn passkey
 * smart account creation and server-proxied paymaster gasless execution.
 * In mock mode, always reports authMethod: "mock" and simulated: true (A-01).
 */
export async function signInWithPasskey(
  displayName?: string
): Promise<WalletSession> {
  activeSession = {
    address: MOCK_USER_ADDRESS,
    displayName: displayName?.trim() || DEFAULT_MOCK_SESSION.displayName,
    authMethod: "mock",
    gaslessEnabled: true,
    simulated: true,
  };

  return activeSession;
}
