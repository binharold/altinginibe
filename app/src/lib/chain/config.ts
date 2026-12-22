import {
  isForbiddenMainnetToken,
  resolveSupportedNetwork,
  type SupportedNetwork,
} from "../contract/network";
import type { Address } from "../types";

/**
 * Public on-chain configuration shared by the browser, the server routes and the
 * devnet integration tests. Every value comes from a NEXT_PUBLIC_* variable, so
 * nothing here may ever be a secret.
 */
export interface ChainConfig {
  network: SupportedNetwork;
  rpcUrl: string;
  factoryAddress: Address;
  tokenAddress: Address;
  /** Pinned CircleVault class hash; invites to any other class are refused. */
  vaultClassHash: string;
  /**
   * Optional block of the factory deployment. No vault of this factory can be older,
   * so event scans without a recorded creation block start here instead of block 0.
   */
  deployBlock?: number;
  /**
   * Optional date-locked savings mode: a second CircleFactory deployment whose vaults are the
   * pinned SavingsVault class (docs/CONTRACT_INTERFACE.md). Both are set or neither; without them
   * savings circles are not offered in chain mode.
   */
  savingsFactoryAddress?: Address;
  savingsVaultClassHash?: string;
  /** Optional block of the savings factory deployment (event-scan lower bound). */
  savingsDeployBlock?: number;
  /**
   * NEXT_PUBLIC_INVITE_TICKETS=1 (off by default): the pinned rotating class is CircleVaultV2,
   * so members join with an invite ticket the organizer signed (docs/CONTRACT_INTERFACE.md,
   * "Proposed V2"). The factory and class variables then name the V2 deployment.
   */
  inviteTickets?: boolean;
}

const HEX = /^0x[0-9a-fA-F]{1,64}$/;

/**
 * Known public testnet deployments (docs/DEPLOY.md). When the configured network and
 * factory match one of these and NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK is unset, the
 * factory deploy block is used as the event-scan lower bound (R5-C-01). Every vault
 * of a factory is created after the factory itself, so this bound is never later
 * than a vault's creation block.
 */
export const KNOWN_FACTORY_DEPLOYMENTS: ReadonlyArray<{
  network: SupportedNetwork;
  factoryAddress: Address;
  deployBlock: number;
}> = [
  {
    network: "sepolia",
    factoryAddress: "0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83",
    deployBlock: 18866511,
  },
  {
    // Savings factory (second CircleFactory deployment for SavingsVault), 2026-12-01.
    network: "sepolia",
    factoryAddress: "0x018cc8f19f95f33706721087951827e68e00d1fb872e7b6c2e4c37340c0c89fd",
    deployBlock: 18970285,
  },
];

/** Deploy block of a known deployment for this network + factory, if any. */
export function knownFactoryDeployBlock(
  network: SupportedNetwork,
  factoryAddress: Address
): number | undefined {
  return KNOWN_FACTORY_DEPLOYMENTS.find(
    (d) => d.network === network && sameFelt(d.factoryAddress, factoryAddress)
  )?.deployBlock;
}

export function normalizeFelt(value: string | bigint | number): string {
  const big = typeof value === "string" ? BigInt(value.trim()) : BigInt(value);
  return `0x${big.toString(16)}`;
}

export function sameFelt(
  a?: string | bigint | null,
  b?: string | bigint | null
): boolean {
  if (a === undefined || a === null || b === undefined || b === null) {
    return false;
  }
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return false;
  }
}

function defaultRpcUrl(network: SupportedNetwork): string | null {
  // Devnet has a well-known local default; Sepolia needs an explicit public RPC URL.
  return network === "devnet" ? "http://127.0.0.1:5050/rpc" : null;
}

/**
 * Reads and validates the on-chain configuration. Returns `null` when any required
 * value is missing so callers can degrade to read-only / mock behaviour instead of
 * crashing the build. Throws on present-but-invalid values (fail closed).
 */
