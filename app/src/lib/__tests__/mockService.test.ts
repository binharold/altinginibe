import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  canMemberLeave,
  canStartCircle,
  DEFAULT_INVITE_CODE,
  DEFAULT_VAULT_ADDRESS,
  extractInviteCodeFromHash,
  getAllMembersArrears,
  getLeaveImpact,
  getMemberTotalPaidBaseUnits,
  MockCircleService,
  validateCircleName,
} from "../mock";
import { generateDeadlines } from "../schedule";
import { MOCK_USER_ADDRESS } from "../wallet";

describe("MockCircleService aligned with CONTRACT_INTERFACE.md (A-04, A-05, A-08, A-11)", () => {
  let service: MockCircleService;

  beforeEach(() => {
    service = new MockCircleService();
    service.reset();
  });

  it("A-05: verifies vault via factory.is_circle, requires non-empty invite code, and puts random token in URL fragment (#t=)", async () => {
    expect(await service.isCircle(DEFAULT_VAULT_ADDRESS)).toBe(true);
    expect(await service.isCircle("0x0deadbeef")).toBe(false);

    const validLookup = await service.getCircleByInvite(
      DEFAULT_VAULT_ADDRESS,
      DEFAULT_INVITE_CODE
    );
    expect(validLookup.verifiedVault).toBe(true);
    expect(validLookup.validInviteCode).toBe(true);
    expect(validLookup.details?.circle.name).toBe("Our circle");

    // Missing or empty invite code MUST be rejected
    const missingCode = await service.getCircleByInvite(
      DEFAULT_VAULT_ADDRESS,
      null
    );
    expect(missingCode.verifiedVault).toBe(true);
    expect(missingCode.validInviteCode).toBe(false);
    expect(missingCode.details).toBeNull();

    const wrongCode = await service.getCircleByInvite(
      DEFAULT_VAULT_ADDRESS,
      "wrong-code"
    );
    expect(wrongCode.validInviteCode).toBe(false);
    expect(wrongCode.details).toBeNull();

    const spoofedVault = await service.getCircleByInvite(
      "0x0deadbeef",
      DEFAULT_INVITE_CODE
    );
    expect(spoofedVault.verifiedVault).toBe(false);
    expect(spoofedVault.details).toBeNull();

    // Invite URL carries token in fragment (#t=...) and NOT in query params
    const url = service.buildInviteUrl(
      DEFAULT_VAULT_ADDRESS,
      DEFAULT_INVITE_CODE,
      "https://circle.example.com"
    );
    const parsed = new URL(url);
    expect(parsed.search).toBe("");
    expect(parsed.hash).toBe(`#t=${DEFAULT_INVITE_CODE}`);
    expect(extractInviteCodeFromHash(parsed.hash)).toBe(DEFAULT_INVITE_CODE);
  });

  it("A-04: join creates pending request, approve does NOT auto-append to payoutOrder, resets confirmations, and start requires all confirmations", async () => {
    const created = await service.createCircle(
      {
        name: "Test Circle",
        memberCapacity: 3,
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

    // Random 128-bit invite token (32 hex chars)
    expect(created.circle.inviteCode).toMatch(/^[0-9a-f]{32}$/);
    expect(await service.isCircle(created.circle.vaultAddress)).toBe(true);
    expect(created.circle.orderVersion).toBe(1);

    // Unknown circle ID throws (no silent fallback to default circle)
    await expect(
      service.requestJoin("nonexistent-circle-id", {
        address: "0x02c1",
        displayName: "Stranger",
      })
    ).rejects.toThrow(/not found/i);

    // Member B confirms v1 -> now start is enabled
    const memberB = created.members[1];
    const allConfirmed = await service.confirmOrder(
      created.circle.id,
      memberB.address,
      1
    );
    expect(canStartCircle(allConfirmed).canStart).toBe(true);

    // Pending request does NOT auto-approve and does NOT alter payoutOrder or confirmations
    const memberCAddr =
      "0x02c00000000000000000000000000000000000000000000000000000000000cc";
    const afterRequest = await service.requestJoin(created.circle.id, {
      address: memberCAddr,
      displayName: "Member C",
    });
    const pendingC = afterRequest.members.find((m) => m.address === memberCAddr);
    expect(pendingC?.status).toBe("pending");
    expect(afterRequest.circle.payoutOrder).toHaveLength(2);
    expect(afterRequest.circle.size).toBe(2);
    expect(canStartCircle(afterRequest).confirmedCount).toBe(2);

    // Rejecting a pending request keeps roster, payoutOrder, and confirmations intact
    const rejectedAddr =
      "0x02d00000000000000000000000000000000000000000000000000000000000dd";
    await service.requestJoin(created.circle.id, {
      address: rejectedAddr,
      displayName: "Rejected",
    });
    const afterReject = await service.rejectRequest(
      created.circle.id,
      rejectedAddr
    );
    expect(afterReject.circle.payoutOrder).toHaveLength(2);
    expect(canStartCircle(afterReject).confirmedCount).toBe(2);

    // Approving Member C bumps orderVersion, clears payoutOrder (NOT auto-appended!), and resets confirmations
    const afterApprove = await service.approveMember(
      created.circle.id,
      memberCAddr
    );
    expect(afterApprove.circle.size).toBe(3);
    expect(afterApprove.circle.orderVersion).toBe(2);
    expect(afterApprove.circle.payoutOrder).toEqual([]);
    expect(afterApprove.circle.deadlines).toEqual([]);
    expect(canStartCircle(afterApprove).confirmedCount).toBe(0);
    expect(canStartCircle(afterApprove).canStart).toBe(false);

    // Capacity (3) is enforced: approving a 4th member fails with FULL
    const memberDAddr =
      "0x02e00000000000000000000000000000000000000000000000000000000000ee";
    await service.requestJoin(created.circle.id, {
      address: memberDAddr,
      displayName: "Member D",
    });
    await expect(
      service.approveMember(created.circle.id, memberDAddr)
    ).rejects.toThrow(/FULL/i);

    // Organizer explicitly sets the payout order & deadlines -> bumps version to 3
    const approvedAddrs = afterApprove.members
      .filter((m) => m.status === "approved")
      .map((m) => m.address);
    const newDeadlines = generateDeadlines({
      periodKind: "Weekly",
      roundCount: approvedAddrs.length,
      homeTimezone: "Europe/London",
      firstDeadlineDate: "2027-04-05",
      localTime: "12:00",
    });
    const afterSetOrder = await service.setPayoutOrder(
      created.circle.id,
      approvedAddrs,
      newDeadlines
    );
    expect(afterSetOrder.circle.orderVersion).toBe(3);
    expect(afterSetOrder.circle.payoutOrder).toEqual(approvedAddrs);
    expect(canStartCircle(afterSetOrder).canStart).toBe(false);

    // Stale version confirmation fails
    await expect(
      service.confirmOrder(created.circle.id, approvedAddrs[0], 1)
    ).rejects.toThrow(/STALE_VERSION/i);

    // Every approved member confirms v3 -> start succeeds
    for (const addr of approvedAddrs) {
      await service.confirmOrder(created.circle.id, addr, 3);
    }
    const started = await service.startCircle(created.circle.id);
    expect(started.circle.phase).toBe("Active");
    expect(started.circle.currentRound).toBe(1);
    expect(started.rounds[0].expectedPayers).toBe(2);
  });

  it("A-08: moving the organizer row to slot 3 keeps the organizer address at payoutOrder[2]", async () => {
    const created = await service.createCircle(
      {
        name: "Ordered Circle",
        memberCapacity: 4,
        contributionUsdc: "100",
        periodKind: "Monthly",
        homeTimezone: "Europe/London",
        firstDeadlineDate: "2027-05-01",
        localTime: "12:00",
        plannedStartAt: Date.UTC(2027, 3, 1, 12, 0, 0) / 1000,
        memberNames: ["Marisol", "Bilal", "You (Amina)", "Grace"],
        organizerSlotIndex: 2,
      },
      MOCK_USER_ADDRESS
    );

    expect(created.circle.payoutOrder[2]).toBe(MOCK_USER_ADDRESS);
    expect(created.members[2].address).toBe(MOCK_USER_ADDRESS);
    expect(created.members[2].displayName).toBe("You (Amina)");
    expect(created.members[0].address).not.toBe(MOCK_USER_ADDRESS);
  });

  it("A-11: rejects circle names with <script>, URLs, or 0x contract addresses", () => {
    expect(() => validateCircleName("<script>alert(1)</script>")).toThrow();
    expect(() =>
      validateCircleName("Join https://phishing.example.com")
    ).toThrow();
    expect(() =>
      validateCircleName("Send USDC to 0x053c91253bc9682c")
    ).toThrow();
    expect(() => validateCircleName("a".repeat(61))).toThrow();
    expect(validateCircleName("  Family\nSavings  ")).toBe("Family Savings");
  });

  it("excludes recipient from paying and computes leave impact (forfeited paid amount & 0 refund)", async () => {
    const seeded = await service.getDefaultCircle();

    // Default circle has Omar in arrears for Round 1 (100 USDC)
    const arrears = getAllMembersArrears(seeded);
    expect(arrears).toHaveLength(1);
    expect(arrears[0].unpaidRounds).toEqual([1]);
    expect(arrears[0].totalOwedBaseUnits).toBe("100000000");

    // Evaluate at a timestamp inside Round 2 (between d1 and d2): k = 2, so
    // Tariq (slot #1) and Marisol (slot #2) cannot leave, while Amina (slot #3)
    // can leave with exitEffectiveRound = 3 (R8 A-1 time-based k formula).
    const midRound2 = seeded.circle.deadlines[0] + 3600;
    expect(canMemberLeave(seeded, MOCK_USER_ADDRESS, midRound2).allowed).toBe(
      true
    );
    expect(getMemberTotalPaidBaseUnits(seeded, MOCK_USER_ADDRESS)).toBe(
      BigInt("100000000")
    );

    const impact = getLeaveImpact(seeded, MOCK_USER_ADDRESS, midRound2);
    expect(impact.allowed).toBe(true);
    expect(impact.forfeitedPaidBaseUnits).toBe("100000000");
    expect(impact.refundBaseUnits).toBe("0");
    expect(impact.forfeitedSlot).toBe(3);
    expect(impact.exitEffectiveRound).toBe(3);

    // Tariq (slot #1) and Marisol (slot #2) cannot leave once d1 has passed
    expect(
      canMemberLeave(seeded, seeded.members[0].address, midRound2)
    ).toEqual({
      allowed: false,
      reason: "slotNotInFuture",
    });
    expect(
      canMemberLeave(seeded, seeded.members[1].address, midRound2)
    ).toEqual({
      allowed: false,
      reason: "slotNotInFuture",
    });

    // Amina leaves via MockCircleService -> records the same exitEffectiveRound as getLeaveImpact.
    // R8 round 5 clock scan: leaveCircle reads Date.now() and the seed deadlines are fixed
    // dates (d1 = 2027-01-01, d2 = 2027-02-01), so pin a time before d1; on the real clock
    // this broke from about 2027-02-01.
    vi.useFakeTimers({ toFake: ["Date"] });
    let expectedImpactNow: ReturnType<typeof getLeaveImpact>;
    let afterLeave: Awaited<ReturnType<typeof service.leaveCircle>>;
    try {
      vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
      expect(Date.now() / 1000).toBeLessThan(seeded.circle.deadlines[0]);
      expectedImpactNow = getLeaveImpact(seeded, MOCK_USER_ADDRESS);
      afterLeave = await service.leaveCircle(seeded.circle.id, MOCK_USER_ADDRESS);
    } finally {
      vi.useRealTimers();
    }
    const aminaAfter = afterLeave.members.find(
      (m) => m.address.toLowerCase() === MOCK_USER_ADDRESS.toLowerCase()
    );
    expect(aminaAfter?.status).toBe("left");
    expect(aminaAfter?.exitEffectiveRound).toBe(
      expectedImpactNow.exitEffectiveRound
    );
    expect(afterLeave.rounds[2].forfeited).toBe(true);
    expect(afterLeave.rounds[2].expectedPayers).toBe(0);
  });
});
