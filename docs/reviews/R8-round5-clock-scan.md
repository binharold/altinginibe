# R8 Round 5 — Future-Date Clock Scan & F4 Flakiness Measurement

- **Target commit:** `c838c78` (`ai-panel/eff16823-4-1`, fast-forward merged into `ai-panel/eff16823-5-2`)
- **Scope:** Read-only verification of `app/` unit tests under faked future dates, 20× flakiness run of `r8Round3ChainClient.test.ts`, and static grep for remaining hard-coded future-date suspects. No source, test, config, or contract files were modified.

---

## Step 1 — Future-Date Clock Scan (`Date`-only faked)

### Setup & exact commands

Temporary untracked harness created under `app/.tmp-clock-scan/` (deleted immediately after Step 1):

- `app/.tmp-clock-scan/setup.ts`: calls `vi.useFakeTimers({ toFake: ["Date"] })` and `vi.setSystemTime(new Date(process.env.CLOCK_SCAN_DATE!))` at module top-level and inside `beforeEach`.
- `app/.tmp-clock-scan/vitest.config.mts`: mirrors `app/vitest.config.mts` with `setupFiles: ["./setup.ts"]`.

Command run from `app/`:

```bash
for d in 2027-01-02 2027-02-02 2027-03-02 2027-07-01; do
  echo "================ $d ================"
  CLOCK_SCAN_DATE="$d" npx vitest run --config .tmp-clock-scan/vitest.config.mts --reporter=dot --no-color || true
done
```

### Summary by date (52 test files, 688 tests)

| Faked `Date` (UTC midnight) | Passed | Failed | Failed files |
| --------------------------- | -----: | -----: | -----------: |
| `2027-01-02`                |    688 |      0 |            0 |
| `2027-02-02`                |    686 |      2 |            2 |
| `2027-03-02`                |    686 |      2 |            2 |
| `2027-07-01`                |    686 |      2 |            2 |

### Failing tests (identical on `2027-02-02`, `2027-03-02`, and `2027-07-01`)

1. **`app/src/lib/__tests__/mockService.test.ts:230` (throws at `:273`)**
   - **Test:** `MockCircleService aligned with CONTRACT_INTERFACE.md (A-04, A-05, A-08, A-11) > excludes recipient from paying and computes leave impact (forfeited paid amount & 0 refund)`
   - **Error:** `Error: Cannot leave circle: slotNotInFuture` at `MockCircleService.leaveCircle` (`app/src/lib/mock.ts:1153`)
   - **Root cause:** `seedDefaultCircle()` hard-codes `firstDeadlineDate: "2027-01-01"` (`app/src/lib/mock.ts:185`, in `America/Mexico_City` at `18:00` → `deadlines[0] = 2027-01-02T00:00:00Z`, `deadlines[1] = 2027-02-02T00:00:00Z`) and leaves `circle.chainTime` unset. `MockCircleService.leaveCircle` (`app/src/lib/mock.ts:1151`) calls `getLeaveImpact(existing, memberAddress)` without `nowSeconds`, so `resolveLeaveNowSeconds` (`app/src/lib/circleRules.ts:271`) reads real `Math.floor(Date.now() / 1000)` and adds `LEAVE_SAFETY_MARGIN_SECONDS` (`600`). From `2027-02-01T23:50:00Z` onward, `now + 600 >= deadlines[1]`, pushing `k >= 3`. Viewer Amina (`MOCK_USER_ADDRESS`, slot `#3`) no longer satisfies `slot > k`, so `leaveCircle` throws `slotNotInFuture`.
   - **Classification:** **Test-only time bomb** *(with minor mock/demo-mode staleness: in mock demo mode, Amina cannot leave the default demo circle after 2027-02-01 23:50 UTC; on-chain vaults are unaffected because they use live `chainTime` and user-chosen future deadlines).*

2. **`app/src/lib/__tests__/r8LeaveRules.test.ts:519` (throws at `:525`)**
   - **Test:** `R8 A-1: time-based leave eligibility and impact (CircleVault::leave k formula) > MockCircleService.leaveCircle uses the time-based k formula in Active phase`
   - **Error:** `Error: Cannot leave circle: slotNotInFuture` at `MockCircleService.leaveCircle` (`app/src/lib/mock.ts:1153`)
   - **Root cause:** Same hard-coded `firstDeadlineDate: "2027-01-01"` in `app/src/lib/mock.ts:185` paired with real `Date.now()` in `resolveLeaveNowSeconds` (`app/src/lib/circleRules.ts:271`). Note also that on `2027-01-02` the test's comment at `:522-523` (`before d1 k = 1 and exitEffectiveRound = 2`) is already violated (`k` silently becomes `2`), yet the test still passes on `2027-01-02` only because it compares `leftMember.exitEffectiveRound` to a second real-clock `getLeaveImpact(...)` call instead of asserting `2`.
   - **Classification:** **Test-only time bomb**.

---

## Step 2 — Flakiness Run (`r8Round3ChainClient.test.ts` × 20)

### Exact command (run from `app/`, real clock)

```bash
pass=0; fail=0; for i in $(seq 1 20); do
  out=$(npx vitest run src/lib/__tests__/r8Round3ChainClient.test.ts --reporter=dot --no-color 2>&1)
  rc=$?
  if [ $rc -eq 0 ]; then
    pass=$((pass + 1)); echo "Run $i: PASS"
  else
    fail=$((fail + 1))
    failed_names=$(echo "$out" | grep "^ FAIL " | sed 's/^ FAIL  //')
    echo "Run $i: FAIL | $failed_names"
  fi
done
echo "SUMMARY: pass=$pass fail=$fail total=20"
```

### Result

