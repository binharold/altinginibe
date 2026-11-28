export type Address = string;

export type PeriodKind = "weekly" | "monthly";

export type CircleStatus = "forming" | "active" | "completed" | "cancelled";

export interface Circle {
  id: string;
  name: string;
  organizer: Address;
  tokenSymbol: "USDC";
  /** Token amount in smallest units (6 decimals, e.g. "100000000" = 100 USDC). */
  contribution: string;
  periodKind: PeriodKind;
  maxMembers: number;
  /** Unix timestamp in seconds (UTC). */
  startTime: number;
  graceSeconds: number;
  status: CircleStatus;
  /** 0-indexed current round. */
  currentRound: number;
  payoutOrder: Address[];
}

export interface Member {
  address: Address;
  displayName: string;
  joined: boolean;
  exited: boolean;
}

export interface Contribution {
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
  /** Human-readable USDC amount per period (e.g. "100"). */
  contributionUsdc: string;
  periodKind: PeriodKind;
  /** Unix timestamp in seconds (UTC). */
  startTime: number;
  /** Ordered list of member display names (fixed payout order, no lottery). */
  memberNames: string[];
}
