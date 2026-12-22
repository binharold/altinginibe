import type { SignedInviteTicket } from "./contract/inviteTicket";
import type { ContractCall } from "./contract/callBuilder";
import type {
  Address,
  CircleDetails,
  Contribution,
  CreateCircleInput,
  CreateSavingsCircleInput,
} from "./types";

export interface InviteLookupResult {
  /** True only if factory.is_circle(vaultAddress) returned true. */
  verifiedVault: boolean;
  /** True if the invite code matches the circle's off-chain invite code. */
  validInviteCode: boolean;
  details: CircleDetails | null;
}

export interface PayContributionResult {
  contribution: Contribution;
  /** Exact multicall built for this payment (asserts approve == contribution). */
  calls: ContractCall[];
  /** True if the round is settled, false if not, undefined when chain state could not be read. */
  roundSettled?: boolean;
  /**
   * True if PayoutReleased was observed and payoutOwed is 0, false if not,
   * null/undefined when unknown (e.g. event history unavailable).
   */
  payoutReleased?: boolean | null;
  /**
   * True when our transaction failed but the chain already shows this payment
   * (e.g. the receipt wait failed after inclusion, or another device paid first).
   * The UI treats it as paid; nothing was charged twice.
   */
  alreadyOnChain?: boolean;
}

/**
 * Abstraction over circle factory and vault state and actions.
 * Implementations: MockCircleService (simulated, default) and StarknetCircleService
 * (on-chain reads through RPC, writes through the connected wallet).
 */
export interface CircleService {
  /** Mirrors factory.is_circle(vault) -> bool. */
  isCircle(vaultAddress: Address): Promise<boolean>;

  /** Last circle used on this device; null when there is none (chain mode). */
  getDefaultCircle(): Promise<CircleDetails | null>;
  /** Clock used by the contract (latest block timestamp in chain mode). */
  getChainTime(): Promise<number>;
  getCircle(circleIdOrVault: string): Promise<CircleDetails | null>;
  getCircleByInvite(
    vaultAddress: Address,
    inviteCode?: string | null
  ): Promise<InviteLookupResult>;

  createCircle(
    input: CreateCircleInput,
    organizerAddress: Address
  ): Promise<CircleDetails>;

  // Forming phase
  requestJoin(
    circleId: string,
    member: { address: Address; displayName: string; ticket?: SignedInviteTicket }
  ): Promise<CircleDetails>;
  approveMember(
    circleId: string,
    memberAddress: Address
  ): Promise<CircleDetails>;
  /**
   * The organizer's own join right after creating the circle, safe to repeat (Bulgu 5): sends
   * only the missing request_join / approve_member, and no second name claim.
   */
  ensureOrganizerJoined(circleId: string): Promise<CircleDetails>;
  rejectRequest(
    circleId: string,
    memberAddress: Address
  ): Promise<CircleDetails>;
  removeMember(
    circleId: string,
    memberAddress: Address
  ): Promise<CircleDetails>;
  setPayoutOrder(
    circleId: string,
    order: Address[],
    deadlines: number[]
  ): Promise<CircleDetails>;
  confirmOrder(
    circleId: string,
    memberAddress: Address,
    orderVersion: number
  ): Promise<CircleDetails>;
  startCircle(circleId: string): Promise<CircleDetails>;
  cancelCircle(circleId: string): Promise<CircleDetails>;

  // Active / Completed phase
  payContribution(
    circleId: string,
    round: number,
    memberAddress: Address
  ): Promise<PayContributionResult>;
  payArrears(
    circleId: string,
    round: number,
    memberAddress: Address
  ): Promise<PayContributionResult>;
  settleRound(circleId: string, round: number): Promise<CircleDetails>;
  /** One tap for anyone after the grace period: settles the round and sends its pot to the fixed recipient. */
  closeRound(circleId: string, round: number): Promise<CircleDetails>;
  releasePayout(circleId: string, round: number): Promise<CircleDetails>;
  leaveCircle(
    circleId: string,
    memberAddress: Address
  ): Promise<CircleDetails>;

  buildInviteUrl(
    vaultAddress: Address,
    inviteCode: string,
    origin?: string
  ): string;

  // Date-locked savings mode (SavingsVault). Forming calls shared with the rotating vault
  // (requestJoin, approveMember, rejectRequest, removeMember, startCircle, cancelCircle,
  // leaveCircle) work for both modes.

  /** True when this service can create savings circles (chain mode needs the savings factory). */
  savingsAvailable(): boolean;
  createSavingsCircle(
    input: CreateSavingsCircleInput,
    organizerAddress: Address
  ): Promise<CircleDetails>;
  /**
   * Organizer's join, initial schedule and confirmation after creating a savings vault,
   * safe to repeat after a SessionRefreshError without deploying a second vault.
   */
  finishSavingsSetup(
    circleId: string,
    organizerAddress: Address,
    schedule?: { deadlines: number[]; unlockAt: number }
  ): Promise<CircleDetails>;
  /** Organizer, Forming: propose deadlines and unlock date (bumps the schedule version). */
  setSavingsSchedule(
    circleId: string,
    deadlines: number[],
    unlockAt: number
  ): Promise<CircleDetails>;
  /** Approved member, Forming: confirm this exact schedule version. */
  confirmSavingsSchedule(
    circleId: string,
    memberAddress: Address,
    scheduleVersion: number
  ): Promise<CircleDetails>;
  /** Eligible member, Active: pay one opened round (late payment allowed until unlock). */
  contributeSavings(
    circleId: string,
    round: number,
    memberAddress: Address
  ): Promise<CircleDetails>;
  /** Anyone, from the unlock date: release `member`'s own savings to that member. */
  releaseSavings(circleId: string, memberAddress: Address): Promise<CircleDetails>;
}
