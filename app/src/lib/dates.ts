import { CONTRACT_CONSTANTS } from "./contract/names";
import type { PeriodKind } from "./types";

export const SECONDS_PER_DAY = CONTRACT_CONSTANTS.SECONDS_PER_DAY;
export const GRACE_SECONDS = CONTRACT_CONSTANTS.GRACE_SECONDS;
export const USDC_DECIMALS = CONTRACT_CONSTANTS.USDC_DECIMALS;
export const MIN_MEMBER_COUNT = CONTRACT_CONSTANTS.MIN_MEMBERS;
export const MAX_MEMBER_COUNT = CONTRACT_CONSTANTS.MAX_MEMBERS;

function assertValidRound(round: number): void {
  if (!Number.isInteger(round) || round < 1) {
    throw new RangeError(
      `Round must be a positive integer (1-based), got ${round}`
    );
  }
}

/**
 * Returns the explicit UTC deadline (seconds) for 1-based `round` from `deadlines`
 * (computed via calendar-month / calendar-week logic in schedule.ts).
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

/**
 * Maps an app locale ("en" | "ur" | "tl") or BCP-47 tag to an Intl locale tag.
 * "en" maps to "en-US" so existing English rendering is unchanged.
 */
export function intlLocale(locale?: string): string {
  const trimmed = locale?.trim().toLowerCase();
  if (!trimmed || trimmed === "en" || trimmed === "en-us") return "en-US";
  if (trimmed === "tl") return "fil-PH";
  if (trimmed === "ur") return "ur-PK";
  return locale!.trim();
}

/**
 * Formats a UTC timestamp in the user's local timezone (or explicit `timeZone`)
 * WITH a short timezone label (e.g., "Feb 1, 2027, 12:00 PM GMT").
 */
export function formatLocalDateTime(
  unixSeconds: number,
  locale = "en-US",
  timeZone?: string
): string {
  const date = new Date(unixSeconds * 1000);
  return new Intl.DateTimeFormat(intlLocale(locale), {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/**
 * Formats a UTC timestamp as a full date in the user's local timezone (or explicit `timeZone`).
 */
export function formatLocalDate(
  unixSeconds: number,
  locale = "en-US",
  timeZone?: string
): string {
  const date = new Date(unixSeconds * 1000);
  return new Intl.DateTimeFormat(intlLocale(locale), {
    dateStyle: "medium",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/**
 * Formats a UTC timestamp as a full date with short timezone label
 * (e.g. "Mar 1, 2027, GMT").
 */
export function formatLocalDateWithZone(
  unixSeconds: number,
  locale = "en-US",
  timeZone?: string
): string {
  const date = new Date(unixSeconds * 1000);
  return new Intl.DateTimeFormat(intlLocale(locale), {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZoneName: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/**
 * Formats the calendar month name for a UTC timestamp in `timeZone` (e.g. "March").
 */
export function formatLocalMonth(
  unixSeconds: number,
  locale = "en-US",
  timeZone?: string
): string {
  const date = new Date(unixSeconds * 1000);
  return new Intl.DateTimeFormat(intlLocale(locale), {
    month: "long",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/**
 * Returns the short local timezone abbreviation/offset label (e.g., "GMT", "EST", "GMT+5").
 */
export function getLocalTimeZoneLabel(
  unixSeconds: number,
  locale = "en-US",
  timeZone?: string
): string {
  const parts = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZoneName: "short",
    ...(timeZone ? { timeZone } : {}),
  }).formatToParts(new Date(unixSeconds * 1000));
  return parts.find((p) => p.type === "timeZoneName")?.value ?? "UTC";
}

/** The viewer's IANA time zone (device setting), "UTC" when unavailable. */
export function resolveViewerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/**
 * A contract deadline (UTC seconds) as the viewer should see it: primarily in the
 * viewer's own zone (with zone label), plus the circle's home-zone wall time only
 * when it reads differently. The instant is the contract's; only the rendering
 * changes, so there is no date arithmetic and no month-end off-by-one.
 */
export function formatDeadlineForViewer(
  unixSeconds: number,
  homeTimeZone: string,
  viewerTimeZone: string = resolveViewerTimeZone(),
  locale = "en-US"
): { local: string; home: string | null } {
  const resolvedLocale = intlLocale(locale);
  const local = formatLocalDateTime(unixSeconds, resolvedLocale, viewerTimeZone);
  let home: string | null = null;
  try {
    home = formatLocalDateTime(unixSeconds, resolvedLocale, homeTimeZone);
  } catch {
    home = null;
  }
  return { local, home: home === local ? null : home };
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
 * Contract rule: the recipient does not pay their own round, so
 * pot = (activeMembers - 1) * contribution.
 */
export function computeActivePotBaseUnits(
  contributionBaseUnits: bigint | string,
  activeMemberCount: number
): bigint {
  const payers = Math.max(0, activeMemberCount - 1);
  return computePotBaseUnits(contributionBaseUnits, payers);
}

export type { PeriodKind };
