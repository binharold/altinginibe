/**
 * Single source of truth for every on-chain Starknet entrypoint, view function,
 * event, error, and protocol constant referenced by the frontend.
 *
 * Keep all on-chain identifiers here so any contract ABI rename is a one-file change.
 */

export const ERC20_ENTRYPOINTS = {
  approve: "approve",
  balanceOf: "balance_of",
  allowance: "allowance",
} as const;

export const FACTORY_ENTRYPOINTS = {
  createCircle: "create_circle",
  isCircle: "is_circle",
  getToken: "get_token",
} as const;

export const VAULT_ENTRYPOINTS = {
  // Forming phase
  requestJoin: "request_join",
  approveMember: "approve_member",
  rejectRequest: "reject_request",
  removeMember: "remove_member",
  leave: "leave",
  setPayoutOrder: "set_payout_order",
  confirmOrder: "confirm_order",
  start: "start",

  // Active phase
  contribute: "contribute",
  releasePayout: "release_payout",

  // Views
  getConfig: "get_config",
  getPhase: "get_phase",
  getOrderVersion: "get_order_version",
  getMemberState: "get_member_state",
  getRoundState: "get_round_state",
  getDeadline: "get_deadline",
  hasConfirmedOrder: "has_confirmed_order",
  hasPaid: "has_paid",
  owesRound: "owes_round",
} as const;

export const CONTRACT_EVENTS = {
  circleCreated: "CircleCreated",
  joinRequested: "JoinRequested",
  memberApproved: "MemberApproved",
  requestRejected: "RequestRejected",
  memberRemoved: "MemberRemoved",
  memberLeft: "MemberLeft",
  payoutOrderProposed: "PayoutOrderProposed",
  orderConfirmed: "OrderConfirmed",
  circleStarted: "CircleStarted",
  contributionPaid: "ContributionPaid",
  roundSettled: "RoundSettled",
  payoutReleased: "PayoutReleased",
} as const;

export const CONTRACT_CONSTANTS = {
  MIN_MEMBERS: 2,
  MAX_MEMBERS: 30,
  GRACE_SECONDS: 86_400, // 24 hours
  SECONDS_PER_HOUR: 3_600,
  SECONDS_PER_DAY: 86_400,
  FIRST_DEADLINE_MIN_SECONDS: 86_400, // 1 day after start
  WEEKLY_MIN_SPACING_SECONDS: 7 * 86_400 - 3_600, // 7d - 1h = 601_200
  WEEKLY_MAX_SPACING_SECONDS: 7 * 86_400 + 3_600, // 7d + 1h = 608_400
  MONTHLY_MIN_SPACING_SECONDS: 28 * 86_400 - 3_600, // 28d - 1h = 2_415_600
  MONTHLY_MAX_SPACING_SECONDS: 31 * 86_400 + 3_600, // 31d + 1h = 2_682_000
} as const;
