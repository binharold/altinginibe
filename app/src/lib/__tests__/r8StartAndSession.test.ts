import { describe, expect, it } from "vitest";
import { CircleTxError } from "../chain/errors";
import { CONTRACT_CONSTANTS } from "../contract/names";
import {
  effectiveStartNowSeconds,
  evaluateStartGate,
  START_SAFETY_MARGIN_SECONDS,
} from "../startGate";
import { classifyActionError } from "../txErrorUi";
import { SessionRefreshError } from "../wallets/session";

const HOUR = CONTRACT_CONSTANTS.SECONDS_PER_HOUR;
const DAY = CONTRACT_CONSTANTS.SECONDS_PER_DAY;
const WEEK = 7 * DAY;

describe("classifyActionError (R8 A-7.1)", () => {
  it("classifies SessionRefreshError as session with vault address", () => {
    const err = new SessionRefreshError("0xabc123", "Session expired");
    expect(classifyActionError(err)).toEqual({
      kind: "session",
      vault: "0xabc123",
    });
  });

  it("classifies CircleTxError as tx with its error key", () => {
    const err = new CircleTxError("BAD_SCHEDULE", {
      message: "deadlines invalid",
    });
    expect(classifyActionError(err)).toEqual({
      kind: "tx",
      key: "BAD_SCHEDULE",
    });
  });

  it("falls back to UNKNOWN (or custom fallback) for generic errors", () => {
    expect(classifyActionError(new Error("boom"))).toEqual({
      kind: "tx",
      key: "UNKNOWN",
    });
    expect(classifyActionError("plain string", "NETWORK")).toEqual({
      kind: "tx",
      key: "NETWORK",
    });
  });
});

describe("effectiveStartNowSeconds (R8 A-7.2)", () => {
  it("returns max(chainTime ?? 0, wallClockSeconds)", () => {
    expect(effectiveStartNowSeconds(2_000, 1_500)).toBe(2_000);
    expect(effectiveStartNowSeconds(1_500, 2_000)).toBe(2_000);
    expect(effectiveStartNowSeconds(undefined, 2_000)).toBe(2_000);
    expect(effectiveStartNowSeconds(0, 2_000)).toBe(2_000);
  });
});

describe("evaluateStartGate (R8 A-7.2)", () => {
  const now = 1_800_000_000;

  it("enables Start when 25h remain before first deadline", () => {
    const first = now + 25 * HOUR;
    const res = evaluateStartGate({
      canStart: true,
      enforceSchedule: true,
      deadlines: [first, first + WEEK],
      expectedCount: 2,
      periodKind: "Weekly",
      nowSeconds: now,
    });
    expect(res.canClickStart).toBe(true);
    expect(res.reason).toBeNull();
  });

  it("disables Start when 23h 59m remain before first deadline", () => {
    const first = now + 24 * HOUR - 60;
    const res = evaluateStartGate({
      canStart: true,
      enforceSchedule: true,
      deadlines: [first, first + WEEK],
      expectedCount: 2,
      periodKind: "Weekly",
      nowSeconds: now,
    });
    expect(res.canClickStart).toBe(false);
    expect(res.reason).toBe("firstTooSoon");
  });

  it("enforces the safety margin edge (disabled below margin, enabled at margin)", () => {
    const justBelow = now + DAY + START_SAFETY_MARGIN_SECONDS - 1;
    const belowRes = evaluateStartGate({
      canStart: true,
      enforceSchedule: true,
      deadlines: [justBelow, justBelow + WEEK],
      expectedCount: 2,
      periodKind: "Weekly",
      nowSeconds: now,
    });
    expect(belowRes.canClickStart).toBe(false);
    expect(belowRes.reason).toBe("firstTooSoon");

    const atMargin = now + DAY + START_SAFETY_MARGIN_SECONDS;
    const atRes = evaluateStartGate({
      canStart: true,
      enforceSchedule: true,
      deadlines: [atMargin, atMargin + WEEK],
      expectedCount: 2,
      periodKind: "Weekly",
      nowSeconds: now,
    });
    expect(atRes.canClickStart).toBe(true);
    expect(atRes.reason).toBeNull();
  });

  it("disables Start when first deadline is too far out for Weekly", () => {
    const first = now + 8 * DAY; // > 7d + 1h
    const res = evaluateStartGate({
      canStart: true,
      enforceSchedule: true,
      deadlines: [first, first + WEEK],
      expectedCount: 2,
      periodKind: "Weekly",
      nowSeconds: now,
    });
    expect(res.canClickStart).toBe(false);
    expect(res.reason).toBe("firstTooFar");
  });

  it("disables Start when canStart is false regardless of schedule", () => {
    const first = now + 25 * HOUR;
    const res = evaluateStartGate({
      canStart: false,
      enforceSchedule: true,
      deadlines: [first, first + WEEK],
      expectedCount: 2,
      periodKind: "Weekly",
      nowSeconds: now,
    });
    expect(res.canClickStart).toBe(false);
    expect(res.reason).toBe("notReady");
  });

  it("disables Start when subsequent round spacing is invalid", () => {
    const first = now + 25 * HOUR;
    const res = evaluateStartGate({
      canStart: true,
      enforceSchedule: true,
      deadlines: [first, first + 2 * DAY], // Weekly requires 7d +- 1h
      expectedCount: 2,
      periodKind: "Weekly",
      nowSeconds: now,
    });
    expect(res.canClickStart).toBe(false);
    expect(res.reason).toBe("invalidSchedule");
  });

  it("allows Start in mock mode (enforceSchedule: false) when canStart is true", () => {
    const first = now + 10 * HOUR;
    const res = evaluateStartGate({
      canStart: true,
      enforceSchedule: false,
      deadlines: [first, first + WEEK],
      expectedCount: 2,
      periodKind: "Weekly",
      nowSeconds: now,
    });
    expect(res.canClickStart).toBe(true);
    expect(res.reason).toBeNull();
  });
});
