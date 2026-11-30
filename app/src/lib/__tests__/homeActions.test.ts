import { describe, expect, it } from "vitest";
import { getHomeActions, isRoundSettleable, sameAddress, withConfirmedContribution } from "../homeActions";
import {
  doesMemberOweRound,
  getAllMembersArrears,
  getMemberArrears,
  getMemberSlot,
} from "../mock";
import type { CircleDetails, Member, RoundState } from "../types";

const ORGANIZER = "0x0111";
const ALICE = "0x0222";
const BOB = "0x0333";
const STRANGER = "0x0999";
const ROUND2_OPENS = 1_796_017_321;

function member(address: string, extra: Partial<Member> = {}): Member {
  return {
    address,
    displayName: address,
    status: "approved",
    confirmedOrderVersion: 1,
    exitEffectiveRound: 0,
    ...extra,
  };
}

function round(r: number, recipient: string, extra: Partial<RoundState> = {}): RoundState {
  return {
    round: r,
    recipient,
    deadline: ROUND2_OPENS + (r - 1) * 604_800,
    opensAt: ROUND2_OPENS + (r - 2) * 604_800,
    closesAt: ROUND2_OPENS + (r - 1) * 604_800 + 86_400,
    settled: false,
    payoutOwed: "0",
    payoutReleased: false,
    expectedPayers: 2,
    paidCount: 0,
    ...extra,
  };
}

/** Active three-member circle in round 2 (recipient ALICE); round 2 is open by default. */
function activeCircle(overrides: { chainTime?: number; members?: Member[]; paid?: string[] } = {}): CircleDetails {
  const order = [ORGANIZER, ALICE, BOB];
  return {
    circle: {
      id: "0xcircle",
      vaultAddress: "0xcircle",
      inviteCode: "",
      name: "Test",
      organizer: ORGANIZER,
      token: "0xusdc",
      tokenSymbol: "USDC",
      memberCapacity: 3,
      size: 3,
      contribution: "10000000",
      periodKind: "Weekly",
      homeTimezone: "UTC",
      localTime: "05:42",
      startedAt: ROUND2_OPENS - 604_800,
      graceSeconds: 86_400,
      phase: "Active",
      currentRound: 2,
      orderVersion: 1,
      payoutOrder: order,
      deadlines: order.map((_, i) => ROUND2_OPENS + i * 604_800),
      chainTime: overrides.chainTime ?? ROUND2_OPENS + 60,
    },
    members: overrides.members ?? order.map((a) => member(a)),
    contributions: (overrides.paid ?? []).map((m) => ({ round: 2, member: m, paid: true, late: false })),
    rounds: [round(1, ORGANIZER, { settled: true }), round(2, ALICE)],
  };
}

describe("confirmed payment with a stale dashboard", () => {
  it("marks the member paid without inventing settlement or changing another member's entry", () => {
    const details = activeCircle({ paid: [ORGANIZER] });
    details.contributions.push({ round: 2, member: BOB, paid: false, late: false });
    const payment = { round: 2, member: "0x333", paid: true, late: true };
    const updated = withConfirmedContribution(details, payment);
    expect(getHomeActions(updated, { address: BOB, connected: true }).payState).toBe("paid");
    expect(updated.contributions).toEqual([details.contributions[0], payment]);
    expect(updated.rounds).toBe(details.rounds);
    expect(details.contributions[1].paid).toBe(false);
    expect(withConfirmedContribution(updated, { ...payment, late: null })).toBe(updated);
  });
});

const noWallet = { connected: false, address: null };
const as = (address: string) => ({ connected: true, address });

