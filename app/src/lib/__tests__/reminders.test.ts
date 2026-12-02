import { describe, expect, it } from "vitest";
import { CONTRACT_CONSTANTS } from "../contract/names";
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

describe("8a reminders: getNextDueRoundForMember", () => {
  it("selects the earliest unpaid non-recipient round for an Active circle member", () => {
    const details = makeActiveDetails();

    // Round 1 recipient is ORG, so ORG's next due round is Round 2
    expect(getNextDueRoundForMember(details, ORG)?.round).toBe(2);

    // ALICE owes Round 1
    expect(getNextDueRoundForMember(details, ALICE)?.round).toBe(1);

    // Once ALICE pays Round 1, Round 2 is ALICE's payout slot, so next due is Round 3
    const afterAlicePaidR1: CircleDetails = {
      ...details,
      contributions: [{ round: 1, member: ALICE, paid: true, late: false }],
    };
    expect(getNextDueRoundForMember(afterAlicePaidR1, ALICE)?.round).toBe(3);

    // Once ALICE also pays Round 3, no remaining due rounds
    const afterAlicePaidAll: CircleDetails = {
      ...details,
      contributions: [
        { round: 1, member: ALICE, paid: true, late: false },
        { round: 3, member: ALICE, paid: true, late: false },
      ],
    };
    expect(getNextDueRoundForMember(afterAlicePaidAll, ALICE)).toBeNull();
  });

  it("returns null for non-Active phases, non-members, or exempt exited members", () => {
    const details = makeActiveDetails();

    expect(
      getNextDueRoundForMember(
        { ...details, circle: { ...details.circle, phase: "Forming" } },
        ALICE
      )
    ).toBeNull();
    expect(
      getNextDueRoundForMember(
        { ...details, circle: { ...details.circle, phase: "Completed" } },
        ALICE
      )
    ).toBeNull();
    expect(getNextDueRoundForMember(details, "0xdeadbeef")).toBeNull();
    expect(getNextDueRoundForMember(details, null)).toBeNull();

    // Member who exited with exitEffectiveRound = 2 still owes Round 1, exempt from Round 2+
    const exitedDetails: CircleDetails = {
      ...details,
      members: details.members.map((m) =>
        m.address === BOB
          ? { ...m, status: "left", exitEffectiveRound: 2 }
          : m
      ),
    };
    expect(getNextDueRoundForMember(exitedDetails, BOB)?.round).toBe(1);
    const exitedPaidR1: CircleDetails = {
      ...exitedDetails,
      contributions: [{ round: 1, member: BOB, paid: true, late: false }],
    };
    expect(getNextDueRoundForMember(exitedPaidR1, BOB)).toBeNull();
  });
});
