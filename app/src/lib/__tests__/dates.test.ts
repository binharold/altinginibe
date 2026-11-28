import { describe, expect, it } from "vitest";
import enMessages from "../../../messages/en.json";
import {
  computeActivePotBaseUnits,
  computePotBaseUnits,
  formatLocalDate,
  formatLocalDateTime,
  formatLocalDateWithZone,
  formatLocalMonth,
  formatUsdcAmount,
  getExplicitRoundDeadline,
  getGraceEndForDeadline,
  getLocalTimeZoneLabel,
  GRACE_SECONDS,
  isLateForDeadline,
  MAX_MEMBER_COUNT,
  MIN_MEMBER_COUNT,
  parseUsdcAmount,
  SECONDS_PER_DAY,
} from "../dates";
import { generateDeadlines } from "../schedule";

describe("contract timing, explicit calendar-month deadlines, and timezone labels (A-07, A-13)", () => {
  it("matches contract constants: Grace=86400s, MIN=2, MAX=30", () => {
    expect(GRACE_SECONDS).toBe(86_400);
    expect(SECONDS_PER_DAY).toBe(86_400);
    expect(MIN_MEMBER_COUNT).toBe(2);
    expect(MAX_MEMBER_COUNT).toBe(30);
  });

  it("A-07: produces unique calendar-month deadlines (includes Feb, no duplicate May)", () => {
    const deadlines = generateDeadlines({
      periodKind: "Monthly",
      roundCount: 10,
      homeTimezone: "Europe/London",
      firstDeadlineDate: "2027-01-01",
      localTime: "12:00",
    });

    const months = deadlines.map((ts) =>
      formatLocalMonth(ts, "en-US", "Europe/London")
    );
    expect(months).toEqual([
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
    ]);
    // Every payout label is a unique full date
    const fullDates = deadlines.map((ts) =>
      formatLocalDate(ts, "en-US", "Europe/London")
    );
    expect(new Set(fullDates).size).toBe(10);
  });

  it("A-07: includes timezone label in formatLocalDateTime and formatLocalDateWithZone", () => {
    const ts = Date.UTC(2027, 2, 1, 12, 0, 0) / 1000;
    const londonDateTime = formatLocalDateTime(ts, "en-US", "Europe/London");
    expect(londonDateTime).toMatch(/GMT|UTC/);

    const karachiDateTime = formatLocalDateTime(ts, "en-US", "Asia/Karachi");
    expect(karachiDateTime).toMatch(/GMT\+5|PKT/);

    const londonDateZone = formatLocalDateWithZone(ts, "en-US", "Europe/London");
    expect(londonDateZone).toMatch(/Mar 1, 2027/);
    expect(londonDateZone).toMatch(/GMT|UTC/);

    expect(getLocalTimeZoneLabel(ts, "en-US", "UTC")).toMatch(/UTC|GMT/);
  });

  it("A-13: preserves chosen calendar day across extreme timezones (Kiritimati, Pago_Pago, Karachi, London)", () => {
    for (const tz of [
      "Pacific/Kiritimati",
      "Pacific/Pago_Pago",
      "Asia/Karachi",
      "Europe/London",
    ]) {
      const [first] = generateDeadlines({
        periodKind: "Monthly",
        roundCount: 2,
        homeTimezone: tz,
        firstDeadlineDate: "2027-05-15",
        localTime: "12:00",
      });
      const formatted = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(first * 1000));
      expect(formatted).toBe("2027-05-15");
    }
  });

  it("reads explicit 1-based round deadlines and grace end", () => {
    const deadlines = generateDeadlines({
      periodKind: "Monthly",
      roundCount: 3,
      homeTimezone: "Europe/London",
      firstDeadlineDate: "2027-01-01",
      localTime: "12:00",
    });

    expect(getExplicitRoundDeadline(deadlines, 1)).toBe(deadlines[0]);
    expect(getExplicitRoundDeadline(deadlines, 3)).toBe(deadlines[2]);
    expect(getExplicitRoundDeadline(deadlines, 4)).toBeNull();
    expect(getGraceEndForDeadline(deadlines[0])).toBe(
      deadlines[0] + GRACE_SECONDS
    );
    expect(() => getExplicitRoundDeadline(deadlines, 0)).toThrow();
    expect(() => getExplicitRoundDeadline(deadlines, 1.5)).toThrow();
  });

  it("treats deadline inclusive as on time and strictly after as late", () => {
    const deadline = Date.UTC(2027, 2, 1, 12, 0, 0) / 1000;
    expect(isLateForDeadline(deadline, deadline)).toBe(false);
    expect(isLateForDeadline(deadline + 1, deadline)).toBe(true);
  });

  it("formats fixed-offset zones Asia/Karachi, Asia/Dubai, and Asia/Manila accurately", () => {
    const boundaryUtc = Date.UTC(2027, 1, 28, 21, 0, 0) / 1000;

    expect(formatLocalMonth(boundaryUtc, "en-US", "UTC")).toBe("February");
    expect(formatLocalMonth(boundaryUtc, "en-US", "Asia/Dubai")).toBe("March");
    expect(formatLocalMonth(boundaryUtc, "en-US", "Asia/Karachi")).toBe("March");
    expect(formatLocalMonth(boundaryUtc, "en-US", "Asia/Manila")).toBe("March");

    expect(formatLocalDateTime(boundaryUtc, "en-GB", "Asia/Dubai")).toContain(
      "01:00"
    );
    expect(formatLocalDateTime(boundaryUtc, "en-GB", "Asia/Karachi")).toContain(
      "02:00"
    );
    expect(formatLocalDateTime(boundaryUtc, "en-GB", "Asia/Manila")).toContain(
      "05:00"
    );
  });

  it("renders the exact home-screen summary line from i18n message template", () => {
    const deadlines = generateDeadlines({
      periodKind: "Monthly",
      roundCount: 10,
      homeTimezone: "Europe/London",
      firstDeadlineDate: "2027-01-01",
      localTime: "12:00",
    });
    const payoutMarch = deadlines[2]; // Round 3 -> Mar 1, 2027
    const rendered = enMessages.home.summaryLine
      .replace("{circleName}", "Our circle")
      .replace("{memberCount}", "10")
      .replace("{membersLabel}", enMessages.common.members)
      .replace("{amount}", formatUsdcAmount("100000000"))
      .replace("{token}", "USDC")
      .replace("{period}", enMessages.common.month)
      .replace("{payout}", formatLocalMonth(payoutMarch, "en-US", "UTC"));

    expect(rendered).toBe(
      "Our circle · 10 members · 100 USDC/month · your payout: March"
    );
  });
});

