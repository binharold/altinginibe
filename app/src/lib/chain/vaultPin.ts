import { FACTORY_ENTRYPOINTS, VAULT_VIEW_ENTRYPOINTS } from "../contract/names";
import type { Address } from "../types";
import { decodeConfig, FeltReader } from "./codec";
import { normalizeFelt, sameFelt, type ChainConfig } from "./config";
import { isContractNotFoundError, type ChainRpc } from "./rpc";

export type VaultCheck =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "INVALID_ADDRESS"
        | "NOT_DEPLOYED"
        | "CLASS_MISMATCH"
        | "NOT_REGISTERED"
        | "FACTORY_MISMATCH"
        | "TOKEN_MISMATCH";
    };

/** Starknet contract addresses are below 2^251 (R12 F-02, ported from PR #14). */
export const STARKNET_CONTRACT_ADDRESS_BOUND = BigInt(1) << BigInt(251);

/** A non-zero 0x-hex contract address below 2^251; anything else would only make the RPC fail. */
export function isHexAddress(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(trimmed)) return false;
  const parsed = BigInt(trimmed);
  return parsed > BigInt(0) && parsed < STARKNET_CONTRACT_ADDRESS_BOUND;
}

async function readBool(rpc: ChainRpc, contractAddress: Address, entrypoint: string, calldata: string[] = []) {
  return new FeltReader(await rpc.callContract({ contractAddress, entrypoint, calldata })).bool(entrypoint);
}

async function readAddress(rpc: ChainRpc, contractAddress: Address, entrypoint: string) {
  return new FeltReader(await rpc.callContract({ contractAddress, entrypoint })).address(entrypoint);
}

export async function isRegisteredCircle(
  rpc: ChainRpc,
  config: ChainConfig,
  vault: Address
): Promise<boolean> {
  if (!isHexAddress(vault)) return false;
  return readBool(rpc, config.factoryAddress, FACTORY_ENTRYPOINTS.isCircle, [normalizeFelt(vault)]);
}

/**
 * Invite acceptance pin check: the deployed class must be the pinned vault class,
 * the configured factory must have registered the vault, and the vault must point
 * back at that factory and at the configured token. Checks run cheapest-first and
 * stop at the first failure.
 */
export async function verifyVaultPin(
  rpc: ChainRpc,
  config: ChainConfig,
  vaultAddress: Address
): Promise<VaultCheck> {
  if (!isHexAddress(vaultAddress)) return { ok: false, reason: "INVALID_ADDRESS" };
  const vault = normalizeFelt(vaultAddress);
  let classHash: string;
  try {
    classHash = await rpc.getClassHashAt(vault);
  } catch (err) {
    if (isContractNotFoundError(err)) return { ok: false, reason: "NOT_DEPLOYED" };
    throw err;
  }
  if (!sameFelt(classHash, config.vaultClassHash)) return { ok: false, reason: "CLASS_MISMATCH" };
  if (!(await isRegisteredCircle(rpc, config, vault))) return { ok: false, reason: "NOT_REGISTERED" };
  const [factory, token] = await Promise.all([
    readAddress(rpc, vault, VAULT_VIEW_ENTRYPOINTS.factory),
    readAddress(rpc, vault, VAULT_VIEW_ENTRYPOINTS.token),
  ]);
  if (!sameFelt(factory, config.factoryAddress)) return { ok: false, reason: "FACTORY_MISMATCH" };
  if (!sameFelt(token, config.tokenAddress)) return { ok: false, reason: "TOKEN_MISMATCH" };
  return { ok: true };
}

export async function readVaultOrganizer(rpc: ChainRpc, vault: Address): Promise<Address> {
  return readAddress(rpc, normalizeFelt(vault), VAULT_VIEW_ENTRYPOINTS.organizer);
}

export async function readVaultContribution(rpc: ChainRpc, vault: Address): Promise<bigint> {
  const felts = await rpc.callContract({
    contractAddress: normalizeFelt(vault),
    entrypoint: VAULT_VIEW_ENTRYPOINTS.config,
  });
  return decodeConfig(felts).contribution;
}
