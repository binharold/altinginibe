import { describe, expect, it } from "vitest";
import {
  formatHomeSummaryLine,
  formatLocalDateTime,
  formatLocalMonth,
  formatUsdcAmount,
  getPayoutTimestamp,
  getRoundDeadlineTimestamp,
  getRoundGraceEndTimestamp,
  getRoundStartTimestamp,
  MONTHLY_PERIOD_SECONDS,
  parseUsdcAmount,
  SECONDS_PER_DAY,
  WEEKLY_PERIOD_SECONDS,
} from "../dates";

describe("round-date math", () => {
  const startTime = 1_798_804_800; // 2027-01-01T12:00:00Z

  it("uses 7 days for weekly periods and 30 days for monthly periods", () => {
    expect(WEEKLY_PERIOD_SECONDS).toBe(7 * SECONDS_PER_DAY);
    expect(MONTHLY_PERIOD_SECONDS).toBe(30 * SECONDS_PER_DAY);
  });

  it("calculates weekly round start and deadline timestamps", () => {
    expect(getRoundStartTimestamp(startTime, "weekly", 0)).toBe(startTime);
    expect(getRoundDeadlineTimestamp(startTime, "weekly", 0)).toBe(
      startTime + 7 * SECONDS_PER_DAY
    );
    expect(getRoundDeadlineTimestamp(startTime, "weekly", 2)).toBe(
      startTime + 21 * SECONDS_PER_DAY
    );
  });

  it("calculates monthly round start, deadline, grace, and payout timestamps", () => {
    expect(getRoundDeadlineTimestamp(startTime, "monthly", 0)).toBe(
      startTime + 30 * SECONDS_PER_DAY
    );
    expect(getPayoutTimestamp(startTime, "monthly", 1)).toBe(
      startTime + 60 * SECONDS_PER_DAY
    );
    expect(
      getRoundGraceEndTimestamp(startTime, "monthly", 0, 3 * SECONDS_PER_DAY)
    ).toBe(startTime + 33 * SECONDS_PER_DAY);
  });

  it("formats timestamps in a given timezone with Intl.DateTimeFormat", () => {
    const payoutMarch = getPayoutTimestamp(startTime, "monthly", 1); // 2027-03-02T12:00:00Z
    expect(formatLocalMonth(payoutMarch, "en-US", "UTC")).toBe("March");
    expect(formatLocalMonth(payoutMarch, "en-US", "Asia/Karachi")).toBe("March");

    const utcFormatted = formatLocalDateTime(startTime, "en-US", "UTC");
    const manilaFormatted = formatLocalDateTime(
      startTime,
      "en-US",
      "Asia/Manila"
    );
    expect(utcFormatted).not.toBe(manilaFormatted);
  });

  it("formats and parses 6-decimal USDC amounts", () => {
    expect(formatUsdcAmount("100000000")).toBe("100");
    expect(formatUsdcAmount("100500000")).toBe("100.5");
    expect(formatUsdcAmount("250000")).toBe("0.25");
    expect(parseUsdcAmount("100")).toBe("100000000");
    expect(parseUsdcAmount("12.34")).toBe("12340000");
  });

  it("formats the home-screen summary line in the exact expected style", () => {
    const payoutMarch = getPayoutTimestamp(startTime, "monthly", 1);
    const summary = formatHomeSummaryLine({
      circleName: "Our circle",
      memberCount: 10,
      membersLabel: "members",
      amountUsdc: formatUsdcAmount("100000000"),
      tokenSymbol: "USDC",
      periodLabel: "month",
      payoutPrefix: "your payout",
      payoutLabel: formatLocalMonth(payoutMarch, "en-US", "UTC"),
    });

    expect(summary).toBe(
      "Our circle · 10 members · 100 USDC/month · your payout: March"
    );
  });
});
