import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../messages/en.json";
import {
  getReminderDownloadKey,
  isReminderDownloaded,
  PaymentReminderCard,
} from "../../components/PaymentReminderCard";
import { getMemberArrears } from "../circleRules";
import { CONTRACT_CONSTANTS } from "../contract/names";
import { formatDeadlineForViewer } from "../dates";
import { getHomeActions } from "../homeActions";
import {
  buildReminderFilename,
  buildReminderUid,
  buildRoundReminderIcs,
  buildSafeCirclePageUrl,
  buildWhatsAppReminderText,
  buildWhatsAppReminderUrl,
  escapeIcsText,
  foldIcsLine,
  formatIcsUtcDateTime,
  getNextDueRoundForMember,
  ICS_MAX_LINE_OCTETS,
  REMINDER_EVENT_DURATION_SECONDS,
} from "../reminders";
import { generateDeadlines } from "../schedule";
import type { CircleDetails, Member } from "../types";

const encoder = new TextEncoder();

const VAULT = "0x0123456789ABCDEF0123456789abcdef0123456789abcdef0123456789abcd";
const OTHER_VAULT = "0x0987654321abcdef0123456789abcdef0123456789abcdef0123456789dcba";
const ORG = "0x0999999999999999999999999999999999999999999999999999999999991111";
const ALICE = "0x022222222222222222222222222222222222222222222222222222222222aaaa";
const BOB = "0x033333333333333333333333333333333333333333333333333333333333bbbb";
const INVITE_SECRET = "inv_secret_token_9876543210abcdef";

function unfoldIcs(ics: string): string {
  return ics.replace(/\r\n[ \t]/g, "");
}

function makeActiveDetails(overrides: Partial<CircleDetails> = {}): CircleDetails {
  const deadlines = generateDeadlines({
    periodKind: "Monthly",
    roundCount: 3,
    homeTimezone: "Europe/London",
    firstDeadlineDate: "2027-03-15",
    localTime: "12:00",
  });
  const members: Member[] = [
    {
      address: ORG,
      displayName: "Zara Organizer",
      status: "approved",
      confirmedOrderVersion: 1,
      exitEffectiveRound: 0,
      nameVerified: true,
      nameSource: "signature",
    },
    {
      address: ALICE,
      displayName: "Amina SecretName",
      status: "approved",
      confirmedOrderVersion: 1,
      exitEffectiveRound: 0,
      nameVerified: true,
      nameSource: "signature",
    },
    {
      address: BOB,
      displayName: "Bilal MemberName",
      status: "approved",
      confirmedOrderVersion: 1,
      exitEffectiveRound: 0,
      nameVerified: true,
      nameSource: "signature",
    },
  ];
  return {
    circle: {
      id: VAULT,
      vaultAddress: VAULT,
      inviteCode: INVITE_SECRET,
      name: "Family Circle, London; 2027",
      organizer: ORG,
      token: "0x0555",
      tokenSymbol: "USDC",
      memberCapacity: 3,
      size: 3,
      contribution: "100000000", // 100 USDC
      periodKind: "Monthly",
      homeTimezone: "Europe/London",
      localTime: "12:00",
      startedAt: deadlines[0] - 7 * 86_400,
      graceSeconds: CONTRACT_CONSTANTS.GRACE_SECONDS,
      phase: "Active",
      currentRound: 1,
      orderVersion: 1,
      payoutOrder: [ORG, ALICE, BOB],
      deadlines,
    },
    members,
    contributions: [],
    rounds: deadlines.map((deadline, idx) => ({
      round: idx + 1,
      recipient: [ORG, ALICE, BOB][idx],
      deadline,
      settled: false,
      payoutOwed: "0",
      payoutReleased: false,
      expectedPayers: 2,
      paidCount: 0,
    })),
    ...overrides,
  };
}

