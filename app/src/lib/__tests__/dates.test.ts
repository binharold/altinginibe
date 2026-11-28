import { describe, expect, it } from "vitest";
import enMessages from "../../../messages/en.json";
import {
  computePotBaseUnits,
  formatLocalDateTime,
  formatLocalMonth,
  formatUsdcAmount,
  getPayoutTimestamp,
  getRoundDeadlineTimestamp,
  getRoundGraceEndTimestamp,
  getRoundOpenTimestamp,
  GRACE_SECONDS,
  isContributionLate,
  MONTHLY_PERIOD_SECONDS,
  parseUsdcAmount,
  SECONDS_PER_DAY,
  WEEKLY_PERIOD_SECONDS,
} from "../dates";

describe("contract timing and date math", () => {
  const startedAt = 1_798_804_800; // 2027-01-01T12:00:00Z

  it("matches contract constants: Weekly=604800s, Monthly=2592000s (fixed 30d), Grace=86400s", () => {
    expect(WEEKLY_PERIOD_SECONDS).toBe(604_800);
    expect(MONTHLY_PERIOD_SECONDS).toBe(2_592_000);
    expect(GRACE_SECONDS).toBe(86_400);
    expect(WEEKLY_PERIOD_SECONDS).toBe(7 * SECONDS_PER_DAY);
    expect(MONTHLY_PERIOD_SECONDS).toBe(30 * SECONDS_PER_DAY);
  });

  it("computes 1-based slot open, deadline, grace end, and payout timestamps", () => {
    expect(getRoundOpenTimestamp(startedAt, "Weekly", 1)).toBe(startedAt);
    expect(getRoundDeadlineTimestamp(startedAt, "Weekly", 1)).toBe(
      startedAt + 604_800
    );
    expect(getRoundOpenTimestamp(startedAt, "Weekly", 3)).toBe(
      startedAt + 2 * 604_800
    );
    expect(getRoundDeadlineTimestamp(startedAt, "Weekly", 3)).toBe(
      startedAt + 3 * 604_800
    );

    expect(getRoundDeadlineTimestamp(startedAt, "Monthly", 1)).toBe(
      startedAt + 2_592_000
    );
    expect(getPayoutTimestamp(startedAt, "Monthly", 2)).toBe(
      startedAt + 2 * 2_592_000
    );
    expect(getRoundGraceEndTimestamp(startedAt, "Monthly", 1)).toBe(
      startedAt + 2_592_000 + 86_400
    );
  });

  it("rejects non-positive or non-integer round numbers", () => {
    expect(() => getRoundOpenTimestamp(startedAt, "Monthly", 0)).toThrow();
    expect(() => getRoundDeadlineTimestamp(startedAt, "Weekly", -1)).toThrow();
    expect(() => getRoundDeadlineTimestamp(startedAt, "Weekly", 1.5)).toThrow();
  });

  it("treats deadline inclusive as on time and strictly after as late", () => {
    const deadline = getRoundDeadlineTimestamp(startedAt, "Monthly", 1);
    expect(isContributionLate(deadline, startedAt, "Monthly", 1)).toBe(false);
    expect(isContributionLate(deadline + 1, startedAt, "Monthly", 1)).toBe(true);
  });

  it("handles DST transition in Europe/London at the end of March", () => {
    // 2027-03-28 01:00 UTC: Europe/London springs forward from GMT (UTC+0) to BST (UTC+1)
    const beforeDst = Date.UTC(2027, 2, 28, 0, 30, 0) / 1000;
    const afterDst = Date.UTC(2027, 2, 28, 1, 30, 0) / 1000;

    expect(formatLocalDateTime(beforeDst, "en-GB", "Europe/London")).toContain(
      "00:30"
    );
    expect(formatLocalDateTime(afterDst, "en-GB", "Europe/London")).toContain(
      "02:30"
    );

    // Fixed 604800s weekly period across DST shifts wall-clock time from 12:00 GMT to 13:00 BST
    const weekStart = Date.UTC(2027, 2, 22, 12, 0, 0) / 1000;
    const weekDeadline = getRoundDeadlineTimestamp(weekStart, "Weekly", 1);
    expect(weekDeadline).toBe(Date.UTC(2027, 2, 29, 12, 0, 0) / 1000);
    expect(formatLocalDateTime(weekStart, "en-GB", "Europe/London")).toContain(
      "12:00"
    );
    expect(
      formatLocalDateTime(weekDeadline, "en-GB", "Europe/London")
    ).toContain("13:00");
  });

  it("handles DST transition in America/New_York in March", () => {
    // 2027-03-14 07:00 UTC: America/New_York springs forward from EST (UTC-5) to EDT (UTC-4)
    const beforeDst = Date.UTC(2027, 2, 14, 6, 30, 0) / 1000;
    const afterDst = Date.UTC(2027, 2, 14, 7, 30, 0) / 1000;

    expect(formatLocalDateTime(beforeDst, "en-US", "America/New_York")).toContain(
      "1:30 AM"
    );
    expect(formatLocalDateTime(afterDst, "en-US", "America/New_York")).toContain(
      "3:30 AM"
    );

    // Fixed 604800s weekly period across DST shifts 10:00 AM EST to 11:00 AM EDT
    const weekStart = Date.UTC(2027, 2, 8, 15, 0, 0) / 1000;
    const weekDeadline = getRoundDeadlineTimestamp(weekStart, "Weekly", 1);
    expect(formatLocalDateTime(weekStart, "en-US", "America/New_York")).toContain(
      "10:00 AM"
    );
    expect(
      formatLocalDateTime(weekDeadline, "en-US", "America/New_York")
    ).toContain("11:00 AM");
  });

  it("formats fixed-offset zones Asia/Karachi, Asia/Dubai, and Asia/Manila accurately", () => {
    // 2027-02-28T21:00:00Z -> still Feb 28 in UTC, but Mar 1 in Dubai (+4), Karachi (+5), Manila (+8)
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
    const payoutMarch = getPayoutTimestamp(startedAt, "Monthly", 2);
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
    // Exceeds IEEE-754 Number.MAX_SAFE_INTEGER (9007199254740991)
    expect(formatUsdcAmount(BigInt("9007199254740993000001"))).toBe(
      "9007199254740993.000001"
    );
    expect(formatUsdcAmount("9007199254740993000001")).toBe(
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

  it("computes exact pot base units using bigint arithmetic", () => {
    expect(computePotBaseUnits("100000000", 10)).toBe(BigInt("1000000000"));
    expect(computePotBaseUnits(BigInt("19990000"), 3)).toBe(BigInt("59970000"));
    expect(formatUsdcAmount(computePotBaseUnits(BigInt("19990000"), 3))).toBe(
      "59.97"
    );
  });
});
