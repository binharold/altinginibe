// Simulated SavingsVault for mock mode and tests: pure state transitions on CircleDetails that
// follow docs/CONTRACT_INTERFACE.md ("Date-locked savings vault"). Errors carry the contract's
// error names so the UI maps them like chain errors.
import { CONTRACT_ERRORS } from "../contract/names";
import type { Address, CircleDetails, Contribution, Member, SavingsRoundSummary } from "../types";
import {
  derivedSavingsPhase,
  savingsCanLeaveActive,
  savingsCurrentRound,
  savingsEligible,
  savingsOpensAt,
  savingsStartTimingOk,
  validateSavingsSchedule,
} from "./schedule";

const ZERO = BigInt(0);

function key(address: Address): string {
  return `0x${BigInt(address).toString(16)}`;
}

function same(a: Address, b: Address): boolean {
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return false;
  }
}

function fail(code: keyof typeof CONTRACT_ERRORS, message: string): never {
  throw new Error(`${CONTRACT_ERRORS[code]}: ${message}`);
}

function requireSavings(details: CircleDetails) {
  if (details.circle.mode !== "savings" || !details.savings) throw new Error("Not a savings circle");
  return details.savings;
}

function withMember(details: CircleDetails, address: Address, update: (m: Member) => Member): Member[] {
  return details.members.map((m) => (same(m.address, address) ? update(m) : m));
}

export interface NewSavingsCircle {
  id: string;
  vaultAddress: Address;
  inviteCode: string;
  name: string;
  organizer: Address;
  organizerName: string;
  token: Address;
  memberCapacity: number;
  contributionBaseUnits: string;
  periodKind: CircleDetails["circle"]["periodKind"];
  homeTimezone: string;
  localTime: string;
  deadlines: number[];
  unlockAt: number;
}

/** A new savings circle: the organizer is approved and has confirmed the first schedule. */
export function newSavingsCircle(input: NewSavingsCircle): CircleDetails {
  if (!Number.isInteger(input.memberCapacity) || input.memberCapacity < 2 || input.memberCapacity > 30) {
    fail("INVALID_CONFIG", "Member capacity must be an integer between 2 and 30");
  }
  let contribution: bigint;
  try {
    contribution = BigInt(input.contributionBaseUnits);
  } catch {
    fail("INVALID_CONFIG", "Invalid contribution amount");
  }
  if (contribution <= ZERO) {
    fail("INVALID_CONFIG", "Contribution must be greater than zero");
  }
  const issue = validateSavingsSchedule({ deadlines: input.deadlines, unlockAt: input.unlockAt }, input.periodKind);
  if (issue) fail("BAD_SCHEDULE", `Savings schedule refused (${issue})`);
  return {
    circle: {
      id: input.id,
      mode: "savings",
      vaultAddress: input.vaultAddress,
      inviteCode: input.inviteCode,
      name: input.name,
      organizer: input.organizer,
      token: input.token,
      tokenSymbol: "USDC",
      memberCapacity: input.memberCapacity,
      size: 1,
      contribution: input.contributionBaseUnits,
      periodKind: input.periodKind,
      homeTimezone: input.homeTimezone,
      localTime: input.localTime,
      startedAt: 0,
      graceSeconds: 0,
      phase: "Forming",
      currentRound: 0,
      orderVersion: 1,
      payoutOrder: [],
      deadlines: [...input.deadlines],
    },
    members: [
      {
        address: input.organizer,
        displayName: input.organizerName,
        status: "approved",
        confirmedOrderVersion: 1,
        exitEffectiveRound: 0,
      },
    ],
    contributions: [],
    rounds: [],
    savings: {
      unlockAt: input.unlockAt,
      roundCount: input.deadlines.length,
      scheduleVersion: 1,
      totalSavedBaseUnits: "0",
      savedOf: {},
      releasedOf: {},
      rounds: [],
    },
  };
}

/** Recomputes the time-derived fields (phase, current round, opened rounds) for `now`. */
export function refreshSavings(details: CircleDetails, nowSeconds: number): CircleDetails {
  const savings = requireSavings(details);
  const phase = derivedSavingsPhase(details.circle.phase, nowSeconds, savings.unlockAt);
  const lastOpened =
    details.circle.startedAt > 0
      ? savingsCurrentRound("Active", nowSeconds, details.circle.startedAt, details.circle.deadlines)
      : 0;
  const rounds: SavingsRoundSummary[] = [];
  for (let r = 1; r <= lastOpened; r += 1) {
    const paid = details.contributions.filter((c) => c.round === r && c.paid);
    rounds.push({
      round: r,
      opensAt: savingsOpensAt(r, details.circle.startedAt, details.circle.deadlines),
      deadline: details.circle.deadlines[r - 1],
      payers: paid.length,
      totalBaseUnits: (BigInt(details.circle.contribution) * BigInt(paid.length)).toString(),
    });
  }
  return {
    ...details,
    circle: { ...details.circle, phase, currentRound: phase === "Active" ? lastOpened : 0, chainTime: nowSeconds },
    savings: { ...savings, rounds },
  };
}

