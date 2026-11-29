/**
 * Real circle rules and helpers used by production code (R7 D-8).
 *
 * These used to live in mock.ts, the simulated test service. Production modules
 * (chain service, metadata handlers, UI) must import them from here, never from
 * mock.ts; mock.ts re-exports them so existing imports keep working.
 */
import { computePotBaseUnits, MIN_MEMBER_COUNT } from "./dates";
import type { Address, Circle, CircleDetails, MemberArrears, Phase } from "./types";

export const MAX_CIRCLE_NAME_LENGTH = 60;

/**
 * Id of the demo circle seeded by the mock service. Only used by the UI when not in
 * chain mode (no vault address in the URL); mock.ts imports and re-exports it (R7 D-8).
 */
export const DEFAULT_CIRCLE_ID = "our-circle-001";

/**
 * Generates a 128-bit cryptographically random off-chain invite token (32 hex chars).
 */
export function generateInviteCode(): string {
  const bytes = new Uint8Array(16);
  // The invite code is the only secret behind invite-only access: never fall back
  // to a non-cryptographic generator (F2-REV). Every supported browser and Node has it.
  if (typeof globalThis.crypto === "undefined" || !globalThis.crypto.getRandomValues) {
    throw new Error("A cryptographically secure random generator is required for invite codes.");
  }
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Extracts the off-chain invite code from a URL fragment (`#t=<token>`).
 */
export function extractInviteCodeFromHash(hash: string): string | null {
  if (!hash) return null;
  const trimmed = hash.startsWith("#") ? hash.slice(1) : hash;
  const params = new URLSearchParams(trimmed);
  const token = params.get("t")?.trim();
  return token && token.length > 0 ? token : null;
}

/**
 * Sanitizes and validates a circle name (A-11):
 * - Strips control characters and newlines
 * - Rejects empty strings, names > 60 chars, URLs, HTML tags, or 0x addresses
 */
export function validateCircleName(rawName: string): string {
  const cleaned = rawName.replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ").trim();
  if (cleaned.length === 0) {
    throw new Error("Circle name cannot be empty");
  }
  if (cleaned.length > MAX_CIRCLE_NAME_LENGTH) {
    throw new Error(
      `Circle name must be at most ${MAX_CIRCLE_NAME_LENGTH} characters`
    );
  }
  if (/https?:\/\/|www\./i.test(cleaned)) {
    throw new Error("Circle name cannot contain URLs");
  }
  if (/0x[0-9a-fA-F]{6,}/.test(cleaned)) {
    throw new Error("Circle name cannot contain contract addresses");
  }
  if (/[<>]/.test(cleaned)) {
    throw new Error("Circle name cannot contain angle brackets");
  }
  return cleaned;
}

/** Felt-aware address equality (falls back to case-insensitive text). */
export function sameAddr(a?: Address | null, b?: Address | null): boolean {
  if (!a || !b) return false;
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return a.toLowerCase() === b.toLowerCase();
  }
}

// ---------------------------------------------------------------------------
// Pure domain helpers (shared by UI and tests)
// ---------------------------------------------------------------------------

/** Returns 1-based payout slot for `memberAddress`, or 0 if not in payoutOrder. */
export function getMemberSlot(circle: Circle, memberAddress: Address): number {
  const idx = circle.payoutOrder.findIndex((addr) =>
    sameAddr(addr, memberAddress)
  );
  return idx >= 0 ? idx + 1 : 0;
}

/** True when `memberAddress` is the recipient of 1-based `round` (does not pay this round). */
export function isRoundRecipient(
  circle: Circle,
  round: number,
  memberAddress: Address
): boolean {
  if (round < 1 || round > circle.payoutOrder.length) return false;
  return sameAddr(circle.payoutOrder[round - 1], memberAddress);
}

