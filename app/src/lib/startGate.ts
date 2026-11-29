import {
  validateProposalDeadlines,
  type ProposalScheduleValidation,
} from "./schedule";
import type { PeriodKind } from "./types";

/**
 * Safety margin (seconds) subtracted from the contract's 24-hour minimum lead
 * time (`first_deadline - now >= 86400`) so a `start()` transaction submitted
 * near the cutoff does not revert by the time a block includes it.
 */
export const START_SAFETY_MARGIN_SECONDS = 120;

export type StartDisableReason =
  | "notReady"
  | "firstTooSoon"
  | "firstTooFar"
  | "invalidSchedule";

export interface StartGateInput {
  /** Result of `canStartCircle(details).canStart`. */
  canStart: boolean;
  /** Whether the on-chain schedule window must be enforced (true in chain mode). */
  enforceSchedule: boolean;
  /** Proposed per-round deadlines (Unix seconds). */
  deadlines: readonly number[];
  /** Approved member count. */
  expectedCount: number;
  periodKind: PeriodKind;
  /** Effective current time: `Math.max(chainTime ?? 0, wallClockSeconds)`. */
  nowSeconds: number;
  /** Override safety margin (defaults to `START_SAFETY_MARGIN_SECONDS`). */
  safetyMarginSeconds?: number;
}

export interface StartGateResult {
  canClickStart: boolean;
  reason: StartDisableReason | null;
  validation: ProposalScheduleValidation | null;
}

/**
 * Computes the effective "now" (Unix seconds) for start-window gating:
 * the later of the last observed chain block timestamp and the local wall clock.
 */
export function effectiveStartNowSeconds(
  chainTime: number | undefined,
  wallClockSeconds: number
): number {
  const chain =
    typeof chainTime === "number" && Number.isFinite(chainTime) && chainTime > 0
      ? Math.floor(chainTime)
      : 0;
  const wall =
    Number.isFinite(wallClockSeconds) && wallClockSeconds > 0
      ? Math.floor(wallClockSeconds)
      : 0;
  return Math.max(chain, wall);
}

/**
 * Evaluates whether the organizer's "Start circle" button should be enabled.
 *
 * Mirrors `CircleVault::start()` (`contracts/src/circle_vault.cairo:606-609`),
 * which requires `first_deadline >= now + 86400` and `<= now + max_gap` (plus
 * valid spacing), with a safety margin so transactions landing slightly later
 * do not revert on-chain.
 */
export function evaluateStartGate(input: StartGateInput): StartGateResult {
  const {
    canStart,
    enforceSchedule,
    deadlines,
    expectedCount,
    periodKind,
    nowSeconds,
    safetyMarginSeconds = START_SAFETY_MARGIN_SECONDS,
  } = input;

  if (!canStart) {
    return { canClickStart: false, reason: "notReady", validation: null };
  }

  if (!enforceSchedule) {
    return { canClickStart: true, reason: null, validation: null };
  }

  const validation = validateProposalDeadlines(deadlines, {
    expectedCount,
    periodKind,
    nowSeconds,
  });

  if (!validation.valid) {
    if (validation.issues.some((i) => i.code === "firstTooSoon")) {
      return { canClickStart: false, reason: "firstTooSoon", validation };
    }
    if (validation.issues.some((i) => i.code === "firstTooFar")) {
      return { canClickStart: false, reason: "firstTooFar", validation };
    }
    return { canClickStart: false, reason: "invalidSchedule", validation };
  }

  if (
    validation.startWindowRemainingSeconds === null ||
    validation.startWindowRemainingSeconds < safetyMarginSeconds
  ) {
    return { canClickStart: false, reason: "firstTooSoon", validation };
  }

  return { canClickStart: true, reason: null, validation };
}
