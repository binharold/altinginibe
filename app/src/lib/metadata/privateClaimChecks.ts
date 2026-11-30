/**
 * Private mode (beta): on-chain checks of the private-claim route, with short server-side
 * caches (PR1 review O5). Server-only; the caches are keyed by the ChainRpc object, so one
 * deployment shares them and every test chain gets its own.
 * - STRK20 infrastructure (anonymizer class, pool binding, address formula): checked again
 *   at most every SERVER_INFRA_TTL_MS. Concurrent requests share one check.
 * - Anonymizer registry: only POSITIVE answers are cached, for REGISTRY_CACHE_TTL_MS. The
 *   anonymizer writes a commitment's shadow account once, when it deploys it, and never
 *   changes it, so a cached hit cannot turn wrong. A miss is never cached: the account may
 *   be deployed a moment later.
 */
import { normalizeFelt } from "../chain/config";
import type { ChainRpc } from "../chain/rpc";
import type { Strk20Infrastructure } from "../strk20/config";
import { readDeployedShadowAccount, verifyStrk20Infrastructure } from "../strk20/shadowIdentity";

export const SERVER_INFRA_TTL_MS = 10 * 60 * 1000;
export const REGISTRY_CACHE_TTL_MS = 60 * 1000;
/** Bound on cached registry entries per RPC object (oldest entry goes first). */
export const REGISTRY_CACHE_MAX = 512;

/** The felt prime P = 2^251 + 17 * 2^192 + 1: client-supplied felts must be below it. */
const FELT_PRIME = (BigInt(1) << BigInt(251)) + BigInt(17) * (BigInt(1) << BigInt(192)) + BigInt(1);

/** A nonzero felt in 0x-hex form (commitment, transaction hash, claim secret). */
export function isNonZeroFeltHex(value: unknown): value is string {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(value)) return false;
  const big = BigInt(value);
  return big !== BigInt(0) && big < FELT_PRIME;
}

interface RpcCaches {
  infraVerifiedAt: number | null;
  infraCheck: Promise<void> | null;
  registry: Map<string, { address: string; at: number }>;
}

const caches = new WeakMap<object, RpcCaches>();

function cachesFor(rpc: object): RpcCaches {
  let entry = caches.get(rpc);
  if (!entry) {
    entry = { infraVerifiedAt: null, infraCheck: null, registry: new Map() };
    caches.set(rpc, entry);
  }
  return entry;
}

/** Throws Strk20InfrastructureError when the chain does not match the pinned values. */
export async function ensureServerInfra(
  rpc: Pick<ChainRpc, "getClassHashAt" | "callContract">,
  infra: Strk20Infrastructure,
  nowMs: number = Date.now()
): Promise<void> {
  const cache = cachesFor(rpc);
  if (cache.infraVerifiedAt !== null && nowMs - cache.infraVerifiedAt < SERVER_INFRA_TTL_MS) return;
  if (!cache.infraCheck) {
    cache.infraVerifiedAt = null;
    cache.infraCheck = verifyStrk20Infrastructure(rpc, infra)
      .then(() => {
        cache.infraVerifiedAt = nowMs;
      })
      .finally(() => {
        cache.infraCheck = null;
      });
  }
  await cache.infraCheck;
}

/** readDeployedShadowAccount with a short positive cache (see the module comment). */
export async function cachedShadowAccount(
  rpc: Pick<ChainRpc, "callContract">,
  infra: Pick<Strk20Infrastructure, "anonymizer">,
  commitment: string,
  nowMs: number = Date.now()
): Promise<string | null> {
  const cache = cachesFor(rpc);
  const key = normalizeFelt(commitment);
  const hit = cache.registry.get(key);
  if (hit && nowMs - hit.at < REGISTRY_CACHE_TTL_MS) return hit.address;
  if (hit) cache.registry.delete(key);
  const address = await readDeployedShadowAccount(rpc, infra, key);
  if (address) {
    if (cache.registry.size >= REGISTRY_CACHE_MAX) {
      const oldest = cache.registry.keys().next().value;
      if (oldest !== undefined) cache.registry.delete(oldest);
    }
    cache.registry.set(key, { address, at: nowMs });
  }
  return address;
}