/** True when `memberAddress` is required to pay 1-based `round`. */
export function doesMemberOweRound(
  details: CircleDetails,
  round: number,
  memberAddress: Address
): boolean {
  const { circle, members, rounds } = details;
  if (circle.phase !== "Active" && circle.phase !== "Completed") return false;
  if (round < 1 || round > circle.size) return false;
  const roundState = rounds.find((r) => r.round === round);
  if (roundState?.forfeited) return false;
  if (isRoundRecipient(circle, round, memberAddress)) return false;

  const member = members.find((m) => sameAddr(m.address, memberAddress));
  if (!member) return false;
  if (member.status !== "approved" && member.status !== "left") return false;
  if (member.exitEffectiveRound > 0 && round >= member.exitEffectiveRound) {
    return false;
  }
  return true;
}

/** True when `memberAddress` has already paid 1-based `round`. */
export function hasMemberPaidRound(
  details: CircleDetails,
  round: number,
  memberAddress: Address
): boolean {
  return details.contributions.some(
    (c) => c.round === round && sameAddr(c.member, memberAddress) && c.paid
  );
}

/**
 * Returns unpaid rounds strictly before `circle.currentRound` (arrears) for `memberAddress`.
 * Excludes forfeited rounds, the member's own recipient round and any rounds after their exitEffectiveRound.
 */
export function getMemberArrears(
  details: CircleDetails,
  memberAddress: Address
): MemberArrears {
  const { circle, rounds } = details;
  const maxPastRound =
    circle.phase === "Completed"
      ? circle.size
      : Math.max(0, circle.currentRound - 1);

  const unpaidRounds: number[] = [];
  for (let r = 1; r <= maxPastRound; r += 1) {
    const roundState = rounds.find((rs) => rs.round === r);
    if (roundState && (!roundState.settled || roundState.forfeited)) {
      continue;
    }
    if (
      doesMemberOweRound(details, r, memberAddress) &&
      !hasMemberPaidRound(details, r, memberAddress)
    ) {
      unpaidRounds.push(r);
    }
  }

  const totalOwedBaseUnits = computePotBaseUnits(
    circle.contribution,
    unpaidRounds.length
  ).toString();

  return {
    member: memberAddress,
    unpaidRounds,
    totalOwedBaseUnits,
  };
}

export function getAllMembersArrears(details: CircleDetails): MemberArrears[] {
  return details.circle.payoutOrder
    .map((addr) => getMemberArrears(details, addr))
    .filter((entry) => entry.unpaidRounds.length > 0);
}

/**
 * Exact non-refundable USDC base units already paid by `memberAddress` across all rounds.
 */
export function getMemberTotalPaidBaseUnits(
  details: CircleDetails,
  memberAddress: Address
): bigint {
  const paidCount = details.contributions.filter(
    (c) => sameAddr(c.member, memberAddress) && c.paid
  ).length;
  return computePotBaseUnits(details.circle.contribution, paidCount);
}

/**
 * Safety margin (seconds) added to `now` when evaluating leave eligibility and impact
 * off-chain (R8 A-1). Because a transaction lands in a later block than when the UI
 * renders, advancing `now` by this margin can only lock exit earlier or overstate
 * remaining debt — it can never understate debt or advertise an exit the contract
 * will reject with `EXIT_LOCKED`.
 */
export const LEAVE_SAFETY_MARGIN_SECONDS = 600;

/**
 * Ports `CircleVault::leave`'s time-based round cursor `k` (`circle_vault.cairo:640-644`):
 * `k = 1; while (k < size && deadlines[k - 1] <= nowSeconds) { k += 1; }`
 *
 * `deadlines` is 0-based in the app (`deadlines[k - 1]` is Cairo's 1-based `deadlines[k]`),
 * and `size` is the circle size frozen at `start()`.
 * Returns `k >= 1`, capped at `Math.max(1, size)`.
 */
export function leaveRoundK(
  deadlines: readonly number[],
  size: number,
  nowSeconds: number
): number {
  let k = 1;
  while (
    k < size &&
    k - 1 < deadlines.length &&
    deadlines[k - 1] <= nowSeconds
  ) {
    k += 1;
  }
  return k;
}

