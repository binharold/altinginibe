import type { Contribution, Member, RoundState } from "../types";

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

/**
 * True when an exited member should be displayed as "Left" rather than as a payer for
 * `round` (CONTRACT_INTERFACE.md predicates 3-4): exiting during round r sets
 * exitEffectiveRound = r + 1, so the member still owes round r and is only exempt once
 * round >= exitEffectiveRound (or when no active round is shown, round < 1).
 */
export function isMemberExemptFromRound(
  member: Pick<Member, "status" | "exitEffectiveRound"> | undefined,
  round: number
): boolean {
  if (!member) return false;
  const hasLeft = member.status === "left" || member.exitEffectiveRound > 0;
  if (!hasLeft) return false;
  if (round < 1) return true;
  return member.exitEffectiveRound === 0 || round >= member.exitEffectiveRound;
}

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
