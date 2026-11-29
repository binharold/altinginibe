import { describe, expect, it } from "vitest";
import { CircleTxError } from "../chain/errors";
import { CONTRACT_CONSTANTS } from "../contract/names";
import { validateProposalDeadlines } from "../schedule";
import {
  effectiveStartNowSeconds,
  estimateChainNowSeconds,
  evaluateStartGate,
  getStartWindowBanner,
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

  it("Start nit 4: extrapolates chainTime ahead of wall clock as wall time advances", () => {
    // Chain clock is 2h ahead of local wall clock when fetched.
    const fetchedAtWall = now;
    const chainTimeAtFetch = now + 2 * HOUR;
    // First deadline is 24h + 20m after chainTimeAtFetch (enabled at fetch).
    const first = chainTimeAtFetch + DAY + 20 * 60;

    const atFetchNow = estimateChainNowSeconds({
      chainTime: chainTimeAtFetch,
      fetchedAtWallSeconds: fetchedAtWall,
      wallNowSeconds: fetchedAtWall,
    });
    expect(
      evaluateStartGate({
        canStart: true,
        enforceSchedule: true,
        deadlines: [first, first + WEEK],
        expectedCount: 2,
        periodKind: "Weekly",
        nowSeconds: atFetchNow,
      }).canClickStart
    ).toBe(true);

    // 30 minutes later, wall clock is still behind chainTimeAtFetch,
    // but extrapolated chain time is now chainTimeAtFetch + 30m -> past the 24h cutoff.
    const thirtyMinLaterWall = fetchedAtWall + 30 * 60;
    const extrapolatedNow = estimateChainNowSeconds({
      chainTime: chainTimeAtFetch,
      fetchedAtWallSeconds: fetchedAtWall,
      wallNowSeconds: thirtyMinLaterWall,
    });
    expect(extrapolatedNow).toBe(chainTimeAtFetch + 30 * 60);

    const laterRes = evaluateStartGate({
      canStart: true,
      enforceSchedule: true,
      deadlines: [first, first + WEEK],
      expectedCount: 2,
      periodKind: "Weekly",
      nowSeconds: extrapolatedNow,
    });
    expect(laterRes.canClickStart).toBe(false);
    expect(laterRes.reason).toBe("firstTooSoon");
  });
});

describe("getStartWindowBanner (R8 Start nit 1)", () => {
  const now = 1_800_000_000;

  it("returns null in mock mode (enforceSchedule: false) even when deadline is expired or close", () => {
    const expiredFirst = now + 10 * HOUR;
    const expiredValidation = validateProposalDeadlines(
      [expiredFirst, expiredFirst + WEEK],
      { expectedCount: 2, periodKind: "Weekly", nowSeconds: now }
    );
    expect(getStartWindowBanner(false, expiredValidation)).toBeNull();

    const closeFirst = now + DAY + 30 * 60;
    const closeValidation = validateProposalDeadlines(
      [closeFirst, closeFirst + WEEK],
      { expectedCount: 2, periodKind: "Weekly", nowSeconds: now }
    );
    expect(closeValidation.firstDeadlineClose).toBe(true);
    expect(getStartWindowBanner(false, closeValidation)).toBeNull();
  });

  it("returns expired, close, or null in chain mode (enforceSchedule: true)", () => {
    const expiredFirst = now + DAY + START_SAFETY_MARGIN_SECONDS - 1;
    const expiredValidation = validateProposalDeadlines(
      [expiredFirst, expiredFirst + WEEK],
      { expectedCount: 2, periodKind: "Weekly", nowSeconds: now }
    );
    expect(getStartWindowBanner(true, expiredValidation)).toBe("expired");

    const closeFirst = now + DAY + 30 * 60;
    const closeValidation = validateProposalDeadlines(
      [closeFirst, closeFirst + WEEK],
      { expectedCount: 2, periodKind: "Weekly", nowSeconds: now }
    );
    expect(getStartWindowBanner(true, closeValidation)).toBe("close");

    const ampleFirst = now + 3 * DAY;
    const ampleValidation = validateProposalDeadlines(
      [ampleFirst, ampleFirst + WEEK],
      { expectedCount: 2, periodKind: "Weekly", nowSeconds: now }
    );
    expect(getStartWindowBanner(true, ampleValidation)).toBeNull();
    expect(getStartWindowBanner(true, null)).toBeNull();
  });
});