function resolveLeaveNowSeconds(circle: Circle, nowSeconds?: number): number {
  if (nowSeconds !== undefined) {
    return nowSeconds;
  }
  return Math.max(circle.chainTime ?? 0, Math.floor(Date.now() / 1000));
}

export interface CanLeaveResult {
  allowed: boolean;
  reason?:
    | "organizer"
    | "slotNotInFuture"
    | "alreadyLeft"
    | "notActiveOrForming";
}

/**
 * Exit rules:
 * - Forming: any non-organizer approved/pending member can leave.
 * - Active: only allowed while the member's own payout slot is strictly in the future
 *   (`slot > k` and the slot round is not settled), where `k` is the contract's
 *   time-based cursor `leaveRoundK(deadlines, size, now + LEAVE_SAFETY_MARGIN_SECONDS)`.
 *   Slot is forfeited, no refunds, debts through round `k` remain.
 */
export function canMemberLeave(
  details: CircleDetails,
  memberAddress: Address,
  nowSeconds?: number
): CanLeaveResult {
  const { circle, members } = details;
  const member = members.find((m) => sameAddr(m.address, memberAddress));
  if (!member || member.status === "left" || member.status === "removed") {
    return { allowed: false, reason: "alreadyLeft" };
  }
  if (circle.phase === "Forming") {
    if (sameAddr(circle.organizer, memberAddress)) {
      return { allowed: false, reason: "organizer" };
    }
    return { allowed: true };
  }
  if (circle.phase !== "Active") {
    return { allowed: false, reason: "notActiveOrForming" };
  }
  const now = resolveLeaveNowSeconds(circle, nowSeconds);
  const k = leaveRoundK(
    circle.deadlines,
    circle.size,
    now + LEAVE_SAFETY_MARGIN_SECONDS
  );
  const slot = getMemberSlot(circle, memberAddress);
  if (slot <= k) {
    return { allowed: false, reason: "slotNotInFuture" };
  }
  const slotRound = details.rounds.find((r) => r.round === slot);
  if (slotRound?.settled) {
    return { allowed: false, reason: "slotNotInFuture" };
  }
  return { allowed: true };
}

export interface LeaveImpact {
  allowed: boolean;
  reason?: CanLeaveResult["reason"];
  phase: Phase;
  /** Exact non-refundable USDC base units already paid by the member (forfeited on Active exit). */
  forfeitedPaidBaseUnits: string;
  /** Exact refund amount returned on exit (always "0" per CONTRACT_INTERFACE.md: no refunds). */
  refundBaseUnits: string;
  /** 1-based payout slot forfeited (0 in Forming). */
  forfeitedSlot: number;
  /** Explicit UTC deadline of the forfeited slot, if any. */
  forfeitedSlotDeadline: number | null;
  /** First exempt round after exit (`k + 1` in Active, 0 in Forming). */
  exitEffectiveRound: number;
  /** Unpaid obligations through round `k` (including open/unsettled rounds) that remain owed after leaving. */
  remainingDebtBaseUnits: string;
}

/**
 * Computes the exact financial and schedule impact of leaving the circle per CONTRACT_INTERFACE.md:
 * - Forming: 0 paid, 0 forfeited, 0 refunded, effective round 0.
 * - Active: no refunds ("0"), all prior paid contributions are forfeited, future payout slot is forfeited,
 *   effective round is `k + 1`, and unpaid obligations in rounds `1..k` (including open/unsettled rounds)
 *   remain owed after exit.
 */
