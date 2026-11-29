import type { Address, CircleDetails } from "./types";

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
 * - none:       no active round (Forming / Completed / Cancelled)
 * - notOpenYet: round opens in the future (contract would reject with TOO_EARLY)
 * - signIn:     no connected wallet; show "Sign in to pay"
 * - notMember:  connected wallet is not a current member; read-only
 * - left:       connected member has exited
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
  | "pay";

export interface HomeActions {
  payState: PayState;
  /** Round open instant (UTC seconds) when payState is "notOpenYet". */
  opensAt: number | null;
  /** Connected wallet that is a current, non-exited member. */
  isMember: boolean;
  isOrganizer: boolean;
  canInvite: boolean;
  /** Permissionless calls, but they still need a signer. */
  canSettle: boolean;
  canRelease: boolean;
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
  const isMember = Boolean(member && member.status === "approved" && !hasLeft);
  const isOrganizer = Boolean(address && sameAddress(circle.organizer, address));

  const isActiveRound = circle.phase === "Active" && circle.currentRound >= 1;
  const roundState = isActiveRound
    ? rounds.find((r) => r.round === circle.currentRound)
    : undefined;
  const nowSeconds = circle.chainTime ?? fallbackNowSeconds;

  let payState: PayState;
  let opensAt: number | null = null;
  if (!isActiveRound) {
    payState = "none";
  } else if (roundState?.opensAt !== undefined && nowSeconds < roundState.opensAt) {
    // Nobody can pay yet (contract: TOO_EARLY), so this wins for every viewer.
    payState = "notOpenYet";
    opensAt = roundState.opensAt;
  } else if (!connected) {
    payState = "signIn";
  } else if (hasLeft) {
    payState = "left";
  } else if (!isMember) {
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
    isMember,
    isOrganizer,
    canInvite: isOrganizer,
    canSettle: connected,
    canRelease: connected,
  };
}