describe("8a reminders: RFC 5545 formatting, folding, escaping, UTC, UID, VALARM", () => {
  it("escapes backslash, semicolon, comma, and newlines per RFC 5545", () => {
    expect(escapeIcsText("a\\b;c,d\ne\r\nf\rg")).toBe(
      "a\\\\b\\;c\\,d\\ne\\nf\\ng"
    );
  });

  it("folds lines at 75 UTF-8 octets without splitting multi-byte characters", () => {
    const ascii = "DESCRIPTION:" + "A".repeat(200);
    const foldedAscii = foldIcsLine(ascii);
    for (const line of foldedAscii.split("\r\n")) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(ICS_MAX_LINE_OCTETS);
    }
    expect(unfoldIcs(foldedAscii)).toBe(ascii);

    // Multi-byte UTF-8: Turkish, Urdu, Arabic, and 4-byte emoji
    const unicode = "SUMMARY:Çember ödülü — کمیٹی — مجموعة التوفير 🎉💰 ".repeat(4);
    const foldedUnicode = foldIcsLine(unicode);
    const parts = foldedUnicode.split("\r\n");
    expect(parts.length).toBeGreaterThan(2);
    for (const line of parts) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(ICS_MAX_LINE_OCTETS);
      // No replacement characters (U+FFFD) from broken surrogate/byte splits
      expect(line).not.toContain("\uFFFD");
    }
    expect(unfoldIcs(foldedUnicode)).toBe(unicode);
  });

  it("formats UTC DATE-TIME with Z suffix and stable vault+round UID", () => {
    const ts = Date.UTC(2027, 2, 15, 12, 30, 45) / 1000;
    expect(formatIcsUtcDateTime(ts)).toBe("20270315T123045Z");
    expect(buildReminderUid(VAULT, 2)).toBe(
      `${VAULT.toLowerCase()}-round-2@altinginibe.app`
    );
    expect(buildReminderUid(VAULT.toLowerCase(), 2)).toBe(
      buildReminderUid(VAULT.toUpperCase(), 2)
    );
  });

  it("builds a valid RFC 5545 .ics with CRLF, 75-octet folding, UTC times, VALARM -P1D, and grace note", () => {
    const deadline = Date.UTC(2027, 2, 15, 12, 0, 0) / 1000; // 2027-03-15 12:00 UTC (GMT)
    const ics = buildRoundReminderIcs({
      circleId: VAULT,
      vaultAddress: VAULT,
      circleName: "Family, Friends; & Co\\London",
      round: 2,
      totalRounds: 6,
      contributionBaseUnits: "125500000", // 125.5 USDC
      tokenSymbol: "USDC",
      deadline,
      homeTimezone: "Europe/London",
      graceSeconds: 86_400,
      appOrigin: "https://circle.example.org",
      dtstampSeconds: deadline - 3600,
    });

    // Must end with CRLF and contain NO bare LF
    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toContain("\n");
    expect(ics.replace(/\r\n/g, "")).not.toContain("\r");

    // Every physical line <= 75 UTF-8 octets
    const physicalLines = ics.slice(0, -2).split("\r\n");
    for (const line of physicalLines) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(ICS_MAX_LINE_OCTETS);
    }

    const unfolded = unfoldIcs(ics);
    expect(unfolded).toContain("BEGIN:VCALENDAR\r\n");
    expect(unfolded).toContain("VERSION:2.0\r\n");
    expect(unfolded).toContain("BEGIN:VEVENT\r\n");
    expect(unfolded).toContain(`UID:${buildReminderUid(VAULT, 2)}\r\n`);
    expect(unfolded).toContain(`DTSTAMP:${formatIcsUtcDateTime(deadline - 3600)}\r\n`);
    expect(unfolded).toContain(`DTSTART:${formatIcsUtcDateTime(deadline)}\r\n`);
    expect(unfolded).toContain(
      `DTEND:${formatIcsUtcDateTime(deadline + REMINDER_EVENT_DURATION_SECONDS)}\r\n`
    );

    // Escaped SUMMARY with amount and round number
    expect(unfolded).toContain(
      "SUMMARY:Family\\, Friends\\; & Co\\\\London — Pay $125.50 (Round 2 of 6)\r\n"
    );
    // DESCRIPTION includes circle timezone, round, amount, grace period, and safe URL
    expect(unfolded).toContain("Round: 2 of 6");
    expect(unfolded).toContain("Amount due: $125.50 (paid in USDC)");
    expect(unfolded).toContain("Deadline (Europe/London):");
    expect(unfolded).toContain("24-hour grace period");
    expect(unfolded).toContain(`https://circle.example.org/?circle=${encodeURIComponent(VAULT)}`);

    // VALARM 1 day before
    expect(unfolded).toContain("BEGIN:VALARM\r\n");
    expect(unfolded).toContain("ACTION:DISPLAY\r\n");
    expect(unfolded).toContain("TRIGGER:-P1D\r\n");
    expect(unfolded).toContain("END:VALARM\r\n");
    expect(unfolded).toContain("END:VEVENT\r\n");
    expect(unfolded).toContain("END:VCALENDAR\r\n");
  });

  it("handles DST transitions accurately in UTC DTSTART and circle timezone labels", () => {
    // Europe/London crosses GMT -> BST on 2027-03-28
    const deadlines = generateDeadlines({
      periodKind: "Weekly",
      roundCount: 2,
      homeTimezone: "Europe/London",
      firstDeadlineDate: "2027-03-22",
      localTime: "12:00",
    });

    // Round 1 (before DST): 12:00 GMT = 12:00 UTC
    const icsBefore = unfoldIcs(
      buildRoundReminderIcs({
        circleId: VAULT,
        vaultAddress: VAULT,
        circleName: "London Circle",
        round: 1,
        totalRounds: 2,
        contributionBaseUnits: "50000000",
        tokenSymbol: "USDC",
        deadline: deadlines[0],
        homeTimezone: "Europe/London",
      })
    );
    expect(icsBefore).toContain("DTSTART:20270322T120000Z\r\n");
    expect(icsBefore).toContain("12:00 PM");

    // Round 2 (after DST): 12:00 BST = 11:00 UTC
    const icsAfter = unfoldIcs(
      buildRoundReminderIcs({
        circleId: VAULT,
        vaultAddress: VAULT,
        circleName: "London Circle",
        round: 2,
        totalRounds: 2,
        contributionBaseUnits: "50000000",
        tokenSymbol: "USDC",
        deadline: deadlines[1],
        homeTimezone: "Europe/London",
      })
    );
    expect(icsAfter).toContain("DTSTART:20270329T110000Z\r\n");
    expect(icsAfter).toContain("12:00 PM");
  });
});

