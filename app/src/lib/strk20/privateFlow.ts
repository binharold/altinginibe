/**
 * Pure view model for private mode (beta): which step the private-mode panel shows and
 * which private actions a circle allows. No I/O, so every state is unit-tested.
 */
import { sameFelt } from "../chain/config";
import type { CircleDetails, Phase } from "../types";
import type { PrivateModeAvailability } from "./config";

export type PrivateStep =
  /** Flag off or unsupported network: render nothing, Cartridge flow only. */
  | "off"
  /** The warning screen has not been accepted on this device. */
  | "intro"
  /** No Starknet Wallet Standard wallet is installed. */
  | "noWallet"
  /** Wallets found; none connected for private mode. */
  | "chooseWallet"
  | "connecting"
  /** Connected, but this circle's shadow identity is not resolved yet. */
  | "needsBinding"
  | "binding"
  /** The wallet has no STRK20 registration yet (shield something first). */
  | "notRegistered"
  /** A connect or bind attempt failed (see errorKey). */
  | "error"
  /** This circle's shadow identity is the active signer. */
  | "ready";

export interface PrivateFlowInput {
  availability: PrivateModeAvailability;
  acknowledged: boolean;
  walletCount: number;
  connection: "none" | "connecting" | "connected";
  /** Vault the active shadow signer belongs to, if any. */
  boundVault: string | null;
  /** Vault the current page shows. */
  viewedVault: string | null;
  binding: boolean;
  errorKey: string | null;
}

export function privateStep(input: PrivateFlowInput): PrivateStep {
  if (input.availability !== "on") return "off";
  if (!input.acknowledged) return "intro";
  if (input.connection === "connecting") return "connecting";
  if (input.binding) return "binding";
  if (input.errorKey === "PRIVATE_NOT_REGISTERED") return "notRegistered";
  if (input.errorKey) return "error";
  if (input.connection === "none") return input.walletCount > 0 ? "chooseWallet" : "noWallet";
  if (input.viewedVault && input.boundVault && sameFelt(input.viewedVault, input.boundVault)) {
    return "ready";
  }
  return "needsBinding";
}

export type PrivateMembership = "none" | "pending" | "member" | "left";

export interface PrivateCircleState {
  phase: Phase;
  membership: PrivateMembership;
  /** Public token balance of the shadow account, null while unknown. */
  shadowBalance: bigint | null;
  /** Rounds paid to the shadow account whose payout is still owed. */
  releasableRounds: readonly number[];
}

export interface PrivateCircleActions {
  /** Offer "Join privately": the shadow account is not pending or a member yet. */
  canJoin: boolean;
  /** Offer "Return to private balance": there is a pot to collect. */
  canReturnToPrivate: boolean;
}

export function privateCircleActions(state: PrivateCircleState): PrivateCircleActions {
  const hasBalance = state.shadowBalance !== null && state.shadowBalance > BigInt(0);
  return {
    canJoin: state.phase === "Forming" && state.membership === "none",
    canReturnToPrivate:
      state.membership !== "none" && (hasBalance || state.releasableRounds.length > 0),
  };
}

/** Membership of `address` in loaded circle details. */
export function membershipOf(details: CircleDetails, address: string | null): PrivateMembership {
  if (!address) return "none";
  const member = details.members.find((m) => sameFelt(m.address, address));
  if (!member) return "none";
  if (member.status === "pending") return "pending";
  if (member.status === "left" || member.exitEffectiveRound > 0) return "left";
  return member.status === "approved" ? "member" : "none";
}

/** Rounds whose recipient is `address`, settled, with a positive payout still owed. */
export function releasableRoundsFor(details: CircleDetails, address: string | null): number[] {
  if (!address) return [];
  return details.rounds
    .filter((r) => r.settled && !r.forfeited && sameFelt(r.recipient, address))
    .filter((r) => {
      try {
        return BigInt(r.payoutOwed) > BigInt(0);
      } catch {
        return false;
      }
    })
    .map((r) => r.round);
}
