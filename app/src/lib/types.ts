export type Address = string;

/** Matches contract ABI enum PeriodKind: Weekly (0) = 604800s, Monthly (1) = 2592000s. */
export type PeriodKind = "Weekly" | "Monthly";

/** Matches contract ABI enum Phase: Forming (0), Active (1), Completed (2), Cancelled (3). */
export type Phase = "Forming" | "Active" | "Completed" | "Cancelled";

export interface Circle {
  id: string;
  name: string;
  organizer: Address;
  /** ERC-20 token contract address (6-decimal mock USDC on testnet). */
  token: Address;
  tokenSymbol: "USDC";
  /** Integer member capacity >= 2 (matches contract member_count: u16). */
  memberCount: number;
  /** Token amount in 6-decimal integer base units (no floats, e.g. "100000000" = 100 USDC). */
  contribution: string;
  periodKind: PeriodKind;
  /** Unix timestamp in seconds (UTC) when start() ran; 0 before start. */
  startedAt: number;
  /** Optional planned start timestamp (UTC seconds) shown while phase is Forming. */
  plannedStartAt?: number;
  /** Contract grace window in seconds (86400s). */
  graceSeconds: number;
  phase: Phase;
  /** 1-based current slot; 0 before start and on completion. */
  currentRound: number;
  /** Fixed payout order: index (r - 1) is the recipient for 1-based slot r. */
  payoutOrder: Address[];
}

export interface Member {
  address: Address;
  displayName: string;
  approved: boolean;
  /** First exempt 1-based round after leaving (0 means active / no exit). */
  exitEffectiveRound: number;
}

export interface Contribution {
  /** 1-based slot number. */
  round: number;
  member: Address;
  paid: boolean;
  late: boolean;
  /** Unix timestamp in seconds (UTC) when paid. */
  paidAt?: number;
}

export interface CircleDetails {
  circle: Circle;
  members: Member[];
  contributions: Contribution[];
}

export interface CreateCircleInput {
  name: string;
  /** Human-readable USDC amount per period (e.g. "100"), parsed strictly without floats. */
  contributionUsdc: string;
  periodKind: PeriodKind;
  /** Planned start timestamp in Unix seconds (UTC) before start() freezes startedAt. */
  plannedStartAt: number;
  /** Ordered list of at least 2 member display names (fixed payout order). */
  memberNames: string[];
}
