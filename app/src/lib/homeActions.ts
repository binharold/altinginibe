import type { Address, Circle, CircleDetails, Contribution, Member, RoundState } from "./types";

/**
 * Which actions the home screen may offer to the current viewer (pure; unit-tested).
 *
 * The contract is the real gate; this only avoids offering a button that cannot
 * work (no signer) or that the contract would reject (non-member, recipient,
 * already paid, TOO_EARLY before the round opens).
 */

export interface HomeViewer {
  /** True only when a wallet session can sign (mock, devnet persona or passkey). */
  connected: boolean;
  address: Address | null;
}

/**
 * Current-round payment state for the viewer (first match wins):
 * - none:       no active openable round (Forming / Completed / Cancelled / settled / forfeited)
 * - notOpenYet: round opens in the future (contract would reject with TOO_EARLY)
 * - closed:     grace window ended (now >= closesAt); round awaits settlement before arrears
 * - signIn:     no connected wallet; show "Sign in to pay"
 * - left:       connected member exited and is exempt from this round (currentRound >= exitEffectiveRound)
 * - notMember:  connected wallet is not a current member; read-only
 * - recipient:  viewer receives this round's pot
 * - paid:       viewer already paid this round
 * - pay:        show the Pay button
 */
export type PayState =
  | "none"
  | "signIn"
  | "notMember"
  | "left"
  | "recipient"
  | "paid"
  | "notOpenYet"
  | "closed"
  | "pay";

export interface HomeActions {
  payState: PayState;
  /** Round open instant (UTC seconds) when payState is "notOpenYet". */
  opensAt: number | null;
  /**
   * When payState is "closed": the next open round this member still has to pay, else null. The
   * contract takes that payment while the overdue round waits to be closed.
   */
  nextPayableRound: number | null;
  /** Connected wallet that is a current, non-exited member. */
  isMember: boolean;
  /** Connected wallet that has exited the circle (status "left" or exitEffectiveRound > 0). */
  hasLeft: boolean;
  isOrganizer: boolean;
  canInvite: boolean;
  /** Permissionless calls, but they still need a signer. */
  canSettle: boolean;
  canRelease: boolean;
}

/**
 * Per CONTRACT_INTERFACE.md predicate 5: anyone may settle the unsettled head round
 * once its grace window ends (now >= closesAt), OR once it has opened and is already
 * fully funded (including a 0-payer round after exits).
 */
export function isRoundSettleable(
  round: RoundState,
  circle: Pick<Circle, "phase" | "currentRound">,
  canSettle: boolean,
  nowSeconds: number
): boolean {
  if (!canSettle || circle.phase !== "Active") return false;
  if (round.round !== circle.currentRound || round.settled) return false;
  if (round.closesAt !== undefined && nowSeconds >= round.closesAt) return true;
  if (
    round.opensAt !== undefined &&
    nowSeconds >= round.opensAt &&
    round.paidCount >= round.expectedPayers
  ) {
    return true;
  }
  return false;
}

/**
 * First round after the current one that is open now and that `address` still has to pay
 * (CONTRACT_INTERFACE predicates 2 to 4), or null. Rounds without on-chain times never match.
 */
function findNextPayableRound(
  details: CircleDetails,
  member: Member,
  nowSeconds: number
): number | null {
  const { circle, contributions, rounds } = details;
  const exit = member.exitEffectiveRound;
  if (member.status !== "approved" && !(member.status === "left" && exit > 0)) return null;
  const next = rounds
    .filter(
      (r) =>
        r.round > circle.currentRound &&
        !r.settled &&
        !r.forfeited &&
        r.opensAt !== undefined &&
        r.closesAt !== undefined &&
        nowSeconds >= r.opensAt &&
        nowSeconds < r.closesAt &&
        (exit === 0 || r.round < exit) &&
        !sameAddress(r.recipient, member.address) &&
        !contributions.some((c) => c.round === r.round && c.paid && sameAddress(c.member, member.address))
    )
    .map((r) => r.round);
  return next.length > 0 ? Math.min(...next) : null;
}

