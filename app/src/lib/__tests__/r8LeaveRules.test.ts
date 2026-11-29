import { describe, expect, it } from "vitest";
import {
  canMemberLeave,
  getLeaveImpact,
  LEAVE_SAFETY_MARGIN_SECONDS,
  leaveRoundK,
} from "../circleRules";
import { MockCircleService } from "../mock";
import type {
  Address,
  CircleDetails,
  Contribution,
  Member,
  RoundState,
} from "../types";

const DAY = 86_400;
const CONTRIBUTION = "100000000"; // 100 USDC (6 decimals)

const M1: Address = "0x01";
const M2: Address = "0x02";
const M3: Address = "0x03";
const M4: Address = "0x04";

// 4 weekly deadlines starting at a fixed future timestamp.
const BASE_START = 1_800_000_000;
const D1 = BASE_START + 7 * DAY;
const D2 = D1 + 7 * DAY;
const D3 = D2 + 7 * DAY;
const D4 = D3 + 7 * DAY;
const DEADLINES = [D1, D2, D3, D4];

interface ActiveFixtureOptions {
  currentRound?: number;
  settledRounds?: number[];
  forfeitedRounds?: number[];
  paid?: Array<{ round: number; member: Address }>;
  chainTime?: number;
}

function makeActiveCircle(opts: ActiveFixtureOptions = {}): CircleDetails {
  const {
    currentRound = 1,
    settledRounds = [],
    forfeitedRounds = [],
    paid = [],
    chainTime,
  } = opts;
  const order: Address[] = [M1, M2, M3, M4];
  const members: Member[] = order.map((address, i) => ({
    address,
    displayName: `Member ${i + 1}`,
    status: "approved",
    confirmedOrderVersion: 1,
    exitEffectiveRound: 0,
  }));

  const rounds: RoundState[] = order.map((recipient, i) => {
    const round = i + 1;
    const forfeited = forfeitedRounds.includes(round);
    const settled = settledRounds.includes(round);
    return {
      round,
      recipient,
      deadline: DEADLINES[i],
      opensAt: i === 0 ? BASE_START : DEADLINES[i - 1],
      closesAt: DEADLINES[i] + DAY,
      settled,
      forfeited,
      payoutOwed: "0",
      payoutReleased: false,
      expectedPayers: forfeited ? 0 : order.length - 1,
      paidCount: paid.filter((p) => p.round === round).length,
    };
  });

  const contributions: Contribution[] = paid.map((p) => ({
    round: p.round,
    member: p.member,
    paid: true,
    late: false,
  }));

  return {
    circle: {
      id: "r8-a1-active",
      vaultAddress: "0x0400000000000000000000000000000000000001",
      inviteCode: "0123456789abcdef0123456789abcdef",
      name: "R8 A-1 Circle",
      organizer: M1,
      token: "0x0500000000000000000000000000000000000001",
      tokenSymbol: "USDC",
      memberCapacity: 4,
      size: 4,
      contribution: CONTRIBUTION,
      periodKind: "Weekly",
      homeTimezone: "UTC",
      localTime: "12:00",
      startedAt: BASE_START,
      graceSeconds: DAY,
      phase: "Active",
      currentRound,
      orderVersion: 1,
      payoutOrder: order,
      deadlines: DEADLINES,
      chainTime,
    },
    members,
    rounds,
    contributions,
  };
}

function makeFormingCircle(): CircleDetails {
  const details = makeActiveCircle();
  return {
    ...details,
    circle: {
      ...details.circle,
      phase: "Forming",
      startedAt: 0,
      currentRound: 0,
    },
    members: [
      ...details.members.slice(0, 3),
      {
        address: M4,
        displayName: "Pending M4",
        status: "pending",
        confirmedOrderVersion: 0,
        exitEffectiveRound: 0,
      },
    ],
    rounds: [],
    contributions: [],
  };
}