describe("getHomeActions: Pay button", () => {
  it("shows no Pay without a connected wallet (sign-in prompt instead)", () => {
    const a = getHomeActions(activeCircle(), noWallet);
    expect(a.payState).toBe("signIn");
    expect(a.payState).not.toBe("pay");
  });

  it("treats an address without a connected session as no wallet", () => {
    expect(getHomeActions(activeCircle(), { connected: false, address: BOB }).payState).toBe("signIn");
  });

  it("shows no Pay for a connected wallet that is not a member", () => {
    const a = getHomeActions(activeCircle(), as(STRANGER));
    expect(a.payState).toBe("notMember");
    expect(a.isMember).toBe(false);
  });

  it("shows no Pay for a removed, rejected or pending address", () => {
    for (const status of ["removed", "rejected", "pending"] as const) {
      const details = activeCircle({
        members: [member(ORGANIZER), member(ALICE), member(BOB, { status })],
      });
      expect(getHomeActions(details, as(BOB)).payState).toBe("notMember");
    }
  });

  it("shows no Pay for an exited member once their exit is effective (currentRound >= exitEffectiveRound)", () => {
    const details = activeCircle({
      members: [member(ORGANIZER), member(ALICE), member(BOB, { status: "left", exitEffectiveRound: 2 })],
    });
    expect(getHomeActions(details, as(BOB)).payState).toBe("left");
  });

  it("still shows Pay (or Paid) for a member who exited during the current round (currentRound < exitEffectiveRound, R4-03)", () => {
    const unpaid = activeCircle({
      members: [member(ORGANIZER), member(ALICE), member(BOB, { status: "left", exitEffectiveRound: 3 })],
    });
    expect(getHomeActions(unpaid, as(BOB)).payState).toBe("pay");

    const paid = activeCircle({
      members: [member(ORGANIZER), member(ALICE), member(BOB, { status: "left", exitEffectiveRound: 3 })],
      paid: [BOB],
    });
    expect(getHomeActions(paid, as(BOB)).payState).toBe("paid");
  });

  it("shows no Pay for this round's recipient", () => {
    expect(getHomeActions(activeCircle(), as(ALICE)).payState).toBe("recipient");
  });

  it("shows no Pay once the member has paid", () => {
    expect(getHomeActions(activeCircle({ paid: [BOB] }), as(BOB)).payState).toBe("paid");
  });

  it("shows Pay for an unpaid, non-recipient member of an open round", () => {
    const a = getHomeActions(activeCircle(), as(BOB));
    expect(a.payState).toBe("pay");
    expect(a.opensAt).toBeNull();
  });

  it("matches addresses by value, not by zero padding or case", () => {
    expect(getHomeActions(activeCircle(), as("0x000000333")).payState).toBe("pay");
    expect(sameAddress("0xABC", "0x0abc")).toBe(true);
    expect(sameAddress(null, "0x1")).toBe(false);
  });

  it("shows no Pay outside an active round", () => {
    const details = activeCircle();
    details.circle.phase = "Completed";
    details.circle.currentRound = 0;
    expect(getHomeActions(details, as(BOB)).payState).toBe("none");
  });
});

describe("getHomeActions: round not open yet (contract TOO_EARLY)", () => {
  it("shows 'Payments open' and no Pay before opensAt, for members and visitors", () => {
    const early = activeCircle({ chainTime: ROUND2_OPENS - 1 });
    for (const viewer of [as(BOB), noWallet, as(STRANGER)]) {
      const a = getHomeActions(early, viewer);
      expect(a.payState).toBe("notOpenYet");
      expect(a.opensAt).toBe(ROUND2_OPENS);
    }
  });

  it("opens exactly at opensAt", () => {
    expect(getHomeActions(activeCircle({ chainTime: ROUND2_OPENS }), as(BOB)).payState).toBe("pay");
  });

  it("falls back to the given clock when the snapshot has no chain time", () => {
    const details = activeCircle();
    delete details.circle.chainTime;
    expect(getHomeActions(details, as(BOB), ROUND2_OPENS - 10).payState).toBe("notOpenYet");
    expect(getHomeActions(details, as(BOB), ROUND2_OPENS + 10).payState).toBe("pay");
  });

  it("does not gate mock rounds without opensAt", () => {
    const details = activeCircle({ chainTime: 0 });
    details.rounds = details.rounds.map((r) => ({ ...r, opensAt: undefined }));
    expect(getHomeActions(details, as(BOB)).payState).toBe("pay");
  });
});

describe("getHomeActions: grace window, close and settled/forfeited rounds (R4-02)", () => {
  it("still allows late payment through closesAt - 1 and closes at closesAt", () => {
    const base = activeCircle();
    const closesAt = base.rounds[1].closesAt!;
    const deadline = base.rounds[1].deadline;

    // Late inside the 24h grace window: still payable.
    expect(getHomeActions(activeCircle({ chainTime: deadline + 1 }), as(BOB)).payState).toBe("pay");
    expect(getHomeActions(activeCircle({ chainTime: closesAt - 1 }), as(BOB)).payState).toBe("pay");

    // At closesAt: contribute() reverts with WRONG_ROUND; Pay must not appear.
    for (const viewer of [as(BOB), noWallet, as(STRANGER)]) {
      expect(getHomeActions(activeCircle({ chainTime: closesAt }), viewer).payState).toBe("closed");
    }
  });

  it("shows no Pay when the current round is already settled or forfeited", () => {
    const settled = activeCircle();
    settled.rounds[1] = { ...settled.rounds[1], settled: true };
    expect(getHomeActions(settled, as(BOB)).payState).toBe("none");

    const forfeited = activeCircle();
    forfeited.rounds[1] = { ...forfeited.rounds[1], forfeited: true };
    expect(getHomeActions(forfeited, as(BOB)).payState).toBe("none");
  });
});

