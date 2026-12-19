export type Address = string;

/** Matches contract ABI enum PeriodKind: Weekly (0), Monthly (1). */
export type PeriodKind = "Weekly" | "Monthly";

/** Matches contract ABI enum Phase: Forming (0), Active (1), Completed (2), Cancelled (3). */
export type Phase = "Forming" | "Active" | "Completed" | "Cancelled";

/**
 * "rotating": CircleVault, each round's pot goes to one member in the agreed order.
 * "savings": SavingsVault (date-locked mode), everyone's own savings stay locked until one
 * unlock date and then go back to their owner only.
 */
export type CircleMode = "rotating" | "savings";

export type MembershipStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "removed"
  | "left";

export interface Circle {
  id: string;
  /** Absent means "rotating" (every circle created before the savings mode existed). */
  mode?: CircleMode;
  requiresInviteTicket?: boolean;
  /** On-chain CircleVault contract address, verified against factory.is_circle(). */
  vaultAddress: Address;
  /** Off-chain invite code carried alongside vaultAddress in invite links. */
  inviteCode: string;
  name: string;
  organizer: Address;
  /** ERC-20 token contract address fixed by the factory (6-decimal mock USDC on testnet). */
  token: Address;
  tokenSymbol: "USDC";
  /** Maximum capacity chosen at create_circle (2..MAX_MEMBERS). */
  memberCapacity: number;
  /** Active circle size = number of approved members = number of rounds (2..memberCapacity). */
  size: number;
  /** Token amount in 6-decimal integer base units (no floats, e.g. "100000000" = 100 USDC). */
  contribution: string;
  periodKind: PeriodKind;
  /** IANA timezone used to compute the explicit deadline schedule. */
  homeTimezone: string;
  /** Local wall-clock time (HH:MM) in homeTimezone used for deadlines. */
  localTime: string;
  /** Unix timestamp in seconds (UTC) when start() ran; 0 before start. */
  startedAt: number;
  /** Planned start timestamp (UTC seconds) shown while phase is Forming. */
  plannedStartAt?: number;
  /** Contract grace window in seconds (86400s = 24h). */
  graceSeconds: number;
  phase: Phase;
  /** 1-based current round; 0 before start and on completion. */
  currentRound: number;
  /** Incremented on every set_payout_order(order, deadlines); every approved member must confirm. */
  orderVersion: number;
  /** Fixed payout order: index (r - 1) is the recipient for 1-based round r. */
  payoutOrder: Address[];
  /** Explicit per-round UTC deadline timestamps (seconds); index (r - 1) is round r's deadline. */
  deadlines: number[];
  /** Latest block timestamp when this snapshot was read (chain mode only). */
  chainTime?: number;
  /** False when the off-chain name/timezone could not be loaded (chain mode only). */
  metadataAvailable?: boolean;
  /**
   * Chain mode: false when vault events could not be scanned (no safe lower bound,
   * R5-C-01). Pending join requests, late flags and some payout releases are then
   * unknown, not empty. Contract views (paid bits, owed amounts, phase) stay exact.
   */
  eventHistoryAvailable?: boolean;
  /**
   * Chain mode (audit R7 D-6): true when the vault event scan hit its page bound
   * (50 × 500 events) with more events still pending. Event-derived data (pending
   * join requests, late flags, payout-release confirmation) may then be incomplete;
   * missing entries are reported as unknown, never as "absent". Contract views
   * (paid bits, owed amounts, phase, roster) stay exact.
   * Also true while Forming when some join requesters were not checked with is_pending
   * because of the read caps (R8 round 3 F1: MAX_UNCLAIMED_PENDING_CHECKS for requesters
   * without a metadata claim, including every requester when metadata is unavailable,
   * and MAX_CLAIMED_PENDING_CHECKS), so the pending join-request list may be incomplete.
   */
  eventHistoryTruncated?: boolean;
}

export interface Member {
  address: Address;
  displayName: string;
  status: MembershipStatus;
  /** Highest order_version confirmed by this member (0 = not yet confirmed). */
  confirmedOrderVersion: number;
  /**
   * 0 if active. If > 0, member exited after start (only allowed while their own slot is in the future);
   * their future slot is forfeited, no refunds are issued, and prior unpaid debts remain.
   */
  exitEffectiveRound: number;
  /** Chain mode: display name came from a signature-verified claim. */
  nameVerified?: boolean;
  /**
   * Chain mode: where the display name came from. "private" = STRK20 shadow account
   * (private mode, beta): keyless, so never verified by a signature.
   */
  nameSource?: "signature" | "unverifiable" | "seed" | "private";
  /** Chain mode: an invite claim exists for this address. */
  claimMatched?: boolean;
}