export function readChainConfig(
  env: Record<string, string | undefined> = process.env
): ChainConfig | null {
  const network = resolveSupportedNetwork(env);
  const rpcUrl =
    env.NEXT_PUBLIC_STARKNET_RPC_URL?.trim() || defaultRpcUrl(network);
  const factoryAddress = env.NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS?.trim();
  const tokenAddress = env.NEXT_PUBLIC_USDC_TOKEN_ADDRESS?.trim();
  const vaultClassHash = env.NEXT_PUBLIC_VAULT_CLASS_HASH?.trim();
  const deployBlockRaw = env.NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK?.trim();

  if (!rpcUrl || !factoryAddress || !tokenAddress || !vaultClassHash) {
    return null;
  }
  for (const [label, value] of [
    ["NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS", factoryAddress],
    ["NEXT_PUBLIC_USDC_TOKEN_ADDRESS", tokenAddress],
    ["NEXT_PUBLIC_VAULT_CLASS_HASH", vaultClassHash],
  ] as const) {
    if (!HEX.test(value)) {
      throw new Error(`${label} must be a 0x-prefixed hex felt.`);
    }
  }
  if (isForbiddenMainnetToken(tokenAddress)) {
    throw new Error("Mainnet USDC is forbidden during the MVP.");
  }
  let parsed: URL;
  try {
    parsed = new URL(rpcUrl);
  } catch {
    throw new Error("NEXT_PUBLIC_STARKNET_RPC_URL must be a valid URL.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("NEXT_PUBLIC_STARKNET_RPC_URL must use http(s).");
  }

  let deployBlock: number | undefined;
  if (deployBlockRaw) {
    if (!/^\d{1,15}$/.test(deployBlockRaw)) {
      throw new Error("NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK must be a non-negative block number.");
    }
    deployBlock = Number(deployBlockRaw);
  }
  if (network !== "devnet") {
    // R5-C-01: default bound for the known Sepolia deployment; devnet is unchanged.
    // R6-01: for a known deployment the bound can only move EARLIER: an explicit
    // value later than the verified deploy block (typo) or 0 (no bound at all)
    // would hide events, so the verified block caps it.
    const known = knownFactoryDeployBlock(network, factoryAddress);
    if (known !== undefined) {
      deployBlock =
        deployBlock !== undefined && deployBlock > 0 ? Math.min(deployBlock, known) : known;
    }
  }

  const savings = readSavingsConfig(env, network);

  return {
    network,
    rpcUrl,
    factoryAddress: normalizeFelt(factoryAddress),
    tokenAddress: normalizeFelt(tokenAddress),
    vaultClassHash: normalizeFelt(vaultClassHash),
    ...(deployBlock === undefined ? {} : { deployBlock }),
    ...savings,
    ...(env.NEXT_PUBLIC_INVITE_TICKETS?.trim() === "1" ? { inviteTickets: true } : {}),
  };
}

/** The optional savings factory pair (both or neither), validated like the rotating one. */
function readSavingsConfig(
  env: Record<string, string | undefined>,
  network: SupportedNetwork
): Pick<ChainConfig, "savingsFactoryAddress" | "savingsVaultClassHash" | "savingsDeployBlock"> {
  const factory = env.NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS?.trim();
  const classHash = env.NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH?.trim();
  const blockRaw = env.NEXT_PUBLIC_SAVINGS_FACTORY_DEPLOY_BLOCK?.trim();
  if (!factory && !classHash) return {};
  if (!factory || !classHash) {
    throw new Error(
      "NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS and NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH must be set together."
    );
  }
  for (const [label, value] of [
    ["NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS", factory],
    ["NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH", classHash],
  ] as const) {
    if (!HEX.test(value)) throw new Error(`${label} must be a 0x-prefixed hex felt.`);
  }
  let block: number | undefined;
  if (blockRaw) {
    if (!/^\d{1,15}$/.test(blockRaw)) {
      throw new Error("NEXT_PUBLIC_SAVINGS_FACTORY_DEPLOY_BLOCK must be a non-negative block number.");
    }
    block = Number(blockRaw);
  }
  if (network !== "devnet") {
    const known = knownFactoryDeployBlock(network, factory);
    if (known !== undefined) block = block !== undefined && block > 0 ? Math.min(block, known) : known;
  }
  return {
    savingsFactoryAddress: normalizeFelt(factory),
    savingsVaultClassHash: normalizeFelt(classHash),
    ...(block === undefined ? {} : { savingsDeployBlock: block }),
  };
}

/**
 * Next.js inlines NEXT_PUBLIC_* values only for literal `process.env.X` accesses,
 * so client code must build the env record explicitly.
 */
export function publicEnv(): Record<string, string | undefined> {
  return {
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PHASE: process.env.NEXT_PHASE,
    NEXT_PUBLIC_WALLET_MODE: process.env.NEXT_PUBLIC_WALLET_MODE,
    NEXT_PUBLIC_STARKNET_NETWORK: process.env.NEXT_PUBLIC_STARKNET_NETWORK,
    NEXT_PUBLIC_STARKNET_RPC_URL: process.env.NEXT_PUBLIC_STARKNET_RPC_URL,
    NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS:
      process.env.NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS,
    NEXT_PUBLIC_USDC_TOKEN_ADDRESS: process.env.NEXT_PUBLIC_USDC_TOKEN_ADDRESS,
    NEXT_PUBLIC_VAULT_CLASS_HASH: process.env.NEXT_PUBLIC_VAULT_CLASS_HASH,
    NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: process.env.NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK,
    NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS: process.env.NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS,
    NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH: process.env.NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH,
    NEXT_PUBLIC_SAVINGS_FACTORY_DEPLOY_BLOCK: process.env.NEXT_PUBLIC_SAVINGS_FACTORY_DEPLOY_BLOCK,
    // V2 invite tickets (off unless exactly "1"; ChainConfig.inviteTickets).
    NEXT_PUBLIC_INVITE_TICKETS: process.env.NEXT_PUBLIC_INVITE_TICKETS,
    // Baked in at build time by next.config.ts ("1" or ""), so the browser agrees with the server.
    ALLOW_MOCK_IN_PRODUCTION: process.env.ALLOW_MOCK_IN_PRODUCTION,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    // STRK20 private mode (beta): "1" turns it on (lib/strk20/config.ts).
    NEXT_PUBLIC_PRIVATE_MODE: process.env.NEXT_PUBLIC_PRIVATE_MODE,
  };
}