export function savingsApprove(details: CircleDetails, member: Address): CircleDetails {
  requireSavings(details);
  if (details.circle.phase !== "Forming") fail("WRONG_PHASE", "Members can only be approved while forming");
  const target = details.members.find((m) => same(m.address, member));
  if (!target || target.status !== "pending") fail("BAD_MEMBER", "Pending join request not found");
  const approved = details.members.filter((m) => m.status === "approved").length;
  if (approved >= details.circle.memberCapacity) fail("FULL", "The circle is full");
  // Approval never changes the schedule or anyone's consent; the new member must confirm.
  return {
    ...details,
    circle: { ...details.circle, size: approved + 1 },
    members: withMember(details, member, (m) => ({ ...m, status: "approved", confirmedOrderVersion: 0 })),
  };
}

export function savingsDrop(
  details: CircleDetails,
  member: Address,
  status: "rejected" | "removed" | "left"
): CircleDetails {
  requireSavings(details);
  if (details.circle.phase !== "Forming") fail("WRONG_PHASE", "Only while forming");
  const target = details.members.find((m) => same(m.address, member));
  const allowed = status === "rejected" ? ["pending"] : status === "removed" ? ["approved"] : ["pending", "approved"];
  if (!target || !allowed.includes(target.status)) fail("BAD_MEMBER", "Member not found");
  if (status === "removed" && same(member, details.circle.organizer)) fail("BAD_MEMBER", "The organizer cannot be removed");
  const members = withMember(details, member, (m) => ({ ...m, status, confirmedOrderVersion: 0 }));
  return {
    ...details,
    circle: { ...details.circle, size: members.filter((m) => m.status === "approved").length },
    members,
  };
}

export function savingsSetSchedule(details: CircleDetails, deadlines: number[], unlockAt: number): CircleDetails {
  const savings = requireSavings(details);
  if (details.circle.phase !== "Forming") fail("WRONG_PHASE", "The schedule can only change while forming");
  const issue = validateSavingsSchedule({ deadlines, unlockAt }, details.circle.periodKind);
  if (issue) fail("BAD_SCHEDULE", `Savings schedule refused (${issue})`);
  const version = savings.scheduleVersion + 1;
  return {
    ...details,
    circle: { ...details.circle, orderVersion: version, deadlines: [...deadlines] },
    savings: { ...savings, scheduleVersion: version, unlockAt, roundCount: deadlines.length },
  };
}

export function savingsConfirm(details: CircleDetails, member: Address, version: number): CircleDetails {
  const savings = requireSavings(details);
  if (details.circle.phase !== "Forming") fail("WRONG_PHASE", "Only while forming");
  const target = details.members.find((m) => same(m.address, member));
  if (!target || target.status !== "approved") fail("BAD_MEMBER", "Only approved members confirm");
  if (savings.scheduleVersion === 0 || savings.roundCount === 0) fail("BAD_SCHEDULE", "No schedule proposed");
  if (version !== savings.scheduleVersion) fail("STALE_VERSION", "The schedule changed; confirm the new one");
  return { ...details, members: withMember(details, member, (m) => ({ ...m, confirmedOrderVersion: version })) };
}

export function savingsStart(details: CircleDetails, nowSeconds: number): CircleDetails {
  const savings = requireSavings(details);
  if (details.circle.phase !== "Forming") fail("WRONG_PHASE", "Already started");
  const approved = details.members.filter((m) => m.status === "approved");
  if (approved.length < 2) fail("BAD_MEMBER", "At least two approved members are needed");
  if (savings.roundCount === 0) fail("BAD_SCHEDULE", "No schedule proposed");
  if (approved.some((m) => m.confirmedOrderVersion !== savings.scheduleVersion)) {
    fail("UNCONFIRMED", "Every approved member must confirm the current schedule");
  }
  if (!savingsStartTimingOk(details.circle.deadlines[0], nowSeconds, details.circle.periodKind)) {
    fail("BAD_SCHEDULE", "The first deadline must be 1 day to one period away; propose a new schedule");
  }
  return refreshSavings(
    { ...details, circle: { ...details.circle, phase: "Active", startedAt: nowSeconds, size: approved.length } },
    nowSeconds
  );
}

