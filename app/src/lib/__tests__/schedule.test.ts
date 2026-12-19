import { describe, expect, it } from "vitest";
import { CONTRACT_CONSTANTS } from "../contract/names";
import { formatLocalDateTime } from "../dates";
import {
  daysInMonth,
  generateDeadlines,
  generateDeadlinesFromStart,
  validateScheduleBounds,
  zonedDateTimeToUnixSeconds,
} from "../schedule";

function localClock(ts: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ts * 1000));
}

describe("schedule generator (explicit deadlines in homeTimezone)", () => {
  it("preserves local weekday and wall-clock time across Europe/London spring-forward & fall-back DST", () => {
    // Spring forward: 2027-03-28 01:00 UTC (GMT -> BST)
    const springStart = Date.UTC(2027, 2, 15, 12, 0, 0) / 1000;
    const springDeadlines = generateDeadlines({
      periodKind: "Weekly",
      roundCount: 4,
      homeTimezone: "Europe/London",
      firstDeadlineDate: "2027-03-22",
      localTime: "12:00",
    });

    expect(localClock(springDeadlines[0], "Europe/London")).toBe(
      "22/03/2027, 12:00"
    );
    expect(localClock(springDeadlines[1], "Europe/London")).toBe(
      "29/03/2027, 12:00"
    );
    // Across spring forward, UTC delta is 7d - 1h = 601_200s
    expect(springDeadlines[1] - springDeadlines[0]).toBe(
      CONTRACT_CONSTANTS.WEEKLY_MIN_SPACING_SECONDS
    );
    expect(
      validateScheduleBounds(springStart, springDeadlines, "Weekly").valid
    ).toBe(true);

    // Fall back: 2027-10-31 01:00 UTC (BST -> GMT)
    const fallStart = Date.UTC(2027, 9, 18, 11, 0, 0) / 1000;
    const fallDeadlines = generateDeadlines({
      periodKind: "Weekly",
      roundCount: 4,
      homeTimezone: "Europe/London",
      firstDeadlineDate: "2027-10-25",
      localTime: "12:00",
    });

    expect(localClock(fallDeadlines[0], "Europe/London")).toBe(
      "25/10/2027, 12:00"
    );
    expect(localClock(fallDeadlines[1], "Europe/London")).toBe(
      "01/11/2027, 12:00"
    );
    // Across fall back, UTC delta is 7d + 1h = 608_400s
    expect(fallDeadlines[1] - fallDeadlines[0]).toBe(
      CONTRACT_CONSTANTS.WEEKLY_MAX_SPACING_SECONDS
    );
    expect(
      validateScheduleBounds(fallStart, fallDeadlines, "Weekly").valid
    ).toBe(true);
  });

  it("preserves local time across America/New_York spring-forward, fall-back, and DST gap hour", () => {
    // Spring forward: 2027-03-14 07:00 UTC (EST -> EDT)
    const springStart = Date.UTC(2027, 2, 1, 15, 0, 0) / 1000;
    const springDeadlines = generateDeadlines({
      periodKind: "Weekly",
      roundCount: 4,
      homeTimezone: "America/New_York",
      firstDeadlineDate: "2027-03-08",
      localTime: "10:00",
    });

    expect(localClock(springDeadlines[0], "America/New_York")).toBe(
      "08/03/2027, 10:00"
    );
    expect(localClock(springDeadlines[1], "America/New_York")).toBe(
      "15/03/2027, 10:00"
    );
    expect(springDeadlines[1] - springDeadlines[0]).toBe(
      CONTRACT_CONSTANTS.WEEKLY_MIN_SPACING_SECONDS
    );
    expect(
      validateScheduleBounds(springStart, springDeadlines, "Weekly").valid
    ).toBe(true);

    // Nonexistent spring-forward gap time: 02:30 AM on Sunday 2027-03-14
    const gapStart = Date.UTC(2027, 1, 28, 7, 30, 0) / 1000;
    const gapDeadlines = generateDeadlines({
      periodKind: "Weekly",
      roundCount: 3,
      homeTimezone: "America/New_York",
      firstDeadlineDate: "2027-03-07",
      localTime: "02:30",
    });
    expect(
      validateScheduleBounds(gapStart, gapDeadlines, "Weekly").valid
    ).toBe(true);

    // Fall back: 2027-11-07 06:00 UTC (EDT -> EST)
    const fallStart = Date.UTC(2027, 9, 25, 14, 0, 0) / 1000;
    const fallDeadlines = generateDeadlines({
      periodKind: "Weekly",
      roundCount: 4,
      homeTimezone: "America/New_York",
      firstDeadlineDate: "2027-11-01",
      localTime: "10:00",
    });
    expect(fallDeadlines[1] - fallDeadlines[0]).toBe(
      CONTRACT_CONSTANTS.WEEKLY_MAX_SPACING_SECONDS
    );
    expect(
      validateScheduleBounds(fallStart, fallDeadlines, "Weekly").valid
    ).toBe(true);
  });

  it("handles fixed-offset zones Asia/Karachi, Asia/Dubai, and Asia/Manila within bounds", () => {
    for (const tz of ["Asia/Karachi", "Asia/Dubai", "Asia/Manila"] as const) {
      const startedAt = Date.UTC(2027, 0, 15, 12, 0, 0) / 1000;
      const weekly = generateDeadlinesFromStart(startedAt, "Weekly", 8, tz);
      expect(validateScheduleBounds(startedAt, weekly, "Weekly").valid).toBe(
        true
      );
      // Fixed offset: exact 7d spacing every week
      for (let i = 1; i < weekly.length; i += 1) {
        expect(weekly[i] - weekly[i - 1]).toBe(7 * 86_400);
      }

      const monthly = generateDeadlinesFromStart(startedAt, "Monthly", 12, tz);
      expect(validateScheduleBounds(startedAt, monthly, "Monthly").valid).toBe(
        true
      );
      expect(formatLocalDateTime(monthly[0], "en-GB", tz)).toContain("15");
    }
  });

  it("clamps monthly deadlines for 28, 29 (leap year), 30, and 31-day months and stays within on-chain bounds", () => {
    expect(daysInMonth(2027, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2027, 4)).toBe(30);
    expect(daysInMonth(2027, 1)).toBe(31);

    // Non-leap year (2027) anchored on the 31st in Europe/London (includes March DST!)
    const start2027 = Date.UTC(2027, 0, 1, 12, 0, 0) / 1000;
    const deadlines2027 = generateDeadlines({
      periodKind: "Monthly",
      roundCount: 15, // Covers 2027-01-31 through 2028-03-31 (both 28-day and 29-day Feb!)
      homeTimezone: "Europe/London",
      firstDeadlineDate: "2027-01-31",
      localTime: "12:00",
    });

    // Check clamping across 31, 28, 31, 30, ..., and leap-year Feb 29, 2028
    expect(localClock(deadlines2027[0], "Europe/London")).toBe(
      "31/01/2027, 12:00"
    );
    expect(localClock(deadlines2027[1], "Europe/London")).toBe(
      "28/02/2027, 12:00"
    );
    expect(localClock(deadlines2027[2], "Europe/London")).toBe(
      "31/03/2027, 12:00"
    );
    expect(localClock(deadlines2027[3], "Europe/London")).toBe(
      "30/04/2027, 12:00"
    );
    expect(localClock(deadlines2027[13], "Europe/London")).toBe(
      "29/02/2028, 12:00"
    );
    expect(localClock(deadlines2027[14], "Europe/London")).toBe(
      "31/03/2028, 12:00"
    );

    expect(
      validateScheduleBounds(start2027, deadlines2027, "Monthly").valid
    ).toBe(true);

    // Also test 28-day Feb -> Mar 28 with spring forward (28d - 1h = exact lower bound!)
    const startFeb28 = Date.UTC(2027, 0, 31, 12, 0, 0) / 1000;
    const feb28Schedule = generateDeadlines({
      periodKind: "Monthly",
      roundCount: 3,
      homeTimezone: "America/New_York",
      firstDeadlineDate: "2027-02-28",
      localTime: "12:00",
    });
    expect(feb28Schedule[1] - feb28Schedule[0]).toBe(
      CONTRACT_CONSTANTS.MONTHLY_MIN_SPACING_SECONDS
    );
    expect(
      validateScheduleBounds(startFeb28, feb28Schedule, "Monthly").valid
    ).toBe(true);
  });

  it("rejects out-of-bounds schedules in validateScheduleBounds", () => {
    const start = Date.UTC(2027, 0, 1, 12, 0, 0) / 1000;
    // First deadline < 1 day after start
    expect(
      validateScheduleBounds(
        start,
        [start + 3600, start + 3600 + 7 * 86_400],
        "Weekly"
      ).valid
    ).toBe(false);

    // Weekly spacing > 7d + 1h
    expect(
      validateScheduleBounds(
        start,
        [start + 7 * 86_400, start + 14 * 86_400 + 3601],
        "Weekly"
      ).valid
    ).toBe(false);

    // Monthly spacing < 28d - 1h
    expect(
      validateScheduleBounds(
        start,
        [start + 28 * 86_400, start + 56 * 86_400 - 3601],
        "Monthly"
      ).valid
    ).toBe(false);
  });
});

it("shifts a nonexistent Berlin wall time forward across the DST gap", () => {
  const seconds = zonedDateTimeToUnixSeconds({ year: 2026, month: 3, day: 29 }, { hour: 2, minute: 30 }, "Europe/Berlin");
  expect(seconds).toBe(Date.UTC(2026, 2, 29, 1, 30) / 1000); // 03:30 CEST
});