describe("R8 A-1: time-based leave eligibility and impact (CircleVault::leave k formula)", () => {
  it("(a) grace period: currentRound=1 unsettled, now = d1 + 3600 locks slot 2 and charges slot 3 for rounds 1..2", () => {
    const now = D1 + 3600; // 1 h into Round 1's 24 h grace period; round 1 still unsettled

    const unpaidCircle = makeActiveCircle({ currentRound: 1 });
    expect(canMemberLeave(unpaidCircle, M2, now)).toEqual({
      allowed: false,
      reason: "slotNotInFuture",
    });

    expect(canMemberLeave(unpaidCircle, M3, now)).toEqual({ allowed: true });
    const impactBothUnpaid = getLeaveImpact(unpaidCircle, M3, now);
    expect(impactBothUnpaid.allowed).toBe(true);
    expect(impactBothUnpaid.exitEffectiveRound).toBe(3);
    expect(impactBothUnpaid.remainingDebtBaseUnits).toBe("200000000"); // rounds 1 + 2

    const round1PaidCircle = makeActiveCircle({
      currentRound: 1,
      paid: [{ round: 1, member: M3 }],
    });
    const impactRound1Paid = getLeaveImpact(round1PaidCircle, M3, now);
    expect(impactRound1Paid.allowed).toBe(true);
    expect(impactRound1Paid.exitEffectiveRound).toBe(3);
    expect(impactRound1Paid.remainingDebtBaseUnits).toBe("100000000"); // only round 2
  });

  it("(b) exact deadline boundary: now === d1 gives k = 2 because Cairo uses '<='", () => {
    expect(leaveRoundK(DEADLINES, 4, D1 - 1)).toBe(1);
    expect(leaveRoundK(DEADLINES, 4, D1)).toBe(2);

    // Through canMemberLeave / getLeaveImpact, now + margin === d1 also yields k = 2.
    const circle = makeActiveCircle({ currentRound: 1 });
    const exactMarginNow = D1 - LEAVE_SAFETY_MARGIN_SECONDS;
    expect(canMemberLeave(circle, M2, exactMarginNow)).toEqual({
      allowed: false,
      reason: "slotNotInFuture",
    });
    expect(getLeaveImpact(circle, M3, exactMarginNow).exitEffectiveRound).toBe(
      3
    );
    expect(canMemberLeave(circle, M2, exactMarginNow - 1)).toEqual({
      allowed: true,
    });
  });

  it("(c) nobody settled for two periods: currentRound=1, now > d2 locks slots 1..3 and leaves only slot 4", () => {
    const now = D2 + 3600;
    const circle = makeActiveCircle({ currentRound: 1 });

    expect(leaveRoundK(DEADLINES, 4, now)).toBe(3);
    expect(canMemberLeave(circle, M1, now)).toEqual({
      allowed: false,
      reason: "slotNotInFuture",
    });
    expect(canMemberLeave(circle, M2, now)).toEqual({
      allowed: false,
      reason: "slotNotInFuture",
    });
    expect(canMemberLeave(circle, M3, now)).toEqual({
      allowed: false,
      reason: "slotNotInFuture",
    });

    expect(canMemberLeave(circle, M4, now)).toEqual({ allowed: true });
    const impactM4 = getLeaveImpact(circle, M4, now);
    expect(impactM4.exitEffectiveRound).toBe(4);
    expect(impactM4.remainingDebtBaseUnits).toBe("300000000"); // rounds 1, 2, 3
  });

  it("(d) k is capped at size even well past the final deadline", () => {
    const wayLater = D4 + 30 * DAY;
    expect(leaveRoundK(DEADLINES, 4, wayLater)).toBe(4);

    const circle = makeActiveCircle({ currentRound: 1 });
    for (const addr of [M1, M2, M3, M4]) {
      expect(canMemberLeave(circle, addr, wayLater)).toEqual({
        allowed: false,
        reason: "slotNotInFuture",
      });
    }
    expect(getLeaveImpact(circle, M4, wayLater).exitEffectiveRound).toBe(5);
  });

  it("(e) safety margin: a deadline 5 minutes ahead is treated as already passed", () => {
    expect(LEAVE_SAFETY_MARGIN_SECONDS).toBe(600);
    const fiveMinBeforeD1 = D1 - 5 * 60;
    const circle = makeActiveCircle({ currentRound: 1 });

    // Pure Cairo k without margin is still 1,
    expect(leaveRoundK(DEADLINES, 4, fiveMinBeforeD1)).toBe(1);
    // but UI helpers add LEAVE_SAFETY_MARGIN_SECONDS so k = 2 (fail-safe: locks earlier, never understates debt).
    expect(canMemberLeave(circle, M2, fiveMinBeforeD1)).toEqual({
      allowed: false,
      reason: "slotNotInFuture",
    });
    const impactM3 = getLeaveImpact(circle, M3, fiveMinBeforeD1);
    expect(impactM3.allowed).toBe(true);
    expect(impactM3.exitEffectiveRound).toBe(3);
    expect(impactM3.remainingDebtBaseUnits).toBe("200000000");
  });

  it("(f) normal case well before d1: exitEffectiveRound is 2 and slots > 1 are allowed", () => {
    const wellBeforeD1 = D1 - 3 * DAY;
    const circle = makeActiveCircle({ currentRound: 1 });

    expect(canMemberLeave(circle, M1, wellBeforeD1)).toEqual({
      allowed: false,
      reason: "slotNotInFuture",
    });
    for (const addr of [M2, M3, M4]) {
      expect(canMemberLeave(circle, addr, wellBeforeD1)).toEqual({
        allowed: true,
      });
      const impact = getLeaveImpact(circle, addr, wellBeforeD1);
      expect(impact.exitEffectiveRound).toBe(2);
      expect(impact.remainingDebtBaseUnits).toBe("100000000"); // round 1 open and unpaid
    }
  });

  it("(g) own slot already settled: not allowed even if slot > k", () => {
    const wellBeforeD1 = D1 - 3 * DAY;
    const circle = makeActiveCircle({
      currentRound: 1,
      settledRounds: [2],
    });

    expect(canMemberLeave(circle, M2, wellBeforeD1)).toEqual({
      allowed: false,
      reason: "slotNotInFuture",
    });
    expect(canMemberLeave(circle, M3, wellBeforeD1)).toEqual({ allowed: true });
  });

  it("(h) Forming phase rules are unchanged", () => {
    const forming = makeFormingCircle();
    expect(canMemberLeave(forming, M1)).toEqual({
      allowed: false,
      reason: "organizer",
    });
    expect(canMemberLeave(forming, M2)).toEqual({ allowed: true });
    expect(canMemberLeave(forming, M4)).toEqual({ allowed: true });

    const impact = getLeaveImpact(forming, M2);
    expect(impact).toEqual({
      allowed: true,
      reason: undefined,
      phase: "Forming",
      forfeitedPaidBaseUnits: "0",
      refundBaseUnits: "0",
      forfeitedSlot: 0,
      forfeitedSlotDeadline: null,
      exitEffectiveRound: 0,
      remainingDebtBaseUnits: "0",
    });
  });

  it("excludes forfeited rounds and the member's own slot from remainingDebtBaseUnits", () => {
    // Round 2 was forfeited; now is past d2 so k = 3.
    const now = D2 + 3600;
    const circle = makeActiveCircle({
      currentRound: 1,
      forfeitedRounds: [2],
    });
    // M4 owes rounds 1 and 3 (round 2 is forfeited).
    const impactM4 = getLeaveImpact(circle, M4, now);
    expect(impactM4.allowed).toBe(true);
    expect(impactM4.exitEffectiveRound).toBe(4);
    expect(impactM4.remainingDebtBaseUnits).toBe("200000000");

    // M3 is slot 3 (locked because k = 3) and does not owe its own slot 3 or forfeited round 2 -> only round 1.
    const impactM3 = getLeaveImpact(circle, M3, now);
    expect(impactM3.allowed).toBe(false);
    expect(impactM3.remainingDebtBaseUnits).toBe("100000000");
  });

  it("omitted nowSeconds uses max(circle.chainTime, floor(Date.now()/1000))", () => {
    const circle = makeActiveCircle({
      currentRound: 1,
      chainTime: D1 + 3600,
    });
    // Even without passing nowSeconds, chainTime (D1 + 3600 > Date.now()) drives k = 2.
    expect(canMemberLeave(circle, M2)).toEqual({
      allowed: false,
      reason: "slotNotInFuture",
    });
    expect(getLeaveImpact(circle, M3).exitEffectiveRound).toBe(3);
  });

  it("MockCircleService.leaveCircle uses the time-based k formula in Active phase", async () => {
    const service = new MockCircleService();
    const seeded = await service.getDefaultCircle();
    // Seeded circle has deadlines starting 2027-01-01 (in the future vs wall clock today),
    // so before d1 k = 1 and exitEffectiveRound = 2.
    const expected = getLeaveImpact(seeded, seeded.members[2].address);
    const updated = await service.leaveCircle(
      seeded.circle.id,
      seeded.members[2].address
    );
    const leftMember = updated.members.find(
      (m) => m.address.toLowerCase() === seeded.members[2].address.toLowerCase()
    );
    expect(leftMember?.status).toBe("left");
    expect(leftMember?.exitEffectiveRound).toBe(expected.exitEffectiveRound);
  });
});