describe("USDC base-unit formatting and parsing without float error", () => {
  it("formats string and bigint 6-decimal base units exactly", () => {
    expect(formatUsdcAmount("0")).toBe("0");
    expect(formatUsdcAmount(BigInt(0))).toBe("0");
    expect(formatUsdcAmount("1")).toBe("0.000001");
    expect(formatUsdcAmount(BigInt(1))).toBe("0.000001");
    expect(formatUsdcAmount("250000")).toBe("0.25");
    expect(formatUsdcAmount("100000000")).toBe("100");
    expect(formatUsdcAmount(BigInt("100500000"))).toBe("100.5");
    expect(formatUsdcAmount(BigInt("9007199254740993000001"))).toBe(
      "9007199254740993.000001"
    );
  });

  it("parses human amounts into 6-decimal base units without float drift", () => {
    expect(parseUsdcAmount("0.1")).toBe("100000");
    expect(parseUsdcAmount("0.2")).toBe("200000");
    expect(parseUsdcAmount("19.99")).toBe("19990000");
    expect(parseUsdcAmount("100")).toBe("100000000");
    expect(parseUsdcAmount("100.123456")).toBe("100123456");
    expect(parseUsdcAmount("00012.3400")).toBe("12340000");
    expect(() => parseUsdcAmount("1.1234567")).toThrow();
    expect(() => parseUsdcAmount("-10")).toThrow();
    expect(() => parseUsdcAmount("abc")).toThrow();
  });

  it("computes exact pot base units with recipient exclusion: (active - 1) * contribution", () => {
    expect(computePotBaseUnits("100000000", 9)).toBe(BigInt("900000000"));
    expect(computeActivePotBaseUnits("100000000", 10)).toBe(
      BigInt("900000000")
    );
    expect(computeActivePotBaseUnits(BigInt("19990000"), 4)).toBe(
      BigInt("59970000")
    );
  });
});