describe("8a reminders: WhatsApp URL encoding & no invite/member leaks", () => {
  it("builds properly encoded https://wa.me/?text= links", () => {
    const deadline = Date.UTC(2027, 4, 1, 14, 0, 0) / 1000;
    const url = buildWhatsAppReminderUrl({
      circleId: VAULT,
      vaultAddress: VAULT,
      circleName: "A & B Savings? 100%",
      round: 3,
      totalRounds: 5,
      contributionBaseUnits: "100000000",
      tokenSymbol: "USDC",
      deadline,
      homeTimezone: "Asia/Karachi",
      appOrigin: "https://circle.example.org",
    });

    expect(url.startsWith("https://wa.me/?text=")).toBe(true);
    const decoded = decodeURIComponent(url.slice("https://wa.me/?text=".length));
    expect(decoded).toContain("A & B Savings? 100%");
    expect(decoded).toContain("Round 3 of 5: $100 (paid in USDC)");
    expect(decoded).toContain("Asia/Karachi");
    expect(decoded).toContain(`https://circle.example.org/?circle=${encodeURIComponent(VAULT)}`);
    expect(decoded).not.toContain("#t=");
  });

  it("NEVER leaks invite codes (#t=...), member addresses, or member lists in .ics or WhatsApp", () => {
    const details = makeActiveDetails();
    const nextDue = getNextDueRoundForMember(details, ALICE);
    expect(nextDue).not.toBeNull();

    // Even if a caller passes a full invite link with #t=..., buildSafeCirclePageUrl strips it.
    const dirtyInviteUrl = `https://circle.example.org/join/${VAULT}?foo=bar#t=${INVITE_SECRET}`;
    const safeUrl = buildSafeCirclePageUrl(dirtyInviteUrl, VAULT);
    expect(safeUrl).toBe(`https://circle.example.org/?circle=${encodeURIComponent(VAULT)}`);
    expect(safeUrl).not.toContain("#t=");
    expect(safeUrl).not.toContain(INVITE_SECRET);
    expect(safeUrl).not.toContain("foo=bar");

    const ics = unfoldIcs(
      buildRoundReminderIcs({
        ...nextDue!,
        appOrigin: dirtyInviteUrl,
      })
    );
    const waText = buildWhatsAppReminderText({
      ...nextDue!,
      appOrigin: dirtyInviteUrl,
    });
    const waUrl = buildWhatsAppReminderUrl({
      ...nextDue!,
      appOrigin: dirtyInviteUrl,
    });

    for (const payload of [ics, waText, waUrl, decodeURIComponent(waUrl)]) {
      expect(payload).not.toContain("#t=");
      expect(payload).not.toContain(INVITE_SECRET);
      // No member addresses or organizer address
      expect(payload.toLowerCase()).not.toContain(ORG.toLowerCase());
      expect(payload.toLowerCase()).not.toContain(ALICE.toLowerCase());
      expect(payload.toLowerCase()).not.toContain(BOB.toLowerCase());
      // No member display names
      expect(payload).not.toContain("Zara Organizer");
      expect(payload).not.toContain("Amina SecretName");
      expect(payload).not.toContain("Bilal MemberName");
    }
  });

  it("sanitizes reminder filenames cleanly", () => {
    expect(buildReminderFilename("Family Circle, London!", 2)).toBe(
      "family-circle-london-round-2.ics"
    );
    expect(buildReminderFilename("   ", 1)).toBe("savings-circle-round-1.ics");
  });
});

