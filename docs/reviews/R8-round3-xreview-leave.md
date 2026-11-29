# R8 round 4 — cross-review of 3-3 leave/start logic (`circleRules.ts`)

Scope: `git diff d1d6777 ai-panel/eff16823-3-3 -- app/src/lib/circleRules.ts` plus
`r8LeaveRules.test.ts` and `r8StartAndSession.test.ts` (commit `332fa2f`). UI diffs skipped;
`startGate.ts`, `HomeDashboard.tsx`, `mock.ts`, `rpc.ts` read only for context.
Read-only review; no source or test file changed.

Test run on `332fa2f`: `npx vitest run src/lib/__tests__/r8LeaveRules.test.ts
src/lib/__tests__/r8StartAndSession.test.ts` → **2 files, 31 tests passed** (run date 2026-11-29).

## 1. A-1 — same `k` formula as `leave()` — OK (nit)

Contract `contracts/src/circle_vault.cairo:639-646`: `now = get_block_timestamp()`,
`k = 1; while k < size && deadlines[k] <= now { k += 1 }`, then `slot > k && !settled[slot]`.
App `circleRules.ts:261` (`leaveRoundK`) is a line-by-line port with 0-based indexing
(`deadlines[k - 1]`), the same `<=`, the same cap at `size`; `canMemberLeave` checks
`slot <= k` and `settled` the same way.

- Exactly at a deadline: both count it as passed (`<=`). Test (b) pins `now === d1` and `d1 - 1`.
- Deadline + grace: `leave()` does **not** use `GRACE_SECONDS` (grace only appears in
  `closes_at`, used by `contribute`). The app correctly ignores grace in `k`; test (a)
  covers `now = d1 + 3600` inside grace (k = 2, slot 2 locked). No off-by-one found.
- The app evaluates `k` at `now + LEAVE_SAFETY_MARGIN_SECONDS` (600 s), so app `k` ≥ contract
  `k` whenever the clock estimate is ≥ chain time. This can only lock earlier / overstate debt.
- **nit** `circleRules.ts:386-413`: inside the last 600 s before deadline `d_k`, the dialog shows
  `exitEffectiveRound = k + 2` and includes round `k + 1` in `remainingDebtBaseUnits`, while the
  contract will record `k + 1` and not charge round `k + 1`. Scenario: 5 min before d1, member in
  slot 3 is told "debt = rounds 1..2, exit from round 3"; on chain the exit is from round 2 and
  only round 1 is owed. Conservative (over-states), but the number is not exact; consider a
  "may be lower if confirmed before <deadline>" hint.

## 2. S-1 — fresh re-check before submit — OK (nit)

`confirmLeaveWithFreshCheck` (`circleRules.ts:468-507`) re-reads the circle via `getCircle`
(which re-fetches `getBlock("latest").timestamp`, `rpc.ts:156-158`), recomputes the impact with
a fresh clock, and returns `"changed"` without calling `leaveCircle` when `allowed` became false
or debt / effective round changed. Both branches are tested (`r8LeaveRules.test.ts:440-517`).

- **nit** `circleRules.ts:441-450`: `leaveImpactMatchesConfirmed` does not compare
  `forfeitedPaidBaseUnits` / `forfeitedSlot`. Today any change of these goes together with a
  debt change (you can only pay rounds ≤ k), so no wrong submit is possible; adding them is cheap
  defence in depth.

## 3. S-2 — no test depends on wall-clock time — ISSUE (must-fix)

**must-fix** `app/src/lib/__tests__/r8LeaveRules.test.ts:519-534` ("MockCircleService.leaveCircle
uses the time-based k formula") runs on the real clock: `getLeaveImpact(seeded, …)` is called
without `nowSeconds`, and `MockCircleService.leaveCircle` (`mock.ts:1149-1153`) also uses
`Date.now()`. The seeded circle has fixed deadlines 2027-01-01 / 2027-02-01 / 2027-03-01
(`mock.ts:100-103`) and `members[2]` (Amina) holds slot 3.
Failure scenario: from about **2027-02-01 00:00 UTC − 600 s** the real clock gives `k = 3`, slot 3
is locked, `leaveCircle` throws `Cannot leave circle: slotNotInFuture`, and the test (and
`scripts/verify.sh`) fails with no code change. The comment "deadlines … in the future vs wall
clock today" is already only about 1 month from being false. Fix: wrap in
`vi.useFakeTimers(); vi.setSystemTime(<fixed instant before d1>)` / `vi.useRealTimers()`.
(Test (h) at `:275-285` also omits `nowSeconds`, but Forming results do not depend on time — OK.)
All other tests pin time (explicit `nowSeconds`, `getWallNowSeconds`, or fake timers).

## 4. N-1 — short or missing `deadlines` — OK (nit)

`leaveRoundK` uses `(deadlines[k - 1] ?? 0) <= now`: a missing entry counts as passed, so `k`
grows and leave locks (matches Cairo's zero storage default). Test at `:357-372`. Safe direction.

- **nit** `circleRules.ts:261`: a `NaN` deadline (or an explicit `nowSeconds = NaN` passed to
  `canMemberLeave`/`getLeaveImpact`) makes the comparison false, stops `k` at 1 and could
  advertise a leave the contract rejects. Not reachable from current parsers (`Number(...)` of
  felt values), but a `Number.isFinite` guard that treats non-finite as passed would close it.

## 5. `estimateChainNowSeconds` and the Start gate (A-7) — OK (nit)

`circleRules.ts:214-236`: `max(floor(chainTime) + max(0, wall - fetched), wall)`. `elapsed` is
clamped at 0, so a device clock that jumps back cannot move the estimate below the last fetched
`chainTime`; the `max` with wall time only moves it forward. Start gate (`startGate.ts:131-137`)
requires `first - 86400 - now ≥ 120 s` with that estimate, so an over-estimate disables Start
earlier, never later; contract check is `first - now >= DAY` (`circle_vault.cairo:609`).
Tests at `r8StartAndSession.test.ts:62-115,172-219` (25 h enabled, 23 h 59 m disabled, margin
edge, extrapolation) use fixed clocks.

- **nit** `circleRules.ts:267-277` (`resolveLeaveNowSeconds` default path) passes
  `fetchedAtWallSeconds = wallNow`, so a stale `chainTime` that is ahead of wall time is not
  extrapolated. UI and the submit path pass explicit times, so only direct callers are affected.
- **nit** (outside scope, `startGate.ts`): an over-estimated "now" (device clock ahead) can let
  the `firstTooFar` check pass while the contract's `first - now <= max_gap` rejects. Only a
  reverted tx, no fund risk.

## Verdict: **CHANGES REQUESTED**

Must-fix: (1) pin the clock in `r8LeaveRules.test.ts:519-534` (S-2; deterministic CI failure from
~2027-02-01). Leave/Start logic itself matches `leave()` / `start()`; everything else is nit.
