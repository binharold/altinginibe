/**
 * Date-locked savings mode in the app (docs/CONTRACT_INTERFACE.md, "Date-locked savings vault"):
 * schedule rules that mirror SavingsVault, the call builders, and the simulated vault lifecycle.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockCircleService } from "../mock";
import {
  buildConfirmScheduleCall,
  buildReleaseSavingsCall,
  buildSavingsContributeCalls,
  buildSetScheduleCall,
  decodeSavingsRoundInfo,
  decodeSavingsSchedule,
} from "../savings/calls";
import { savedOfMember } from "../savings/mockSavings";
import {
  derivedSavingsPhase,
  generateSavingsSchedule,
  MAX_SAVINGS_ROUNDS,
  maxUnlockDelayDays,
  savingsCanLeaveActive,
  savingsCanRelease,
  savingsCurrentRound,
  savingsStartTimingOk,
  savingsUnpaidRounds,
  validateSavingsSchedule,
} from "../savings/schedule";

const DAY = 86_400;
const WEEK = 7 * DAY;
const ORGANIZER = "0xa11ce";
const BOB = "0xb0b";
const CAROL = "0xca201";

describe("savings schedule rules (BAD_SCHEDULE mirror)", () => {
  it("generates weekly and monthly deadlines and an unlock date N days after the last", () => {
    const weekly = generateSavingsSchedule({
      periodKind: "Weekly",
      roundCount: 3,
      homeTimezone: "UTC",
      firstDeadlineDate: "2027-01-04",
      localTime: "12:00",
      unlockDelayDays: 2,
    });
    expect(weekly.deadlines).toEqual([
      Date.UTC(2027, 0, 4, 12) / 1000,
      Date.UTC(2027, 0, 11, 12) / 1000,
      Date.UTC(2027, 0, 18, 12) / 1000,
    ]);
    expect(weekly.unlockAt).toBe(weekly.deadlines[2] + 2 * DAY);
    expect(validateSavingsSchedule(weekly, "Weekly")).toBeNull();

    const monthly = generateSavingsSchedule({
      periodKind: "Monthly",
      roundCount: 2,
      homeTimezone: "UTC",
      firstDeadlineDate: "2027-01-31",
      localTime: "09:30",
      unlockDelayDays: 31,
    });
    // Clamped to the month's last day: 31 Jan, then 28 Feb.
    expect(monthly.deadlines[1]).toBe(Date.UTC(2027, 1, 28, 9, 30) / 1000);
    expect(validateSavingsSchedule(monthly, "Monthly")).toBeNull();
  });

  it("refuses counts, spacing and unlock gaps outside the vault's inclusive bounds", () => {
    const d0 = 1_900_000_000;
    expect(validateSavingsSchedule({ deadlines: [], unlockAt: d0 }, "Weekly")).toBe("COUNT");
    const tooMany = Array.from({ length: MAX_SAVINGS_ROUNDS + 1 }, (_, i) => d0 + i * WEEK);
    expect(validateSavingsSchedule({ deadlines: tooMany, unlockAt: tooMany.at(-1)! + DAY }, "Weekly")).toBe("COUNT");
    // Weekly spacing is [7d - 1h, 7d + 1h], inclusive.
    expect(validateSavingsSchedule({ deadlines: [d0, d0 + WEEK - 3600], unlockAt: d0 + 2 * WEEK }, "Weekly")).toBeNull();
    expect(validateSavingsSchedule({ deadlines: [d0, d0 + WEEK - 3601], unlockAt: d0 + 2 * WEEK }, "Weekly")).toBe("SPACING");
    expect(validateSavingsSchedule({ deadlines: [d0, d0 + WEEK + 3601], unlockAt: d0 + 3 * WEEK }, "Weekly")).toBe("SPACING");
    // unlock - last deadline is [1 day, max spacing], inclusive.
    expect(validateSavingsSchedule({ deadlines: [d0], unlockAt: d0 + DAY }, "Weekly")).toBeNull();
    expect(validateSavingsSchedule({ deadlines: [d0], unlockAt: d0 + DAY - 1 }, "Weekly")).toBe("UNLOCK_SPACING");
    expect(validateSavingsSchedule({ deadlines: [d0], unlockAt: d0 + WEEK + 3600 }, "Weekly")).toBeNull();
    expect(validateSavingsSchedule({ deadlines: [d0], unlockAt: d0 + WEEK + 3601 }, "Weekly")).toBe("UNLOCK_SPACING");
    expect(maxUnlockDelayDays("Weekly")).toBe(7);
    expect(maxUnlockDelayDays("Monthly")).toBe(31);
    expect(() =>
      generateSavingsSchedule({
        periodKind: "Weekly",
        roundCount: 2,
        homeTimezone: "UTC",
        firstDeadlineDate: "2027-01-04",
        localTime: "12:00",
        unlockDelayDays: 8,
      })
    ).toThrow(RangeError);
  });

  it("start timing, current round, unpaid rounds, leave lock, release and derived phase", () => {
    const now = 1_900_000_000;
    expect(savingsStartTimingOk(now + DAY, now, "Weekly")).toBe(true);
    expect(savingsStartTimingOk(now + DAY - 1, now, "Weekly")).toBe(false);
    expect(savingsStartTimingOk(now + WEEK + 3601, now, "Weekly")).toBe(false);
    const deadlines = [now + DAY, now + DAY + WEEK, now + DAY + 2 * WEEK];
    expect(savingsCurrentRound("Active", now, now, deadlines)).toBe(1);
    expect(savingsCurrentRound("Active", now + DAY, now, deadlines)).toBe(2);
    expect(savingsCurrentRound("Active", now + DAY + WEEK, now, deadlines)).toBe(3);
    expect(savingsCurrentRound("Forming", now + DAY, now, deadlines)).toBe(0);
    expect(savingsUnpaidRounds(3, 0, new Set([2]))).toEqual([1, 3]);
    expect(savingsUnpaidRounds(3, 2, new Set())).toEqual([1]);
    expect(savingsCanLeaveActive(2, 3)).toBe(true);
    expect(savingsCanLeaveActive(3, 3)).toBe(false);
    expect(savingsCanRelease(now, now, BigInt(1))).toBe(true);
    expect(savingsCanRelease(now - 1, now, BigInt(1))).toBe(false);
    expect(savingsCanRelease(now, now, BigInt(0))).toBe(false);
    expect(derivedSavingsPhase("Active", now, now)).toBe("Completed");
    expect(derivedSavingsPhase("Active", now - 1, now)).toBe("Active");
    expect(derivedSavingsPhase("Forming", now, now)).toBe("Forming");
  });
});

describe("savings calls and decoding", () => {
  const VAULT = "0x0123";
  const TOKEN = "0x0456";

  it("encodes set_schedule as a Span<u64> plus unlock_at, and refuses bad input", () => {
    expect(buildSetScheduleCall(VAULT, [100, 200], 300)).toEqual({
      contractAddress: "0x123",
      entrypoint: "set_schedule",
      calldata: ["2", "100", "200", "300"],
    });
    expect(() => buildSetScheduleCall(VAULT, [], 300)).toThrow(RangeError);
    expect(() => buildSetScheduleCall(VAULT, [100, 1.5], 300)).toThrow(RangeError);
    expect(buildConfirmScheduleCall(VAULT, 3)).toEqual({
      contractAddress: "0x123",
      entrypoint: "confirm_schedule",
      calldata: ["3"],
    });
    expect(() => buildConfirmScheduleCall(VAULT, 0)).toThrow(RangeError);
  });

  it("release_savings names the member, and a contribution approves exactly one amount", () => {
    expect(buildReleaseSavingsCall(VAULT, "0x00b0b")).toEqual({
      contractAddress: "0x123",
      entrypoint: "release_savings",
      calldata: ["0xb0b"],
    });
    const calls = buildSavingsContributeCalls({
      tokenAddress: TOKEN,
      vaultAddress: VAULT,
      round: 4,
      contributionBaseUnits: BigInt(50_000_000),
    });
    expect(calls.map((c) => c.entrypoint)).toEqual(["approve", "contribute"]);
    expect(calls[0].calldata).toEqual(["0x123", "50000000", "0"]);
    expect(calls[1].calldata).toEqual(["4"]);
    expect(() =>
      buildSavingsContributeCalls({ tokenAddress: TOKEN, vaultAddress: VAULT, round: 61, contributionBaseUnits: BigInt(1) })
    ).toThrow(RangeError);
  });

  it("decodes proposed_schedule and round_info", () => {
    expect(decodeSavingsSchedule(["0x2", "0x64", "0xc8", "0x12c"])).toEqual({ deadlines: [100, 200], unlockAt: 300 });
    expect(decodeSavingsRoundInfo(["0x1", "0x2", "0x3", "0x5", "0x0"])).toEqual({
      opensAt: 1,
      deadline: 2,
      payers: 3,
      total: BigInt(5),
    });
  });
});

describe("simulated savings vault lifecycle (mock mode)", () => {
  const start = Date.UTC(2027, 0, 1, 12) / 1000;
  let service: MockCircleService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(start * 1000);
    service = new MockCircleService();
    service.reset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function createThreeRoundCircle() {
    const created = await service.createSavingsCircle(
      {
        name: "Eid savings",
        memberCapacity: 5,
        contributionUsdc: "50",
        periodKind: "Weekly",
        homeTimezone: "UTC",
        localTime: "12:00",
        firstDeadlineDate: "2027-01-04",
        roundCount: 3,
        unlockDelayDays: 2,
        organizerDisplayName: "Amina",
      },
      ORGANIZER
    );
    return created.circle.id;
  }

  it("runs Forming -> Active -> Completed with consent, payments, leaving and release", async () => {
    const id = await createThreeRoundCircle();
    let d = (await service.getCircle(id))!;
    expect(d.circle.mode).toBe("savings");
    expect(d.circle.phase).toBe("Forming");
    expect(d.savings!.scheduleVersion).toBe(1);
    expect(d.members[0].confirmedOrderVersion).toBe(1);

    await service.requestJoin(id, { address: BOB, displayName: "Bob" });
    await service.requestJoin(id, { address: CAROL, displayName: "Carol" });
    await service.approveMember(id, BOB);
    d = await service.approveMember(id, CAROL);
    // Approval keeps the schedule and the organizer's consent (unlike the rotating vault).
    expect(d.savings!.scheduleVersion).toBe(1);
    expect(d.members.find((m) => m.address === ORGANIZER)!.confirmedOrderVersion).toBe(1);

    await expect(service.startCircle(id)).rejects.toThrow("UNCONFIRMED");
    await service.confirmSavingsSchedule(id, BOB, 1);
    await expect(service.confirmSavingsSchedule(id, CAROL, 2)).rejects.toThrow("STALE_VERSION");
    await service.confirmSavingsSchedule(id, CAROL, 1);
    d = await service.startCircle(id);
    expect(d.circle.phase).toBe("Active");
    expect(d.circle.currentRound).toBe(1);

    await expect(service.contributeSavings(id, 2, BOB)).rejects.toThrow("TOO_EARLY");
    d = await service.contributeSavings(id, 1, BOB);
    await expect(service.contributeSavings(id, 1, BOB)).rejects.toThrow("ALREADY_PAID");
    expect(savedOfMember(d, BOB)).toBe(BigInt(50_000_000));
    expect(d.savings!.totalSavedBaseUnits).toBe("50000000");

    // Round 2 opens at the first deadline; Carol pays round 1 late, then leaves.
    vi.setSystemTime((d.circle.deadlines[0] + 60) * 1000);
    d = await service.contributeSavings(id, 1, CAROL);
    expect(d.contributions.find((c) => c.member === CAROL && c.round === 1)!.late).toBe(true);
    d = await service.leaveCircle(id, CAROL);
    const carol = d.members.find((m) => m.address === CAROL)!;
    expect(carol.status).toBe("left");
    expect(carol.exitEffectiveRound).toBe(3);
    // Leaving refunds nothing early.
    expect(savedOfMember(d, CAROL)).toBe(BigInt(50_000_000));

    // The last round open: leaving is locked; release before unlock is refused.
    vi.setSystemTime((d.circle.deadlines[1] + 60) * 1000);
    await expect(service.leaveCircle(id, BOB)).rejects.toThrow("EXIT_LOCKED");
    await expect(service.releaseSavings(id, BOB)).rejects.toThrow("TOO_EARLY");
    await service.contributeSavings(id, 3, BOB);

    vi.setSystemTime((d.savings!.unlockAt + 1) * 1000);
    d = (await service.getCircle(id))!;
    expect(d.circle.phase).toBe("Completed");
    await expect(service.contributeSavings(id, 2, BOB)).rejects.toThrow("WRONG_PHASE");
    d = await service.releaseSavings(id, CAROL);
    expect(savedOfMember(d, CAROL)).toBe(BigInt(0));
    expect(d.savings!.releasedOf["0xca201"]).toBe("50000000");
    await expect(service.releaseSavings(id, CAROL)).rejects.toThrow("NOTHING_OWED");
    d = await service.releaseSavings(id, BOB);
    expect(d.savings!.totalSavedBaseUnits).toBe("0");
  });

  it("a new proposal bumps the version so everyone must agree again; start needs valid timing", async () => {
    const id = await createThreeRoundCircle();
    await service.requestJoin(id, { address: BOB, displayName: "Bob" });
    await service.approveMember(id, BOB);
    await service.confirmSavingsSchedule(id, BOB, 1);
    const late = generateSavingsSchedule({
      periodKind: "Weekly",
      roundCount: 2,
      homeTimezone: "UTC",
      firstDeadlineDate: "2027-03-01",
      localTime: "12:00",
      unlockDelayDays: 1,
    });
    let d = await service.setSavingsSchedule(id, late.deadlines, late.unlockAt);
    expect(d.savings!.scheduleVersion).toBe(2);
    expect(d.savings!.roundCount).toBe(2);
    await service.confirmSavingsSchedule(id, ORGANIZER, 2);
    d = await service.confirmSavingsSchedule(id, BOB, 2);
    // First deadline is two months away: more than one weekly period.
    await expect(service.startCircle(id)).rejects.toThrow("BAD_SCHEDULE");
    expect(d.circle.phase).toBe("Forming");
    d = await service.cancelCircle(id);
    expect(d.circle.phase).toBe("Cancelled");
  });
});
