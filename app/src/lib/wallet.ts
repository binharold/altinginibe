import type { Address } from "./types";

export type AuthMethod = "email" | "passkey" | "mock";

export interface WalletSession {
  address: Address;
  displayName: string;
  email?: string;
  authMethod: AuthMethod;
  gaslessEnabled: boolean;
}

export interface WalletConfig {
  network: string;
  rpcUrl: string | null;
  starkzapAppId: string | null;
  paymasterApiKey: string | null;
  paymasterUrl: string | null;
  usingMockFallback: boolean;
}

export const MOCK_USER_ADDRESS: Address =
  "0x02a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c02";

const DEFAULT_MOCK_SESSION: WalletSession = {
  address: MOCK_USER_ADDRESS,
  displayName: "You (Amina)",
  email: "amina@example.com",
  authMethod: "mock",
  gaslessEnabled: true,
};

let activeSession: WalletSession = { ...DEFAULT_MOCK_SESSION };

/**
 * Reads public client-side Starkzap / paymaster configuration from NEXT_PUBLIC_* env vars only.
 * Never read or expose private keys here.
 */
export function getWalletConfig(): WalletConfig {
  const starkzapAppId = process.env.NEXT_PUBLIC_STARKZAP_APP_ID?.trim() || null;
  const paymasterApiKey =
    process.env.NEXT_PUBLIC_PAYMASTER_API_KEY?.trim() || null;
  const paymasterUrl = process.env.NEXT_PUBLIC_PAYMASTER_URL?.trim() || null;
  const rpcUrl = process.env.NEXT_PUBLIC_STARKNET_RPC_URL?.trim() || null;
  const network = process.env.NEXT_PUBLIC_STARKNET_NETWORK?.trim() || "sepolia";

  return {
    network,
    rpcUrl,
    starkzapAppId,
    paymasterApiKey,
    paymasterUrl,
    usingMockFallback: !starkzapAppId || !paymasterApiKey,
  };
}

export function getCurrentUser(): WalletSession {
  return activeSession;
}

/**
 * TODO(Starkzap): Replace mock email sign-in with Starkzap SDK email onboarding
 * and AVNU/Cartridge paymaster session sponsorship when API keys are configured.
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
    authMethod: "email",
    gaslessEnabled: true,
  };

  return activeSession;
}

/**
 * TODO(Starkzap): Replace mock passkey sign-in with Starkzap SDK WebAuthn passkey
 * smart account creation and AVNU/Cartridge paymaster gasless execution.
 */
export async function signInWithPasskey(
  displayName?: string
): Promise<WalletSession> {
  activeSession = {
    address: MOCK_USER_ADDRESS,
    displayName: displayName?.trim() || DEFAULT_MOCK_SESSION.displayName,
    authMethod: "passkey",
    gaslessEnabled: true,
  };

  return activeSession;
}