function makeThreeMemberCircle(options: {
  chainTime?: number;
  graceSeconds?: number;
  includeClosesAt?: boolean;
  homeTimezone?: string;
} = {}): CircleDetails {
  const {
    chainTime = 186_400,
    graceSeconds = 86_400,
    includeClosesAt = true,
    homeTimezone = "Europe/London",
  } = options;
  const MEMBER_A = ORG;
  const MEMBER_B = ALICE;
  const MEMBER_C = BOB;
  const deadlines = [100_000, 704_800, 1_309_600];
  const recipients = [MEMBER_A, MEMBER_B, MEMBER_C];
  const opens = [10_000, 100_000, 704_800];

  return {
    circle: {
      id: VAULT,
      vaultAddress: VAULT,
      inviteCode: INVITE_SECRET,
      name: "Regression Circle",
      organizer: MEMBER_A,
      token: "0x0555",
      tokenSymbol: "USDC",
      memberCapacity: 3,
      size: 3,
      contribution: "100000000", // $100
      periodKind: "Weekly",
      homeTimezone,
      localTime: "12:00",
      startedAt: 10_000,
      graceSeconds,
      phase: "Active",
      currentRound: 1,
      orderVersion: 1,
      payoutOrder: recipients,
      deadlines,
      ...(chainTime !== undefined ? { chainTime } : {}),
    },
    members: [
      {
        address: MEMBER_A,
        displayName: "Zara Organizer",
        status: "approved",
        confirmedOrderVersion: 1,
        exitEffectiveRound: 0,
      },
      {
        address: MEMBER_B,
        displayName: "Amina SecretName",
        status: "approved",
        confirmedOrderVersion: 1,
        exitEffectiveRound: 0,
      },
      {
        address: MEMBER_C,
        displayName: "Bilal MemberName",
        status: "approved",
        confirmedOrderVersion: 1,
        exitEffectiveRound: 0,
      },
    ],
    contributions: [],
    rounds: deadlines.map((deadline, idx) => ({
      round: idx + 1,
      recipient: recipients[idx],
      deadline,
      opensAt: opens[idx],
      ...(includeClosesAt ? { closesAt: deadline + graceSeconds } : {}),
      settled: false,
      forfeited: false,
      payoutOwed: "0",
      payoutReleased: false,
      expectedPayers: 2,
      paidCount: 0,
    })),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("8a reminders: getNextDueRoundForMember", () => {
  it("selects the earliest unpaid non-recipient round for an Active circle member", () => {
    const details = makeActiveDetails();
    const beforeR1Deadline = details.circle.deadlines[0] - 3600;

    // Round 1 recipient is ORG, so ORG's next due round is Round 2
    expect(getNextDueRoundForMember(details, ORG, beforeR1Deadline)?.round).toBe(2);

    // ALICE owes Round 1
    expect(getNextDueRoundForMember(details, ALICE, beforeR1Deadline)?.round).toBe(1);

    // Once ALICE pays Round 1, Round 2 is ALICE's payout slot, so next due is Round 3
    const afterAlicePaidR1: CircleDetails = {
      ...details,
      contributions: [{ round: 1, member: ALICE, paid: true, late: false }],
    };
    expect(getNextDueRoundForMember(afterAlicePaidR1, ALICE, beforeR1Deadline)?.round).toBe(3);

    // Once ALICE also pays Round 3, no remaining due rounds
    const afterAlicePaidAll: CircleDetails = {
      ...details,
      contributions: [
        { round: 1, member: ALICE, paid: true, late: false },
        { round: 3, member: ALICE, paid: true, late: false },
      ],
    };
    expect(getNextDueRoundForMember(afterAlicePaidAll, ALICE, beforeR1Deadline)).toBeNull();
  });

  it("returns null for non-Active phases, non-members, settled/forfeited rounds, or exempt exited members", () => {
    const details = makeActiveDetails();
    const beforeR1Deadline = details.circle.deadlines[0] - 3600;

    expect(
      getNextDueRoundForMember(
        { ...details, circle: { ...details.circle, phase: "Forming" } },
        ALICE,
        beforeR1Deadline
      )
    ).toBeNull();
    expect(
      getNextDueRoundForMember(
        { ...details, circle: { ...details.circle, phase: "Completed" } },
        ALICE,
        beforeR1Deadline
      )
    ).toBeNull();
    expect(
      getNextDueRoundForMember(
        { ...details, circle: { ...details.circle, phase: "Cancelled" } },
        ALICE,
        beforeR1Deadline
      )
    ).toBeNull();
    expect(getNextDueRoundForMember(details, "0xdeadbeef", beforeR1Deadline)).toBeNull();
    expect(getNextDueRoundForMember(details, null, beforeR1Deadline)).toBeNull();

    for (const status of ["pending", "rejected", "removed"] as const) {
      const nonMember: CircleDetails = {
        ...details,
        members: details.members.map((m) =>
          m.address === BOB ? { ...m, status } : m
        ),
      };
      expect(getNextDueRoundForMember(nonMember, BOB, beforeR1Deadline)).toBeNull();
    }

    // Settled and forfeited round 1 are skipped; ALICE's round 2 is own slot, so round 3 is selected.
    const settledR1: CircleDetails = {
      ...details,
      rounds: details.rounds.map((r) => (r.round === 1 ? { ...r, settled: true } : r)),
    };
    expect(getNextDueRoundForMember(settledR1, ALICE, beforeR1Deadline)?.round).toBe(3);

    const forfeitedR1: CircleDetails = {
      ...details,
      rounds: details.rounds.map((r) => (r.round === 1 ? { ...r, forfeited: true } : r)),
    };
    expect(getNextDueRoundForMember(forfeitedR1, ALICE, beforeR1Deadline)?.round).toBe(3);

    // Member who exited with exitEffectiveRound = 2 still owes Round 1 before close, exempt from Round 2+
    const exitedDetails: CircleDetails = {
      ...details,
      members: details.members.map((m) =>
        m.address === BOB
          ? { ...m, status: "left", exitEffectiveRound: 2 }
          : m
      ),
    };
    expect(getNextDueRoundForMember(exitedDetails, BOB, beforeR1Deadline)?.round).toBe(1);
    // Once Round 1 closes, no exempt round 2+ reminder is produced.
    const r1ClosesAt = details.circle.deadlines[0] + details.circle.graceSeconds;
    expect(getNextDueRoundForMember(exitedDetails, BOB, r1ClosesAt)).toBeNull();

    const exitedPaidR1: CircleDetails = {
      ...exitedDetails,
      contributions: [{ round: 1, member: BOB, paid: true, late: false }],
    };
    expect(getNextDueRoundForMember(exitedPaidR1, BOB, beforeR1Deadline)).toBeNull();

    // Exited with exitEffectiveRound = 3 after R1 closes still owes R2, exempt from R3+.
    const exitedAt3: CircleDetails = {
      ...details,
      members: details.members.map((m) =>
        m.address === BOB
          ? { ...m, status: "left", exitEffectiveRound: 3 }
          : m
      ),
    };
    expect(getNextDueRoundForMember(exitedAt3, BOB, r1ClosesAt)?.round).toBe(2);

    // status "left" with exitEffectiveRound = 0 is exempt from all rounds.
    const exitedZero: CircleDetails = {
      ...details,
      members: details.members.map((m) =>
        m.address === BOB
          ? { ...m, status: "left", exitEffectiveRound: 0 }
          : m
      ),
    };
    expect(getNextDueRoundForMember(exitedZero, BOB, beforeR1Deadline)).toBeNull();
  });

  it("skips unsettled round 1 once chainTime reaches closesAt (regression)", () => {
    const details = makeThreeMemberCircle({ chainTime: 186_400 });

    expect(
      getHomeActions(details, { connected: true, address: BOB }).payState
    ).toBe("closed");

    const forC = getNextDueRoundForMember(details, BOB);
    expect(forC?.round).toBe(2);
    expect(forC?.deadline).toBe(704_800);

    const forB = getNextDueRoundForMember(details, ALICE);
    expect(forB?.round).toBe(3);
    expect(forB?.deadline).toBe(1_309_600);

    // Round 1 recipient A also gets Round 2 (never Round 1).
    const forA = getNextDueRoundForMember(details, ORG);
    expect(forA?.round).toBe(2);
    expect(forA?.deadline).toBe(704_800);

    // Arrears calculation is unaffected by skipping the closed round in reminders.
    const settledAfterClose: CircleDetails = {
      ...details,
      circle: { ...details.circle, currentRound: 2 },
      rounds: details.rounds.map((r) => (r.round === 1 ? { ...r, settled: true } : r)),
    };
    expect(getMemberArrears(settledAfterClose, BOB).unpaidRounds).toEqual([1]);
    expect(getMemberArrears(settledAfterClose, BOB).totalOwedBaseUnits).toBe("100000000");
  });

  it("respects exact deadline, grace-period, and closesAt boundaries without shifting past deadlines", () => {
    const deadline = 100_000;
    const closesAt = 186_400;

    // deadline, deadline+1, closesAt-1: Round 1 is still payable (grace window keeps original deadline).
    for (const ts of [deadline, deadline + 1, closesAt - 1]) {
      const details = makeThreeMemberCircle({ chainTime: ts });
      expect(getHomeActions(details, { connected: true, address: BOB }).payState).toBe("pay");
      const due = getNextDueRoundForMember(details, BOB);
      expect(due?.round).toBe(1);
      expect(due?.deadline).toBe(deadline);

      // Even during grace (deadline + 1), .ics DTSTART must stay the original deadline.
      if (ts === deadline + 1) {
        const ics = unfoldIcs(buildRoundReminderIcs({ ...due!, dtstampSeconds: ts }));
        expect(ics).toContain(`DTSTART:${formatIcsUtcDateTime(deadline)}\r\n`);
      }
    }

    // closesAt and closesAt+1: Round 1 is closed; C skips to Round 2, B skips own slot to Round 3.
    for (const ts of [closesAt, closesAt + 1]) {
      const details = makeThreeMemberCircle({ chainTime: ts });
      expect(getHomeActions(details, { connected: true, address: BOB }).payState).toBe("closed");
      expect(getNextDueRoundForMember(details, BOB)?.round).toBe(2);
      expect(getNextDueRoundForMember(details, ALICE)?.round).toBe(3);
    }
  });

  it("skips multiple closed unsettled rounds and handles the final eligible round", () => {
    // Round 2 closes at 791_200; both R1 and R2 are unsettled yet closed.
    const afterR2Close = makeThreeMemberCircle({ chainTime: 791_200 });
    expect(getNextDueRoundForMember(afterR2Close, ORG)?.round).toBe(3);
    expect(getNextDueRoundForMember(afterR2Close, ALICE)?.round).toBe(3);
    // C is the recipient of Round 3 -> no eligible round remains.
    expect(getNextDueRoundForMember(afterR2Close, BOB)).toBeNull();

    // Final eligible round stays open through closesAt-1 and becomes null at closesAt.
    const r3ClosesAt = 1_309_600 + 86_400;
    const beforeR3Close = makeThreeMemberCircle({ chainTime: r3ClosesAt - 1 });
    expect(getNextDueRoundForMember(beforeR3Close, ORG)?.round).toBe(3);
    expect(getNextDueRoundForMember(beforeR3Close, ALICE)?.round).toBe(3);
    expect(getNextDueRoundForMember(beforeR3Close, BOB)).toBeNull();

    const atR3Close = makeThreeMemberCircle({ chainTime: r3ClosesAt });
    expect(getNextDueRoundForMember(atR3Close, ORG)).toBeNull();
    expect(getNextDueRoundForMember(atR3Close, ALICE)).toBeNull();
    expect(getNextDueRoundForMember(atR3Close, BOB)).toBeNull();
  });

  it("computes closesAt from deadline + graceSeconds when round.closesAt is omitted", () => {
    // Default 86_400 grace seconds.
    const missingClosesDefault = makeThreeMemberCircle({
      chainTime: 186_400 - 1,
      includeClosesAt: false,
    });
    expect(getNextDueRoundForMember(missingClosesDefault, BOB)?.round).toBe(1);
    const closedDefault = makeThreeMemberCircle({
      chainTime: 186_400,
      includeClosesAt: false,
    });
    expect(getNextDueRoundForMember(closedDefault, BOB)?.round).toBe(2);

    // Custom graceSeconds (7200s = 2h).
    const customOpen = makeThreeMemberCircle({
      chainTime: 100_000 + 7_200 - 1,
      graceSeconds: 7_200,
      includeClosesAt: false,
    });
    expect(getNextDueRoundForMember(customOpen, BOB)?.round).toBe(1);
    expect(getNextDueRoundForMember(customOpen, BOB)?.graceSeconds).toBe(7_200);

    const customClosed = makeThreeMemberCircle({
      chainTime: 100_000 + 7_200,
      graceSeconds: 7_200,
      includeClosesAt: false,
    });
    expect(getNextDueRoundForMember(customClosed, BOB)?.round).toBe(2);

    // Zero/invalid graceSeconds falls back to GRACE_SECONDS (86_400).
    const zeroGrace = makeThreeMemberCircle({
      chainTime: 186_400,
      graceSeconds: 0,
      includeClosesAt: false,
    });
    expect(getNextDueRoundForMember(zeroGrace, BOB)?.round).toBe(2);
    expect(getNextDueRoundForMember(zeroGrace, BOB)?.graceSeconds).toBe(
      CONTRACT_CONSTANTS.GRACE_SECONDS
    );
  });

  it("prioritizes circle.chainTime over fallback clock and uses pinned system clock for mock data", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_000_000 * 1000));

    // chainTime (150_000) wins over both fallbackNowSeconds (900_000) and system time (1_000_000).
    const withChainTime = makeThreeMemberCircle({ chainTime: 150_000 });
    expect(getNextDueRoundForMember(withChainTime, BOB, 900_000)?.round).toBe(1);

    // Without chainTime, explicit fallbackNowSeconds is used.
    const mockDetails = makeThreeMemberCircle();
    delete mockDetails.circle.chainTime;
    expect(getNextDueRoundForMember(mockDetails, BOB, 186_399)?.round).toBe(1);
    expect(getNextDueRoundForMember(mockDetails, BOB, 186_400)?.round).toBe(2);

    // Without chainTime or fallbackNowSeconds, wall-clock (pinned by fake timers) is used.
    vi.setSystemTime(new Date(186_399 * 1000));
    expect(getNextDueRoundForMember(mockDetails, BOB)?.round).toBe(1);
    vi.setSystemTime(new Date(186_400 * 1000));
    expect(getNextDueRoundForMember(mockDetails, BOB)?.round).toBe(2);
  });
});

