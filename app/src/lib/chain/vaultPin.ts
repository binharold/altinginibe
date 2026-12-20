import { FACTORY_ENTRYPOINTS, VAULT_VIEW_ENTRYPOINTS } from "../contract/names";
import type { Address } from "../types";
import { decodeConfig, FeltReader } from "./codec";
import { normalizeFelt, sameFelt, type ChainConfig } from "./config";
import { isContractNotFoundError, type ChainRpc } from "./rpc";

/** Which pinned class a verified vault is: the rotating CircleVault or the date-locked SavingsVault. */
export type VaultMode = "rotating" | "savings";

export type VaultCheck =
  | { ok: true; mode: VaultMode }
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

/** True when the configured savings factory registered `vault` (false when savings is not configured). */
export async function isRegisteredSavings(
  rpc: ChainRpc,
  config: ChainConfig,
  vault: Address
): Promise<boolean> {
  if (!config.savingsFactoryAddress || !isHexAddress(vault)) return false;
  return readBool(rpc, config.savingsFactoryAddress, FACTORY_ENTRYPOINTS.isCircle, [normalizeFelt(vault)]);
}

/** Maximum positive entries kept per ChainRpc in vault pin / organizer / contribution caches. */
export const MAX_VAULT_CACHE_ENTRIES = 1_024;

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function weakMapFor<V>(store: WeakMap<ChainRpc, Map<string, V>>, rpc: ChainRpc): Map<string, V> {
  let map = store.get(rpc);
  if (!map) {
    map = new Map();
    store.set(rpc, map);
  }
  return map;
}

const pinCaches = new WeakMap<ChainRpc, Map<string, VaultMode>>();
const pinInFlight = new WeakMap<ChainRpc, Map<string, Promise<VaultCheck>>>();
const organizerCaches = new WeakMap<ChainRpc, Map<string, Address>>();
const organizerInFlight = new WeakMap<ChainRpc, Map<string, Promise<Address>>>();
const contributionCaches = new WeakMap<ChainRpc, Map<string, bigint>>();
const contributionInFlight = new WeakMap<ChainRpc, Map<string, Promise<bigint>>>();

function pinCacheKey(config: ChainConfig, vault: string): string {
  return [
    config.factoryAddress,
    config.vaultClassHash,
    config.savingsFactoryAddress ?? "",
    config.savingsVaultClassHash ?? "",
    config.tokenAddress,
    vault,
  ].join(":");
}

async function runVerifyVaultPin(
  rpc: ChainRpc,
  config: ChainConfig,
  vault: Address
): Promise<VaultCheck> {
  let classHash: string;
  try {
    classHash = await rpc.getClassHashAt(vault);
  } catch (err) {
    if (isContractNotFoundError(err)) return { ok: false, reason: "NOT_DEPLOYED" };
    throw err;
  }
  let mode: VaultMode;
  let expectedFactory: Address;
  if (sameFelt(classHash, config.vaultClassHash)) {
    mode = "rotating";
    expectedFactory = config.factoryAddress;
  } else if (
    config.savingsVaultClassHash &&
    config.savingsFactoryAddress &&
    sameFelt(classHash, config.savingsVaultClassHash)
  ) {
    mode = "savings";
    expectedFactory = config.savingsFactoryAddress;
  } else {
    return { ok: false, reason: "CLASS_MISMATCH" };
  }
  // Batch all three follow-up reads in one round-trip while preserving exact error precedence:
  // is_circle must win before factory()/token(), even if those two reject.
  const [registeredRes, factoryRes, tokenRes] = await Promise.allSettled([
    readBool(rpc, expectedFactory, FACTORY_ENTRYPOINTS.isCircle, [vault]),
    readAddress(rpc, vault, VAULT_VIEW_ENTRYPOINTS.factory),
    readAddress(rpc, vault, VAULT_VIEW_ENTRYPOINTS.token),
  ]);
  if (registeredRes.status === "rejected") throw registeredRes.reason;
  if (!registeredRes.value) return { ok: false, reason: "NOT_REGISTERED" };
  if (factoryRes.status === "rejected") throw factoryRes.reason;
  if (tokenRes.status === "rejected") throw tokenRes.reason;
  if (!sameFelt(factoryRes.value, expectedFactory)) return { ok: false, reason: "FACTORY_MISMATCH" };
  if (!sameFelt(tokenRes.value, config.tokenAddress)) return { ok: false, reason: "TOKEN_MISMATCH" };
  return { ok: true, mode };
}

/**
 * Invite acceptance pin check: the deployed class must be a pinned vault class (the rotating
 * CircleVault, or the SavingsVault when the savings factory is configured), that class's own
 * factory must have registered the vault, and the vault must point back at that factory and at
 * the configured token. A savings vault is never accepted through the rotating factory or the
 * other way round. Class check runs first; the remaining three reads batch into one round-trip
 * and concurrent calls for the same vault share one in-flight check.
 */
