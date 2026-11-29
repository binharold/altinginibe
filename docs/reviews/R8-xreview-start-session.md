# R8 Cross-Review: A-7 (Session-Refresh Button, Start Gate) and README Paymaster Note

- **Branch reviewed:** `ai-panel/eff16823-1-3` (merged with `--no-ff` into `r8-xreview-start-session` from `main` at `0a381e0`)
- **Scope:** `app/src/lib/startGate.ts`, `app/src/lib/txErrorUi.ts`, `app/src/components/FormingConfirmationPanel.tsx`, `app/src/components/HomeDashboard.tsx`, `app/messages/en.json`, `README.md`, `app/src/lib/__tests__/r8StartAndSession.test.ts`
- **Code changes by reviewer:** None (read-only review)

---

## Checklist Verification

### (a) `SessionRefreshError` handling in `FormingConfirmationPanel` and `HomeDashboard`
- **All throwing paths covered:** In `app/src/lib/chain/starknetCircleService.ts`, every vault write (`requestJoin`, `approveMember`, `rejectRequest`, `removeMember`, `setPayoutOrder`, `confirmOrder`, `startCircle`, `cancelCircle`, `leaveCircle`, `settleRound`, `releasePayout`, `payContribution`, `payArrears`) calls `ensureSessionCovers(vault)`, which throws `SessionRefreshError(normVault, detail)` on cancellation or failure (`app/src/lib/wallets/session.ts:287`).
  - In `FormingConfirmationPanel.tsx`, every write action (`setPayoutOrder`, `removeMember` in both the editor and list, `confirmOrder`, `approveMember`, `rejectRequest` for matched and unknown requests, `startCircle`, `cancelCircle`) runs through `runAction` (lines 102-115), which classifies errors with `classifyActionError(err)`.
  - In `HomeDashboard.tsx`, every write action (`payContribution`, `payArrears`, `releasePayout`, `settleRound`, `leaveCircle`) runs through `runTx` (lines 109-117), which classifies errors with `classifyActionError(err)`.
- **User-tap only, no automatic retry:** In both components, `ensureSessionCovers(vault)` is invoked solely inside `handleRefreshSession()` via the `onClick` handler of the **Refresh session** button (`FormingConfirmationPanel.tsx:117-134, 287-298`; `HomeDashboard.tsx:119-136, 483-494`). On success it clears `actionError` and displays `wallet.sessionRefreshedNotice` ("Session refreshed. Tap the action again to continue."); no action—especially no money action (`payContribution`, `payArrears`, `releasePayout`)—is retried automatically.

### (b) `evaluateStartGate` vs `CircleVault::start()` and `schedule.ts`
- **Contract parity:** `CircleVault::start()` (`contracts/src/circle_vault.cairo:606-609`) checks:
  ```cairo
  assert(first >= now && first - now >= DAY && first - now <= max_gap, BAD_SCHEDULE);
  ```
  where `DAY = 86400` and `max_gap` is `7 * DAY + HOUR` (Weekly) or `31 * DAY + HOUR` (Monthly), with subsequent spacing validated in `validate_schedule` (`contracts/src/circle_vault.cairo:376-392`).
  `evaluateStartGate` (`app/src/lib/startGate.ts:69-112`) delegates to `validateProposalDeadlines` (`app/src/lib/schedule.ts:452-546`), which enforces the exact same `FIRST_DEADLINE_MIN_SECONDS = 86400`, `max` bounds, strict monotonicity, and `[min, max]` per-period spacing, and maps failures to `firstTooSoon`, `firstTooFar`, or `invalidSchedule`.
- **Safety margin (`120 s`):** `START_SAFETY_MARGIN_SECONDS = 120` (`app/src/lib/startGate.ts:12, 104-109`) disables Start once `startWindowRemainingSeconds < 120` (i.e., `deadlines[0] - nowSeconds < 86520`), preventing transactions submitted right at the 24-hour cutoff from reverting on block inclusion.
- **Effective clock (`max(chainTime, wallClock)`):** `effectiveStartNowSeconds` (`app/src/lib/startGate.ts:46-59`) safely floors and takes `Math.max(chain, wall)` while ignoring `undefined`, `0`, or non-finite values.
- **30-second re-evaluation timer & cleanup:** `FormingConfirmationPanel.tsx:69-74` registers a `window.setInterval(..., 30_000)` that updates `wallNowSeconds` and cleans it up on unmount via `return () => window.clearInterval(timer)`.

