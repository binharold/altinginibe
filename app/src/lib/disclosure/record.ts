// The member's own record (docs/PARTNER_SDK.md, "Member records"): what ONE member did in ONE
// circle, which that member may choose to hand to somebody, for example a licensed company.
// Data minimisation is the point. The types below have no place for another member's address or
// name, the circle's name, an invite code, a key or the member's main wallet, and
// buildMemberRecord copies field by field, so nothing else can slip into the file.
import type { SupportedNetwork } from "../contract/network";
import type { Address, CircleMode } from "../types";

/** Brand-neutral on purpose: white-label deployments write the same format. */
export const MEMBER_RECORD_TYPE = "savings-circle-member-record" as const;
export const MEMBER_RECORD_VERSION = 1 as const;
/** Travels inside every file, so whoever receives it sees what it is worth. */
export const MEMBER_RECORD_NOTICE =
  "Made by the member on their own device from public chain data. It is the member's claim, not proof of identity or of who controls the address." as const;

export const UNKNOWN = "unknown" as const;

/**
 * One round, seen from this member only:
 * - paidOnTime / paidLate: contributed by the deadline / after it, while the round still took payments;
 * - paidAfterClose: rotating circles only. An arrears payment after the round closed, made by the
 *   member or taken from their own pot by the vault (C-01 netting);
 * - paidTimingUnknown: the vault says paid, but no event was found that says when;
 * - missed: the round no longer takes contributions and the vault says not paid;
 * - overdue / due / upcoming: not paid yet, and the round still takes payments / has not opened;
 * - payoutRound: rotating circles only. The member's own payout round, in which they pay nothing;
 * - notRequired: nothing to pay (the member had left, or the round was skipped).
 */
export const ROUND_STATUSES = [
  "paidOnTime",
  "paidLate",
  "paidAfterClose",
  "paidTimingUnknown",
  "missed",
  "overdue",
  "due",
  "upcoming",
  "payoutRound",
  "notRequired",
] as const;
export type RoundStatus = (typeof ROUND_STATUSES)[number];

/** upcoming: the payout round has not closed. forfeited: the member left before it. closed: settled. */
export const PAYOUT_STATUSES = ["upcoming", "forfeited", "closed"] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

/** complete: every matching event was read. incomplete: the scan was cut short. unavailable: no scan. */
export const HISTORY_STATES = ["complete", "incomplete", "unavailable"] as const;
export type HistoryState = (typeof HISTORY_STATES)[number];

/** Six-decimal base units as a decimal string, or "unknown". Never a guess. */
export type AmountOrUnknown = string;

export interface RecordRound {
  round: number;
  /** UNIX seconds. */
  deadline: number;
  status: RoundStatus;
}

export interface RecordPayout {
  /** The member's own payout round. */
  round: number;
  status: PayoutStatus;
  /** Still held by the vault for this member. */
  waitingBaseUnits: string;
  /** Sent by the vault to this member for this round. */
  releasedBaseUnits: AmountOrUnknown;
  /** Late payments for this round that went straight to this member, not through the vault. */
  receivedDirectlyBaseUnits: AmountOrUnknown;
}

export interface RecordSavings {
  /** UNIX seconds. */
  unlockAt: number;
  /** The member's own savings still held by the vault. */
  heldBaseUnits: string;
  /** Already sent back to the member. */
  releasedBaseUnits: string;
}

/** Everything in a record that comes from the chain, as of `block`. */
export interface MemberFacts {
  network: { name: SupportedNetwork; chainId: string };
  block: { number: number; hash: string; timestamp: number };
  circle: {
    mode: CircleMode;
    vault: Address;
    factory: Address;
    token: Address;
    contributionBaseUnits: string;
    phase: "Active" | "Completed";
  };
  member: {
    /** The address the vault knows. In private mode this is the circle's private address. */
    address: Address;
    /** First round the member no longer takes part in, or null when they have not left. */
    leftFromRound: number | null;
  };
  history: HistoryState;
  rounds: RecordRound[];
  /** Rotating circles only; null for savings. */
  payout: RecordPayout | null;
  /** Savings circles only; null for rotating. */
  savings: RecordSavings | null;
}

export interface MemberRecord extends MemberFacts {
  type: typeof MEMBER_RECORD_TYPE;
  version: typeof MEMBER_RECORD_VERSION;
  notice: typeof MEMBER_RECORD_NOTICE;
  /** UNIX seconds from the member's device clock; it cannot be checked. */
  createdAt: number;
}

/** Copies the known fields only: anything extra on `facts` never reaches the file. */
export function buildMemberRecord(facts: MemberFacts, createdAt: number): MemberRecord {
  const { network, block, circle, member, payout, savings } = facts;
  return {
    type: MEMBER_RECORD_TYPE,
    version: MEMBER_RECORD_VERSION,
    notice: MEMBER_RECORD_NOTICE,
    createdAt,
    network: { name: network.name, chainId: network.chainId },
    block: { number: block.number, hash: block.hash, timestamp: block.timestamp },
    circle: {
      mode: circle.mode,
      vault: circle.vault,
      factory: circle.factory,
      token: circle.token,
      contributionBaseUnits: circle.contributionBaseUnits,
      phase: circle.phase,
    },
    member: { address: member.address, leftFromRound: member.leftFromRound },
    history: facts.history,
    rounds: facts.rounds.map((r) => ({ round: r.round, deadline: r.deadline, status: r.status })),
    payout: payout && {
      round: payout.round,
      status: payout.status,
      waitingBaseUnits: payout.waitingBaseUnits,
      releasedBaseUnits: payout.releasedBaseUnits,
      receivedDirectlyBaseUnits: payout.receivedDirectlyBaseUnits,
    },
    savings: savings && {
      unlockAt: savings.unlockAt,
      heldBaseUnits: savings.heldBaseUnits,
      releasedBaseUnits: savings.releasedBaseUnits,
    },
  };
}

/** The exact text of the file. */
export function serializeMemberRecord(record: MemberRecord): string {
  return `${JSON.stringify(record, null, 2)}\n`;
}

/** Date only: no address, circle or product name in the file name. */
export function memberRecordFilename(record: Pick<MemberRecord, "createdAt">): string {
  return `my-circle-record-${new Date(record.createdAt * 1000).toISOString().slice(0, 10)}.json`;
}