- **Pass:** `14 / 20`
- **Fail:** `6 / 20` (failed on runs 1, 6, 9, 12, 15, 18 — 30% failure rate)
- **Failing test (all 6 failures):**
  - `src/lib/__tests__/r8Round3ChainClient.test.ts > R8 round 3 F4: issued_at follows the server clock when the offset is known > a burst of 40 rapid writes stays within the server bound`
- **Error:** `Error: The device clock is not advancing; metadata write not signed.` at `StarknetCircleService.nextIssuedAt` (`app/src/lib/chain/starknetCircleService.ts:961`)
- **Cause (confirms round-4 F4 finding):** The test injects a fake `now: () => device.ms / 1000` and `sleep: async (ms) => { device.ms += ms; }`, but `nextIssuedAt` (`starknetCircleService.ts:963`) computes `const msToNextSecond = 1000 - (Date.now() % 1000)` from the **real** `Date.now()`. Whenever real `Date.now() % 1000` is near `999`, `msToNextSecond` is only a few milliseconds, so `device.ms += msToNextSecond` fails to cross an integer second within `MAX_ISSUED_AT_WAIT_ROUNDS` iterations. *(This also explains why it did not fail in Step 1, where `Date` was pinned at `.000ms` so `msToNextSecond` was always `1000`.)*

---

## Step 3 — Static Grep for Remaining Future-Date Suspects

### Exact commands (run from `app/`)

```bash
grep -rnE '2026-12|2027|2028|179[6-9][0-9]{6}|18[0-6][0-9]{7}' src/lib/__tests__/ src/components/__tests__/ src/app/__tests__/ 2>/dev/null || true
grep -rnE 'Date\.now|new Date\(' src/lib/__tests__/ src/components/__tests__/ src/app/__tests__/ 2>/dev/null || true
grep -rnE '1_7[0-9]{2}_[0-9]{3}_[0-9]{3}|1_8[0-9]{2}_[0-9]{3}_[0-9]{3}|1_9[0-9]{2}_[0-9]{3}_[0-9]{3}|17[0-9]{8}|18[0-9]{8}|19[0-9]{8}' src/lib/__tests__/ src/components/__tests__/ e2e/ 2>/dev/null || true
grep -rnE '2026|2027|2028|Date\.now|new Date' e2e/ 2>/dev/null || true
```

### Suspects not caught by Step 1

1. **`app/src/lib/__tests__/mockService.test.ts:80, 168, 189`** (`A-04: join creates pending request...`)
   - Hard-codes `firstDeadlineDate: "2027-04-05"` and calls `service.startCircle(...)` (`:189`), which reads real `Date.now()` (`app/src/lib/mock.ts:795`).
   - Not caught in Step 1 only because `MockCircleService.startCircle` does not enforce the contract's `deadlines[0] >= startedAt + 86400` check; on `2027-07-01`, `startedAt` silently exceeds `deadlines[0]`. If mock start gating is ever aligned with `startGate.ts` / `CircleVault::start`, this test will break after `2027-04-04 11:00 UTC`. **Test-only time bomb (latent).**

2. **`app/e2e/sepolia-read.sepolia.ts:17, 130-139`** (Playwright E2E, outside Vitest)
   - Hard-codes `E2E_DEADLINES = [1796017321, 1796622121]` (`2026-11-30T05:42:01Z`, `2026-12-07T05:42:01Z`) and branches directly on real `Date.now() / 1000` (`:132`, `:137`).
   - After `2026-11-30T05:43:01Z`, the `Payments open ...` assertion branch becomes permanently unreachable, and the test assumes the live Sepolia circle remains in round 2. **Test-only time bomb (E2E).**

3. **`app/src/lib/mock.ts:185, 875`** (shared fixture + `MockCircleService.contribute`)
   - `seedDefaultCircle()` hard-codes `firstDeadlineDate: "2027-01-01"` while `MockCircleService.contribute` (`:875`) computes `late = isLateForDeadline(Math.floor(Date.now() / 1000), roundState.deadline)`.
   - Not caught in Step 1 because no current unit test asserts `late === false` on the default circle after `contribute()`, but any future test (or demo-mode run) after `2027-02-02T00:00:00Z` will mark round-2 contributions late. **Test-only / mock-mode staleness.**

4. **`app/src/lib/__tests__/r7Session.test.ts:356, 425, 790`** *(low priority, fixture mismatch rather than real-clock bomb)*
   - Hard-codes `firstDeadlineDate: "2027-01-01"` alongside `FakeChain.timestamp = 1_900_000_000` (`2030-03-18`). Uses `now: () => chain.timestamp` (no real `Date.now()`), so it does not drift with wall clock, but the deadline is already 3+ years behind `plannedStartAt`.

### Verified clean (no real-clock dependency)

- `schedule.test.ts`, `formingPanel.test.ts`, `dates.test.ts`, `reminders.test.ts`, `f2ReviewFixes.test.ts`: hard-coded 2027/2028 fixtures paired exclusively with explicit timestamps (`Date.UTC(...)` or `NOW`); `new Date(ts * 1000)` is only used for formatting.
- `r8LeaveRules.test.ts:317, 337`: pins `vi.useFakeTimers()` / `vi.setSystemTime(...)`.
- `homeActions.test.ts:15` (`ROUND2_OPENS = 1_796_017_321`): `activeCircle()` always provides `chainTime` (or explicit `now` when `chainTime` is deleted); `:176` (`chainTime: 0`) falls back to `Date.now()` only when `opensAt` is `undefined`.
- `paymasterSnip29.test.ts`, `paymasterXreview.test.ts`, `fixtures/snip29.ts`, `r8Round3ChainClient.test.ts:259-264`: use relative `Date.now() + offset` with no hard-coded calendar year.