### (c) Mock mode skipping the schedule gate
- **Acceptable.** `FormingConfirmationPanel.tsx:175` passes `enforceSchedule: chainMode`, so `evaluateStartGate` skips the 24-hour / `max_gap` schedule check in mock mode. This matches `mockCircleService.startCircle` (`app/src/lib/mock.ts:783-794`), which only checks `canStartCircle(existing).canStart` and does not enforce on-chain `first - now >= DAY` bounds, allowing local simulated previews and fixture circles with arbitrary dates to start cleanly. (See Nit 1 below for a minor banner mismatch in mock mode.)

### (d) i18n (`app/messages/en.json`) and hard-coded strings
- Every new key added to `app/messages/en.json` is referenced:
  - `forming.startDisabledTooFarHint` -> `FormingConfirmationPanel.tsx:683`
  - `forming.startDisabledScheduleHint` -> `FormingConfirmationPanel.tsx:691`
  - `wallet.refreshSessionButton` -> `FormingConfirmationPanel.tsx:296`, `HomeDashboard.tsx:492`
  - `wallet.refreshingSession` -> `FormingConfirmationPanel.tsx:295`, `HomeDashboard.tsx:491`
  - `wallet.sessionRefreshedNotice` -> `FormingConfirmationPanel.tsx:307`, `HomeDashboard.tsx:503`
- No hard-coded English user-visible strings were added in `FormingConfirmationPanel.tsx` or `HomeDashboard.tsx`.

### (e) README paymaster note accuracy
- **Confirmed.** In `app/node_modules/starkzap/dist/src/sdk.js:317-337`, `StarkZap.prototype.connectCartridge` calls `CartridgeWallet.create({ ...policies, preset, url, feeMode, timeBounds, rpcUrl, chainId, explorer, logging, allowInsecureHttp }, this.config.staking, this.config.bridging)` and does **not** forward `this.config.paymaster` / `paymaster.nodeUrl`.
- `README.md:30` accurately states that `/api/paymaster` is currently passive because Cartridge Controller uses Cartridge's own policy sponsorship, that the proxy is retained for mainnet, non-Cartridge wallets, and STRK20, and lists the A-8 prerequisites before `PAYMASTER_API_KEY` is ever configured. `app/src/app/api/paymaster/route.ts` was not deleted or modified.

### (f) Notes on other screens that can encounter `SessionRefreshError`
- `app/src/app/create/page.tsx` (`handleSubmit` at line 198, `handleApproveSessionAndJoin` at line 224): **already handles `SessionRefreshError`** (does not surface `UNKNOWN`). It stores `pendingSessionVault` and renders a dedicated `"Approve session & join circle"` recovery button (`lines 533-557`).
- `app/src/app/join/[id]/page.tsx` (`handleChainJoin` at line 171): **already handles `SessionRefreshError`** (does not surface `UNKNOWN`). It displays `join.sessionApprovalRequired` ("Please approve your passkey session for this circle and tap the button again.") and relies on the user re-tapping the primary join button (which calls `ensureSessionCovers(circle.id)` before `requestJoin`) rather than a separate "Refresh session" button.
- `app/src/components/InviteView.tsx` (`addDeviceInviteCode`) and `app/src/components/WalletBar.tsx` (`mintTestUsdc`): neither invokes `ensureSessionCovers`, so neither can throw `SessionRefreshError`.
- No other screen in `app/src/` can currently surface `SessionRefreshError` as `UNKNOWN`.

---

## Findings

### Nit 1 — Mock mode shows the "24-hour start cutoff has passed" alert while Start remains enabled
- **Severity:** `nit`
- **Location:** `app/src/components/FormingConfirmationPanel.tsx:372-383`
- **Concrete failure scenario:** In mock mode (`chainMode === false`), if a simulated circle in `Forming` has a round-1 deadline less than 24 hours away (e.g., a stale local fixture), `evaluateStartGate` intentionally returns `canClickStart: true` (`enforceSchedule: false`), so the **Start circle** button is enabled and works, but lines 372-383 still render the red `role="alert"` banner `"The 24-hour start cutoff for round #1 has passed. Propose updated dates before starting."` — contradicting the enabled button.
- **Suggested fix:** Gate the cutoff/close warning banners at lines 372-401 on `chainMode &&` (or on `startGate.validation` / `enforceSchedule`), matching the Start button gate.

