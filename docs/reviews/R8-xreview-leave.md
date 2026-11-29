# R8 cross-review — A-1 leave `k` formula

- Reviewed: `ai-panel/eff16823-1-1` (commit `c7677b1`, author: antigravit 1), merged `--no-ff` into the review branch.
- Scope: `app/src/lib/circleRules.ts` (`leaveRoundK`, `canMemberLeave`, `getLeaveImpact`),
  `app/src/lib/mock.ts` (`leaveCircle`), `app/src/lib/__tests__/r8LeaveRules.test.ts`,
  `app/src/components/HomeDashboard.tsx` (caller). Reference: `contracts/src/circle_vault.cairo:621-660` (`leave`),
  `:229-238` (`is_eligible`). Read-only review; no code changed.

## Test run

```
cd app && npx vitest run src/lib/__tests__/r8LeaveRules.test.ts src/lib/__tests__/mockService.test.ts
 Test Files  2 passed (2)
      Tests  16 passed (16)
```

## Checks

**(a) `leaveRoundK` vs contract — OK.** Cairo: `k = 1; while k < size && deadlines.read(k) <= now { k += 1 }` with
1-based storage. App `deadlines[k - 1]` is the same value (0-based array). `<=` matches. `size` comes from the
chain `size` (frozen at `start()`, `starknetCircleService.ts:668`), cap `k <= size` matches. The only difference is
the extra `k - 1 < deadlines.length` guard (see N-1).

**(b) Eligibility — OK.** `slot <= k → slotNotInFuture`, then `rounds[slot].settled → slotNotInFuture`
(`circleRules.ts:278-284`) equals `assert(slot > k && !settled[slot], EXIT_LOCKED)`. The member checks
(approved, not left, not organizer) come before it, as before.

**(c) Effective round and debt — OK.** `exitEffectiveRound = k + 1` matches `effective = k + 1`. After exit the
contract keeps `is_eligible(r, m)` true for `r < exit_round`, excluding forfeited rounds and the member's own
recipient round. So the member still owes unpaid rounds `1..k`. `getLeaveImpact` counts exactly those through
`doesMemberOweRound` (forfeited and recipient excluded) `&& !hasMemberPaidRound`, for `r = 1..k`. The own slot is
`> k`, so it never shows up in that range. Settled rounds are fully paid by definition, so no false debt.
Expected values in tests (a), (c), (e), (f) and the forfeited-round test match a manual run of the contract rules.

**(d) Margin and `now` — partly OK; see S-1.** The +600 s margin and `<=` only move `k` up. That can only lock
exit earlier or overstate debt, which is safe at the exact boundary (test (b) covers `now + margin === d1`). The gap:
`now` is evaluated once per render. Nothing re-renders the dashboard on a timer, and `chainTime` is a fetch-time
snapshot. So the margin only protects against block latency, not against a page that stays open.

**(e) Grace-period test — OK.** Test (a) uses `currentRound: 1`, round 1 unsettled, `now = d1 + 3600` (inside the
24 h grace). It expects slot 2 locked, slot 3 allowed with `exitEffectiveRound 3`, and debt for rounds 1+2 (or only
round 2 when round 1 is paid). Test (c) covers two passed deadlines with `currentRound` still 1. Both are correct.

**(f) `HomeDashboard.tsx:249` without a timestamp — acceptable for the first render, not on its own.** It falls back
to `max(chainTime, Date.now())`, which is right at fetch time. But it is stale after that (S-1).

## Findings

### S-1 (should-fix): the leave impact is frozen at render time and the submit uses no fresh data
- Files: `app/src/components/HomeDashboard.tsx:249` (impact computed in render), `:298-305`
  (`handleConfirmLeave` sends `leave` without re-checking), `app/src/lib/circleRules.ts:228-233`.
- Scenario: weekly circle, M3 has slot 3, `d1` = Monday 12:00 UTC. M3 opens the page Sunday 23:00 (`chainTime` =
  Sunday 23:00, phone clock correct). The dashboard renders `k = 1`: "leave allowed, effective round 2,
  remaining debt 100 USDC". M3 leaves the confirm dialog open and taps "Confirm" Monday 13:00. Nothing re-rendered,
  so the screen still says 100 USDC. The chain computes `k = 2`, `exit_round = 3`, and M3 now owes rounds 1 and 2
  (200 USDC). The debt was **understated**. With slot 2 the same timing makes the UI advertise a leave that reverts
  with `EXIT_LOCKED`. The revert is harmless, but the error is confusing. A phone clock that runs behind makes
  this worse: `max(stale chainTime, slow wall clock)` can trail real chain time by more than 600 s even after a
  re-render.
- Fix: in `handleConfirmLeave`, first `await service.getCircle(id)`, recompute `getLeaveImpact(fresh, addr)`, and
  if `allowed` or `remainingDebtBaseUnits` or `exitEffectiveRound` changed, update the dialog and ask again instead
  of sending. Also extrapolate the snapshot: store `fetchedAtWall` with `chainTime` and use
  `chainTime + (Date.now()/1000 - fetchedAtWall)` instead of the raw wall clock, so a skewed phone clock does not
  matter. Add a test for "impact changes between render and confirm".

### S-2 (should-fix): time-bomb test
- File: `app/src/lib/__tests__/r8LeaveRules.test.ts:314-325`.
- Scenario: the test omits `nowSeconds` and relies on `chainTime = D1 + 3600` (≈ 2027-01-22) being larger than
  `Date.now()`. From `D2 - 600` (2027-01-29 07:50 UTC) on, the real clock wins, `k` becomes 3, and
  `exitEffectiveRound` is 4, not the expected 3. CI goes red with no code change.
- Fix: `vi.useFakeTimers(); vi.setSystemTime(<fixed date before D1>)` in that test (and `vi.useRealTimers()` after).
  Add one case where the wall clock is ahead of `chainTime` to cover the `max` branch.

### N-1 (nit): short `deadlines` array stops `k` early, the contract does not
- File: `app/src/lib/circleRules.ts:220`.
- Scenario: `size = 4`, `deadlines = [d1, d2]` (truncated decode or bad mock data), `now > d2 + 1 week`. The
  contract reads missing storage as `0 <= now` and reaches `k = 4`. The app stops at `k = 3`, which is a lower debt
  and a slot-4 leave that the contract rejects. On chain `set_payout_order` + `start` enforce
  `deadlines.len == size`, so this cannot happen with real data today.
- Fix: treat a missing deadline as passed (`(deadlines[k - 1] ?? 0) <= now`), or return "not allowed" when
  `deadlines.length < size`. Do not stop silently.

### N-2 (nit): comment overclaims
- File: `app/src/lib/circleRules.ts:196-201`. The comment says the margin "can never understate debt or advertise
  an exit the contract will reject". That is only true when `now` is fresh at submit time (S-1). Reword it.

## Summary

The `k` port, eligibility, `k + 1` and the debt range are correct and match `CircleVault::leave` / `is_eligible`.
The grace-period tests are correct. The remaining issues are about **when** `now` is taken (stale render, no
re-check before submit) and a test that will fail on a fixed future date. None needs a contract change.

Verdict: CHANGES REQUESTED
