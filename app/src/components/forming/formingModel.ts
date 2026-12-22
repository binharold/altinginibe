import {
  generateDeadlinesFromStart,
  generateProposalDeadlines,
} from "@/lib/schedule";
import type { Address, Circle, Member, Phase } from "@/lib/types";

export function sameAddress(a: string, b: string): boolean {
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return a.toLowerCase() === b.toLowerCase();
  }
}

/**
 * Formats an address as `0x1234…abcd` (first 6 chars + ellipsis + last 4 chars).
 * Short test addresses (<= 12 chars) are returned unchanged.
 */
export function formatShortAddress(address: string): string {
  const trimmed = address.trim();
  if (trimmed.length <= 12) return trimmed;
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
}

/**
 * The check code two people compare by phone before an approval, without the `0x` look:
 * `57D2-DFA1-4045-3DBB` (first 8 and last 8 hex digits, 64 bits). Eight digits in total (32 bits)
 * would be cheap to imitate by generating addresses until the code matches.
 */
export function formatCheckCode(address: string): string {
  const hex = address.trim().replace(/^0x/i, "").replace(/^0+(?=.)/, "").toUpperCase();
  const digits = hex.length > 16 ? hex.slice(0, 8) + hex.slice(-8) : hex;
  return digits.match(/.{1,4}/g)?.join("-") ?? address.trim();
}

/**
 * Moves the element at `index` one step up or down, returning a new array.
 * Out-of-bounds moves return a shallow copy without mutating the original.
 */
export function reorderList<T>(
  items: readonly T[],
  index: number,
  direction: "up" | "down"
): T[] {
  const next = [...items];
  const target = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || index >= next.length || target < 0 || target >= next.length) {
    return next;
  }
  const tmp = next[index];
  next[index] = next[target];
  next[target] = tmp;
  return next;
}

export interface MemberVerificationInfo {
  verified: boolean;
  source: Member["nameSource"] | "unknown";
}

/**
 * Derives Verified/Unverified status from `Member.nameVerified` and `Member.nameSource`.
 * Only members with `nameVerified === true` and source !== "unverifiable" are verified.
 */
export function getMemberVerificationInfo(
  member: Pick<Member, "nameVerified" | "nameSource">
): MemberVerificationInfo {
  const source = member.nameSource ?? "unknown";
  const verified =
    member.nameVerified === true && member.nameSource !== "unverifiable";
  return { verified, source };
}

/**
 * Badge for a member's display name: "private" for a STRK20 shadow account (private
 * mode, beta; never verified, it cannot sign), else verified / unverified.
 */
export function memberBadgeKind(
  member: Pick<Member, "nameVerified" | "nameSource">
): "verified" | "unverified" | "private" {
  if (member.nameSource === "private") return "private";
  return getMemberVerificationInfo(member).verified ? "verified" : "unverified";
}

/**
 * Returns true when slot #1 in `order` belongs to a member whose display name
 * is not signature-verified (O-2 / T-2).
 */
export function isSlotOneUnverified(
  order: readonly Address[],
  members: readonly Member[]
): boolean {
  if (order.length === 0) return false;
  const firstAddr = order[0];
  const member = members.find((m) => sameAddress(m.address, firstAddr));
  if (!member) return false;
  return !getMemberVerificationInfo(member).verified;
}

/**
 * Optional UX hint: returns true when the organizer is placed in slot #1
 * of a multi-member circle (taking a later slot builds trust with the group).
 */
export function isOrganizerInFirstSlot(
  order: readonly Address[],
  organizer: Address
): boolean {
  return order.length >= 2 && sameAddress(order[0], organizer);
}

/**
 * Contract rule (`docs/CONTRACT_INTERFACE.md`): `cancel` is callable ONLY by
 * the organizer and ONLY during the `Forming` phase.
 */
export function canShowCancelCircle(
  phase: Phase,
  isOrganizer: boolean
): boolean {
  return phase === "Forming" && isOrganizer;
}

export interface FormingWarningsInput {
  isOrganizer: boolean;
  hasProposedOrder: boolean;
  actingMember: Member | undefined;
  hasConfirmedCurrent: boolean;
  pendingMembersCount: number;
  approvedMembersCount: number;
  draftOrder: readonly Address[];
  proposedOrder: readonly Address[];
  members: readonly Member[];
  organizer: Address;
}

export interface FormingWarnings {
  showApprovalIdentityWarning: boolean;
  showConfirmIdentityWarning: boolean;
  showSlotOneUnverifiedOnPropose: boolean;
  showSlotOneUnverifiedOnConfirm: boolean;
  showOrganizerLateSlotHint: boolean;
}

export function getFormingWarnings(
  input: FormingWarningsInput
): FormingWarnings {
  const {
    isOrganizer,
    hasProposedOrder,
    actingMember,
    hasConfirmedCurrent,
    pendingMembersCount,
    approvedMembersCount,
    draftOrder,
    proposedOrder,
    members,
    organizer,
  } = input;

  return {
    showApprovalIdentityWarning: isOrganizer && pendingMembersCount > 0,
    showConfirmIdentityWarning:
      hasProposedOrder && Boolean(actingMember) && !hasConfirmedCurrent,
    showSlotOneUnverifiedOnPropose:
      isOrganizer &&
      approvedMembersCount >= 2 &&
      isSlotOneUnverified(draftOrder, members),
    showSlotOneUnverifiedOnConfirm:
      hasProposedOrder &&
      Boolean(actingMember) &&
      !hasConfirmedCurrent &&
      isSlotOneUnverified(proposedOrder, members),
    showOrganizerLateSlotHint:
      isOrganizer &&
      approvedMembersCount >= 2 &&
      isOrganizerInFirstSlot(draftOrder, organizer),
  };
}

/**
 * Builds the initial draft payout order for the organizer editor:
 * preserves the current proposed order if it matches the approved roster,
 * otherwise uses the approved members in their current roster order.
 */
export function buildInitialDraftOrder(
  circle: Pick<Circle, "payoutOrder">,
  approvedMembers: readonly Member[]
): Address[] {
  if (
    circle.payoutOrder.length === approvedMembers.length &&
    circle.payoutOrder.every((addr) =>
      approvedMembers.some((m) => sameAddress(m.address, addr))
    )
  ) {
    return [...circle.payoutOrder];
  }
  return approvedMembers.map((m) => m.address);
}

/**
 * Builds the initial draft deadlines for the organizer editor:
 * preserves existing proposed deadlines when the count matches,
 * otherwise prefills from `generateProposalDeadlines` (chain mode) or
 * `generateDeadlinesFromStart` (demo/mock mode).
 */
export function buildInitialDraftDeadlines(
  circle: Pick<
    Circle,
    "deadlines" | "periodKind" | "homeTimezone" | "localTime" | "plannedStartAt"
  >,
  approvedCount: number,
  nowSeconds: number,
  chainMode: boolean
): number[] {
  if (approvedCount < 2) return [];
  if (circle.deadlines.length === approvedCount) {
    return [...circle.deadlines];
  }
  if (chainMode) {
    return generateProposalDeadlines(
      nowSeconds,
      circle.periodKind,
      approvedCount,
      circle.homeTimezone,
      circle.localTime
    );
  }
  return generateDeadlinesFromStart(
    circle.plannedStartAt || nowSeconds,
    circle.periodKind,
    approvedCount,
    circle.homeTimezone,
    circle.localTime
  );
}
