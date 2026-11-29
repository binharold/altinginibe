import { describe, expect, it, vi } from "vitest";
import {
  canMemberLeave,
  confirmLeaveWithFreshCheck,
  estimateChainNowSeconds,
  getLeaveImpact,
  LEAVE_SAFETY_MARGIN_SECONDS,
  leaveImpactMatchesConfirmed,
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

  it("omitted nowSeconds uses max(circle.chainTime, floor(Date.now()/1000)) — chainTime ahead (S-2 pinned clock)", () => {
    vi.useFakeTimers();
    try {
      // Pin wall clock well before D1 so this test never drifts as real dates pass.
      vi.setSystemTime((BASE_START + DAY) * 1000);
      const circle = makeActiveCircle({
        currentRound: 1,
        chainTime: D1 + 3600,
      });
      // chainTime (D1 + 3600) > wall clock (BASE_START + DAY), so chainTime drives k = 2.
      expect(canMemberLeave(circle, M2)).toEqual({
        allowed: false,
        reason: "slotNotInFuture",
      });
      expect(getLeaveImpact(circle, M3).exitEffectiveRound).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("omitted nowSeconds uses wall clock when wall clock is ahead of chainTime (S-2 max branch)", () => {
    vi.useFakeTimers();
    try {
      // Wall clock is past D2 while chainTime is still before D1.
      vi.setSystemTime((D2 + 3600) * 1000);
      const circle = makeActiveCircle({
        currentRound: 1,
        chainTime: BASE_START + DAY,
      });
      // Wall clock wins max(chainTime, wall) -> k = 3, locking M3 and pushing M4 to effective round 4.
      expect(canMemberLeave(circle, M3)).toEqual({
        allowed: false,
        reason: "slotNotInFuture",
      });
      expect(getLeaveImpact(circle, M4).exitEffectiveRound).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("N-1: leaveRoundK treats missing deadlines as 0 (passed), matching Cairo storage", () => {
    const truncated = [D1, D2];
    const now = D2 + 3600;
    // k=1 (D1<=now) -> 2, k=2 (D2<=now) -> 3, k=3 (missing -> 0<=now) -> 4 (capped at size=4).
    expect(leaveRoundK(truncated, 4, now)).toBe(4);

    const circle = makeActiveCircle({ currentRound: 1 });
    const truncatedCircle: CircleDetails = {
      ...circle,
      circle: { ...circle.circle, deadlines: truncated },
    };
    expect(canMemberLeave(truncatedCircle, M4, now)).toEqual({
      allowed: false,
      reason: "slotNotInFuture",
    });
  });

  it("estimateChainNowSeconds extrapolates chainTime by elapsed wall time and takes max with wallNow", () => {
    // Chain 2h ahead of wall at fetch; 30m later wall advances by 1800s -> extrapolated chain advances by 1800s.
    expect(
      estimateChainNowSeconds({
        chainTime: 10_000,
        fetchedAtWallSeconds: 2_800,
        wallNowSeconds: 4_600,
      })
    ).toBe(11_800);

    // Chain behind wall clock -> wall clock wins.
    expect(
      estimateChainNowSeconds({
        chainTime: 1_500,
        fetchedAtWallSeconds: 2_000,
        wallNowSeconds: 2_100,
      })
    ).toBe(2_100);

    // Missing or zero chainTime -> falls back to wallNowSeconds.
    expect(
      estimateChainNowSeconds({
        chainTime: undefined,
        fetchedAtWallSeconds: 2_000,
        wallNowSeconds: 2_500,
      })
    ).toBe(2_500);
    expect(
      estimateChainNowSeconds({
        chainTime: 0,
        fetchedAtWallSeconds: 2_000,
        wallNowSeconds: 2_500,
      })
    ).toBe(2_500);

    // Backwards wall clock jump clamps elapsed to 0.
    expect(
      estimateChainNowSeconds({
        chainTime: 10_000,
        fetchedAtWallSeconds: 5_000,
        wallNowSeconds: 4_000,
      })
    ).toBe(10_000);
  });

  it("S-1: leaveImpactMatchesConfirmed detects changes in allowed, remainingDebtBaseUnits, or exitEffectiveRound", () => {
    const base = {
      allowed: true,
      remainingDebtBaseUnits: "100000000",
      exitEffectiveRound: 2,
    };
    expect(leaveImpactMatchesConfirmed(base, { ...base })).toBe(true);
    expect(
      leaveImpactMatchesConfirmed(base, { ...base, allowed: false })
    ).toBe(false);
    expect(
      leaveImpactMatchesConfirmed(base, {
        ...base,
        remainingDebtBaseUnits: "200000000",
      })
    ).toBe(false);
    expect(
      leaveImpactMatchesConfirmed(base, { ...base, exitEffectiveRound: 3 })
    ).toBe(false);
  });

  it("S-1: confirmLeaveWithFreshCheck blocks send when impact changed between render and confirm", async () => {
    // At render (before D1): M3 sees k=1 -> exitEffectiveRound=2, debt=100 USDC.
    const initialCircle = makeActiveCircle({
      currentRound: 1,
      chainTime: D1 - 3600,
    });
    const confirmedImpact = getLeaveImpact(initialCircle, M3, D1 - 3600);
    expect(confirmedImpact.allowed).toBe(true);
    expect(confirmedImpact.exitEffectiveRound).toBe(2);
    expect(confirmedImpact.remainingDebtBaseUnits).toBe("100000000");

    // By confirm time, D1 has passed -> fresh snapshot has chainTime = D1 + 3600 (k=2, debt=200 USDC).
    const freshCircle = makeActiveCircle({
      currentRound: 1,
      chainTime: D1 + 3600,
    });
    const leaveCircle = vi.fn(async () => freshCircle);
    const result = await confirmLeaveWithFreshCheck({
      circleId: initialCircle.circle.id,
      memberAddress: M3,
      confirmedImpact,
      getCircle: async () => freshCircle,
      leaveCircle,
      getWallNowSeconds: () => D1 + 3600,
    });

    expect(leaveCircle).not.toHaveBeenCalled();
    expect(result.status).toBe("changed");
    if (result.status === "changed") {
      expect(result.freshImpact.allowed).toBe(true);
      expect(result.freshImpact.exitEffectiveRound).toBe(3);
      expect(result.freshImpact.remainingDebtBaseUnits).toBe("200000000");
    }
  });

  it("S-1: confirmLeaveWithFreshCheck blocks send when exit becomes locked and sends when unchanged", async () => {
    const beforeD1 = D1 - 3600;
    const initialCircle = makeActiveCircle({
      currentRound: 1,
      chainTime: beforeD1,
    });

    // M2 was allowed before D1, but after D1 M2 is locked (k=2 >= slot 2).
    const confirmedM2 = getLeaveImpact(initialCircle, M2, beforeD1);
    expect(confirmedM2.allowed).toBe(true);

    const afterD1Circle = makeActiveCircle({
      currentRound: 1,
      chainTime: D1 + 3600,
    });
    const leaveM2 = vi.fn(async () => afterD1Circle);
    const lockedRes = await confirmLeaveWithFreshCheck({
      circleId: initialCircle.circle.id,
      memberAddress: M2,
      confirmedImpact: confirmedM2,
      getCircle: async () => afterD1Circle,
      leaveCircle: leaveM2,
      getWallNowSeconds: () => D1 + 3600,
    });
    expect(leaveM2).not.toHaveBeenCalled();
    expect(lockedRes.status).toBe("changed");
    if (lockedRes.status === "changed") {
      expect(lockedRes.freshImpact.allowed).toBe(false);
    }

    // When fresh impact still matches confirmed, leaveCircle is sent once.
    const leaveOk = vi.fn(async () => initialCircle);
    const okRes = await confirmLeaveWithFreshCheck({
      circleId: initialCircle.circle.id,
      memberAddress: M2,
      confirmedImpact: confirmedM2,
      getCircle: async () => initialCircle,
      leaveCircle: leaveOk,
      getWallNowSeconds: () => beforeD1 + 10,
    });
    expect(leaveOk).toHaveBeenCalledTimes(1);
    expect(okRes.status).toBe("left");
  });

  // R8 round 5 S-2: both cases pin Date. The mock seed deadlines are fixed calendar
  // dates (2027-01-01 / 2027-02-01 / 2027-03-01), so the real clock would break the
  // first case from about 2027-02-01.
  it("MockCircleService.leaveCircle uses the time-based k formula in Active phase", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
      const service = new MockCircleService();
      const seeded = await service.getDefaultCircle();
      const now = Math.floor(Date.now() / 1000);
      expect(now).toBeLessThan(seeded.circle.deadlines[0] - LEAVE_SAFETY_MARGIN_SECONDS);
      // Before d1: k = 1, so slot 3 may leave and the exit takes effect from round 2.
      const expected = getLeaveImpact(seeded, seeded.members[2].address);
      expect(expected.allowed).toBe(true);
      expect(expected.exitEffectiveRound).toBe(2);
      const updated = await service.leaveCircle(
        seeded.circle.id,
        seeded.members[2].address
      );
      const leftMember = updated.members.find(
        (m) => m.address.toLowerCase() === seeded.members[2].address.toLowerCase()
      );
      expect(leftMember?.status).toBe("left");
      expect(leftMember?.exitEffectiveRound).toBe(expected.exitEffectiveRound);
    } finally {
      vi.useRealTimers();
    }
  });

  it("MockCircleService.leaveCircle refuses a locked slot after d2, like getLeaveImpact", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // Fresh module = fresh in-memory seed (the case above made slot 3 leave).
      vi.resetModules();
      const { MockCircleService: FreshMock } = await import("../mock");
      const service = new FreshMock();
      const seeded = await service.getDefaultCircle();
      expect(seeded.members[2].status).not.toBe("left");
      // One day after d2: k = 3, so slot 3 is no longer in the future.
      vi.setSystemTime((seeded.circle.deadlines[1] + 86_400) * 1000);
      const member = seeded.members[2].address;
      const impact = getLeaveImpact(seeded, member);
      expect(impact.allowed).toBe(false);
      expect(impact.reason).toBe("slotNotInFuture");
      await expect(service.leaveCircle(seeded.circle.id, member)).rejects.toThrow(
        `Cannot leave circle: ${impact.reason}`
      );
      const after = await service.getCircle(seeded.circle.id);
      const still = after?.members.find(
        (m) => m.address.toLowerCase() === member.toLowerCase()
      );
      expect(still?.status).not.toBe("left");
    } finally {
      vi.useRealTimers();
    }
  });
});
