import { beforeEach, describe, expect, it } from "vitest";
import {
  canMemberLeave,
  canStartCircle,
  DEFAULT_INVITE_CODE,
  DEFAULT_VAULT_ADDRESS,
  getAllMembersArrears,
  getMemberTotalPaidBaseUnits,
  MockCircleService,
} from "../mock";
import { MOCK_USER_ADDRESS } from "../wallet";

describe("MockCircleService aligned with revised contract decisions", () => {
  let service: MockCircleService;

  beforeEach(() => {
    service = new MockCircleService();
    service.reset();
  });

  it("verifies vault addresses via factory.is_circle before rendering invites", async () => {
    expect(await service.isCircle(DEFAULT_VAULT_ADDRESS)).toBe(true);
    expect(await service.isCircle("0x0deadbeef")).toBe(false);

    const validLookup = await service.getCircleByInvite(
      DEFAULT_VAULT_ADDRESS,
      DEFAULT_INVITE_CODE
    );
    expect(validLookup.verifiedVault).toBe(true);
    expect(validLookup.validInviteCode).toBe(true);
    expect(validLookup.details?.circle.name).toBe("Our circle");

    const spoofedLookup = await service.getCircleByInvite(
      "0x0deadbeef",
      DEFAULT_INVITE_CODE
    );
    expect(spoofedLookup.verifiedVault).toBe(false);
    expect(spoofedLookup.details).toBeNull();

    const wrongCodeLookup = await service.getCircleByInvite(
      DEFAULT_VAULT_ADDRESS,
      "wrong-code"
    );
    expect(wrongCodeLookup.verifiedVault).toBe(true);
    expect(wrongCodeLookup.validInviteCode).toBe(false);
    expect(wrongCodeLookup.details).toBeNull();
  });

  it("enforces Forming confirmation flow, resets confirmations on membership change, and gates start()", async () => {
    const created = await service.createCircle(
      {
        name: "Test Circle",
        memberCapacity: 5,
        contributionUsdc: "50",
        periodKind: "Weekly",
        homeTimezone: "Europe/London",
        firstDeadlineDate: "2027-04-05",
        localTime: "12:00",
        plannedStartAt: Date.UTC(2027, 2, 29, 12, 0, 0) / 1000,
        memberNames: ["Organizer", "Member B"],
      },
      MOCK_USER_ADDRESS
    );

    expect(await service.isCircle(created.circle.vaultAddress)).toBe(true);
    expect(created.circle.memberCapacity).toBe(5);
    expect(created.circle.size).toBe(2);
    expect(created.circle.orderVersion).toBe(1);

    // Start must be disabled until Member B confirms v1
    expect(canStartCircle(created).canStart).toBe(false);
    await expect(service.startCircle(created.circle.id)).rejects.toThrow();

    // Member B confirms v1 -> now start is enabled
    const memberB = created.members[1];
    const allConfirmed = await service.confirmOrder(
      created.circle.id,
      memberB.address,
      1
    );
    expect(canStartCircle(allConfirmed).canStart).toBe(true);

    // Membership change (requestJoin + approveMember) resets ALL confirmations!
    const memberCAddr = "0x02c00000000000000000000000000000000000000000000000000000000000cc";
    await service.requestJoin(created.circle.id, {
      address: memberCAddr,
      displayName: "Member C",
    });
    const afterApprove = await service.approveMember(
      created.circle.id,
      memberCAddr
    );
    expect(afterApprove.circle.size).toBe(3);
    expect(canStartCircle(afterApprove).confirmedCount).toBe(0);
    expect(canStartCircle(afterApprove).canStart).toBe(false);

    // Every approved member confirms v1 -> start succeeds
    for (const m of afterApprove.members.filter((x) => x.status === "approved")) {
      await service.confirmOrder(created.circle.id, m.address, 1);
    }
    const started = await service.startCircle(created.circle.id);
    expect(started.circle.phase).toBe("Active");
    expect(started.circle.currentRound).toBe(1);
    // 3 members -> recipient does not pay -> expectedPayers = 2
    expect(started.rounds[0].expectedPayers).toBe(2);
  });

  it("excludes recipient from paying and bundles release_payout on the last payer's multicall", async () => {
    const created = await service.createCircle(
      {
        name: "Trio",
        memberCapacity: 3,
        contributionUsdc: "100",
        periodKind: "Monthly",
        homeTimezone: "Asia/Dubai",
        firstDeadlineDate: "2027-05-01",
        localTime: "18:00",
        plannedStartAt: Date.UTC(2027, 3, 1, 14, 0, 0) / 1000,
        memberNames: ["Alice", "Bob", "Cara"],
      },
      MOCK_USER_ADDRESS
    );
    for (const m of created.members) {
      await service.confirmOrder(created.circle.id, m.address, 1);
    }
    const started = await service.startCircle(created.circle.id);
    const [alice, bob, cara] = started.members;

    // Alice is Round 1 recipient and cannot pay Round 1
    await expect(
      service.payContribution(started.circle.id, 1, alice.address)
    ).rejects.toThrow(/recipient/i);

    // Bob pays (not last payer -> 2 calls: approve + contribute)
    const bobPay = await service.payContribution(
      started.circle.id,
      1,
      bob.address
    );
    expect(bobPay.calls).toHaveLength(2);
    expect(bobPay.roundSettled).toBe(false);

    // Cara pays (last payer -> 3 calls: approve + contribute + release_payout)
    const caraPay = await service.payContribution(
      started.circle.id,
      1,
      cara.address
    );
    expect(caraPay.calls).toHaveLength(3);
    expect(caraPay.roundSettled).toBe(true);
    expect(caraPay.payoutReleased).toBe(true);

    const afterR1 = await service.getCircle(started.circle.id);
    expect(afterR1?.circle.currentRound).toBe(2);
    expect(afterR1?.rounds[0].payoutOwed).toBe("200000000"); // (3 - 1) * 100 USDC
  });

  it("tracks arrears and enforces future-slot-only exit with exact non-refundable total", async () => {
    const seeded = await service.getDefaultCircle();

    // Default circle has Omar in arrears for Round 1 (100 USDC)
    const arrears = getAllMembersArrears(seeded);
    expect(arrears).toHaveLength(1);
    expect(arrears[0].unpaidRounds).toEqual([1]);
    expect(arrears[0].totalOwedBaseUnits).toBe("100000000");

    // Viewer (Amina, slot #3) is in Round 2 -> slot #3 is in the future -> can leave
    expect(canMemberLeave(seeded, MOCK_USER_ADDRESS).allowed).toBe(true);
    // Exact non-refundable amount already paid by Amina = 100 USDC (Round 1)
    expect(getMemberTotalPaidBaseUnits(seeded, MOCK_USER_ADDRESS)).toBe(
      BigInt("100000000")
    );

    // Tariq (slot #1) and Marisol (slot #2) cannot leave because their slots are not in the future
    expect(canMemberLeave(seeded, seeded.members[0].address)).toEqual({
      allowed: false,
      reason: "slotNotInFuture",
    });
    expect(canMemberLeave(seeded, seeded.members[1].address)).toEqual({
      allowed: false,
      reason: "slotNotInFuture",
    });

    // Amina leaves -> slot forfeited, exitEffectiveRound = 3, no refund
    const afterLeave = await service.leaveCircle(
      seeded.circle.id,
      MOCK_USER_ADDRESS
    );
    const aminaAfter = afterLeave.members.find(
      (m) => m.address.toLowerCase() === MOCK_USER_ADDRESS.toLowerCase()
    );
    expect(aminaAfter?.status).toBe("left");
    expect(aminaAfter?.exitEffectiveRound).toBe(3);
  });
});
