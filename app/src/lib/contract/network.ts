import type { Address } from "../types";

export type SupportedNetwork = "devnet" | "sepolia";

/**
 * Known Starknet mainnet bridged USDC address.
 * Explicitly forbidden in MVP/testnet builds so real funds can never be targeted by accident.
 */
export const FORBIDDEN_MAINNET_USDC_ADDRESS =
  "0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8";

const FORBIDDEN_MAINNET_TOKENS = new Set([
  FORBIDDEN_MAINNET_USDC_ADDRESS, // Bridged USDC.e
  "0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb", // Native USDC
].map(normalizeHex));

/**
 * Obviously fake fixture addresses used only when no testnet deployment is configured.
 * Never a real mainnet or testnet contract.
 */
export const FIXTURE_MOCK_USDC_ADDRESS: Address =
  "0x000000000000000000000000000000000000000000000000000000000000dead";

export const FIXTURE_FACTORY_ADDRESS: Address =
  "0x000000000000000000000000000000000000000000000000000000000000cafe";

const FORBIDDEN_MAINNET_IDENTIFIERS = new Set([
  "mainnet",
  "sn_main",
  "starknet-mainnet",
  "0x534e5f4d41494e",
]);

function normalizeHex(address: string): string {
  const trimmed = address.trim().toLowerCase();
  if (!trimmed.startsWith("0x")) return trimmed;
  const stripped = trimmed.slice(2).replace(/^0+/, "") || "0";
  return `0x${stripped}`;
}

export function isMainnetIdentifier(networkOrChainId?: string | null): boolean {
  if (!networkOrChainId) return false;
  const trimmed = networkOrChainId.trim().toLowerCase();
  if (FORBIDDEN_MAINNET_IDENTIFIERS.has(trimmed)) return true;
  if (/^0x[0-9a-f]{1,64}$/.test(trimmed)) {
    try {
      return BigInt(trimmed) === BigInt(SN_MAIN_CHAIN_ID);
    } catch {
      return false;
    }
  }
  return false;
}

export function isForbiddenMainnetToken(address?: string | null): boolean {
  if (!address) return false;
  return FORBIDDEN_MAINNET_TOKENS.has(normalizeHex(address));
}

/**
 * Resolves the target Starknet network. Refuses mainnet in MVP/Phase 0.
 */
export function resolveSupportedNetwork(
  env: Record<string, string | undefined> = process.env
): SupportedNetwork {
  const raw = env.NEXT_PUBLIC_STARKNET_NETWORK?.trim() || "sepolia";
  if (isMainnetIdentifier(raw)) {
    throw new Error(
      `Starknet mainnet ("${raw}") is disabled during MVP. Use "devnet" or "sepolia".`
    );
  }
  const lower = raw.toLowerCase();
  if (lower === "devnet" || lower === "sepolia") {
    return lower;
  }
  throw new Error(
    `Unsupported Starknet network "${raw}". Allowed values: "devnet", "sepolia".`
  );
}

/**
 * Resolves the mock/testnet USDC token address from NEXT_PUBLIC_USDC_TOKEN_ADDRESS.
 * Rejects both Starknet mainnet USDC addresses and falls back to an obviously fake fixture
 * address when unset (for UI-only mock mode).
 */
export function resolveTestnetUsdcAddress(
  env: Record<string, string | undefined> = process.env
): Address {
  resolveSupportedNetwork(env);
  const configured = env.NEXT_PUBLIC_USDC_TOKEN_ADDRESS?.trim();
  if (!configured) {
    return FIXTURE_MOCK_USDC_ADDRESS;
  }
  if (isForbiddenMainnetToken(configured)) {
    throw new Error(
      "Mainnet USDC address is forbidden. Configure a devnet or Sepolia MockUSDC address."
    );
  }
  if (!/^0x[0-9a-fA-F]+$/.test(configured)) {
    throw new Error("NEXT_PUBLIC_USDC_TOKEN_ADDRESS must be a valid hex Starknet address.");
  }
  return configured;
}

/**
 * Resolves the CircleFactory contract address from NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS,
 * falling back to an obviously fake fixture address in UI-only mock mode.
 */
export function resolveFactoryAddress(
  env: Record<string, string | undefined> = process.env
): Address {
  resolveSupportedNetwork(env);
  const configured = env.NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS?.trim();
  if (!configured) {
    return FIXTURE_FACTORY_ADDRESS;
  }
  if (!/^0x[0-9a-fA-F]+$/.test(configured)) {
    throw new Error(
      "NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS must be a valid hex Starknet address."
    );
  }
  return configured;
}

/** starknet_chainId values as felts ('SN_MAIN', 'SN_SEPOLIA' short strings). */
export const SN_MAIN_CHAIN_ID = "0x534e5f4d41494e";
export const SN_SEPOLIA_CHAIN_ID = "0x534e5f5345504f4c4941";

function chainIdToBigInt(chainId: string): bigint | null {
  try {
    return BigInt(chainId.trim());
  } catch {
    return null;
  }
}

/**
 * Runtime guard on the chain the RPC actually serves (not only the env flag):
 * - SN_MAIN is always refused (no mainnet during the MVP), even on a "devnet" node
 *   started with --chain-id MAINNET.
 * - "sepolia" requires SN_SEPOLIA exactly.
 * - "devnet" accepts any non-mainnet chain id (devnet defaults to SN_SEPOLIA);
 *   the devnet wallet additionally requires the devnet-only RPC methods.
 * Throws on mismatch so callers fail closed.
 */
export function assertChainIdAllowed(network: SupportedNetwork, chainId: string): void {
  const value = chainIdToBigInt(chainId);
  if (value === null) throw new Error(`RPC returned an unreadable chain id "${chainId}".`);
  if (value === BigInt(SN_MAIN_CHAIN_ID)) {
    throw new Error("The RPC serves Starknet mainnet (SN_MAIN), which is disabled during the MVP.");
  }
  if (network === "sepolia" && value !== BigInt(SN_SEPOLIA_CHAIN_ID)) {
    throw new Error(`Network "sepolia" expects chain id SN_SEPOLIA, the RPC returned ${chainId}.`);
  }
}