### Nit 2 — Action buttons are not disabled while `refreshingSession` is in flight
- **Severity:** `nit`
- **Location:** `app/src/components/FormingConfirmationPanel.tsx:102-104`, `app/src/components/HomeDashboard.tsx:447, 537, 559, 721, 833`
- **Concrete failure scenario:** While the user has tapped **Refresh session** and the Cartridge policy-update popup is still pending (`refreshingSession === true`), `busy` (in `FormingConfirmationPanel`) and `payingRound`/`releasingRound`/`settlingRound`/`leaving` (in `HomeDashboard`) are all `false`/`null`. If the user returns to the main tab and taps an action button before the session refresh resolves, a concurrent vault write can trigger a second `ensureSessionCovers` call.
- **Suggested fix:** Include `refreshingSession` in the `runAction` guard / button `disabled` checks (e.g., `const disabled = busy || refreshingSession`).

### Nit 3 — No component-level test for the Refresh session button or 30 s Start-gate timer
- **Severity:** `nit`
- **Location:** `app/src/lib/__tests__/r8StartAndSession.test.ts:1-168`
- **Concrete failure scenario:** The new test file thoroughly covers the pure helpers (`classifyActionError`, `effectiveStartNowSeconds`, `evaluateStartGate`), but does not assert component wiring (that clicking **Refresh session** calls `ensureSessionCovers(vault)` without re-invoking the failed action, or that `FormingConfirmationPanel` clears its 30 s interval on unmount). A future refactor in either component could accidentally drop the button or auto-retry an action without failing `r8StartAndSession.test.ts`.
- **Suggested fix:** Add a lightweight DOM/component test (or source-level assertion) verifying that `handleRefreshSession` only calls `ensureSessionCovers(vault)` and that the `setInterval` handle is cleared on unmount.

### Nit 4 — Stale `chainTime` under-estimates "now" when the chain clock runs ahead of the wall clock
- **Severity:** `nit` (Start reverts with `BAD_SCHEDULE`; no funds at risk)
- **Location:** `app/src/components/FormingConfirmationPanel.tsx:69-74, 169-172`; `app/src/lib/startGate.ts:46-59`; `app/src/lib/chain/starknetCircleService.ts:680`
- **Concrete failure scenario:** `circle.chainTime` is the block timestamp observed when `getCircle` last ran, and it does not advance. The 30 s timer only advances `wallNowSeconds`. If the chain clock runs ahead of the wall clock (for example, devnet after `increase_time`, or a skewed local clock), `max(chainTime, wall)` stays pinned at the stale `chainTime`. Example: chain is 2 h ahead and the page sits open for 30 min. The gate then thinks "now" is 30 min earlier than the real block time, which is far more than the 120 s margin. Start stays enabled, but `start()` reverts with `BAD_SCHEDULE`, and the user sees a tx error instead of the disabled hint.
- **Suggested fix:** When `chainTime` is fetched, store the offset `chainTime - wallAtFetch`, then use `wallNow + max(0, offset)` as the chain estimate (or re-read `getChainTime()` on the 30 s tick in chain mode). Add a unit test with a chain clock ahead of the wall clock and an advancing wall clock.

---

## Verification Results

1. **Targeted unit test:**
   `cd app && npx vitest run src/lib/__tests__/r8StartAndSession.test.ts`
   - **PASS:** 1 file, 11/11 tests passed.

2. **Full verification (`scripts/verify.sh` with `SIGHUP` reset to `SIG_DFL`):**
   - `contracts: scarb fmt --check` — **PASS**
   - `contracts: scarb build` — **PASS**
   - `contracts: snforge test` — **PASS** (76/76 passed, 0 failed, 0 ignored)
   - `app: npm run lint` — **PASS**
   - `app: npm run typecheck` — **PASS**
   - `app: npm test` — **PASS** (46 files, 609/609 tests passed)
   - `app: npm run build` — **PASS**
   - `scripts: enable-ci tests` — **PASS**
   - **RESULT: OK** (45s; re-run after Nit 4 was added: OK, 31s)

---

**Verdict: APPROVE**
