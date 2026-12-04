import { CONTRACT_CONSTANTS } from "./contract/names";
import type { PeriodKind } from "./types";

export interface CivilDate {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

export interface LocalTime {
  hour: number; // 0..23
  minute: number; // 0..59
}

export interface ScheduleBoundsResult {
  valid: boolean;
  reason?: string;
}

export const COMMON_TIMEZONES: readonly string[] = [
  "Europe/London",
  "America/New_York",
  "Asia/Karachi",
  "Asia/Dubai",
  "Asia/Manila",
  "UTC",
] as const;

/**
 * Returns the device's IANA timezone, falling back to "UTC" if unavailable.
 */
export function getDeviceTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && tz.trim().length > 0 ? tz : "UTC";
  } catch {
    return "UTC";
  }
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`Month must be 1..12, got ${month}`);
  }
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

interface ZonedParts extends CivilDate, LocalTime {
  second: number;
}

const ZONED_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();
const MAX_CACHED_FORMATTERS = 64;

function getZonedFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = ZONED_FORMATTER_CACHE.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  if (ZONED_FORMATTER_CACHE.size >= MAX_CACHED_FORMATTERS) {
    const oldest = ZONED_FORMATTER_CACHE.keys().next().value;
    if (oldest !== undefined) ZONED_FORMATTER_CACHE.delete(oldest);
  }
  ZONED_FORMATTER_CACHE.set(timeZone, formatter);
  return formatter;
}

function getZonedParts(utcMs: number, timeZone: string): ZonedParts {
  const formatter = getZonedFormatter(timeZone);

  const parts = formatter.formatToParts(new Date(utcMs));
  const lookup: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      lookup[part.type] = Number.parseInt(part.value, 10);
    }
  }

  return {
    year: lookup.year,
    month: lookup.month,
    day: lookup.day,
    hour: lookup.hour === 24 ? 0 : lookup.hour,
    minute: lookup.minute,
    second: lookup.second,
  };
}

function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const p = getZonedParts(utcMs, timeZone);
  const asUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtcMs - utcMs;
}

/**
 * Converts a civil date + local time in an IANA timezone into a UTC Unix timestamp (seconds).
 *
 * DST handling:
 * - On spring-forward gaps (nonexistent local time), shifts forward into the post-DST hour
 *   so the schedule never jumps backward.
 * - On fall-back overlaps (ambiguous local time), resolves deterministically.
 */
export function zonedDateTimeToUnixSeconds(
  date: CivilDate,
  time: LocalTime,
  timeZone: string
): number {
  const targetAsUtcMs = Date.UTC(
    date.year,
    date.month - 1,
    date.day,
    time.hour,
    time.minute,
    0
  );

  const offset1 = getTimeZoneOffsetMs(targetAsUtcMs, timeZone);
  const guess1 = targetAsUtcMs - offset1;
  const offset2 = getTimeZoneOffsetMs(guess1, timeZone);
  const guess2 = targetAsUtcMs - offset2;

  if (offset1 === offset2) {
    return Math.floor(guess2 / 1000);
  }

  // Verify whether guess2 maps back to the requested civil wall time.
  const check2 = getZonedParts(guess2, timeZone);
  if (
    check2.year === date.year &&
    check2.month === date.month &&
    check2.day === date.day &&
    check2.hour === time.hour &&
    check2.minute === time.minute
  ) {
    return Math.floor(guess2 / 1000);
  }

  const check1 = getZonedParts(guess1, timeZone);
  if (
    check1.year === date.year && check1.month === date.month && check1.day === date.day &&
    check1.hour === time.hour && check1.minute === time.minute
  ) {
    return Math.floor(guess1 / 1000);
  }
  // For a forward gap the pre-transition offset gives the later UTC candidate.
  // Which guess uses that offset depends on the zone's position relative to UTC.
  return Math.floor(Math.max(guess1, guess2) / 1000);
}

export function parseCivilDate(isoDate: string): CivilDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    throw new Error(`Invalid ISO date (expected YYYY-MM-DD): "${isoDate}"`);
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new RangeError(`Calendar date out of range: "${isoDate}"`);
  }
  return { year, month, day };
}

export function parseLocalTime(timeStr: string): LocalTime {
  const match = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) {
    throw new Error(`Invalid local time (expected HH:MM): "${timeStr}"`);
  }
  const hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new RangeError(`Local time out of range: "${timeStr}"`);
  }
  return { hour, minute };
}