export function savingsContribute(
  details: CircleDetails,
  round: number,
  member: Address,
  nowSeconds: number
): CircleDetails {
  const fresh = refreshSavings(details, nowSeconds);
  const savings = requireSavings(fresh);
  if (fresh.circle.phase !== "Active") fail("WRONG_PHASE", "Payments are open only before the unlock date");
  if (!Number.isInteger(round) || round < 1 || round > savings.roundCount) fail("WRONG_ROUND", "No such round");
  if (savingsOpensAt(round, fresh.circle.startedAt, fresh.circle.deadlines) > nowSeconds) {
    fail("TOO_EARLY", "This round has not opened yet");
  }
  const target = fresh.members.find((m) => same(m.address, member));
  if (
    !target ||
    target.status === "pending" ||
    target.status === "rejected" ||
    target.status === "removed" ||
    (target.status === "left" && target.exitEffectiveRound === 0)
  ) {
    fail("BAD_MEMBER", "Only members save in this circle");
  }
  if (!savingsEligible(round, target.exitEffectiveRound)) fail("BAD_MEMBER", "You left before this round");
  if (fresh.contributions.some((c) => c.round === round && same(c.member, member) && c.paid)) {
    fail("ALREADY_PAID", "Already paid for this round");
  }
  const late = fresh.circle.deadlines[round - 1] < nowSeconds;
  const contribution: Contribution = { round, member, paid: true, late, paidAt: nowSeconds };
  const amount = BigInt(fresh.circle.contribution);
  const k = key(member);
  const saved = BigInt(savings.savedOf[k] ?? "0") + amount;
  return refreshSavings(
    {
      ...fresh,
      contributions: [...fresh.contributions, contribution],
      savings: {
        ...savings,
        savedOf: { ...savings.savedOf, [k]: saved.toString() },
        totalSavedBaseUnits: (BigInt(savings.totalSavedBaseUnits) + amount).toString(),
      },
    },
    nowSeconds
  );
}

export function savingsLeave(details: CircleDetails, member: Address, nowSeconds: number): CircleDetails {
  const fresh = refreshSavings(details, nowSeconds);
  const savings = requireSavings(fresh);
  if (fresh.circle.phase === "Forming") return savingsDrop(fresh, member, "left");
  if (fresh.circle.phase !== "Active") fail("WRONG_PHASE", "Leaving is possible only before the unlock date");
  const target = fresh.members.find((m) => same(m.address, member));
  if (!target || target.status !== "approved" || target.exitEffectiveRound > 0) fail("BAD_MEMBER", "Not an active member");
  if (!savingsCanLeaveActive(fresh.circle.currentRound, savings.roundCount)) {
    fail("EXIT_LOCKED", "The last round has already opened");
  }
  // Nothing is refunded early: saved money stays locked until the unlock date.
  return {
    ...fresh,
    members: withMember(fresh, member, (m) => ({ ...m, status: "left", exitEffectiveRound: fresh.circle.currentRound + 1 })),
  };
}

export function savingsRelease(details: CircleDetails, member: Address, nowSeconds: number): CircleDetails {
  const fresh = refreshSavings(details, nowSeconds);
  const savings = requireSavings(fresh);
  if (fresh.circle.phase !== "Active" && fresh.circle.phase !== "Completed") fail("WRONG_PHASE", "Not started");
  if (savings.unlockAt === 0 || nowSeconds < savings.unlockAt) fail("TOO_EARLY", "Savings unlock on the unlock date");
  const k = key(member);
  const saved = BigInt(savings.savedOf[k] ?? "0");
  if (saved === ZERO) fail("NOTHING_OWED", "Nothing saved to release");
  return {
    ...fresh,
    savings: {
      ...savings,
      savedOf: { ...savings.savedOf, [k]: "0" },
      releasedOf: { ...savings.releasedOf, [k]: (BigInt(savings.releasedOf[k] ?? "0") + saved).toString() },
      totalSavedBaseUnits: (BigInt(savings.totalSavedBaseUnits) - saved).toString(),
    },
  };
}

export function savingsCancel(details: CircleDetails): CircleDetails {
  requireSavings(details);
  if (details.circle.phase !== "Forming") fail("WRONG_PHASE", "Only a forming circle can be cancelled");
  return { ...details, circle: { ...details.circle, phase: "Cancelled" } };
}

/** Saved total of `member` in base units (0 when unknown). */
export function savedOfMember(details: CircleDetails, member: Address): bigint {
  const raw = details.savings?.savedOf[key(member)];
  try {
    return raw ? BigInt(raw) : ZERO;
  } catch {
    return ZERO;
  }
}

export function savingsMemberKey(member: Address): string {
  return key(member);
}
