# R8 owner review: finding status

Response to the owner's second review `docs/reviews/R8-owner-review.tr.md` (Turkish, base `0a381e0`, 2026-11-29).

- **Base:** `main` `0a381e0`. **Merged commit:** `ff0c3b8` on branch `ai-panel/eff16823-2-1-r8-integrate` (owner review copy `2c31a81`, then `--no-ff` merges `f9f4586` of `ai-panel/eff16823-1-1` (A-1, `c7677b1`), `707a30f` of `ai-panel/eff16823-1-2` (A-2/A-3/A-4, `f992399`), `ff0c3b8` of `ai-panel/eff16823-1-3` (A-7 and README note, `79601d1`)). No conflicts; the three branches change disjoint files.
- **Scope of this round:** the owner asked only for A-1, A-2, A-3 (three named parts), A-4, A-7 and a README note that `/api/paymaster` is passive. Everything else is Deferred or Owner action below. The paymaster proxy is **kept** (owner decision).
- **Contracts are frozen.** `git diff --stat 0a381e0 HEAD -- contracts/` is empty. The Sepolia contracts and round 2 (2026-11-30 08:42 to 2026-12-08 08:42, Europe/Istanbul) are untouched.
- **Checks on `ff0c3b8`:** `scripts/verify.sh` run with SIGHUP reset to `SIG_DFL` (Python `signal.signal(SIGHUP, SIG_DFL)` + `execvp` wrapper): **RESULT: OK** — snforge **76 passed / 0 failed**, vitest **48 files / 642 tests passed**, lint 0 errors / 0 warnings, typecheck, build, enable-ci tests **22 PASS**. `scripts/verify.sh e2e` was not run.
- **How "Fixed" was checked:** each Fixed row was re-read in the merged code and the named test file was found. Line numbers were taken at the commit of the round that wrote the row (round 2: `ff0c3b8`) and may have moved since; search by the named function. The final R8 tree is the head of branch `ai-panel/eff16823-5-1` (section 5).
- **Status words:** Fixed · Not reproduced · Deferred (reason) · Owner action.
- **Not tested on a phone.** Fixed means "fixed in code and unit-tested".

## 1. Requested fixes (A-1, A-2, A-3, A-4, A-7)

