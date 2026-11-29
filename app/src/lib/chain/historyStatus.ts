import type { Contribution, RoundState } from "../types";

/**
 * Display state of one member's contribution in the home "who has paid" list.
 * Pure so the R5-C-01 null handling is unit-tested (R6-05): a paid contribution
 * whose late flag is unknown (null) is never shown as plain "Paid" (on time).
 */
export type ContributionStatusKey =
  | "statusLeft"
  | "statusRecipient"
  | "statusPaidLate"
  | "statusPaidLateUnknown"
  | "statusPaid"
  | "statusLate"
  | "statusUnpaid";

export function contributionStatusKey(
  contribution: Pick<Contribution, "paid" | "late"> | undefined,
  opts: { memberLeft: boolean; isRecipient: boolean }
): ContributionStatusKey {
  if (opts.memberLeft) return "statusLeft";
  if (opts.isRecipient) return "statusRecipient";
  if (contribution?.paid) {
    if (contribution.late === true) return "statusPaidLate";
    if (contribution.late === false) return "statusPaid";
    return "statusPaidLateUnknown";
  }
  if (contribution?.late === true) return "statusLate";
  return "statusUnpaid";
}

/** Rounds whose payout release cannot be confirmed without event history. */
export function releaseUnknownRounds(rounds: readonly RoundState[]): RoundState[] {
  return rounds.filter((r) => r.payoutReleased === null);
}