export function getLeaveImpact(
  details: CircleDetails,
  memberAddress: Address,
  nowSeconds?: number
): LeaveImpact {
  const { circle } = details;
  const effectiveNow = resolveLeaveNowSeconds(circle, nowSeconds);
  const eligibility = canMemberLeave(details, memberAddress, effectiveNow);
  const totalPaid = getMemberTotalPaidBaseUnits(details, memberAddress);

  if (circle.phase === "Forming") {
    return {
      allowed: eligibility.allowed,
      reason: eligibility.reason,
      phase: circle.phase,
      forfeitedPaidBaseUnits: "0",
      refundBaseUnits: "0",
      forfeitedSlot: 0,
      forfeitedSlotDeadline: null,
      exitEffectiveRound: 0,
      remainingDebtBaseUnits: "0",
    };
  }

  const slot = getMemberSlot(circle, memberAddress);
  const slotDeadline =
    slot >= 1 ? (circle.deadlines[slot - 1] ?? null) : null;

  if (circle.phase === "Active") {
    const k = leaveRoundK(
      circle.deadlines,
      circle.size,
      effectiveNow + LEAVE_SAFETY_MARGIN_SECONDS
    );
    let unpaidCount = 0;
    for (let r = 1; r <= k; r += 1) {
      if (
        doesMemberOweRound(details, r, memberAddress) &&
        !hasMemberPaidRound(details, r, memberAddress)
      ) {
        unpaidCount += 1;
      }
    }
    const remainingDebtBaseUnits = computePotBaseUnits(
      circle.contribution,
      unpaidCount
    ).toString();

    return {
      allowed: eligibility.allowed,
      reason: eligibility.reason,
      phase: circle.phase,
      forfeitedPaidBaseUnits: totalPaid.toString(),
      refundBaseUnits: "0",
      forfeitedSlot: slot,
      forfeitedSlotDeadline: slotDeadline,
      exitEffectiveRound: k + 1,
      remainingDebtBaseUnits,
    };
  }

  const arrears = getMemberArrears(details, memberAddress);
  return {
    allowed: eligibility.allowed,
    reason: eligibility.reason,
    phase: circle.phase,
    forfeitedPaidBaseUnits: totalPaid.toString(),
    refundBaseUnits: "0",
    forfeitedSlot: slot,
    forfeitedSlotDeadline: slotDeadline,
    exitEffectiveRound: 0,
    remainingDebtBaseUnits: arrears.totalOwedBaseUnits,
  };
}

export interface StartReadiness {
  canStart: boolean;
  confirmedCount: number;
  requiredCount: number;
}

/**
 * Start is enabled only when:
 * - phase === "Forming"
 * - approved members count is in [2, memberCapacity]
 * - orderVersion >= 1 with matching payoutOrder & deadlines length
 * - EVERY approved member has confirmed the current orderVersion
 */
export function canStartCircle(details: CircleDetails): StartReadiness {
  const { circle, members } = details;
  const approved = members.filter((m) => m.status === "approved");
  const requiredCount = approved.length;
  const confirmedCount = approved.filter(
    (m) =>
      circle.orderVersion >= 1 &&
      m.confirmedOrderVersion === circle.orderVersion
  ).length;

  const validSize =
    requiredCount >= MIN_MEMBER_COUNT &&
    requiredCount <= circle.memberCapacity &&
    circle.payoutOrder.length === requiredCount &&
    circle.deadlines.length === requiredCount;

  const canStart =
    circle.phase === "Forming" &&
    circle.orderVersion >= 1 &&
    validSize &&
    confirmedCount === requiredCount;

  return { canStart, confirmedCount, requiredCount };
}

/**
 * Which event-history notice the UI must show (R5-C-01 / audit R7 D-6).
 * - "unavailable": no safe scan lower bound, so no events were read at all.
 * - "truncated": the bounded scan stopped with more events pending, so
 *   event-derived data (join requests, late flags, release confirmation) may be incomplete.
 * - null: the scan was complete (or the circle is in mock mode).
 * Contract views (paid bits, owed amounts, phase, roster) are exact in every case.
 */
export type EventHistoryNotice = "unavailable" | "truncated" | null;

export function eventHistoryNotice(
  circle: Pick<Circle, "eventHistoryAvailable" | "eventHistoryTruncated">
): EventHistoryNotice {
  if (circle.eventHistoryAvailable === false) return "unavailable";
  if (circle.eventHistoryTruncated === true) return "truncated";
  return null;
}