describe("getHomeActions: Invite, Release and Settle", () => {
  it("shows Invite to the connected organizer ONLY while Forming (R4-01)", () => {
    const forming = activeCircle();
    forming.circle.phase = "Forming";
    forming.circle.currentRound = 0;

    expect(getHomeActions(forming, as(ORGANIZER)).canInvite).toBe(true);
    expect(getHomeActions(forming, as("0x111")).canInvite).toBe(true);
    expect(getHomeActions(forming, as(BOB)).canInvite).toBe(false);
    expect(getHomeActions(forming, as(STRANGER)).canInvite).toBe(false);
    expect(getHomeActions(forming, noWallet).canInvite).toBe(false);
    expect(getHomeActions(forming, { connected: false, address: ORGANIZER }).canInvite).toBe(false);

    // Once Active, Completed or Cancelled, Invite must not be shown even to the organizer.
    expect(getHomeActions(activeCircle(), as(ORGANIZER)).canInvite).toBe(false);
    for (const phase of ["Completed", "Cancelled"] as const) {
      const done = activeCircle();
      done.circle.phase = phase;
      done.circle.currentRound = 0;
      expect(getHomeActions(done, as(ORGANIZER)).canInvite).toBe(false);
    }
  });

  it("needs a connected wallet for Release payout and Settle", () => {
    const none = getHomeActions(activeCircle(), noWallet);
    expect(none.canRelease).toBe(false);
    expect(none.canSettle).toBe(false);
    const any = getHomeActions(activeCircle(), as(STRANGER));
    expect(any.canRelease).toBe(true);
    expect(any.canSettle).toBe(true);
  });
});

describe("arrears and address matching against CONTRACT_INTERFACE (R4-04, R4-05)", () => {
  it("never counts a forfeited round as unpaid arrears (R4-04)", () => {
    const details = activeCircle();
    details.circle.currentRound = 3;
    details.rounds = [
      round(1, ORGANIZER, { settled: true }),
      round(2, ALICE, { settled: true, forfeited: true, expectedPayers: 0 }),
      round(3, BOB),
    ];
    // Round 1 paid by both Alice and Bob; round 2 was forfeited so nobody paid it.
    details.contributions = [
      { round: 1, member: ALICE, paid: true, late: false },
      { round: 1, member: BOB, paid: true, late: false },
    ];
    expect(doesMemberOweRound(details, 2, ORGANIZER)).toBe(false);
    expect(doesMemberOweRound(details, 2, BOB)).toBe(false);
    expect(getMemberArrears(details, ORGANIZER).unpaidRounds).toEqual([]);
    expect(getAllMembersArrears(details)).toEqual([]);
  });

  it("matches member addresses by value for arrears and payout slot when leading zeros differ (R4-05)", () => {
    const details = activeCircle();
    // Round 1 settled, BOB did not pay round 1.
    details.contributions = [{ round: 1, member: ALICE, paid: true, late: false }];
    const paddedBob = "0x0000000333";
    expect(getMemberSlot(details.circle, paddedBob)).toBe(3);
    expect(getMemberArrears(details, paddedBob).unpaidRounds).toEqual([1]);
    expect(getMemberArrears(details, paddedBob).totalOwedBaseUnits).toBe("10000000");
  });

  it("allows settling an opened, fully-funded head round before closesAt (R4-06) and exposes hasLeft (R4-08)", () => {
    const details = activeCircle({
      members: [
        member(ORGANIZER),
        member(ALICE),
        member(BOB, { status: "approved", exitEffectiveRound: 3 }),
      ],
    });
    expect(getHomeActions(details, as(BOB)).hasLeft).toBe(true);

    const zeroPayerRound = { ...details.rounds[1], expectedPayers: 0, paidCount: 0 };
    expect(isRoundSettleable(zeroPayerRound, details.circle, true, ROUND2_OPENS)).toBe(true);
    expect(isRoundSettleable(zeroPayerRound, details.circle, true, ROUND2_OPENS - 1)).toBe(false);
    expect(isRoundSettleable(zeroPayerRound, details.circle, false, ROUND2_OPENS)).toBe(false);
    // Partial round is not settleable before closesAt, only at/after closesAt.
    expect(isRoundSettleable(details.rounds[1], details.circle, true, details.rounds[1].closesAt! - 1)).toBe(false);
    expect(isRoundSettleable(details.rounds[1], details.circle, true, details.rounds[1].closesAt!)).toBe(true);
  });
});
