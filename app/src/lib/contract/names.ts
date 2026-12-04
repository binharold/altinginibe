/**
 * Single source of truth for every on-chain Starknet entrypoint, view function,
 * event, error, enum tag, and protocol constant referenced by the frontend.
 *
 * Mirrors docs/CONTRACT_INTERFACE.md (ICircleFactory, ICircleVault, Events, Errors).
 */

export const ERC20_ENTRYPOINTS = {
  approve: "approve",
  balanceOf: "balance_of",
  allowance: "allowance",
  transfer: "transfer",
  transferFrom: "transfer_from",
} as const;

/**
 * Test-only MockUSDC entrypoints (contracts/src/mocks/mock_usdc.cairo).
 * Kept separate from ERC20_ENTRYPOINTS so the server paymaster's selector map
 * never includes or sponsors mint.
 */
export const MOCK_TOKEN_ENTRYPOINTS = {
  mint: "mint",
} as const;

export const FACTORY_ENTRYPOINTS = {
  // Views
  vaultClassHash: "vault_class_hash",
  token: "token",
  isCircle: "is_circle",

  // Writes
  createCircle: "create_circle",
} as const;

export const VAULT_WRITE_ENTRYPOINTS = {
  requestJoin: "request_join",
  approveMember: "approve_member",
  rejectRequest: "reject_request",
  removeMember: "remove_member",
  setPayoutOrder: "set_payout_order",
  confirmOrder: "confirm_order",
  start: "start",
  leave: "leave",
  cancel: "cancel",
  contribute: "contribute",
  settleRound: "settle_round",
  releasePayout: "release_payout",
  payArrears: "pay_arrears",
} as const;

/**
 * CircleVaultV2 invites (IInvites). Kept out of VAULT_WRITE_ENTRYPOINTS on purpose: the passkey
 * session policies and the sponsored-call allowlist stay as they are, so a ticket join asks for
 * the passkey (docs/DECISIONS.md, 2026-12-04).
 */
export const INVITE_ENTRYPOINTS = {
  requestJoinWithTicket: "request_join_with_ticket",
  revokeInvites: "revoke_invites",
  inviteEpoch: "invite_epoch",
  inviteHash: "invite_hash",
  isRejected: "is_rejected",
} as const;

export const VAULT_VIEW_ENTRYPOINTS = {
  config: "config",
  organizer: "organizer",
  factory: "factory",
  token: "token",
  phase: "phase",
  size: "size",
  approvedCount: "approved_count",
  currentRound: "current_round",
  startedAt: "started_at",
  graceSeconds: "grace_seconds",
  members: "members",
  orderVersion: "order_version",
  orderHash: "order_hash",
  proposedSchedule: "proposed_schedule",
  isPending: "is_pending",
  isMember: "is_member",
  isConfirmed: "is_confirmed",
  slotOf: "slot_of",
  exitRound: "exit_round",
  requiredPayers: "required_payers",
  payoutOwed: "payout_owed",
  roundInfo: "round_info",
  hasPaid: "has_paid",
  owes: "owes",
} as const;

export const VAULT_ENTRYPOINTS = {
  ...VAULT_WRITE_ENTRYPOINTS,
  ...VAULT_VIEW_ENTRYPOINTS,
} as const;

/**
 * SavingsVault (date-locked mode) entrypoints that differ from CircleVault. request_join,
 * approve_member, reject_request, remove_member, start, leave, cancel and contribute keep the
 * CircleVault names and arguments. Kept apart from VAULT_WRITE_ENTRYPOINTS so the paymaster
 * allowlist, which is derived from it, does not change.
 */
export const SAVINGS_VAULT_WRITE_ENTRYPOINTS = {
  setSchedule: "set_schedule",
  confirmSchedule: "confirm_schedule",
  releaseSavings: "release_savings",
} as const;

export const SAVINGS_VAULT_VIEW_ENTRYPOINTS = {
  scheduleVersion: "schedule_version",
  scheduleHash: "schedule_hash",
  roundCount: "round_count",
  unlockAt: "unlock_at",
  isEligible: "is_eligible",
  savedOf: "saved_of",
  totalSaved: "total_saved",
} as const;

export const CONTRACT_EVENTS = {
  circleCreated: "CircleCreated",
  joinRequested: "JoinRequested",
  requestRejected: "RequestRejected",
  requestWithdrawn: "RequestWithdrawn",
  memberApproved: "MemberApproved",
  memberRemoved: "MemberRemoved",
  orderSet: "OrderSet",
  orderConfirmed: "OrderConfirmed",
  started: "Started",
  memberLeft: "MemberLeft",
  cancelled: "Cancelled",
  completed: "Completed",
  contributed: "Contributed",
  roundSettled: "RoundSettled",
  payoutReleased: "PayoutReleased",
  arrearsPaid: "ArrearsPaid",
  roundSkipped: "RoundSkipped",
} as const;

/** SavingsVault-only events (date-locked mode); the shared ones keep their CircleVault names. */
export const SAVINGS_CONTRACT_EVENTS = {
  scheduleSet: "ScheduleSet",
  scheduleConfirmed: "ScheduleConfirmed",
  savingsReleased: "SavingsReleased",
} as const;

export const CONTRACT_ERRORS = {
  INVALID_CONFIG: "INVALID_CONFIG",
  WRONG_PHASE: "WRONG_PHASE",
  ORGANIZER_ONLY: "ORGANIZER_ONLY",
  WRONG_ROUND: "WRONG_ROUND",
  BAD_MEMBER: "BAD_MEMBER",
  FULL: "FULL",
  BAD_ORDER: "BAD_ORDER",
  BAD_SCHEDULE: "BAD_SCHEDULE",
  STALE_VERSION: "STALE_VERSION",
  UNCONFIRMED: "UNCONFIRMED",
  EXIT_LOCKED: "EXIT_LOCKED",
  TOO_EARLY: "TOO_EARLY",
  ALREADY_PAID: "ALREADY_PAID",
  NOTHING_OWED: "NOTHING_OWED",
  TOKEN_FAILED: "TOKEN_FAILED",
  BAD_AMOUNT: "BAD_AMOUNT",
  // V2 invites (CircleVaultV2, under review).
  BAD_TICKET: "BAD_TICKET",
  REJECTED: "REJECTED",
} as const;

export const PERIOD_KIND_ENUM = {
  Weekly: 0,
  Monthly: 1,
} as const;

export const PHASE_ENUM = {
  Forming: 0,
  Active: 1,
  Completed: 2,
  Cancelled: 3,
} as const;

export const CONTRACT_CONSTANTS = {
  MIN_MEMBERS: 2,
  MAX_MEMBERS: 30,
  GRACE_SECONDS: 86_400, // 24 hours
  USDC_DECIMALS: 6,
  SECONDS_PER_HOUR: 3_600,
  SECONDS_PER_DAY: 86_400,
  FIRST_DEADLINE_MIN_SECONDS: 86_400, // 1 day after start
  WEEKLY_MIN_SPACING_SECONDS: 7 * 86_400 - 3_600, // 7d - 1h = 601_200
  WEEKLY_MAX_SPACING_SECONDS: 7 * 86_400 + 3_600, // 7d + 1h = 608_400
  MONTHLY_MIN_SPACING_SECONDS: 28 * 86_400 - 3_600, // 28d - 1h = 2_415_600
  MONTHLY_MAX_SPACING_SECONDS: 31 * 86_400 + 3_600, // 31d + 1h = 2_682_000
  MAX_U16: 65_535,
  MAX_U32: 4_294_967_295,
} as const;