export async function verifyVaultPin(
  rpc: ChainRpc,
  config: ChainConfig,
  vaultAddress: Address
): Promise<VaultCheck> {
  if (!isHexAddress(vaultAddress)) return { ok: false, reason: "INVALID_ADDRESS" };
  const vault = normalizeFelt(vaultAddress);
  const key = pinCacheKey(config, vault);
  const inFlight = weakMapFor(pinInFlight, rpc);
  const running = inFlight.get(key);
  if (running) return running;
  const check = runVerifyVaultPin(rpc, config, vault).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, check);
  return check;
}

/**
 * Same pin verification as verifyVaultPin, with a bounded positive LRU cache keyed per ChainRpc
 * and full config tuple. Verified vaults are immutable (no admin/upgrade/proxy), so positive
 * results stay valid; failures and RPC errors are never cached.
 */
export async function verifyVaultPinCached(
  rpc: ChainRpc,
  config: ChainConfig,
  vaultAddress: Address
): Promise<VaultCheck> {
  if (!isHexAddress(vaultAddress)) return { ok: false, reason: "INVALID_ADDRESS" };
  const vault = normalizeFelt(vaultAddress);
  const key = pinCacheKey(config, vault);
  const cache = weakMapFor(pinCaches, rpc);
  const hit = cache.get(key);
  if (hit !== undefined) {
    setBoundedMap(cache, key, hit, MAX_VAULT_CACHE_ENTRIES);
    return { ok: true, mode: hit };
  }
  const result = await verifyVaultPin(rpc, config, vault);
  if (result.ok) {
    setBoundedMap(cache, key, result.mode, MAX_VAULT_CACHE_ENTRIES);
  }
  return result;
}

export async function readVaultOrganizer(rpc: ChainRpc, vault: Address): Promise<Address> {
  const key = normalizeFelt(vault);
  const inFlight = weakMapFor(organizerInFlight, rpc);
  const running = inFlight.get(key);
  if (running) return running;
  const task = readAddress(rpc, key, VAULT_VIEW_ENTRYPOINTS.organizer).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, task);
  return task;
}

/**
 * Same read as readVaultOrganizer, with a bounded positive LRU cache keyed per ChainRpc.
 * Vault organizers are immutable constructor values; errors are never cached.
 */
export async function readVaultOrganizerCached(rpc: ChainRpc, vault: Address): Promise<Address> {
  const key = normalizeFelt(vault);
  const cache = weakMapFor(organizerCaches, rpc);
  const hit = cache.get(key);
  if (hit !== undefined) {
    setBoundedMap(cache, key, hit, MAX_VAULT_CACHE_ENTRIES);
    return hit;
  }
  const organizer = await readVaultOrganizer(rpc, key);
  setBoundedMap(cache, key, organizer, MAX_VAULT_CACHE_ENTRIES);
  return organizer;
}

function readContributionLive(rpc: ChainRpc, key: string): Promise<bigint> {
  const inFlight = weakMapFor(contributionInFlight, rpc);
  const running = inFlight.get(key);
  if (running) return running;
  const task = rpc
    .callContract({
      contractAddress: key,
      entrypoint: VAULT_VIEW_ENTRYPOINTS.config,
    })
    .then((felts) => decodeConfig(felts).contribution)
    .finally(() => {
      inFlight.delete(key);
    });
  inFlight.set(key, task);
  return task;
}

/**
 * Live read of the vault's per-round contribution from vault.config(); concurrent reads of the
 * same vault share one call. Not cached, so a caller that must fail closed when the vault
 * cannot be read (the private payment pre-check) always sees the RPC's current answer.
 */
export async function readVaultContribution(rpc: ChainRpc, vault: Address): Promise<bigint> {
  return readContributionLive(rpc, normalizeFelt(vault));
}

/**
 * Same read as readVaultContribution, with a bounded positive LRU cache keyed per ChainRpc.
 * The contribution is a constructor value that no vault function changes; errors and zero
 * results are never cached. Use only after the vault pin has been verified.
 */
export async function readVaultContributionCached(rpc: ChainRpc, vault: Address): Promise<bigint> {
  const key = normalizeFelt(vault);
  const cache = weakMapFor(contributionCaches, rpc);
  const hit = cache.get(key);
  if (hit !== undefined) {
    setBoundedMap(cache, key, hit, MAX_VAULT_CACHE_ENTRIES);
    return hit;
  }
  const contribution = await readContributionLive(rpc, key);
  if (contribution > BigInt(0)) {
    setBoundedMap(cache, key, contribution, MAX_VAULT_CACHE_ENTRIES);
  }
  return contribution;
}
