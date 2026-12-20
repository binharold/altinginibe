/**
 * Pure view model for private mode (beta): which step the private-mode panel shows and
 * which private actions a circle allows. No I/O, so every state is unit-tested.
 */
import { sameFelt } from "../chain/config";
import { CONTRACT_CONSTANTS } from "../contract/names";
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

/**
 * True when a public shield of `amount` is exactly 1..MAX_MEMBERS contributions of this circle
 * (all in token base units). The deposit leg of a shield is public, and every member pays the
 * same fixed amount, so such a deposit shortly before a payment is the "distinctive amount"
 * pattern the STRK20 privacy limits describe: it can link the main wallet to the circle's
 * private identity. The testnet shield tool asks for a second tap first. Unknown or zero
 * contributions never warn.
 */
export function shieldAmountMatchesContribution(amount: bigint, contribution: bigint | null): boolean {
  if (contribution === null || contribution <= BigInt(0) || amount <= BigInt(0)) return false;
  if (amount % contribution !== BigInt(0)) return false;
  return amount / contribution <= BigInt(CONTRACT_CONSTANTS.MAX_MEMBERS);
}

/** A contribution in base units from circle details, or null when absent or unreadable. */
export function contributionOf(details: CircleDetails | null): bigint | null {
  const raw = details?.circle.contribution;
  if (typeof raw !== "string" || !/^\d{1,78}$/.test(raw)) return null;
  const value = BigInt(raw);
  return value > BigInt(0) ? value : null;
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

/**
 * PR1 review O2: the parts of the circle that can change the shadow account's public
 * token balance, as one string for effect dependencies. Routine polling hands the panel
 * new objects with the same values; the balance is read again only when this changes.
 */
export function shadowBalanceKey(details: CircleDetails | null, address: string | null): string {
  if (!details || !address) return "";
  const rounds = details.rounds
    .map((r) => {
      const released = r.payoutReleased === null ? "?" : r.payoutReleased ? "1" : "0";
      return `${r.round}:${r.settled ? 1 : 0}:${r.forfeited ? 1 : 0}:${r.payoutOwed}:${released}`;
    })
    .join(",");
  // Paid flags, not only the number of entries: readDetails lists every eligible payer of an
  // opened round up front, so another member's pay_arrears straight to this identity flips an
  // existing entry to paid without changing the count, settlement or payout_owed.
  const paid = details.contributions.filter((c) => c.paid).length;
  return [details.circle.phase, membershipOf(details, address), `${details.contributions.length}/${paid}`, rounds].join("|");
}

export type ShadowBalanceRecord =
  | { key: string; status: "loaded"; balance: bigint }
  | { key: string; status: "error" };

export type ShadowBalanceView =
  | { status: "idle"; balance: null }
  | { status: "loading"; balance: null }
  | { status: "loaded"; balance: bigint }
  | { status: "error"; balance: null };

/** Identity key for one shadow-balance fetch (scopes results to one shadow address and refresh). */
export function shadowBalanceRequestKey(
  mode: "join" | "home",
  shadowAddress: string | null,
  balanceKey: string,
  balanceNonce: number
): string | null {
  if (mode !== "home" || !shadowAddress) return null;
  return `${shadowAddress.toLowerCase()}|${balanceKey}|${balanceNonce}`;
}

/**
 * Resolves the UI state for the shadow account's public token balance without
 * conflating "loading" and "error" or carrying a previous circle's balance over.
 */
export function resolveShadowBalanceView(
  requestKey: string | null,
  record: ShadowBalanceRecord | null
): ShadowBalanceView {
  if (!requestKey) return { status: "idle", balance: null };
  if (!record || record.key !== requestKey) return { status: "loading", balance: null };
  if (record.status === "error") return { status: "error", balance: null };
  return { status: "loaded", balance: record.balance };
}

const NICKNAME_ADJECTIVES = [
  "Calm",
  "Bright",
  "Swift",
  "Quiet",
  "Brave",
  "Kind",
  "Lucky",
  "Steady",
  "Bold",
  "Gentle",
  "Sunny",
  "Clever",
] as const;
const NICKNAME_NOUNS = [
  "Falcon",
  "Otter",
  "Cedar",
  "River",
  "Harbor",
  "Lynx",
  "Maple",
  "Comet",
  "Robin",
  "Fox",
  "Willow",
  "Heron",
] as const;

function secureRandom(): number {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return buf[0] / 2 ** 32;
}

/**
 * PR1 review A2: a random nickname such as "Calm Otter 42". The private member's name is
 * visible next to their shadow address to everyone with the invite link and to this
 * app's server, so a real name (or one used elsewhere) can undo the unlinkability.
 */
export function suggestPrivateNickname(random: () => number = secureRandom): string {
  const pick = (list: readonly string[]) => list[Math.min(list.length - 1, Math.floor(random() * list.length))];
  const number = 10 + Math.min(89, Math.floor(random() * 90));
  return `${pick(NICKNAME_ADJECTIVES)} ${pick(NICKNAME_NOUNS)} ${number}`;
}
