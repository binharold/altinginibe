import type { PeriodKind } from "./types";

export const SECONDS_PER_DAY = 86_400;
export const WEEKLY_PERIOD_SECONDS = 7 * SECONDS_PER_DAY;
export const MONTHLY_PERIOD_SECONDS = 30 * SECONDS_PER_DAY;
export const USDC_DECIMALS = 6;

export function getPeriodSeconds(periodKind: PeriodKind): number {
  return periodKind === "weekly"
    ? WEEKLY_PERIOD_SECONDS
    : MONTHLY_PERIOD_SECONDS;
}

/**
 * Returns the Unix timestamp (seconds, UTC) when a 0-indexed round starts.
 */
export function getRoundStartTimestamp(
  startTime: number,
  periodKind: PeriodKind,
  roundIndex: number
): number {
  return startTime + roundIndex * getPeriodSeconds(periodKind);
}

/**
 * Returns the Unix timestamp (seconds, UTC) when a 0-indexed round deadline ends
 * (weekly = 7 days, monthly = 30 days from startTime).
 */
export function getRoundDeadlineTimestamp(
  startTime: number,
  periodKind: PeriodKind,
  roundIndex: number
): number {
  return startTime + (roundIndex + 1) * getPeriodSeconds(periodKind);
}

/**
 * Returns the Unix timestamp (seconds, UTC) when the grace window ends for a round.
 */
export function getRoundGraceEndTimestamp(
  startTime: number,
  periodKind: PeriodKind,
  roundIndex: number,
  graceSeconds: number
): number {
  return getRoundDeadlineTimestamp(startTime, periodKind, roundIndex) + graceSeconds;
}

/**
 * Returns the Unix timestamp (seconds, UTC) when the member at `slotIndex` receives the pot.
 */
export function getPayoutTimestamp(
  startTime: number,
  periodKind: PeriodKind,
  slotIndex: number
): number {
  return getRoundDeadlineTimestamp(startTime, periodKind, slotIndex);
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
 * Converts a 6-decimal integer string (e.g. "100000000") into a clean display string ("100").
 */
export function formatUsdcAmount(rawSixDecimals: string): string {
  const trimmed = rawSixDecimals.trim();
  if (!/^\d+$/.test(trimmed)) {
    return "0";
  }
  const padded = trimmed.padStart(USDC_DECIMALS + 1, "0");
  const whole = padded.slice(0, -USDC_DECIMALS).replace(/^0+(?=\d)/, "");
  const frac = padded.slice(-USDC_DECIMALS).replace(/0+$/, "");
  return frac.length > 0 ? `${whole}.${frac}` : whole;
}

/**
 * Converts a human-readable USDC string (e.g. "100" or "25.5") into a 6-decimal integer string.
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

export interface HomeSummaryParams {
  circleName: string;
  memberCount: number;
  membersLabel: string;
  amountUsdc: string;
  tokenSymbol: "USDC";
  periodLabel: string;
  payoutPrefix: string;
  payoutLabel: string;
}

/**
 * Formats the home-screen summary line in the exact style:
 * "Our circle · 10 members · 100 USDC/month · your payout: March"
 */
export function formatHomeSummaryLine(params: HomeSummaryParams): string {
  const {
    circleName,
    memberCount,
    membersLabel,
    amountUsdc,
    tokenSymbol,
    periodLabel,
    payoutPrefix,
    payoutLabel,
  } = params;
  return `${circleName} · ${memberCount} ${membersLabel} · ${amountUsdc} ${tokenSymbol}/${periodLabel} · ${payoutPrefix}: ${payoutLabel}`;
}