export function addCalendarDays(date: CivilDate, days: number): CivilDate {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

export function addCalendarMonthsClamped(anchor: CivilDate, months: number): CivilDate {
  const totalMonths = anchor.month - 1 + months;
  const year = anchor.year + Math.floor(totalMonths / 12);
  const month = ((totalMonths % 12) + 12) % 12 + 1;
  const day = Math.min(anchor.day, daysInMonth(year, month));
  return { year, month, day };
}

export interface GenerateDeadlinesInput {
  periodKind: PeriodKind;
  roundCount: number;
  homeTimezone: string;
  /** Civil date of the first round's deadline (YYYY-MM-DD) in homeTimezone. */
  firstDeadlineDate: string;
  /** Local wall-clock time (HH:MM, 24h) in homeTimezone. Defaults to "12:00". */
  localTime?: string;
}

/**
 * Generates explicit per-round UTC deadline timestamps (seconds) in `homeTimezone`:
 * - Weekly: same weekday and local time every 7 calendar days.
 * - Monthly: same calendar day each month (clamped to the month's last day) and local time.
 */
export function generateDeadlines(input: GenerateDeadlinesInput): number[] {
  const { periodKind, roundCount, homeTimezone, firstDeadlineDate } = input;
  if (
    !Number.isInteger(roundCount) ||
    roundCount < CONTRACT_CONSTANTS.MIN_MEMBERS ||
    roundCount > CONTRACT_CONSTANTS.MAX_MEMBERS
  ) {
    throw new RangeError(
      `roundCount must be between ${CONTRACT_CONSTANTS.MIN_MEMBERS} and ${CONTRACT_CONSTANTS.MAX_MEMBERS}, got ${roundCount}`
    );
  }

  const anchor = parseCivilDate(firstDeadlineDate);
  const time = parseLocalTime(input.localTime ?? "12:00");
  const deadlines: number[] = [];

  for (let i = 0; i < roundCount; i += 1) {
    const civilDate =
      periodKind === "Weekly"
        ? addCalendarDays(anchor, i * 7)
        : addCalendarMonthsClamped(anchor, i);
    deadlines.push(zonedDateTimeToUnixSeconds(civilDate, time, homeTimezone));
  }

  return deadlines;
}

/**
 * Generates deadlines starting one period after `startedAt` (UTC seconds)
 * in `homeTimezone`, preserving the start date's weekday (Weekly) or
 * day-of-month (Monthly, clamped to month end) and local time.
 */
export function generateDeadlinesFromStart(
  startedAt: number,
  periodKind: PeriodKind,
  roundCount: number,
  homeTimezone: string,
  localTimeOverride?: string
): number[] {
  if (
    !Number.isInteger(roundCount) ||
    roundCount < CONTRACT_CONSTANTS.MIN_MEMBERS ||
    roundCount > CONTRACT_CONSTANTS.MAX_MEMBERS
  ) {
    throw new RangeError(
      `roundCount must be between ${CONTRACT_CONSTANTS.MIN_MEMBERS} and ${CONTRACT_CONSTANTS.MAX_MEMBERS}, got ${roundCount}`
    );
  }

  const startParts = getZonedParts(startedAt * 1000, homeTimezone);
  const anchor: CivilDate = {
    year: startParts.year,
    month: startParts.month,
    day: startParts.day,
  };
  const time: LocalTime = localTimeOverride
    ? parseLocalTime(localTimeOverride)
    : { hour: startParts.hour, minute: startParts.minute };

  const deadlines: number[] = [];
  for (let r = 1; r <= roundCount; r += 1) {
    const civilDate =
      periodKind === "Weekly"
        ? addCalendarDays(anchor, r * 7)
        : addCalendarMonthsClamped(anchor, r);
    deadlines.push(zonedDateTimeToUnixSeconds(civilDate, time, homeTimezone));
  }
  return deadlines;
}

export function getSpacingBounds(periodKind: PeriodKind): {
  min: number;
  max: number;
} {
  return periodKind === "Weekly"
    ? {
        min: CONTRACT_CONSTANTS.WEEKLY_MIN_SPACING_SECONDS,
        max: CONTRACT_CONSTANTS.WEEKLY_MAX_SPACING_SECONDS,
      }
    : {
        min: CONTRACT_CONSTANTS.MONTHLY_MIN_SPACING_SECONDS,
        max: CONTRACT_CONSTANTS.MONTHLY_MAX_SPACING_SECONDS,
      };
}

/**
 * Validates that a schedule of explicit deadlines satisfies the on-chain bounds:
 * - First deadline: 1 day .. max spacing after `startedAt`
 * - Weekly subsequent spacing: 7d - 1h .. 7d + 1h
 * - Monthly subsequent spacing: 28d - 1h .. 31d + 1h
 */
export function validateScheduleBounds(
  startedAt: number,
  deadlines: readonly number[],
  periodKind: PeriodKind
): ScheduleBoundsResult {
  if (
    deadlines.length < CONTRACT_CONSTANTS.MIN_MEMBERS ||
    deadlines.length > CONTRACT_CONSTANTS.MAX_MEMBERS
  ) {
    return {
      valid: false,
      reason: `Deadline count must be between ${CONTRACT_CONSTANTS.MIN_MEMBERS} and ${CONTRACT_CONSTANTS.MAX_MEMBERS}`,
    };
  }

  const { min, max } = getSpacingBounds(periodKind);
  const firstDelta = deadlines[0] - startedAt;
  if (
    firstDelta < CONTRACT_CONSTANTS.FIRST_DEADLINE_MIN_SECONDS ||
    firstDelta > max
  ) {
    return {
      valid: false,
      reason: `First deadline delta (${firstDelta}s) outside [${CONTRACT_CONSTANTS.FIRST_DEADLINE_MIN_SECONDS}s, ${max}s]`,
    };
  }

  for (let i = 1; i < deadlines.length; i += 1) {
    const spacing = deadlines[i] - deadlines[i - 1];
    if (spacing < min || spacing > max) {
      return {
        valid: false,
        reason: `Round ${i + 1} spacing (${spacing}s) outside [${min}s, ${max}s]`,
      };
    }
  }

  return { valid: true };
}

/** Earliest gap between proposing the order and the first deadline (2 days). */
export const PROPOSAL_FIRST_DEADLINE_LEAD_SECONDS = 2 * CONTRACT_CONSTANTS.SECONDS_PER_DAY;

/**
 * Deadlines for an on-chain proposal made at chain time `nowSeconds`.
 *
 * The contract's start() requires the first deadline to be 1 day to one period
 * after the start block. The first deadline is therefore the first `localTime`
 * in `homeTimezone` that is at least 2 days away, which leaves members about one
 * day to confirm before the circle must start (weekly and monthly alike). Later
 * deadlines follow calendar weeks/months in the home timezone (DST-safe).
 */
export function generateProposalDeadlines(
  nowSeconds: number,
  periodKind: PeriodKind,
  roundCount: number,
  homeTimezone: string,
  localTime: string
): number[] {
  const earliest = nowSeconds + PROPOSAL_FIRST_DEADLINE_LEAD_SECONDS;
  const parts = getZonedParts(earliest * 1000, homeTimezone);
  let civil: CivilDate = { year: parts.year, month: parts.month, day: parts.day };
  const time = parseLocalTime(localTime);
  if (zonedDateTimeToUnixSeconds(civil, time, homeTimezone) < earliest) {
    civil = addCalendarDays(civil, 1);
  }
  const iso = `${String(civil.year).padStart(4, "0")}-${String(civil.month).padStart(2, "0")}-${String(civil.day).padStart(2, "0")}`;
  return generateDeadlines({
    periodKind,
    roundCount,
    homeTimezone,
    firstDeadlineDate: iso,
    localTime,
  });
}

/**
 * Warn the organizer when fewer than 12 hours remain before the contract's
 * 24-hour minimum lead time (`first_deadline - now >= 86400`) expires.
 */
export const FIRST_DEADLINE_CLOSE_WARNING_SECONDS =
  12 * CONTRACT_CONSTANTS.SECONDS_PER_HOUR;

export type ProposalScheduleIssueCode =
  | "count"
  | "invalidTimestamp"
  | "notIncreasing"
  | "firstTooSoon"
  | "firstTooFar"
  | "spacing";

export interface ProposalScheduleIssue {
  code: ProposalScheduleIssueCode;
  /** 1-based round number where the issue occurs, if round-specific. */
  round?: number;
  message: string;
}

export interface ProposalScheduleValidation {
  valid: boolean;
  issues: ProposalScheduleIssue[];
  /**
   * Seconds remaining before `start()` would reject `deadlines[0]` for being
   * less than 24h away (`deadlines[0] - 86400 - nowSeconds`). Negative if
   * already past the start cutoff; null if there is no valid first deadline.
   */
  startWindowRemainingSeconds: number | null;
  /** True when the schedule is valid but the start cutoff is close. */
  firstDeadlineClose: boolean;
}

/**
 * Converts a UTC Unix timestamp (seconds) into civil date (`YYYY-MM-DD`) and
 * wall-clock time (`HH:MM`) strings in `timeZone`.
 */
export function unixSecondsToZonedDateTimeStrings(
  unixSeconds: number,
  timeZone: string
): { date: string; time: string } {
  const parts = getZonedParts(unixSeconds * 1000, timeZone);
  const date = `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  const time = `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
  return { date, time };
}

/**
 * Parses civil date (`YYYY-MM-DD`) and wall-clock time (`HH:MM`) in `timeZone`
 * into a UTC Unix timestamp (seconds), or returns `null` if invalid.
 */
export function zonedDateTimeStringsToUnixSeconds(
  dateStr: string,
  timeStr: string,
  timeZone: string
): number | null {
  try {
    const civil = parseCivilDate(dateStr);
    const time = parseLocalTime(timeStr);
    const ts = zonedDateTimeToUnixSeconds(civil, time, timeZone);
    return Number.isSafeInteger(ts) && ts > 0 ? ts : null;
  } catch {
    return null;
  }
}

/**
 * Validates organizer-edited proposal deadlines against `docs/CONTRACT_INTERFACE.md`:
 * - Count equals `expectedCount` and is within `[MIN_MEMBERS, MAX_MEMBERS]`.
 * - Every deadline is a positive integer timestamp.
 * - Deadlines are strictly increasing.
 * - First deadline is at least 24h after `nowSeconds` (`FIRST_DEADLINE_MIN_SECONDS`)
 *   and at most one maximum period spacing after `nowSeconds`.
 * - Each subsequent spacing is within `[min, max]` for `periodKind`.
 */
export function validateProposalDeadlines(
  deadlines: readonly number[],
  options: {
    expectedCount: number;
    periodKind: PeriodKind;
    nowSeconds: number;
    closeWarningThresholdSeconds?: number;
  }
): ProposalScheduleValidation {
  const {
    expectedCount,
    periodKind,
    nowSeconds,
    closeWarningThresholdSeconds = FIRST_DEADLINE_CLOSE_WARNING_SECONDS,
  } = options;
  const issues: ProposalScheduleIssue[] = [];

  if (
    expectedCount < CONTRACT_CONSTANTS.MIN_MEMBERS ||
    expectedCount > CONTRACT_CONSTANTS.MAX_MEMBERS ||
    deadlines.length !== expectedCount
  ) {
    issues.push({
      code: "count",
      message: `Expected ${expectedCount} deadlines (between ${CONTRACT_CONSTANTS.MIN_MEMBERS} and ${CONTRACT_CONSTANTS.MAX_MEMBERS}), got ${deadlines.length}.`,
    });
  }

  for (let i = 0; i < deadlines.length; i += 1) {
    const d = deadlines[i];
    if (!Number.isSafeInteger(d) || d <= 0) {
      issues.push({
        code: "invalidTimestamp",
        round: i + 1,
        message: `Round ${i + 1} deadline is invalid.`,
      });
    }
  }

  if (issues.length > 0) {
    return {
      valid: false,
      issues,
      startWindowRemainingSeconds: null,
      firstDeadlineClose: false,
    };
  }

  const { min, max } = getSpacingBounds(periodKind);
  const firstDelta = deadlines[0] - nowSeconds;
  const startWindowRemainingSeconds =
    firstDelta - CONTRACT_CONSTANTS.FIRST_DEADLINE_MIN_SECONDS;

  if (firstDelta < CONTRACT_CONSTANTS.FIRST_DEADLINE_MIN_SECONDS) {
    issues.push({
      code: "firstTooSoon",
      round: 1,
      message: "Round 1 deadline must be at least 24 hours after start.",
    });
  } else if (firstDelta > max) {
    issues.push({
      code: "firstTooFar",
      round: 1,
      message: `Round 1 deadline cannot be more than ${periodKind === "Weekly" ? "7 days + 1 hour" : "31 days + 1 hour"} away.`,
    });
  }

  for (let i = 1; i < deadlines.length; i += 1) {
    const spacing = deadlines[i] - deadlines[i - 1];
    if (spacing <= 0) {
      issues.push({
        code: "notIncreasing",
        round: i + 1,
        message: `Round ${i + 1} deadline must be strictly after round ${i}.`,
      });
    } else if (spacing < min || spacing > max) {
      issues.push({
        code: "spacing",
        round: i + 1,
        message: `Round ${i + 1} spacing is outside the allowed ${periodKind.toLowerCase()} window.`,
      });
    }
  }

  const valid = issues.length === 0;
  const firstDeadlineClose =
    valid && startWindowRemainingSeconds <= closeWarningThresholdSeconds;

  return {
    valid,
    issues,
    startWindowRemainingSeconds,
    firstDeadlineClose,
  };
}

/**
 * Formats a non-negative duration in seconds into a concise countdown label
 * (e.g. "2d 3h", "5h 30m", "45m", "< 1m").
 */
export function formatCountdown(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "0m";
  }
  if (seconds < 60) {
    return "< 1m";
  }
  const totalMinutes = Math.floor(seconds / 60);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${minutes}m`;
}