| ID | Status | Code | Test |
|---|---|---|---|
| A-1 leave screen could understate debt / advertise a locked exit | **Fixed** | `leaveRoundK` ports the contract's time cursor (`circle_vault.cairo:640-644`: `k` advances while `deadlines[k] <= now`, capped at size) in `app/src/lib/circleRules.ts:212`. `canMemberLeave` (`:252`) requires `slot > k`; `getLeaveImpact` (`:313`) sets `exitEffectiveRound = k + 1` and counts unpaid obligations in rounds `1..k`, including open/unsettled rounds. `now = max(chainTime, wallClock)` plus `LEAVE_SAFETY_MARGIN_SECONDS = 600` (`:202`), so landing delay can only lock exit earlier or overstate debt. `MockCircleService.leaveCircle` uses the same formula (`app/src/lib/mock.ts`). | `app/src/lib/__tests__/r8LeaveRules.test.ts`: (a) grace period — round 1 unsettled, `now = d1 + 1 h`: slot 2 locked, slot 3 owes rounds 1..2; (b) exact-deadline boundary; (c) nobody settled for two periods; (d) cap at size; (e) safety margin; (f) normal case; (g) settled own slot; (h) Forming unchanged; mock `leaveCircle`. `mockService.test.ts` updated. |
| A-2 unbounded `is_pending` batch on the Forming screen | **Fixed** | `pendingCheckCandidates` (`app/src/lib/chain/starknetCircleService.ts:247`): requesters with a metadata claim are always checked; unclaimed ones are capped at `MAX_UNCLAIMED_PENDING_CHECKS = 20` (`:239`), newest request first; the kept set is returned in first-request order and the dropped count is logged once (`:631`). Reads go in sequential chunks of `PENDING_CHECK_CHUNK_SIZE = 20` (`:233`, loop `:747`), so one JSON-RPC batch holds at most 20 calls. | `app/src/lib/__tests__/r8ChainMetadataFixes.test.ts` "R8 A-2": 500 spam requesters → at most 20 calls in flight, bounded total, one warning; a claimed real requester is still found; newest-first cap; small circles unchanged. |
| A-3 part 1: future skew of signed writes | **Fixed** | `SIGNATURE_MAX_FUTURE_SKEW_SECONDS = 30` (`app/src/lib/metadata/typedData.ts:19`); `checkFreshness` (`app/src/lib/metadata/handlers.ts:194`) accepts `-600 s .. +30 s`, for organizer and member writes. Client lead `MAX_ISSUED_AT_LEAD_SECONDS = 30 - 10 = 20 s` (`starknetCircleService.ts:222`). | `r8ChainMetadataFixes.test.ts` "R8 A-3": +31 s rejected, +30 s accepted, -600 s accepted, -601 s rejected; register at +31 s → 401; client lead below server skew. |
| A-3 part 2: verified claim always beats the same address's unverified one | **Fixed** | `upgradesUnverified` skips the replay guard only for verified-over-unverified of the same address (`handlers.ts:526`); an unverified write can never replace a verified one (`:520`). | "a future-dated unverified squatter claim no longer blocks the owner's verified claim"; "unverified -> unverified keeps the replay guard". |
| A-3 part 3: verified only for organizer, `is_member` or `is_pending` | **Fixed** | `isLinkedOnChain` (`handlers.ts:216`) reads `vault.organizer()`, `is_member` and `is_pending` on-chain (3 view calls, any failure → 503, nothing stored). A valid signature from an unlinked address is stored with source `unverifiable`, so the unverified cap, the 1 h TTL and the no-overwrite rule apply (`:505`). This closes the owner's "Sorun 1" (permanent 64-claim fill by deployed outsiders). | "a valid signature from a non-member, non-pending account is stored unverified, counts toward the cap and expires"; "becomes verified once is_pending is true"; "is_member also links"; "the organizer is allowed before any request_join"; join-flow re-claim test. |
| A-3 remaining part: another address's unverified claim holding a real member's name; deleting orphan squatter claims | **Superseded → Fixed in round 4:** see row F3 in [section 4](#4-round-3-cross-review-follow-ups--integrated-in-round-4) (`6f29bc6`, `nameConflict()`, test `r8NameSquat.test.ts`; `nameHeldByOther` no longer exists in `app/src/lib/metadata/handlers.ts`). Original round-2 status, kept for the record: **Deferred** (not in this round's scope) | Still open: `nameHeldByOther` (`handlers.ts:127`) treats every live claim the same, so an unverified claim from a different address can hold a display name and a real member's verified claim for that name gets 409 `NAME_TAKEN` ("Sorun 3"); after expiry the squatter can claim again. Orphan claims with no on-chain link are not deleted early. Bounds today: each unverified claim expires after `UNVERIFIED_CLAIM_TTL_SECONDS = 3600` (`:79`) and at most `MAX_UNVERIFIED_CLAIMS_PER_CIRCLE = 10` (`:74`) live at once; the UI shows the Unverified badge and short address. Workaround for the member: pick another name. | — |
| A-4 `is_valid_signature` RPC failure counted as "invalid" | **Fixed** | `isContractRejectionError` (`app/src/lib/chain/rpc.ts:87`) is true only for `CONTRACT_ERROR` (40) or `ENTRYPOINT_NOT_FOUND` (21). `verifyAccountSignature` (`app/src/lib/metadata/verify.ts:69`) returns `"invalid"` only then; every other failure throws `SignatureCheckUnavailableError` → 503, nothing stored; the background re-claim retries 503. | `r8ChainMetadataFixes.test.ts` "R8 A-4": code classification; revert → invalid, network/timeout/5xx/other → unavailable; handler 401 vs 503; re-claim retries a 503 and succeeds. Older tests adjusted in `r6ChainFixes.test.ts`, `r6ChainReview.test.ts`. |
| A-7 part 1: `SessionRefreshError` shown as "UNKNOWN" | **Fixed** | `classifyActionError` (`app/src/lib/txErrorUi.ts`) tags `SessionRefreshError` as `kind: "session"`. `FormingConfirmationPanel.tsx:117` and `HomeDashboard.tsx:119` show a **Refresh session** button that calls `ensureSessionCovers(vault)`, then a "session refreshed, try again" notice; the failed action is never auto-retried. Strings in `app/messages/en.json`. | `app/src/lib/__tests__/r8StartAndSession.test.ts` "classifyActionError (R8 A-7.1)". |
| A-7 part 2: Start clickable with < 24 h to the first deadline | **Fixed** | `evaluateStartGate` (`app/src/lib/startGate.ts:69`) runs `validateProposalDeadlines` and requires `startWindowRemainingSeconds >= START_SAFETY_MARGIN_SECONDS = 120` (`:12`), with `now = max(chainTime, wallClock)`. The Forming panel re-evaluates every 30 s (`FormingConfirmationPanel.tsx:72`) and shows the reason. **Mock mode skips the schedule gate** (`enforceSchedule: chainMode`, `:175`) because `MockCircleService.startCircle` does not enforce the 24 h window; mock is gated only on `canStartCircle`. | `r8StartAndSession.test.ts` "evaluateStartGate (R8 A-7.2)": 25 h enabled, 23 h 59 m disabled, margin edge, too far (Weekly), not ready, bad spacing, mock mode. |
| README: `/api/paymaster` is passive | **Done** | `README.md` paymaster bullet: Cartridge Controller uses its own policy sponsorship (`connectCartridge` does not forward `paymaster.nodeUrl`), so no wallet calls `/api/paymaster`; kept for mainnet, non-Cartridge wallets and STRK20; preconditions before `PAYMASTER_API_KEY` is set (A-8). | — (docs) |

## 2. Other findings

| ID | Status | Note |
|---|---|---|
| A-5 enforced CSP (nonce), drop `127.0.0.1:5050` from production | **Fixed behind a flag (2026-12-02)** | The page policy has a fresh nonce per response. Its only RPC origin is the configured one, so `127.0.0.1` appears only on a local devnet build. It stays report-only until the owner sets `CSP_SCRIPT_POLICY=enforce` after the phone passkey test. |
| A-6 `/stats` RPC cost, per-instance cache, `ArrearsPaid` in the payment count | **Deferred** | Not in this round's scope. Move the cache to Redis and fix the scan range later; define the counts in the grant text. |
| A-8 paymaster: no per-account quota, no upstream timeout, no `no-store` | **Fixed** | Timeout and `no-store`: PR #2 (Codex). Per-account quota: branch `claude/paymaster-account-quota` — `paymaster_executeTransaction` counts against `PAYMASTER_EXECUTE_PER_ACCOUNT` (100 per account per UTC day, shared Redis limiter) only after the account confirms the signature with `is_valid_signature`; invalid or unverifiable signatures get 401, an RPC outage 503, and neither counts. Quotes stay under the per-IP and overall limits. Test: `paymasterAccountQuota.test.ts`. |
| A-9 N-2 Netlify header spoof (two live tries) | **Owner action** | Needs the live Netlify site. |
| A-9 R8-BUG-02a Forming "retry" re-sends a join request | **Owner action** | Not reproduced in code by the owner; check on the live site / phone. |
| A-9 Cartridge gasless on Sepolia (create, join, pay, test USDC) | **Owner action** | Phone test on Sepolia. |
| GitHub PAT pasted into a chat | **Owner action** | Revoke at https://github.com/settings/tokens if it ever happened. |
| Commit e-mail with local host name | **Owner action** | Low; removing it needs a history rewrite and force-push, which agents may not do. |
| npm audit (13 high, one `zod` root via Cartridge) | **Deferred** (upstream) | Browser-only; waits for a Cartridge/starkzap release. |
| F-1 unused AVNU paymaster proxy | **Kept by owner decision** | Not deleted; README note added (see above). |
| F-2 Vercel and Netlify both supported | **Deferred** | Not in this round's scope. |
| F-3 docs pile, `SECURITY.md`, `docs/archive/` | **Deferred** | Not in this round's scope. |
| F-4 large mock layer | **Deferred** | Not in this round's scope. Existing guard: no production `mock.ts` imports (R7 D-8 scan test). |
| v2 report: "repo is public" | **Not reproduced** | The owner found it wrong (GitHub API `private: true`). `GRANT_DRAFT.md` keeps "private today"; update it the day the repo goes public. |

## 3. Section 4 — RFP gaps (all Deferred)

| RFP item | Status | Note |
|---|---|---|
| Organizer-held vault vs. rules-governed vault | Deferred (counsel) | Explained in `GRANT_DRAFT.md`; question in `LEGAL_QUESTIONS.md`. |
| Date-locked savings mode | Deferred | New contract; after Sepolia round 2 (2026-12-08) with a separate review. |
| E-mail sign-in | Deferred | Today's e-mail options sign server-side, against red line 1. |
| Licensed on/off-ramp and KYC partners | Deferred | Research doc only. |
| Corridor languages and ramps | Deferred | Only `en.json`; i18n is ready. |
| STRK20 privacy | Deferred | Later version; the paymaster proxy is kept for it. |
| White-label infrastructure | Deferred | No SDK/API yet. |
| App that does not look like crypto | Partly done (2026-12-02) | Amounts read as dollars ("$25") with one USDC note (1 USDC = $1, test dollars only). Names come first; the short address stays under each name in the member lists as an anti-impersonation trade-off. The test-USDC faucet stays while the app runs on testnet. |
| Keeper to close partial rounds | Deferred | Last payer's bundle releases the pot; no keeper. |
| Organizer-signed (SRC-6) invites | Deferred | Contract change. |
| Contract-level country block | Deferred | IP block only; direct contract access stays open. |

## 4. Round 3 (cross-review follow-ups) — integrated in round 4

- **Branch:** `ai-panel/eff16823-4-1`, from `d1d6777` (round-2 integration). `--no-ff` merges in this order: `ai-panel/eff16823-3-1` (`608c493`), `ai-panel/eff16823-3-2` (`6f29bc6`), `ai-panel/eff16823-3-3` (`332fa2f`). **No conflicts**; the three branches change disjoint files. `scripts/verify.sh` was green after the merges and again after the follow-ups (numbers in `docs/STATUS.md`). `contracts/` unchanged.
- The IDs F1-F6, S-1, S-2, N-1, N-2 and Start nits 1-4 come from the round-2 cross-reviews of this branch.

| ID | Status | Code | Test |
|---|---|---|---|
| F1 join requesters dropped by the `is_pending` caps were silent | **Fixed** (`608c493`) | Dropped requesters (also when metadata is unavailable) set `eventHistoryTruncated`, so the organizer sees the "may be incomplete" notice. | `r8Round3ChainClient.test.ts` |
| F2 verified re-claim gave up too early | **Fixed** (`608c493`) | Backoff 2/5/12/25 s (four attempts, 44 s). | `r8Round3ChainClient.test.ts` |
| F3 another address's unverified claim could hold a real member's name | **Fixed** (`6f29bc6`) | `nameConflict()` in `handleClaim`/`handleRegister`: a verified (on-chain linked) writer deletes other addresses' unverified claims on the same display name inside the atomic store update, before the cap checks. Verified and seed holders still get 409 `NAME_TAKEN`; unverified writers never evict. This closes the A-3 "remaining part" deferred in round 2 (orphan claims still expire by TTL only). | `r8NameSquat.test.ts` |
| F4 a fast device clock could break the 30 s future skew | **Fixed** (`608c493`) | Metadata responses carry `X-Server-Time`; `HttpMetadataClient` keeps a validated, clamped server-minus-device offset and the service signs `issued_at` on the server clock when the offset is known. | `r8Round3ChainClient.test.ts` |
| F5 claimed `is_pending` candidates were unbounded | **Fixed** (`608c493`) | Capped at `MAX_CLAIMED_PENDING_CHECKS = 64` (= server `MAX_CLAIMS_PER_CIRCLE`). | `r8Round3ChainClient.test.ts` |
| F6 `checkFreshness` was needlessly async | **Fixed** (`6f29bc6`) | Now synchronous. | existing freshness tests |
| S-1 leave impact could be stale when the user confirmed | **Fixed** (`332fa2f`) | `estimateChainNowSeconds` extrapolates `chainTime` by elapsed wall time (max with wall clock); HomeDashboard re-reads the circle before `leave()` and asks again if `allowed`, remaining debt or exit round changed (`leaveImpactMatchesConfirmed`, `confirmLeaveWithFreshCheck`). | `r8LeaveRules.test.ts`, `r8Round3Ui.test.ts` |
| S-2 leave tests depended on the real clock | **Fixed in round 5** (`332fa2f` was incomplete) | `332fa2f` pinned most tests and tested the wall-ahead `max` branch, but **missed** `MockCircleService.leaveCircle uses the time-based k formula in Active phase`, which still used the real clock and would fail from about 2027-02-01 (found by the round-4 cross-review). Round 5 pins it and the round-5 clock scan found one more (section 5). | `r8LeaveRules.test.ts`, `mockService.test.ts` |
| N-1 missing deadline handling differed from Cairo storage | **Fixed** (`332fa2f`) | `leaveRoundK` treats a missing deadline as 0 (passed), as unset Cairo storage reads. | `r8LeaveRules.test.ts` |
| N-2 misleading `LEAVE_SAFETY_MARGIN_SECONDS` comment | **Fixed** (`332fa2f`) | Comment reworded. | — (comment) |
| Start nit 1 24 h cutoff banners shown in mock mode | **Fixed** (`332fa2f`) | `getStartWindowBanner` shows them only in chain mode. | `r8StartAndSession.test.ts` |
| Start nit 2 actions clickable while the session refreshes | **Fixed** (`332fa2f`) | Action buttons disabled while `refreshingSession` is true. | `r8Round3Ui.test.ts` |
| Start nit 3 no test that Refresh session never auto-retries a write | **Fixed** (`332fa2f`) | UI wiring assertions: `handleRefreshSession` only calls `ensureSessionCovers`. | `r8Round3Ui.test.ts` |
| Start nit 4 Start window used a stale snapshot time | **Fixed** (`332fa2f`) | Snapshot fetch wall time kept in component state for HomeDashboard and FormingConfirmationPanel. | `r8LeaveRules.test.ts`, `r8Round3Ui.test.ts` |
| "Verify my name" button | **Deferred** | UI not in scope this round. A name becomes verified through the background re-claim after `request_join`. | — |
| Follow-up (a) Forming truncated-history text | **Fixed** (round 4) | In Forming, a truncated scan shows `home.historyTruncatedFormingBody` (no late-flag / payout-release wording before rounds exist), chosen by `eventHistoryNoticeBodyKey` in `circleRules.ts`. Active/Completed keep `historyTruncatedBody`. | `r8Round4FollowUps.test.ts` |
| Follow-up (b) clock hint type duplicated | **Fixed** (round 4) | `serverOffsetSeconds?()` is now an optional member of `CircleMetadataClient` (`app/src/lib/metadata/types.ts`); the local `ServerClockHint` type is gone. Fakes without it still compile. | `r8Round4FollowUps.test.ts` |
| Follow-up (c) personal machine paths | **Checked, none found** | `grep -rn '/Users/'` over `app/`, `docs/`, `scripts/`, `README.md` finds only `/Users/<user-name>/` placeholders in the R7 audit files. A new test now fails on any `/Users/<real-name>` path. | `r8Round4FollowUps.test.ts` |

- **R7 test changed:** `3-2` changed one assertion in `app/src/lib/__tests__/metadataApi.test.ts:293`. It encoded the old behaviour (a *verified* claimant blocked by an unverified squat), which F3 deliberately reverses. The line now checks that an *unverified* claimant still gets 409 for a squatted name, so the R7 O-2 guarantee (unverified writers cannot take a used name) stays tested.
- **Remaining risk:** "verified" only means the address is bound on-chain to this circle (organizer, or `request_join` / member). It is **not** a real identity: any account that knows the vault address can call `request_join` (the contract does not check the invite) and then hold a verified name until the organizer declines it. Members still have to recognise each other socially before confirming the order.

## 5. Round 5 (final)

- **Branch:** `ai-panel/eff16823-5-1`. Fast-forward to `ai-panel/eff16823-4-1`, then one merge of the five doc-only cross-review branches (each adds one file, no conflicts): `r8-xreview-chain-metadata` → `R8-xreview-chain-metadata.md`, `r8-xreview-leave` → `R8-xreview-leave.md`, `r8-xreview-start-session` → `R8-xreview-start-session.md`, `r8-xreview-round3-client` → `R8-round3-xreview-client.md`, `r8-xreview-round3-leave` → `R8-round3-xreview-leave.md`. `contracts/` unchanged.
- Every new test below was checked to fail with its fix reverted.

| ID | Status | Code | Test |
|---|---|---|---|
| F4 (round-3 xreview, must-fix) burst test flaky: wait measured on the real clock | **Fixed** | `nextIssuedAt` in `app/src/lib/chain/starknetCircleService.ts` now uses `msUntilNextSecond(this.now())`, the same injected clock the loop checks. In production `now()` is whole seconds, so the wait is a full 1000 ms. | `r8Round3ChainClient.test.ts`: burst with the real `Date.now()` pinned at x.999, x.667, x.500, x.001, x.000 s (x.999 and x.667 failed before the fix); `msUntilNextSecond` unit test. The file was run **20 times in a loop: 20/20 passed**. |
| S-2 (round-4 xreview, must-fix) mock leave test on the real clock | **Fixed** | Test only. `Date` pinned to 2026-12-01 (before d1) with `vi.useFakeTimers({ toFake: ["Date"] })`, restored in `finally`. Product mock dates unchanged. | `r8LeaveRules.test.ts`: the pinned case, plus a new case one day after d2 where `getLeaveImpact` says `slotNotInFuture` and `MockCircleService.leaveCircle` throws the same reason and leaves the member unchanged. |
| F3 client (round-3 xreview, should-fix) an unverified squat blocked `requestJoin` before `request_join` | **Fixed** (client only) | `requestJoin`: on 409 `NAME_TAKEN` from the first claim, `nameHeldOnlyByUnverified` reads the claim list through `metadata.view` (invite code from the keyring). It continues with `request_join` and the existing background verified re-claim only if at least one other address holds the name (same `displayNameKey` as the server) and **every** such holder is `verified: false` with source `unverifiable`. A verified or seed holder, no visible holder, any other error, or a list that cannot be read keeps the original error. `displayNameKey` moved to `app/src/lib/metadata/displayNameKey.ts` (re-exported by `handlers.ts`, no behaviour change). No server rule change. | `r8Round5NameSquatJoin.test.ts` (real handlers): unverified squatter → `request_join` sent, re-claim verified, squatter's claim deleted; verified holder → 409, no `request_join`, no re-claim; unverified + seed holder → 409; list unavailable (throws / null / no array) → 409, no `request_join`; other claim errors (429) → no list read. |

- **Remaining F3 edge:** if the squatter's claim is replaced by a verified holder between the list read and the re-claim, the member has joined on-chain but the re-claim gets 409 and the name stays unclaimed; the user picks another name. Same outcome as any failed re-claim today; no funds involved.

### Clock scan (whole vitest suite, only `Date` faked)

Method: an untracked setup file under `app/.tmp-clock-scan/` (deleted afterwards, never committed) pinned `Date` with `vi.useFakeTimers({ toFake: ["Date"] })` + `vi.setSystemTime(<date> 12:00 UTC)` before every test; tests that pin their own time override it. A baseline at today's date was run too.

| Date | Before round-5 fixes | After |
|---|---|---|
| 2026-11-29/30 (baseline) | pass (except an artefact, below) | 53 files / 702 tests passed |
| 2027-01-02 | pass | 53 files / 702 tests passed |
| 2027-02-02 | **1 date failure**: `mockService.test.ts` "excludes recipient from paying and computes leave impact" (`Cannot leave circle: slotNotInFuture`) | 53 files / 702 tests passed |
| 2027-03-02 | same 1 failure | 53 files / 702 tests passed |
| 2027-07-01 | same 1 failure | 53 files / 702 tests passed |

- The one date failure was pinned inside the test (`Date` = 2026-12-01). It is a test bug, not a product bug: `MockCircleService.leaveCircle` correctly refuses slot 3 after d2, as the contract does.
- Artefact, not a date failure: the first scan wrote its log files inside `app/.tmp-clock-scan/`, and the R8 round-4 "no `/Users/<real-name>` path" test correctly flagged those logs. Logs were moved out of the repo for the second scan.
- The S-2 test above was already pinned before the scan started, so it does not appear in the "Before" column.
- **Product note (not a bug, not changed):** the demo (mock-mode) seed circle uses fixed deadlines 2027-01-01 / 2027-02-01 / 2027-03-01. From 2027-03-01 the demo shows every deadline as passed. Chain mode is not affected. Moving the demo to dates relative to "today" is a later product choice.

## Known risk

A device clock more than about 10 s fast gets 401 on name claims: the client lets `issued_at` lead its own clock by up to 20 s and the server accepts at most 30 s in the future. Since round 3 (F4) the client signs on the server clock once a metadata response has carried `X-Server-Time`, so this only affects a write made before any metadata response.

## Cross-review

Done by other accounts (AI cross-reviews, no external human audit yet). Files merged in round 5, see section 5.
