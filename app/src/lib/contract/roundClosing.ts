/**
 * Plans the permissionless calls that close rounds nobody finished paying
 * (docs/CONTRACT_INTERFACE.md, predicates 5 and 6). Time alone cannot send a transaction, so a
 * member's own payment, or one tap on "Close round", carries them:
 *   settle_round(r)     the head round, once its grace period is over;
 *   release_payout(r)   pays what the contract then owes to that round's fixed recipient.
 * Nothing here chooses a recipient or an amount. The functions are pure and mirror the vault's
 * drain() and close_round(). A wrong or outdated prediction only makes the bundle revert, and the
 * caller then falls back to the payment alone.
 */
import type { RoundInfo } from "../chain/codec";
import type { Address } from "../types";
import { buildReleasePayoutCall, buildSettleRoundCall, type ContractCall } from "./callBuilder";

/** Most settle_round calls in one transaction; anything left is closed by the next action. */
export const MAX_SETTLES_PER_TX = 3;
/** Most release_payout calls in one transaction (netting can credit several earlier rounds). */
export const MAX_RELEASES_PER_TX = 6;

export type ClosingRound = Pick<
  RoundInfo,
  "opensAt" | "closesAt" | "requiredPayers" | "payers" | "total" | "settled" | "forfeited" | "payoutOwed"
>;

export interface ClosingPlan {
  /** settle_round arguments, in the only order the contract accepts. */
  settles: number[];
  /** Every payable round these calls (or the payment before them) close, in order. */
  closed: number[];
}

/** True once the grace period of an open round is over (0 = unknown, never treated as over). */
export function isPastGrace(round: Pick<ClosingRound, "closesAt" | "settled" | "forfeited">, now: number): boolean {
  return !round.settled && !round.forfeited && round.closesAt > 0 && now >= round.closesAt;
}

/**
 * Which rounds to settle. `rounds[i]` is round i + 1 and `head` is current_round().
 * `payRound`: contribute(payRound) runs first in the same transaction, so it counts as one more
 * payer there and may fill that round.
 */
export function planRoundClosing(input: {
  head: number;
  now: number;
  rounds: readonly ClosingRound[];
  payRound?: number;
}): ClosingPlan {
  const { now, rounds, payRound } = input;
  const settles: number[] = [];
  const closed: number[] = [];
  let head = input.head;
  const at = (r: number): ClosingRound | undefined => rounds[r - 1];
  const isFunded = (r: number, info: ClosingRound) =>
    info.opensAt <= now && info.payers + (r === payRound ? 1 : 0) >= info.requiredPayers;
  // CircleVault drain(): skip forfeited rounds and close funded ones until a partial round.
  const drain = () => {
    for (let info = at(head); info && !info.settled; info = at(head)) {
      if (!info.forfeited) {
        if (!isFunded(head, info)) return;
        closed.push(head);
      }
      head += 1;
    }
  };
  if (payRound !== undefined) drain();
  while (settles.length < MAX_SETTLES_PER_TX) {
    const info = at(head);
    if (!info || info.settled || info.forfeited) break;
    if (!isFunded(head, info) && !isPastGrace(info, now)) break;
    settles.push(head);
    closed.push(head);
    head += 1;
    drain();
  }
  return { settles, closed };
}

/**
 * Rounds with a new payout once `closed` rounds close, after arrears netting (C-01), oldest first.
 * `owes(j, k)`: the recipient of round k still owes round j when round k closes.
 * A round whose payout was already waiting is left out: its last release did not happen, possibly
 * because that recipient cannot receive, and it must not hold back the others.
 */
export function payoutsAfterClosing(input: {
  closed: readonly number[];
  rounds: readonly ClosingRound[];
  contribution: bigint;
  owes: (round: number, recipientOf: number) => boolean;
  payRound?: number;
}): number[] {
  const { closed, rounds, contribution, owes, payRound } = input;
  const credited = new Set<number>();
  for (const k of closed) {
    let owed = rounds[k - 1].total + (k === payRound ? contribution : BigInt(0));
    for (let j = 1; j < k && owed >= contribution; j += 1) {
      if (!owes(j, k)) continue;
      owed -= contribution;
      credited.add(j);
    }
    if (owed > BigInt(0)) credited.add(k);
  }
  return [...credited]
    .filter((r) => rounds[r - 1].payoutOwed === BigInt(0))
    .sort((a, b) => a - b)
    .slice(0, MAX_RELEASES_PER_TX);
}

/** [settle_round(...)..., release_payout(...)...] on one vault; never a token call. */
export function buildRoundClosingCalls(
  vaultAddress: Address,
  settles: readonly number[],
  releases: readonly number[]
): ContractCall[] {
  return [
    ...settles.map((r) => buildSettleRoundCall(vaultAddress, r)),
    ...releases.map((r) => buildReleasePayoutCall(vaultAddress, r)),
  ];
}

/** True when both bundles contain the same calls in the same order. */
export function sameCalls(a: readonly ContractCall[], b: readonly ContractCall[]): boolean {
  const key = (calls: readonly ContractCall[]) =>
    JSON.stringify(calls.map((c) => [c.contractAddress, c.entrypoint, c.calldata]));
  return key(a) === key(b);
}