/** Starknet addresses compare by value (leading zeros may differ between sources). */
export function sameAddress(a?: Address | null, b?: Address | null): boolean {
  if (!a || !b) return false;
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return a.toLowerCase() === b.toLowerCase();
  }
}

/** Merge the member's confirmed payment while preserving the last known round and payout state. */
export function withConfirmedContribution(details: CircleDetails, payment: Contribution): CircleDetails {
  const index = details.contributions.findIndex(
    (entry) => entry.round === payment.round && sameAddress(entry.member, payment.member)
  );
  const prior = details.contributions[index];
  if (prior?.paid && prior.late !== null) return details;
  const contributions = [...details.contributions];
  if (index >= 0) contributions[index] = payment;
  else contributions.push(payment);
  return { ...details, contributions };
}

export function getHomeActions(
  details: CircleDetails,
  viewer: HomeViewer,
  fallbackNowSeconds: number = Math.floor(Date.now() / 1000)
): HomeActions {
  const { circle, members, contributions, rounds } = details;
  const connected = viewer.connected && Boolean(viewer.address);
  const address = connected ? viewer.address : null;

  const member = address ? members.find((m) => sameAddress(m.address, address)) : undefined;
  const hasLeft = Boolean(member && (member.status === "left" || member.exitEffectiveRound > 0));
  // Per CONTRACT_INTERFACE.md predicates 3-4: exit is effective at exitEffectiveRound,
  // so a member who exited during the current round (currentRound < exitEffectiveRound)
  // still owes the current round and must be able to pay it.
  const exemptFromCurrentRound = Boolean(
    hasLeft &&
      member &&
      (member.exitEffectiveRound === 0 || circle.currentRound >= member.exitEffectiveRound)
  );
  const isMember = Boolean(member && member.status === "approved" && !hasLeft);
  const isEligibleMember = Boolean(
    member && (member.status === "approved" || member.status === "left") && !exemptFromCurrentRound
  );
  const isOrganizer = Boolean(address && sameAddress(circle.organizer, address));

  const isActiveRound = circle.phase === "Active" && circle.currentRound >= 1;
  const roundState = isActiveRound
    ? rounds.find((r) => r.round === circle.currentRound)
    : undefined;
  const nowSeconds = circle.chainTime ?? fallbackNowSeconds;

  let payState: PayState;
  let opensAt: number | null = null;
  if (!isActiveRound || roundState?.settled || roundState?.forfeited) {
    payState = "none";
  } else if (roundState?.opensAt !== undefined && nowSeconds < roundState.opensAt) {
    // Nobody can pay yet (contract: TOO_EARLY), so this wins for every viewer.
    payState = "notOpenYet";
    opensAt = roundState.opensAt;
  } else if (roundState?.closesAt !== undefined && nowSeconds >= roundState.closesAt) {
    // Grace window ended (contract: WRONG_ROUND on contribute); awaits settle_round then arrears.
    payState = "closed";
  } else if (!connected) {
    payState = "signIn";
  } else if (exemptFromCurrentRound) {
    payState = "left";
  } else if (!isEligibleMember) {
    payState = "notMember";
  } else if (sameAddress(circle.payoutOrder[circle.currentRound - 1], address)) {
    payState = "recipient";
  } else if (
    contributions.some(
      (c) => c.round === circle.currentRound && c.paid && sameAddress(c.member, address)
    )
  ) {
    payState = "paid";
  } else {
    payState = "pay";
  }

  return {
    payState,
    opensAt,
    nextPayableRound:
      payState === "closed" && member ? findNextPayableRound(details, member, nowSeconds) : null,
    isMember,
    hasLeft,
    isOrganizer,
    canInvite: isOrganizer && circle.phase === "Forming",
    canSettle: connected,
    canRelease: connected,
  };
}
