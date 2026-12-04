import { CONTRACT_EVENTS } from "../contract/names";
import type { Address } from "../types";
import { normalizeFelt, sameFelt } from "./config";
import { selectorOf, type ChainEvent } from "./rpc";

const JOIN_REQUESTED = selectorOf(CONTRACT_EVENTS.joinRequested);

/** is_pending calls per JSON-RPC batch while reading join requests (R8 A-2). */
export const PENDING_CHECK_CHUNK_SIZE = 20;
/**
 * Cap on join requesters without a metadata claim that get an is_pending check (R8 A-2).
 * Anyone can emit JoinRequested; real members claim a name before request_join, so
 * claimed addresses (bounded by MAX_CLAIMS_PER_CIRCLE) are always checked first.
 */
export const MAX_UNCLAIMED_PENDING_CHECKS = 20;
/**
 * Cap on join requesters WITH a metadata claim that get an is_pending check (R8 round 3 F5).
 * Same value as the server's MAX_CLAIMS_PER_CIRCLE; defense in depth against a
 * misbehaving metadata endpoint returning thousands of claims.
 */
export const MAX_CLAIMED_PENDING_CHECKS = 64;

/**
 * Join requesters (JoinRequested, not on the roster) to check with is_pending (R8 A-2):
 * addresses with a metadata claim first, then the others newest request first, capped at
 * MAX_UNCLAIMED_PENDING_CHECKS. Claimed addresses are capped too (newest first, at
 * MAX_CLAIMED_PENDING_CHECKS). The kept set is returned in first-request order.
 * `dropped` counts unclaimed requesters left out; `droppedClaimed` counts claimed ones.
 */
export function pendingCheckCandidates(
  events: readonly ChainEvent[],
  roster: readonly Address[],
  claims: ReadonlyMap<string, unknown>,
  vault?: Address
): { candidates: Address[]; dropped: number; droppedClaimed: number } {
  const fromVault = (e: ChainEvent) => !vault || sameFelt(e.fromAddress, vault);
  const newestFirst: Address[] = [];
  const seen = new Set<string>();
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    if (!fromVault(e) || !sameFelt(e.keys[0], JOIN_REQUESTED) || !e.keys[1]) continue;
    let address: Address;
    try {
      address = normalizeFelt(e.keys[1]);
    } catch {
      continue;
    }
    if (seen.has(address)) continue;
    seen.add(address);
    if (roster.some((m) => sameFelt(m, address))) continue;
    newestFirst.push(address);
  }
  const claimed = newestFirst.filter((a) => claims.has(a));
  const unclaimed = newestFirst.filter((a) => !claims.has(a));
  const kept = new Set([
    ...claimed.slice(0, MAX_CLAIMED_PENDING_CHECKS),
    ...unclaimed.slice(0, MAX_UNCLAIMED_PENDING_CHECKS),
  ]);
  // Same order as before the cap (first request first), so small circles read unchanged.
  const firstRequested: Address[] = [];
  const seenFirst = new Set<string>();
  for (const e of events) {
    if (!fromVault(e) || !sameFelt(e.keys[0], JOIN_REQUESTED) || !e.keys[1]) continue;
    let address: Address;
    try {
      address = normalizeFelt(e.keys[1]);
    } catch {
      continue;
    }
    if (seenFirst.has(address)) continue;
    seenFirst.add(address);
    firstRequested.push(address);
  }
  return {
    candidates: firstRequested.filter((a) => kept.has(a)),
    dropped: unclaimed.length - Math.min(unclaimed.length, MAX_UNCLAIMED_PENDING_CHECKS),
    droppedClaimed: claimed.length - Math.min(claimed.length, MAX_CLAIMED_PENDING_CHECKS),
  };
}

export function shortAddress(address: string): string {
  const hex = normalizeFelt(address);
  return `${hex.slice(0, 6)}…${hex.slice(-4)}`;
}