export interface Contribution {
  /** 1-based round number. */
  round: number;
  member: Address;
  paid: boolean;
  /** null = unknown (chain mode without event history); never read null as "on time". */
  late: boolean | null;
  /** Unix timestamp in seconds (UTC) when paid. */
  paidAt?: number;
}

export interface RoundState {
  /** 1-based round number. */
  round: number;
  recipient: Address;
  /** Explicit UTC deadline timestamp (seconds) for this round. */
  deadline: number;
  /** Chain mode: opening timestamp (previous deadline, or start). */
  opensAt?: number;
  /** Chain mode: deadline + grace; contributions close here. */
  closesAt?: number;
  /** True once all required payers have paid or the round has been settled. */
  settled: boolean;
  /** True when this round's recipient exited before their slot opened. */
  forfeited?: boolean;
  /** Recorded payout owed to the recipient in 6-decimal integer base units. */
  payoutOwed: string;
  /**
   * True after release_payout(r) transfers payoutOwed to the recipient.
   * null = unknown (chain mode without event history); never read null as "not released".
   */
  payoutReleased: boolean | null;
  /** Number of members expected to pay in this round (recipient does not pay). */
  expectedPayers: number;
  /** Number of expected payers who have paid this round. */
  paidCount: number;
}

export interface MemberArrears {
  member: Address;
  /** Unpaid 1-based rounds (strictly before or at currentRound) where the member owes. */
  unpaidRounds: number[];
  /** Exact total owed in 6-decimal integer base units. */
  totalOwedBaseUnits: string;
}

export interface CircleDetails {
  circle: Circle;
  members: Member[];
  contributions: Contribution[];
  rounds: RoundState[];
  /** Date-locked savings state; set only when circle.mode is "savings" (rounds is then empty). */
  savings?: SavingsState;
}

/** One savings round as the vault reports it (round_info). */
export interface SavingsRoundSummary {
  round: number;
  opensAt: number;
  deadline: number;
  /** Members who paid this round so far. */
  payers: number;
  /** Collected in this round, 6-decimal base units. */
  totalBaseUnits: string;
}

export interface SavingsState {
  /** Unlock date (Unix seconds) every member confirmed; 0 while no schedule is proposed. */
  unlockAt: number;
  /** Rounds in the proposed (Forming) or frozen (after start) schedule; 0 without a proposal. */
  roundCount: number;
  /** schedule_version: bumped by every set_schedule; members confirm this exact version. */
  scheduleVersion: number;
  /** Sum of every member's collected, unreleased savings (base units). */
  totalSavedBaseUnits: string;
  /** Per member address (normalized lowercase hex): collected, unreleased savings (base units). */
  savedOf: Record<string, string>;
  /** Per member address: amount already released to that member (mock and event history). */
  releasedOf: Record<string, string>;
  /** Opened rounds, oldest first. */
  rounds: SavingsRoundSummary[];
}

export interface CreateSavingsCircleInput {
  name: string;
  /** Maximum member capacity (2..30). */
  memberCapacity: number;
  /** Human-readable USDC amount per period (e.g. "50"), parsed strictly without floats. */
  contributionUsdc: string;
  periodKind: PeriodKind;
  homeTimezone: string;
  localTime: string;
  /** First deadline civil date (YYYY-MM-DD) in homeTimezone. */
  firstDeadlineDate: string;
  /** Number of contribution rounds (1..60). */
  roundCount: number;
  /** Whole days from the last deadline to the unlock date (1..7 weekly, 1..31 monthly). */
  unlockDelayDays: number;
  /** Organizer's display name (also their name inside the circle). */
  organizerDisplayName: string;
}

export interface CreateCircleInput {
  name: string;
  /** Maximum member capacity (2..30). */
  memberCapacity: number;
  /** Human-readable USDC amount per period (e.g. "100"), parsed strictly without floats. */
  contributionUsdc: string;
  periodKind: PeriodKind;
  /** Circle home IANA timezone (default: organizer's device timezone). */
  homeTimezone: string;
  /** First round deadline civil date (YYYY-MM-DD) in homeTimezone. */
  firstDeadlineDate: string;
  /** Local wall-clock time (HH:MM) in homeTimezone. */
  localTime: string;
  /** Planned start timestamp in Unix seconds (UTC) before start() freezes startedAt. */
  plannedStartAt: number;
  /** Ordered list of at least 2 member display names (fixed payout order). */
  memberNames: string[];
  /** 0-based index of the organizer inside memberNames (defaults to 0). */
  organizerSlotIndex?: number;
  /** Chain mode: organizer's display name for the off-chain metadata. */
  organizerDisplayName?: string;
  /** Chain mode: organizer also requests and approves their own membership (default true). */
  organizerIsMember?: boolean;
}
