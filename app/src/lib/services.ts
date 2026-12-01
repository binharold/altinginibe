import type { CircleService } from "./circleService";
import { publicEnv, readChainConfig } from "./chain/config";
import {
  keyringNamespace,
  LocalStorageInviteKeyring,
  MemoryInviteKeyring,
  readKnownVaultsForConfig,
} from "./chain/keyring";
import { createGuardedChainRpc } from "./chain/rpc";
import { StarknetCircleService } from "./chain/starknetCircleService";
import { HttpMetadataClient } from "./metadata/client";
import { circleService as mockCircleService, listLocalMockCircles } from "./mock";
import { getWalletConfig } from "./wallet";
import { ensureSessionCovers, getActiveSigner } from "./wallets/session";

let chainService: StarknetCircleService | null = null;

/**
 * Single entry point for UI code. Mock stays the default; devnet and starkzap
 * modes read the chain through RPC and write through the connected wallet.
 * Never silently falls back to mock when a chain mode is configured (A-01):
 * a missing chain config throws so the UI can show a configuration error.
 */
export function getCircleService(): CircleService {
  const { mode } = getWalletConfig();
  if (mode === "mock") return mockCircleService;
  return getChainCircleService();
}

export function getChainCircleService(): StarknetCircleService {
  if (chainService) return chainService;
  const config = readChainConfig(publicEnv());
  if (!config) {
    throw new Error(
      "Chain mode needs NEXT_PUBLIC_STARKNET_RPC_URL, NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS, NEXT_PUBLIC_USDC_TOKEN_ADDRESS and NEXT_PUBLIC_VAULT_CLASS_HASH."
    );
  }
  const keyring =
    typeof window === "undefined"
      ? new MemoryInviteKeyring()
      : new LocalStorageInviteKeyring(keyringNamespace(config));
  chainService = new StarknetCircleService({
    config,
    rpc: createGuardedChainRpc(config),
    getSigner: getActiveSigner,
    metadata: new HttpMetadataClient(),
    keyring,
    ensureSessionCovers,
  });
  return chainService;
}

export function isChainMode(): boolean {
  try {
    return getWalletConfig().mode !== "mock";
  } catch {
    return false;
  }
}

/**
 * Lists circles already known to this browser (device-local only, Red Line 4).
 * Never queries any server listing or public directory.
 */
export function listKnownCirclesOnDevice(
  limit = 10
): Array<{ id: string; label?: string }> {
  if (typeof window === "undefined") return [];
  let mode: ReturnType<typeof getWalletConfig>["mode"];
  try {
    mode = getWalletConfig().mode;
  } catch {
    // A-01: never fall back to mock circles when wallet configuration is invalid.
    return [];
  }
  if (mode === "mock") {
    return listLocalMockCircles()
      .slice(0, limit)
      .map((c) => ({ id: c.id, label: c.name }));
  }
  let config;
  try {
    config = readChainConfig(publicEnv());
  } catch {
    return [];
  }
  if (!config) return [];
  return readKnownVaultsForConfig(config, limit).map((vault) => ({ id: vault }));
}
