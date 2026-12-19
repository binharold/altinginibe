import {
  formatLocalDateTime,
  formatMoney,
  getExplicitRoundDeadline,
  GRACE_SECONDS,
} from "./dates";
import { BRAND } from "./brand";
import { sameAddress } from "./homeActions";
import { buildWhatsAppShareUrl } from "./share";
import type { Address, Circle, CircleDetails } from "./types";
import { stripHiddenFormatCharacters } from "./textSafety";

/** Product name in calendar text: the white-label partner name, else the default. */
const PRODUCT_NAME = BRAND.name ?? "Crewturn";

/** Duration of the calendar event block in seconds (30 minutes). */
export const REMINDER_EVENT_DURATION_SECONDS = 30 * 60;

/** RFC 5545 section 3.1 maximum line length in octets (excluding CRLF). */
export const ICS_MAX_LINE_OCTETS = 75;

const utf8Encoder = new TextEncoder();

/**
 * Escapes RFC 5545 TEXT property values:
 * backslash -> \\, semicolon -> \;, comma -> \,, newlines -> \n.
 */
export function escapeIcsText(value: string): string {
  return value
    // RFC 5545 TEXT disallows C0 control characters other than HTAB/CR/LF.
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/**
 * Folds a single RFC 5545 content line so no line exceeds `maxOctets` (75)
 * UTF-8 octets (excluding CRLF). Continuation lines start with a single space,
 * which counts toward the 75-octet limit. Never splits a multi-byte UTF-8
 * character or surrogate pair.
 */
export function foldIcsLine(
  line: string,
  maxOctets: number = ICS_MAX_LINE_OCTETS
): string {
  if (utf8Encoder.encode(line).length <= maxOctets) {
    return line;
  }

  const chunks: string[] = [];
  let current = "";
  let currentOctets = 0;
  let limit = maxOctets;

  for (const ch of line) {
    const chOctets = utf8Encoder.encode(ch).length;
    if (currentOctets + chOctets > limit && current.length > 0) {
      chunks.push(current);
      // Continuation lines begin with a single space (1 octet).
      current = ` ${ch}`;
      currentOctets = 1 + chOctets;
      limit = maxOctets;
    } else {
      current += ch;
      currentOctets += chOctets;
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks.join("\r\n");
}

/**
 * Formats a Unix timestamp (seconds) as an RFC 5545 UTC DATE-TIME (`YYYYMMDDTHHMMSSZ`).
 */
export function formatIcsUtcDateTime(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds < 0) {
    throw new RangeError(`Invalid Unix timestamp for ICS: ${unixSeconds}`);
  }
  const d = new Date(Math.floor(unixSeconds) * 1000);
  const year = String(d.getUTCFullYear()).padStart(4, "0");
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const hours = String(d.getUTCHours()).padStart(2, "0");
  const minutes = String(d.getUTCMinutes()).padStart(2, "0");
  const seconds = String(d.getUTCSeconds()).padStart(2, "0");
  return `${year}${month}${day}T${hours}${minutes}${seconds}Z`;
}

/**
 * Builds a stable RFC 5545 UID from the vault address and 1-based round number.
 */
export function buildReminderUid(vaultAddress: Address, round: number): string {
  const safeVault = vaultAddress.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  return `${safeVault}-round-${round}@altinginibe.app`;
}

/**
 * Builds a safe circle page URL containing ONLY the origin + `/?circle=<id>`,
 * stripping any path, query params, or `#t=...` invite fragment.
 * Returns `null` if `originOrUrl` is missing or not a valid http(s) URL.
 */
export function buildSafeCirclePageUrl(
  originOrUrl: string | undefined | null,
  circleId: string
): string | null {
  if (!originOrUrl || !originOrUrl.trim()) return null;
  try {
    const parsed = new URL(originOrUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return `${parsed.origin}/?circle=${encodeURIComponent(circleId)}`;
  } catch {
    return null;
  }
}

export interface NextDueRound {
  round: number;
  totalRounds: number;
  deadline: number;
  graceSeconds: number;
  contributionBaseUnits: string;
  tokenSymbol: Circle["tokenSymbol"];
  circleId: string;
  vaultAddress: Address;
  circleName: string;
  homeTimezone: string;
}

function resolveEffectiveNowSeconds(
  chainTime: number | undefined,
  fallbackNowSeconds: number
): number {
  if (typeof chainTime === "number" && Number.isFinite(chainTime)) {
    return chainTime;
  }
  return Number.isFinite(fallbackNowSeconds)
    ? fallbackNowSeconds
    : Math.floor(Date.now() / 1000);
}

function resolveEffectiveGraceSeconds(graceSeconds: number | undefined): number {
  return typeof graceSeconds === "number" &&
    Number.isFinite(graceSeconds) &&
    graceSeconds > 0
    ? graceSeconds
    : GRACE_SECONDS;
}

function resolveRoundClosesAt(
  roundClosesAt: number | undefined,
  deadline: number,
  effectiveGraceSeconds: number
): number {
  if (
    typeof roundClosesAt === "number" &&
    Number.isFinite(roundClosesAt) &&
    roundClosesAt > 0
  ) {
    return roundClosesAt;
  }
  return deadline + effectiveGraceSeconds;
}

/**
 * Finds the earliest unpaid round that `memberAddress` can still pay in an
 * Active circle (including future rounds for advance reminders and rounds
 * still inside their grace period).
 *
 * Time selection matches `homeActions.ts` and `CONTRACT_INTERFACE.md`
 * predicate 2: uses `circle.chainTime` when present, otherwise falls back to
 * `fallbackNowSeconds` (defaulting to wall-clock Unix seconds for mock
 * snapshots without `chainTime`). A round closes at `round.closesAt` when
 * provided, else `deadline + effectiveGraceSeconds`. Once `nowSeconds >=
 * closesAt`, the round is skipped without shifting any past deadline into the
 * future and without modifying arrears.
 *
 * Returns `null` when the circle is not Active, the viewer is not an eligible
 * member, or no open/upcoming unpaid contribution remains (e.g. already paid,
 * exited, closed, or only their own payout slot remains).
 */
export function getNextDueRoundForMember(
  details: CircleDetails,
  memberAddress: Address | null | undefined,
  fallbackNowSeconds: number = Math.floor(Date.now() / 1000)
): NextDueRound | null {
  const { circle, members, contributions, rounds } = details;
  if (circle.phase !== "Active" || circle.currentRound < 1 || !memberAddress) {
    return null;
  }

  const member = members.find((m) => sameAddress(m.address, memberAddress));
  if (!member || (member.status !== "approved" && member.status !== "left")) {
    return null;
  }

  const totalRounds = circle.size || circle.deadlines.length;
  if (totalRounds < 1) return null;

  const nowSeconds = resolveEffectiveNowSeconds(
    circle.chainTime,
    fallbackNowSeconds
  );
  const effectiveGraceSeconds = resolveEffectiveGraceSeconds(
    circle.graceSeconds
  );

  for (let r = circle.currentRound; r <= totalRounds; r += 1) {
    // Exited members are exempt from rounds >= exitEffectiveRound.
    if (member.exitEffectiveRound > 0 && r >= member.exitEffectiveRound) {
      continue;
    }
    if (member.status === "left" && member.exitEffectiveRound === 0) {
      continue;
    }

    const roundState = rounds.find((rs) => rs.round === r);
    if (roundState?.settled || roundState?.forfeited) {
      continue;
    }

    // Recipient does not pay their own round.
    const recipient = roundState?.recipient ?? circle.payoutOrder[r - 1];
    if (recipient && sameAddress(recipient, memberAddress)) {
      continue;
    }

    // Skip rounds already paid by this member.
    const alreadyPaid = contributions.some(
      (c) => c.round === r && c.paid && sameAddress(c.member, memberAddress)
    );
    if (alreadyPaid) {
      continue;
    }

    const rawDeadline =
      typeof roundState?.deadline === "number" &&
      Number.isFinite(roundState.deadline) &&
      roundState.deadline > 0
        ? roundState.deadline
        : getExplicitRoundDeadline(circle.deadlines, r);
    if (rawDeadline === null || !Number.isFinite(rawDeadline) || rawDeadline <= 0) {
      continue;
    }

    const closesAt = resolveRoundClosesAt(
      roundState?.closesAt,
      rawDeadline,
      effectiveGraceSeconds
    );
    // Contribution window ended (contract: WRONG_ROUND on contribute).
    if (nowSeconds >= closesAt) {
      continue;
    }

    const graceSeconds =
      closesAt > rawDeadline ? closesAt - rawDeadline : effectiveGraceSeconds;

    return {
      round: r,
      totalRounds,
      deadline: rawDeadline,
      graceSeconds,
      contributionBaseUnits: circle.contribution,
      tokenSymbol: circle.tokenSymbol,
      circleId: circle.id,
      vaultAddress: circle.vaultAddress,
      circleName: circle.name,
      homeTimezone: circle.homeTimezone,
    };
  }

  return null;
}

export interface RoundReminderInput {
  circleId: string;
  vaultAddress: Address;
  circleName: string;
  round: number;
  totalRounds: number;
  contributionBaseUnits: string;
  tokenSymbol: Circle["tokenSymbol"];
  deadline: number;
  homeTimezone: string;
  graceSeconds?: number;
  /** Optional app origin (or current page URL); any `#t=` fragment is stripped. */
  appOrigin?: string | null;
  /** Optional DTSTAMP in Unix seconds (UTC) for deterministic output/tests. */
  dtstampSeconds?: number;
}

function formatGracePeriodHours(graceSeconds: number): string {
  const hours = Math.round(graceSeconds / 3600);
  return `${hours}-hour`;
}

/**
 * Generates an RFC 5545 `.ics` calendar file for a single Active-circle payment
 * round. Pure function — never includes invite codes (`#t=...`), member
 * addresses, or member lists.
 */
export function buildRoundReminderIcs(input: RoundReminderInput): string {
  const {
    circleId,
    vaultAddress,
    round,
    totalRounds,
    contributionBaseUnits,
    tokenSymbol,
    deadline,
    homeTimezone,
    graceSeconds = GRACE_SECONDS,
    appOrigin,
    dtstampSeconds = deadline,
  } = input;

  if (!Number.isInteger(round) || round < 1) {
    throw new RangeError(`Round must be a positive integer, got ${round}`);
  }
  if (!Number.isFinite(deadline) || deadline <= 0) {
    throw new RangeError(`Deadline must be a positive Unix timestamp, got ${deadline}`);
  }
  // Bulgu 4: plain text cannot isolate a name, so direction controls never reach the file.
  const circleName = stripHiddenFormatCharacters(input.circleName);
  const safeTz = resolveSafeTimeZone(homeTimezone);

  const amount = formatMoney(contributionBaseUnits);
  const homeFormatted = formatLocalDateTime(deadline, "en-US", safeTz);
  const graceEndFormatted = formatLocalDateTime(
    deadline + graceSeconds,
    "en-US",
    safeTz
  );
  const graceLabel = formatGracePeriodHours(graceSeconds);
  const safeUrl = buildSafeCirclePageUrl(appOrigin, circleId);

  const summary = `${circleName} — Pay ${amount} (Round ${round} of ${totalRounds})`;

  const descriptionLines = [
    `Circle: ${circleName}`,
    `Round: ${round} of ${totalRounds}`,
    `Amount due: ${amount} (paid in ${tokenSymbol})`,
    `Deadline (${safeTz}): ${homeFormatted}`,
    `Grace period: ${graceLabel} grace period after the deadline (closes ${graceEndFormatted} ${safeTz}).`,
    `Pay only through the ${PRODUCT_NAME} app — never send tokens directly to a contract address.`,
  ];
  if (safeUrl) {
    descriptionLines.push(`Open circle: ${safeUrl}`);
  }

  const alarmDescription = `Reminder: ${amount} due tomorrow for ${circleName} (Round ${round} of ${totalRounds})`;

  const rawLines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:-//${PRODUCT_NAME}//Payment Reminder//EN`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${buildReminderUid(vaultAddress, round)}`,
    `DTSTAMP:${formatIcsUtcDateTime(dtstampSeconds)}`,
    `DTSTART:${formatIcsUtcDateTime(deadline)}`,
    `DTEND:${formatIcsUtcDateTime(deadline + REMINDER_EVENT_DURATION_SECONDS)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(descriptionLines.join("\n"))}`,
    ...(safeUrl ? [`URL:${safeUrl}`] : []),
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    "TRIGGER:-P1D",
    `DESCRIPTION:${escapeIcsText(alarmDescription)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return `${rawLines.map((line) => foldIcsLine(line)).join("\r\n")}\r\n`;
}

/** Validates an IANA time zone for Intl formatting, falling back to UTC if corrupt. */
function resolveSafeTimeZone(timeZone: string): string {
  const trimmed = timeZone?.trim();
  if (!trimmed) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return trimmed;
  } catch {
    return "UTC";
  }
}

/**
 * Generates a safe filename for downloading an `.ics` reminder.
 */
export function buildReminderFilename(circleName: string, round: number): string {
  const slug = circleName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const base = slug || "savings-circle";
  return `${base}-round-${round}.ics`;
}

/**
 * Builds the plain-text WhatsApp payment reminder message.
 * Never includes invite codes (`#t=...`), member addresses, or member lists.
 */
export function buildWhatsAppReminderText(input: RoundReminderInput): string {
  const {
    circleId,
    round,
    totalRounds,
    contributionBaseUnits,
    tokenSymbol,
    deadline,
    homeTimezone,
    graceSeconds = GRACE_SECONDS,
    appOrigin,
  } = input;

  const safeTz = resolveSafeTimeZone(homeTimezone);
  const amount = formatMoney(contributionBaseUnits);
  const homeFormatted = formatLocalDateTime(deadline, "en-US", safeTz);
  const graceLabel = formatGracePeriodHours(graceSeconds);
  const safeUrl = buildSafeCirclePageUrl(appOrigin, circleId);
  // Bulgu 4: plain text cannot isolate a name, so direction controls never reach the message.
  const circleName = stripHiddenFormatCharacters(input.circleName);

  const lines = [
    `Payment reminder — ${circleName}`,
    `Round ${round} of ${totalRounds}: ${amount} (paid in ${tokenSymbol})`,
    `Due: ${homeFormatted} (${safeTz})`,
    `${graceLabel} grace period applies after the deadline.`,
  ];
  if (safeUrl) {
    lines.push(safeUrl);
  }
  return lines.join("\n");
}

/**
 * Builds a `https://wa.me/?text=...` reminder link using `share.ts`.
 * Never includes invite codes (`#t=...`), member addresses, or member lists.
 */
export function buildWhatsAppReminderUrl(input: RoundReminderInput): string {
  return buildWhatsAppShareUrl(buildWhatsAppReminderText(input));
}