describe("8a reminders: cross-timezone parity, RFC 5545, privacy, and PaymentReminderCard", () => {
  it("keeps .ics and WhatsApp aligned on round 2, dollar amount, UTC instant, and privacy across device timezones", () => {
    const details = makeThreeMemberCircle({
      chainTime: 186_400,
      homeTimezone: "Europe/London",
    });
    const nextDue = getNextDueRoundForMember(details, BOB);
    expect(nextDue?.round).toBe(2);
    expect(nextDue?.deadline).toBe(704_800);

    const dirtyInviteUrl = `https://circle.example.org/join/${VAULT}?invite=secret&token=abc&code=xyz#t=${INVITE_SECRET}`;
    const expectedUtc = formatIcsUtcDateTime(704_800);
    const expectedEndUtc = formatIcsUtcDateTime(
      704_800 + REMINDER_EVENT_DURATION_SECONDS
    );
    const viewerZones = [
      "Europe/London",
      "Asia/Karachi",
      "Asia/Manila",
      "America/New_York",
    ];

    for (const viewerTz of viewerZones) {
      const rendered = formatDeadlineForViewer(
        nextDue!.deadline,
        nextDue!.homeTimezone,
        viewerTz,
        "en-US"
      );
      expect(rendered.local.length).toBeGreaterThan(0);

      const icsRaw = buildRoundReminderIcs({
        ...nextDue!,
        appOrigin: dirtyInviteUrl,
        dtstampSeconds: 186_400,
      });
      // CRLF and <= 75 UTF-8 octets per physical line.
      expect(icsRaw.endsWith("\r\n")).toBe(true);
      for (const line of icsRaw.slice(0, -2).split("\r\n")) {
        expect(encoder.encode(line).length).toBeLessThanOrEqual(
          ICS_MAX_LINE_OCTETS
        );
      }

      const ics = unfoldIcs(icsRaw);
      const waText = buildWhatsAppReminderText({
        ...nextDue!,
        appOrigin: dirtyInviteUrl,
      });
      const waUrl = buildWhatsAppReminderUrl({
        ...nextDue!,
        appOrigin: dirtyInviteUrl,
      });

      // Same round, dollar amount, timezone, UTC instant, and safe URL.
      expect(ics).toContain(`UID:${buildReminderUid(VAULT, 2)}\r\n`);
      expect(ics).toContain(`DTSTART:${expectedUtc}\r\n`);
      expect(ics).toContain(`DTEND:${expectedEndUtc}\r\n`);
      expect(ics).toContain("Round 2 of 3");
      expect(ics).toContain("$100");
      expect(ics).toContain("Europe/London");
      expect(ics).toContain(
        `https://circle.example.org/?circle=${encodeURIComponent(VAULT)}`
      );

      expect(waText).toContain("Round 2 of 3: $100");
      expect(waText).toContain("Europe/London");
      expect(waText).toContain(
        `https://circle.example.org/?circle=${encodeURIComponent(VAULT)}`
      );

      // No invite fragments, sensitive query parameters, addresses, or member names leak.
      for (const payload of [ics, waText, waUrl, decodeURIComponent(waUrl)]) {
        expect(payload).not.toContain("#t=");
        expect(payload).not.toContain(INVITE_SECRET);
        expect(payload).not.toContain("invite=secret");
        expect(payload).not.toContain("token=abc");
        expect(payload).not.toContain("code=xyz");
        expect(payload.toLowerCase()).not.toContain(ORG.toLowerCase());
        expect(payload.toLowerCase()).not.toContain(ALICE.toLowerCase());
        expect(payload.toLowerCase()).not.toContain(BOB.toLowerCase());
        expect(payload).not.toContain("Zara Organizer");
        expect(payload).not.toContain("Amina SecretName");
        expect(payload).not.toContain("Bilal MemberName");
      }
    }
  });

  it("resets the calendar download confirmation when round, vault, circleId, or deadline changes", () => {
    const details = makeThreeMemberCircle({ chainTime: 186_400 });
    const round2 = getNextDueRoundForMember(details, BOB)!;
    const keyR2 = getReminderDownloadKey(round2);

    expect(isReminderDownloaded(null, round2)).toBe(false);
    expect(isReminderDownloaded(keyR2, round2)).toBe(true);

    // Changing round (e.g., 2 -> 3 or 1 -> 2), vaultAddress, circleId, or deadline resets the banner.
    expect(isReminderDownloaded(keyR2, { ...round2, round: 1 })).toBe(false);
    expect(isReminderDownloaded(keyR2, { ...round2, round: 3 })).toBe(false);
    expect(
      isReminderDownloaded(keyR2, { ...round2, vaultAddress: OTHER_VAULT })
    ).toBe(false);
    expect(
      isReminderDownloaded(keyR2, { ...round2, circleId: OTHER_VAULT })
    ).toBe(false);
    expect(
      isReminderDownloaded(keyR2, { ...round2, deadline: round2.deadline + 60 })
    ).toBe(false);
  });

  it("renders PaymentReminderCard for round 2 with safe WhatsApp link and no initial download notice", () => {
    const details = makeThreeMemberCircle({ chainTime: 186_400 });
    const round2 = getNextDueRoundForMember(details, BOB)!;

    const providerProps = {
      locale: "en",
      messages: enMessages,
      timeZone: "Europe/London",
    } as unknown as ComponentProps<typeof NextIntlClientProvider>;
    const html = renderToStaticMarkup(
      createElement(
        NextIntlClientProvider,
        providerProps,
        createElement(PaymentReminderCard, { nextDueRound: round2 })
      )
    );

    expect(html).toContain("Round 2 of 3");
    expect(html).toContain("$100");
    expect(html).toContain("https://wa.me/?text=");
    expect(html).not.toContain(enMessages.reminders.calendarDownloaded);
    expect(html).not.toContain("#t=");
    expect(html).not.toContain(INVITE_SECRET);
    expect(html.toLowerCase()).not.toContain(ORG.toLowerCase());
    expect(html.toLowerCase()).not.toContain(ALICE.toLowerCase());
    expect(html.toLowerCase()).not.toContain(BOB.toLowerCase());
  });
});
