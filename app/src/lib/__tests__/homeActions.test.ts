import { describe, expect, it } from "vitest";
import { getHomeActions, sameAddress } from "../homeActions";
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

  it("shows no Pay for an exited member", () => {
    const details = activeCircle({
      members: [member(ORGANIZER), member(ALICE), member(BOB, { status: "left", exitEffectiveRound: 3 })],
    });
    expect(getHomeActions(details, as(BOB)).payState).toBe("left");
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

describe("getHomeActions: Invite, Release and Settle", () => {
  it("shows Invite to the connected organizer only", () => {
    expect(getHomeActions(activeCircle(), as(ORGANIZER)).canInvite).toBe(true);
    expect(getHomeActions(activeCircle(), as("0x111")).canInvite).toBe(true);
    expect(getHomeActions(activeCircle(), as(BOB)).canInvite).toBe(false);
    expect(getHomeActions(activeCircle(), as(STRANGER)).canInvite).toBe(false);
    expect(getHomeActions(activeCircle(), noWallet).canInvite).toBe(false);
    expect(getHomeActions(activeCircle(), { connected: false, address: ORGANIZER }).canInvite).toBe(false);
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
