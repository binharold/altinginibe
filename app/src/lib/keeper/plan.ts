// Round keeper (docs/CONTRACT_INTERFACE.md, Lifecycle note 6): "A permissionless app keeper may
// submit separate settle_round and release_payout transactions." Time alone cannot submit a
// transaction, so when the last payer never pays, somebody has to poke the vault. These calls are
// permissionless and can only pay the round's fixed recipient (or, for a savings vault, each
// member their own total), so the keeper decides nothing and never touches anyone's money.
import type { Address, CircleDetails } from "../types";

export type KeeperAction =
  | { kind: "settle"; round: number }
  | { kind: "release"; round: number }
  | { kind: "releaseSavings"; member: Address };

/**
 * What a keeper may send for one circle right now, oldest round first:
 * - rotating vault: settle every closed, unsettled round (deadline + grace has passed), then release
 *   every settled round that still owes its recipient;
 * - savings vault: from the unlock date, release each member's own saved total.
 */
export function planKeeperActions(details: CircleDetails, nowSeconds: number): KeeperAction[] {
  const { circle } = details;
  if (circle.phase !== "Active" && circle.phase !== "Completed") return [];

  if (circle.mode === "savings") {
    const savings = details.savings;
    if (!savings || savings.unlockAt === 0 || nowSeconds < savings.unlockAt) return [];
    return Object.entries(savings.savedOf)
      .filter(([, amount]) => {
        try {
          return BigInt(amount) > BigInt(0);
        } catch {
          return false;
        }
      })
      .map(([member]) => ({ kind: "releaseSavings" as const, member }));
  }

  const actions: KeeperAction[] = [];
  for (const round of [...details.rounds].sort((a, b) => a.round - b.round)) {
    if (round.forfeited) continue;
    const closesAt = round.closesAt ?? round.deadline + circle.graceSeconds;
    if (!round.settled) {
      if (nowSeconds >= closesAt) actions.push({ kind: "settle", round: round.round });
      continue;
    }
    let owed = BigInt(0);
    try {
      owed = BigInt(round.payoutOwed);
    } catch {
      owed = BigInt(0);
    }
    if (owed > BigInt(0)) actions.push({ kind: "release", round: round.round });
  }
  return actions;
}
