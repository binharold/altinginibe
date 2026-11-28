import { CONTRACT_CONSTANTS } from "./contract/names";
import type { PeriodKind } from "./types";

export const SECONDS_PER_DAY = CONTRACT_CONSTANTS.SECONDS_PER_DAY;
export const GRACE_SECONDS = CONTRACT_CONSTANTS.GRACE_SECONDS;
export const WEEKLY_PERIOD_SECONDS = 604_800; // 7 * 86_400 (nominal)
export const MONTHLY_PERIOD_SECONDS = 2_592_000; // 30 * 86_400 (nominal)
export const USDC_DECIMALS = 6;
export const MIN_MEMBER_COUNT = CONTRACT_CONSTANTS.MIN_MEMBERS;
export const MAX_MEMBER_COUNT = CONTRACT_CONSTANTS.MAX_MEMBERS;

export const PERIOD_SECONDS: Record<PeriodKind, number> = {
  Weekly: WEEKLY_PERIOD_SECONDS,
  Monthly: MONTHLY_PERIOD_SECONDS,
};

export function getPeriodSeconds(periodKind: PeriodKind): number {
  return PERIOD_SECONDS[periodKind];
}

function assertValidRound(round: number): void {
  if (!Number.isInteger(round) || round < 1) {
    throw new RangeError(
      `Round must be a positive integer (1-based), got ${round}`
    );
  }
}

/**
 * Returns the explicit UTC deadline (seconds) for 1-based `round` from `deadlines`.
 */
export function getExplicitRoundDeadline(
  deadlines: readonly number[],
  round: number
): number | null {
  assertValidRound(round);
  return deadlines[round - 1] ?? null;
}

/**
 * Returns the Unix timestamp (seconds, UTC) when the 24h grace window ends for an explicit deadline.
 */
export function getGraceEndForDeadline(
  deadline: number,
  graceSeconds = GRACE_SECONDS
): number {
  return deadline + graceSeconds;
}

/**
 * Per contract rules: on time through the explicit deadline inclusive, late strictly after it.
 */
export function isLateForDeadline(paidAt: number, deadline: number): boolean {
  return paidAt > deadline;
}

export function formatLocalDateTime(
  unixSeconds: number,
  locale = "en-US",
  timeZone?: string
): string {
  const date = new Date(unixSeconds * 1000);
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

export function formatLocalDate(
  unixSeconds: number,
  locale = "en-US",
  timeZone?: string
): string {
  const date = new Date(unixSeconds * 1000);
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

export function formatLocalMonth(
  unixSeconds: number,
  locale = "en-US",
  timeZone?: string
): string {
  const date = new Date(unixSeconds * 1000);
  return new Intl.DateTimeFormat(locale, {
    month: "long",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/**
 * Converts 6-decimal integer base units (bigint or numeric string) into a clean display string
 * without using floating-point arithmetic.
 */
export function formatUsdcAmount(rawSixDecimals: bigint | string): string {
  if (typeof rawSixDecimals === "bigint") {
    if (rawSixDecimals < BigInt(0)) {
      throw new RangeError("USDC base units cannot be negative");
    }
    return formatUsdcAmount(rawSixDecimals.toString());
  }

  const trimmed = rawSixDecimals.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new RangeError(`Invalid USDC base units: "${rawSixDecimals}"`);
  }

  const normalized = trimmed.replace(/^0+(?=\d)/, "");
  const padded = normalized.padStart(USDC_DECIMALS + 1, "0");
  const whole = padded.slice(0, -USDC_DECIMALS);
  const frac = padded.slice(-USDC_DECIMALS).replace(/0+$/, "");
  return frac.length > 0 ? `${whole}.${frac}` : whole;
}

/**
 * Converts a human-readable USDC string (e.g. "100" or "25.5") into 6-decimal integer base units
 * without floating-point arithmetic.
 */
export function parseUsdcAmount(humanAmount: string): string {
  const cleaned = humanAmount.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(cleaned)) {
    throw new Error("Invalid USDC amount");
  }
  const [whole, frac = ""] = cleaned.split(".");
  const normalizedWhole = whole.replace(/^0+(?=\d)/, "");
  const paddedFrac = frac.padEnd(USDC_DECIMALS, "0");
  const combined = `${normalizedWhole}${paddedFrac}`.replace(/^0+(?=\d)/, "");
  return combined.length > 0 ? combined : "0";
}

/**
 * Computes exact pot total in base units (u256-equivalent bigint) without float or rounding.
 */
export function computePotBaseUnits(
  contributionBaseUnits: bigint | string,
  payerCount: number
): bigint {
  if (!Number.isInteger(payerCount) || payerCount < 0) {
    throw new RangeError(`Invalid payer count: ${payerCount}`);
  }
  const unit =
    typeof contributionBaseUnits === "bigint"
      ? contributionBaseUnits
      : BigInt(contributionBaseUnits.trim());
  if (unit < BigInt(0)) {
    throw new RangeError("Contribution base units cannot be negative");
  }
  return unit * BigInt(payerCount);
}

/**
 * Revised contract rule: the recipient does not pay their own round, so
 * pot = (activeMembers - 1) * contribution.
 */
export function computeActivePotBaseUnits(
  contributionBaseUnits: bigint | string,
  activeMemberCount: number
): bigint {
  const payers = Math.max(0, activeMemberCount - 1);
  return computePotBaseUnits(contributionBaseUnits, payers);
}
