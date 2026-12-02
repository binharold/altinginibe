// Date-locked savings mode (docs/CONTRACT_INTERFACE.md, "Date-locked savings vault"): pure schedule
// rules that mirror SavingsVault, so the app refuses a schedule before the contract would revert.
import { CONTRACT_CONSTANTS } from "../contract/names";
import {
  addCalendarDays,
  addCalendarMonthsClamped,
  getSpacingBounds,
  parseCivilDate,
  parseLocalTime,
  zonedDateTimeToUnixSeconds,
} from "../schedule";
import type { PeriodKind, Phase } from "../types";

/** SavingsVault MAX_SAVINGS_ROUNDS. */
export const MAX_SAVINGS_ROUNDS = 60;
export const MIN_SAVINGS_ROUNDS = 1;
const DAY = CONTRACT_CONSTANTS.SECONDS_PER_DAY;
/** Each deadline is at most u64::MAX - 86400 (the vault's MAX_DEADLINE). */
const MAX_DEADLINE = BigInt("18446744073709551615") - BigInt(DAY);

export interface SavingsScheduleInput {
  periodKind: PeriodKind;
  roundCount: number;
  homeTimezone: string;
  /** Civil date of the first deadline (YYYY-MM-DD) in homeTimezone. */
  firstDeadlineDate: string;
  /** Local wall-clock time (HH:MM) in homeTimezone. */
  localTime: string;
  /** Whole days between the last deadline and the unlock date (1..maxUnlockDelayDays). */
  unlockDelayDays: number;
}

export interface SavingsSchedule {
  deadlines: number[];
  unlockAt: number;
}

/** Largest unlock delay in whole days that stays inside the vault's bound for this period. */
export function maxUnlockDelayDays(periodKind: PeriodKind): number {
  return Math.floor(getSpacingBounds(periodKind).max / DAY);
}

/**
 * Deadlines on the same weekday (weekly) or calendar day (monthly, clamped to the month's last
 * day) at the same local time, and the unlock date a whole number of days after the last one.
 */
export function generateSavingsSchedule(input: SavingsScheduleInput): SavingsSchedule {
  const { periodKind, roundCount, homeTimezone, unlockDelayDays } = input;
  if (!Number.isInteger(roundCount) || roundCount < MIN_SAVINGS_ROUNDS || roundCount > MAX_SAVINGS_ROUNDS) {
    throw new RangeError(`roundCount must be between ${MIN_SAVINGS_ROUNDS} and ${MAX_SAVINGS_ROUNDS}`);
  }
  if (!Number.isInteger(unlockDelayDays) || unlockDelayDays < 1 || unlockDelayDays > maxUnlockDelayDays(periodKind)) {
    throw new RangeError(`unlockDelayDays must be between 1 and ${maxUnlockDelayDays(periodKind)}`);
  }
  const anchor = parseCivilDate(input.firstDeadlineDate);
  const time = parseLocalTime(input.localTime);
  const deadlines: number[] = [];
  for (let i = 0; i < roundCount; i += 1) {
    const civil = periodKind === "Weekly" ? addCalendarDays(anchor, i * 7) : addCalendarMonthsClamped(anchor, i);
    deadlines.push(zonedDateTimeToUnixSeconds(civil, time, homeTimezone));
  }
  return { deadlines, unlockAt: deadlines[deadlines.length - 1] + unlockDelayDays * DAY };
}

export type SavingsScheduleIssue =
  | "COUNT"
  | "NOT_INTEGER"
  | "SPACING"
  | "TOO_LATE"
  | "UNLOCK_SPACING";

/** set_schedule checks (BAD_SCHEDULE): count, spacing, MAX_DEADLINE and the unlock bound. */
export function validateSavingsSchedule(
  schedule: SavingsSchedule,
  periodKind: PeriodKind
): SavingsScheduleIssue | null {
  const { deadlines, unlockAt } = schedule;
  if (deadlines.length < MIN_SAVINGS_ROUNDS || deadlines.length > MAX_SAVINGS_ROUNDS) return "COUNT";
  if (![...deadlines, unlockAt].every((t) => Number.isSafeInteger(t) && t > 0)) return "NOT_INTEGER";
  if (deadlines.some((d) => BigInt(d) > MAX_DEADLINE)) return "TOO_LATE";
  const { min, max } = getSpacingBounds(periodKind);
  for (let i = 1; i < deadlines.length; i += 1) {
    const gap = deadlines[i] - deadlines[i - 1];
    if (gap < min || gap > max) return "SPACING";
  }
  const unlockGap = unlockAt - deadlines[deadlines.length - 1];
  if (unlockGap < DAY || unlockGap > max) return "UNLOCK_SPACING";
  return null;
}

/** start() timing (BAD_SCHEDULE): the first deadline is 1 day to one maximum period away. */
export function savingsStartTimingOk(firstDeadline: number, nowSeconds: number, periodKind: PeriodKind): boolean {
  const lead = firstDeadline - nowSeconds;
  return firstDeadline >= nowSeconds && lead >= DAY && lead <= getSpacingBounds(periodKind).max;
}

/** opens_at(1) = started_at, opens_at(r > 1) = deadline(r - 1). */
export function savingsOpensAt(round: number, startedAt: number, deadlines: readonly number[]): number {
  return round === 1 ? startedAt : deadlines[round - 2];
}

/** The derived phase: a stored Active vault reads as Completed once now >= unlock_at. */
export function derivedSavingsPhase(stored: Phase, nowSeconds: number, unlockAt: number): Phase {
  return stored === "Active" && unlockAt > 0 && nowSeconds >= unlockAt ? "Completed" : stored;
}

/** current_round(): 0 unless Active; else the greatest round whose opening time has passed. */
export function savingsCurrentRound(
  phase: Phase,
  nowSeconds: number,
  startedAt: number,
  deadlines: readonly number[]
): number {
  if (phase !== "Active" || startedAt === 0) return 0;
  let current = 0;
  for (let r = 1; r <= deadlines.length; r += 1) {
    if (savingsOpensAt(r, startedAt, deadlines) <= nowSeconds) current = r;
  }
  return current;
}

/** is_eligible(r, m): approved and (exit_round = 0 or r < exit_round). */
export function savingsEligible(round: number, exitRound: number): boolean {
  return exitRound === 0 || round < exitRound;
}

/** Opened rounds the member is eligible for and has not paid yet (late payment is allowed). */
export function savingsUnpaidRounds(
  currentRound: number,
  exitRound: number,
  paidRounds: ReadonlySet<number>
): number[] {
  const out: number[] = [];
  for (let r = 1; r <= currentRound; r += 1) {
    if (savingsEligible(r, exitRound) && !paidRounds.has(r)) out.push(r);
  }
  return out;
}

/** Active leave: allowed while the last round has not opened yet (EXIT_LOCKED otherwise). */
export function savingsCanLeaveActive(currentRound: number, roundCount: number): boolean {
  return currentRound < roundCount;
}

/** release_savings(m): from unlock_at on, for a member with a positive saved total. */
export function savingsCanRelease(nowSeconds: number, unlockAt: number, savedBaseUnits: bigint): boolean {
  return unlockAt > 0 && nowSeconds >= unlockAt && savedBaseUnits > BigInt(0);
}
