# STATUS

Last updated: 2026-11-30.

## Moved from STATUS.md (2026-12-01)

Moved verbatim when STATUS.md was brought up to date after the 2026-12-01 audit. The test counts
below were correct for the tree each line names.

### Merge and verification log (2026-11-30)

- **PRs #8, #6 and #7 merged into `main` (2026-11-30, owner's approval):** [#8](https://github.com/binharold/altinginibe/pull/8) docs as `54278b1`, [#6](https://github.com/binharold/altinginibe/pull/6) paymaster quota as `92d44d9`, [#7](https://github.com/binharold/altinginibe/pull/7) e2e fixes as `ce62ddd` (its branch first took in `main`; the only conflict, two STATUS sections, kept both). On that tree (`bda512f` = `ce62ddd`): `scripts/verify.sh` **RESULT: OK** (76 snforge, 68 files / 950 vitest, enable-ci tests, lint, typecheck, build) and `scripts/verify.sh e2e` **RESULT: OK** with `PW_CHROMIUM_PATH` (devnet smoke 12/12, deploy, demo seed, app devnet integration, Playwright Chromium 1/1). Hosted CI on the PR head: success. `contracts/` unchanged. PR #4 was open at that point.
- **PRs #3 and #5 merged into `main` (2026-11-30):** [#3](https://github.com/binharold/altinginibe/pull/3) (Urdu, Tagalog, language switcher) as `104daef`, then [#5](https://github.com/binharold/altinginibe/pull/5) (white-label settings) as `8e53738`, both with the owner's approval. `scripts/verify.sh` on merged `main`: **RESULT: OK** (76 snforge, 67 files / 942 vitest, 22 enable-ci, lint, typecheck, build). Hosted CI on `8e53738`: **success** (Contracts, App, Shell scripts): https://github.com/binharold/altinginibe/actions/runs/46489290654. `contracts/` unchanged.
- **Sepolia round-2 docs merged into `main` (2026-11-30):** `ai-panel/6991b122-1-1` (`c9a0f9d`) merged with `--no-ff`, no conflicts (merge commit `157e971`). Before merging, all 13 E2E step hashes in this file were checked against the gitignored `contracts/target/deployments/sepolia-e2e.json` (all match; round 2: recipient +10,000,000, `round2_complete = true`). `scripts/verify.sh` on merged `main`: **RESULT: OK** (76 snforge, 53 files / 702 vitest, 22 enable-ci, lint, typecheck, build). `contracts/` unchanged; no `/Users/` paths in the changed docs.
- **Sepolia E2E circle completed (2026-11-30):** a full 2-member circle ran end to end on Starknet Sepolia: **2 rounds paid out, phase Completed, vault MockUSDC balance 0**. Owner's run of `scripts/sepolia-e2e.sh --resume` printed `PASS sepolia-e2e --resume: phase Completed, vault balance 0`. Round-2 tx: [`0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65`](https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65). Details: [Sepolia round 2](#sepolia-round-2-done-2026-11-30). Docs-only update; `scripts/verify.sh` on this tree: **RESULT: OK** (76 snforge, 53 files / 702 vitest, 22 enable-ci, lint, typecheck, build); `contracts/` unchanged.
- **Docs cleanup finish step (2026-11-30):** `main` = `origin/main` = `21245eb` already contained all three branches (`ai-panel/080729e8-1-1`, `-1-2`, `-2-1`); nothing left to merge. `scripts/verify.sh` re-run on `21245eb`: **RESULT: OK** (76 snforge, 53 files / 702 vitest, 22 enable-ci, lint, typecheck, build). Hosted CI checked with `gh run list`: runs `46313025624` (`7535011`) and `46313206078` (`21245eb`) both **success**.
- **Docs cleanup pushed to `main` (2026-11-30):** `7535011` (plain fast-forward push, `--no-ff` merges of `ai-panel/080729e8-1-1` and `-1-2` plus follow-ups). `scripts/verify.sh` RESULT: OK (76 snforge, 53 files / 702 vitest, 22 enable-ci). Hosted CI: https://github.com/binharold/altinginibe/actions/runs/46313025624 — **success** (Contracts, App, Shell scripts).
- **Merged into `main`** (`--no-ff`, no conflicts): `ai-panel/eff16823-5-1` (all R8 rounds 1-5) with merge commit `be34933`, then `ai-panel/eff16823-5-2` (`docs/reviews/R8-round5-clock-scan.md`) with `0917c12`.
- **`scripts/verify.sh` on merged `main`: RESULT: OK** — snforge **76 passed / 0 failed**, vitest **53 files / 702 tests passed**, lint, typecheck, build, enable-ci tests **22 PASS**. `scripts/verify.sh e2e` was not run in R8.
- Former F4 flaky file `r8Round3ChainClient.test.ts` run 20 times: **20/20 passed**. Whole vitest suite with only `Date` faked to 2027-02-02 and 2027-07-01: **702/702 passed** both times.
- **`contracts/` unchanged:** `git diff --stat 0a381e0 HEAD -- contracts/` is empty.
- **Pushed to `main`:** `4cd9a09` (plain fast-forward push). Hosted CI: https://github.com/binharold/altinginibe/actions/runs/46310458662 — **success** (Contracts, App, Shell scripts), 0 annotations.
- Last recorded `scripts/verify.sh e2e` **RESULT: OK** (local starknet-devnet) was in R7 round 5 on tree `71bcab6`; see the history.
- Per-finding status: [reviews/R8-owner-review-response.md](../reviews/R8-owner-review-response.md) and [reviews/R7-owner-audit-response.md](../reviews/R7-owner-audit-response.md). Review index: [reviews/README.md](../reviews/README.md).

### Audit follow-up (draft PR #2, later merged as `ac28bde`)

- [PR #2](https://github.com/binharold/altinginibe/pull/2) targets the STRK20 draft. The follow-up guards
  private wallet writes, refreshes concurrent payouts, improves private name recovery and retries,
  reduces RPC reads, shares aggregate Sepolia snapshots via Redis, bundles fonts, and adds paymaster
  timeouts and no-store responses.
- The follow-up also caps streamed API bodies, lets members retry unavailable invites, provides a
  generic offline page, and adds on-demand circle refresh. Confirmed payments stay visible when a
  refresh fails. Independent chain and metadata reads overlap, and app copy now describes vault
  control and wallet fees accurately.
- Real Ready/Xverse and Cartridge phone flows, live hosting checks, and an authenticated paymaster budget
  are still pending. The Zod advisory persists in transitive v3 dependencies. Cartridge 0.14 is outside
  Starkzap 4.0.1's supported peer range. Any upgrade needs compatible releases and wallet validation.
- Organizer-only admission is enforced on-chain. Pending requests still bypass the web invite check.
  Signed invites need separately reviewed contract work. The existing Sepolia
  vaults are immutable. Licensed ramps, selective disclosure and jurisdiction review remain pilot work.

### STRK20 private mode (beta), draft PR (later merged as `28e1b95`)

- Branch `claude/strk20-private-mode`, opened as a **draft** pull request to `main`; not merged. Needs a review by a different account (AGENTS.md).
- What: optional private mode behind `NEXT_PUBLIC_PRIVATE_MODE=1` (default off, Sepolia only, member-only). A member joins, confirms, pays and receives the pot through a per-circle STRK20 shadow account from Ready/Xverse (starknet.js 10.8.0 `WalletAccountV6`, Wallet API 0.10.4); payments withdraw exactly one contribution from the shielded balance in the same transaction; "Return to private balance" collects the pot into an open note. Names of shadow accounts are unsigned **Private member** claims (`POST /api/circles/[vault]/private-claims`, chain-checked). Cartridge passkey flow unchanged. Design, limits and manual steps: [STRK20_PRIVATE_MODE.md](../STRK20_PRIVATE_MODE.md).
- `contracts/` unchanged; nothing deployed; no new npm dependency.
- MockUSDC check: the Sepolia STRK20 pool (v2.1) has no token allowlist and already holds arbitrary test tokens, so mUSDC is expected to shield at protocol level; **wallet support (Ready/Xverse) is unverified**. Fallback options: [STRK20_PRIVATE_MODE.md section 5](../STRK20_PRIVATE_MODE.md#5-token-support-check-can-mockusdc-be-shielded).
- `scripts/verify.sh` on the branch: **RESULT: OK** — snforge **76 passed / 0 failed**, vitest **63 files / 842 tests passed** (140 new in `strk20*.test.ts`), lint, typecheck, build, enable-ci tests **22 PASS**. Extra checks: production build with private mode on and the Sepolia config; the panel driven in Chromium against the live Sepolia anonymizer with a mocked wallet (warning → connect → bind), no console errors.
- Hosted CI on `1772a3c`: **success** for both the push and the pull-request run (Contracts, App, Shell scripts): https://github.com/binharold/altinginibe/actions/runs/46423048401
- **Not tested:** a real Ready or Xverse wallet (no browser extension here). Owner steps: [STRK20_PRIVATE_MODE.md section 7](../STRK20_PRIVATE_MODE.md#7-manual-test-steps-sepolia-real-wallet). Turkish owner summary: [YAPTIKLARIM.md](notes/YAPTIKLARIM.md).
- **PR #1 review fixes (2026-11-30, same branch):** all findings of the owner-shared code review fixed: A1 join-bound name-claim proof (zero-value marker transfer + secret; Save my name retry), A2 nickname hint and suggestion (warning v2), A3 same-name wallets listed by id with a warning, A4 member-only call guard, A5/S4 formula probe, 10-minute re-check and registry match before funds move, A6 own rate-limit bucket, S1–S6, O1–O5 (incl. lazy-loaded panel). Per finding: [reviews/PR1-strk20-review-response.md](../reviews/PR1-strk20-review-response.md). `scripts/verify.sh` **RESULT: OK** — snforge **76 passed / 0 failed**, vitest **64 files / 902 tests passed** (200 in `strk20*.test.ts`), lint, typecheck, build, enable-ci tests **22 PASS**. Extra: production build with private mode on; Chromium check with two same-name mock wallets (warning v2 → duplicate warning with id/version → connect the chosen one by id → bind), the other wallet received no request, no console errors. `contracts/` unchanged. Still open: real-wallet test (now incl. the claim-proof transfer) and a different-account review.

### Docs cleanup (2026-11-30)

- Docs only, nothing deleted: 29 finished notes from `docs/notes/` and `docs/research/R4_CHECKS.md` moved with `git mv` to [archive/](README.md); the old STATUS (738 lines) is [archive/STATUS-history.md](STATUS-history.md). Reviews stay in place, indexed in [reviews/README.md](../reviews/README.md). App changes are doc-path comments only; `contracts/` untouched.
- Both worker branches merged with `--no-ff`, no conflicts: `ai-panel/080729e8-1-1` (archive, STATUS trim, review index) and `ai-panel/080729e8-1-2` (short `MORNING.md`; old one verbatim in [archive/MORNING-history.md](MORNING-history.md)), on branch `ai-panel/080729e8-2-1`.
- Relative link check over all 98 tracked `.md` files, now including `MORNING.md` and `archive/MORNING-history.md`, with `#anchors`: 258 links, 3 broken anchors fixed (`DEPLOY.md`, `PLAN.md` ×2), **0 broken**.
- `scripts/verify.sh` on the merged tree: **RESULT: OK** — snforge **76 passed / 0 failed**, vitest **53 files / 702 tests passed**, lint, typecheck, build, enable-ci tests **22 PASS / 0 FAIL**. `contracts/` unchanged since `7583ecf`.
- Checked in the finish step: the A-3 "remaining part" row in [reviews/R8-owner-review-response.md](../reviews/R8-owner-review-response.md) already says *Superseded → Fixed in round 4* (`6f29bc6`, `nameConflict()`, `r8NameSquat.test.ts`; `nameHeldByOther` no longer exists in `app/src`). No edit needed.

## R8 — finish step: rounds 1-5 merged into `main`

- **Merged into `main`** (`--no-ff`, no conflicts): `ai-panel/eff16823-5-1` (all R8 rounds 1-5; every other `ai-panel/eff16823-*` branch except 5-2 is already its ancestor) with merge commit `be34933`, then `ai-panel/eff16823-5-2` (its one extra commit `fa01df4`, the read-only report `docs/reviews/R8-round5-clock-scan.md`) with `0917c12`. The untracked owner review copy in the `main` checkout was byte-identical to the committed `docs/reviews/R8-owner-review.tr.md` (checked with `cmp`) and was removed before the merge; the committed copy is unchanged.
- **Re-checked in code on merged `main`:** A-1 `leaveRoundK` mirrors `CircleVault::leave` (`k` loop over deadlines, `slot > k`, effective `k + 1`); A-2 `PENDING_CHECK_CHUNK_SIZE = 20` with caps 20 unclaimed / 64 claimed; A-3 `SIGNATURE_MAX_FUTURE_SKEW_SECONDS = 30`, verified claim replaces the same address's unverified one, verified only when linked on chain (organizer, `is_member`, `is_pending`); A-4 `SignatureCheckUnavailableError` → 503; A-7 Refresh session button and `evaluateStartGate` (24 h window). `/api/paymaster` kept; README passive note present.
- **`contracts/` unchanged:** `git diff --stat 0a381e0 HEAD -- contracts/` is empty.
- **Checks on merged `main` (own runs):** `scripts/verify.sh` **RESULT: OK** — snforge **76 passed / 0 failed**, vitest **53 files / 702 tests passed**, lint, typecheck, build, enable-ci tests **22 PASS**. Former F4 flaky file `r8Round3ChainClient.test.ts` run 20 times: **20/20 passed** (was 14/20 on 4-1). Whole vitest suite with only `Date` faked to 2027-02-02 and 2027-07-01: **702/702 passed** both times (the two time bombs from the 5-2 scan are fixed). e2e not run.
- **Still open (latent, test/mock only, from the 5-2 scan):** `mockService.test.ts` start test with fixed `2027-04-05` (mock `startCircle` has no 24 h check), `e2e/sepolia-read.sepolia.ts` fixed `E2E_DEADLINES` vs real clock, mock seed `2027-01-01` + real-clock `late` in `MockCircleService.contribute`. No product (chain mode) bug. Other deferred items unchanged (see the response doc).
- **Pushed to `main`:** `4cd9a09` (plain push, fast-forward from `0a381e0`; outgoing diff scanned first: no keys, `.env` files, personal e-mail or `/Users/` paths). Hosted CI: https://github.com/binharold/altinginibe/actions/runs/46310458662 — **success** (Contracts, App, Shell scripts), 0 annotations.

## R8 — done (round 5, final tree `ai-panel/eff16823-5-1`, merged into `main` in the finish step above)

- **Base:** fast-forward to `ai-panel/eff16823-4-1`, then the five doc-only cross-review branches merged (`r8-xreview-chain-metadata`, `r8-xreview-leave`, `r8-xreview-start-session`, `r8-xreview-round3-client`, `r8-xreview-round3-leave`), no conflicts.
- **Fixed:** F4 (issued_at wait on the injected clock; burst test file run 20 times in a loop: 20/20 passed), S-2 (mock leave test pinned + after-d2 refusal case), F3 client (join continues past another address's unverified name squat; verified/seed holder or unreadable list keeps 409). Tests: `r8Round3ChainClient.test.ts`, `r8LeaveRules.test.ts`, `r8Round5NameSquatJoin.test.ts`.
- **Clock scan** (whole vitest suite, only `Date` faked): 2027-01-02, 2027-02-02, 2027-03-02, 2027-07-01 all **53 files / 702 tests passed** after pinning one more test (`mockService.test.ts`, broke from 2027-02-02). No product bug found; demo seed dates noted in the response doc.
- **Verify:** `scripts/verify.sh` **RESULT: OK** — snforge **76 passed / 0 failed**, vitest **53 files / 702 tests passed**, lint, typecheck, build, enable-ci tests **22 PASS**. e2e not run. `contracts/` unchanged.
- Per-finding status: [reviews/R8-owner-review-response.md](../reviews/R8-owner-review-response.md) section 5. Merged into `main` in the finish step.

## R8 rounds 3 + 4 — cross-review follow-ups (branch `ai-panel/eff16823-4-1`, not on `main` yet)

- **Merged** onto `d1d6777` (round-2 integration) with `--no-ff`, no conflicts: `ai-panel/eff16823-3-1` (`608c493`: F1, F2, F4, F5), `ai-panel/eff16823-3-2` (`6f29bc6`: F3, F6), `ai-panel/eff16823-3-3` (`332fa2f`: S-1, S-2, N-1, N-2, Start nits 1-4). Verify after the merges: RESULT: OK.
- **Round-4 follow-ups:** Forming-specific truncated-history text; `serverOffsetSeconds?()` moved to the shared `CircleMetadataClient` interface; `/Users/` path check (none found, now guarded by a test). Tests: `app/src/lib/__tests__/r8Round4FollowUps.test.ts`.
- **Verify on this branch:** **RESULT: OK** — snforge **76 passed / 0 failed**, vitest **52 files / 688 tests passed**, lint, typecheck, build, enable-ci tests PASS. e2e not run. `contracts/` unchanged.
- **Deferred:** "Verify my name" button (UI not in scope). Per-finding status: [reviews/R8-owner-review-response.md](../reviews/R8-owner-review-response.md) section 4. Round 5 merges this branch into `main`.

## R8 — owner review fixes (branch `ai-panel/eff16823-2-1-r8-integrate`, not on `main` yet)

- **Merged** (base `main` `0a381e0`, `--no-ff`, no conflicts): owner review copy `2c31a81` (`docs/reviews/R8-owner-review.tr.md`, byte-identical to the main-checkout file, checked with `cmp`), then `ai-panel/eff16823-1-1` (A-1), `ai-panel/eff16823-1-2` (A-2/A-3/A-4), `ai-panel/eff16823-1-3` (A-7 + README note). Merged commit `ff0c3b8`.
- **Fixed (app only; `contracts/` unchanged since `0a381e0`):** A-1 leave eligibility/impact use the contract's time-based `k` (grace-period test), A-2 `is_pending` capped and read 20 at a time, A-3 30 s future skew + verified beats same-address unverified + verified only for organizer/member/pending, A-4 RPC failure on `is_valid_signature` → 503, A-7 Refresh session button and 24 h Start gate (chain mode). README notes that `/api/paymaster` is passive under Cartridge sponsorship; the proxy is kept. Per-finding status: [reviews/R8-owner-review-response.md](../reviews/R8-owner-review-response.md).
- **Verify on `ff0c3b8`** (SIGHUP reset to `SIG_DFL` via a wrapper): **RESULT: OK** — snforge **76 passed / 0 failed**, vitest **48 files / 642 tests passed**, lint 0 errors / 0 warnings, typecheck, build, enable-ci tests 22 PASS. e2e not run.
- **Deferred:** A-3 cross-address name hold and orphan cleanup (bounded by 1 h TTL and cap 10), A-5, A-6, A-8, F-2, F-3, F-4, npm audit `zod`, Section 4 RFP gaps. **Owner actions:** A-9 (N-2 header spoof, R8-BUG-02a, Cartridge gasless phone test), PAT revoke, commit e-mail.
- **Cross-review:** pending (round 3). Nothing pushed; not merged into `main`.

## R7 — finish step: rounds 1-5 merged into `main`

- **Merged into `main`:** `ai-panel/e95d89ce-5-1` (all R7 rounds 1-5; every other `ai-panel/e95d89ce-*` branch is already its ancestor) with merge commit `a5f78c7`, then `ai-panel/e95d89ce-5-2` (its one extra commit `babc40f`, the verify note in `docs/reviews/R7-xreview-round4-code.md`) with `6d586b3`. **No conflicts.** The untracked owner audit copy in the `main` checkout was byte-identical to the committed `docs/reviews/R7-owner-audit.tr.md` (checked with `cmp`) and was removed before the merge; the committed copy is unchanged.
- **Contracts frozen:** `git diff --stat 901ef0c HEAD -- contracts/` is empty. The Sepolia contracts and round 2 (2026-11-30 08:42 to 2026-12-08 08:42, Europe/Istanbul) are untouched.
- **Checks at the merge (own runs):** `scripts/verify.sh` on merged `main`: **RESULT: OK** — snforge **76 passed / 0 failed**, vitest **45 files / 598 tests passed**, lint 0 errors (2 warnings: unused `ChainEvent` type imports in `r6ChainReview.test.ts` and `sepoliaReadPath.test.ts`), typecheck, build, enable-ci tests. `app/`, `contracts/`, `scripts/`, `netlify.toml` and `.github/` are identical to `71bcab6`, where round 5 measured `scripts/verify.sh e2e` **RESULT: OK**; e2e was not re-run. The four SHA-pinned actions (D-5) were checked with `gh api repos/<action>/commits/<tag>`: each pin equals its release tag (`actions/checkout` v7.0.1, `actions/setup-node` v7.1.0, `software-mansion/setup-scarb` v1.6.2, `foundry-rs/setup-snfoundry` v4.0.0). The native mainnet USDC on the deny list (D-4) equals the Starknet row of Circle's official address table.
- **Still Deferred:** XR4-1 (join-request spam can turn contribution/release history into "unknown"; fail-safe) and the other items listed below; reasons in [reviews/R7-owner-audit-response.md](../reviews/R7-owner-audit-response.md).
- **Pushed to `main`:** `545d6da` (plain push, fast-forward from `901ef0c`; outgoing diff scanned first: no keys, `.env` files or personal e-mail, only test-fixture strings). Hosted CI: https://github.com/binharold/altinginibe/actions/runs/46283328697 — **success** (Contracts, App, Shell scripts). Annotations: Contracts 0, Shell scripts 0, App 2 (lint warnings for unused `ChainEvent` type imports in `r6ChainReview.test.ts` and `sepoliaReadPath.test.ts`, left by `ea5ad23`).
- **Lint follow-up:** removed those two unused type imports (test files only, no behaviour change). `scripts/verify.sh app`: **RESULT: OK**, lint 0 errors / 0 warnings, vitest 45 files / 598 tests passed. Pushed in the commit that records this entry.

## R7 — owner audit fixes (final round-5 tree, branch `ai-panel/e95d89ce-5-1`)

- **Done (app & docs only; `contracts/` frozen and unchanged: `git diff --quiet 901ef0c HEAD -- contracts/` succeeds):** rounds 1-5 integrated on branch `ai-panel/e95d89ce-5-1`. Full per-finding status and verified code references live in [reviews/R7-owner-audit-response.md](../reviews/R7-owner-audit-response.md); no row is "In progress".
  - Security & server: strict SNIP-29 paymaster proxy rebuilding validated fields (Y-1), shared Redis + in-memory rate limits with IPv6 `/64` bucketing across metadata and paymaster including the per-instance limiter (O-1, D-1, XS-3, XCF-1), fail-closed signature verification and unverified-claim cap/TTL (O-1), browser security headers + report-only CSP (O-3), narrowed country-gate asset exemptions and anchored proxy matcher (D-2, SH-4/H-4), native mainnet USDC on the deny list (D-4), SHA-pinned GitHub Actions (D-5), server env docs (XP-10), personal path cleanup (D-7), root MIT `LICENSE`.
  - App & product: multi-vault Cartridge passkey session with refresh on create/join and before vault writes (Ü-1), Forming order/date editor and cancel button (Ü-2), unique display names with short addresses, verification badges and identity warnings (O-2, T-2), post-join verified re-claim (XS-7; load-time re-claim removed, XCF-2), event-scan truncation notices (D-6), no production `mock.ts` imports (D-8), `.ics` / WhatsApp payment reminders (8a), Sepolia-only "Get test USDC" button (8b), and public `/stats` aggregate totals page with no circle or member list (8c).
  - Docs: `R7-owner-audit-response.md`, `DECISIONS.md`, `GRANT_DRAFT.md`, `LEGAL_QUESTIONS.md`, `MORNING.md`.
- **Round 4 (integrated in round 5):** `ai-panel/e95d89ce-4-1` (`ea5ad23`: D-6 explicit `truncated` flag and notices, D-8 last importers), `-4-2` (`c684eb5`: H-4 anchored matcher, `.env.example` + env tests), `-4-3` (`ac367a4`: client-fix cross-review, XCF-1 fix), `-4-4` (`129a1dd`, `8431963`: stats cross-review), `-4-5` (`d0b1c52`: docs). Merged onto `901ef0c` in that order with zero conflicts; only the expected files changed. Measured after the merge: `scripts/verify.sh` **RESULT: OK** — snforge **76 passed / 0 failed**, vitest **43 files / 583 tests passed**, lint 0 errors (2 warnings), typecheck, build, enable-ci tests **22 PASS / 0 FAIL**.
- **Round 5 (branch `ai-panel/e95d89ce-5-1`):** stats XST-1 (pots counted per unique vault+round; "Released from vaults"), XST-2 (verified explicit `truncated`), XST-4 (neutral badge until `ok`), XST-5 (activity-count disclaimer); client XCF-2 (reads never sign), XCF-4 (re-claim bound to the joining account), XCF-5 (retry only 429, 500-599 and tagged transport errors), XCF-6 (join never waits on or fails from the re-claim); XR4-2 (repeated continuation token stops the scan). Every fix was reverted once and its test failed. Merged the round-4 code cross-review (`ai-panel/e95d89ce-5-2`, review doc only). Measured: `scripts/verify.sh` **RESULT: OK** — snforge **76 passed / 0 failed**, vitest **45 files / 598 tests passed**, lint 0 errors (2 warnings), typecheck, build, enable-ci tests **22 PASS / 0 FAIL**. `scripts/verify.sh e2e` (local starknet-devnet): **RESULT: OK** — devnet smoke (12 of 12 steps PASS), deploy-testnet, demo seed, app devnet integration (3 passed, 1 skipped), Playwright Chromium (1 passed); the screenshot PNG it rewrote was restored. Nothing was pushed.
- **Merge note (done at the finish step):** the untracked owner audit copy in the `main` checkout was byte-identical and was removed before the merge.
- **Deferred (reasons in the response file):** XCF-7, XCF-8, XST-3, XST-7..9, XR4-1, XR4-3..6, "Verify my name" button, organizer-signed invites (contract change), live AVNU test (needs `PAYMASTER_API_KEY`).
- **Owner actions:** phone passkey test on Sepolia (iOS Safari / Android Chrome, checking console for CSP report-only messages), set `PAYMASTER_FORWARDER_ADDRESS` from AVNU before enabling `PAYMASTER_API_KEY`, configure Redis (`UPSTASH_REDIS_REST_*` or `KV_REST_API_*`), first Netlify deploy + `curl -sI` header check, counsel review (`docs/LEGAL_QUESTIONS.md` section 5), external human security audit before mainnet.

## Round 5 — closing step: Netlify smoke notes merged, F1 handled, GitHub warning check

- **Merged** `ai-panel/973520a9-4-2` (local Netlify production-like smoke test, [notes/netlify-local-smoke.md](../notes/netlify-local-smoke.md)) into `main`. Docs only; its own 3-1+3-2 merge (`d02cafd`) has the same tree as `main`'s `8a9b826`, so no conflict. `ai-panel/973520a9-4-1` was already `main` (`f6b435c`); `-4-3` was research only (no file changes). Every `ai-panel/973520a9-*` branch is now an ancestor of `main`.
- **GitHub "old version" warning — confirmed gone (own `gh` check):** the run before the Node 24 move (https://github.com/binharold/altinginibe/actions/runs/46254394790) had the annotation `Node.js 20 is deprecated … actions/checkout@v4, actions/setup-node@v4`. The latest `main` run (https://github.com/binharold/altinginibe/actions/runs/46259493306, `f6b435c`) has **0 annotations** in all 3 jobs (App, Contracts, Shell scripts).
- **F1 fixed in the client:** `app/src/lib/metadata/client.ts` maps the status code (404/413/429/451/503) to a message when the body has no JSON `error`, so the Netlify adapter's HTML not-found page no longer turns a 404 claim into a generic "Claim failed". New test file `app/src/lib/__tests__/httpMetadataClient.test.ts` (9 tests). Root cause not found in the adapter source (`@netlify/plugin-nextjs@5.16.9`); DEPLOY.md post-deploy item (f) checks it once on the real site.
- **Smoke test result (from 4-2):** with `netlify serve --geo=mock`, US/TR get 200, IN/GH/ZA get 307 → `/blocked` on pages and 451 on `/api/*`, `/blocked` and static assets load everywhere, forged hand-off headers change nothing. Edge order confirmed: adapter middleware, then `country-gate`.
- **Left as is (blocked upstream, see DECISIONS.md):** `npm warn deprecated` log lines in `npm ci` (not GitHub annotations). `starknet@8.9.2`, `axios-retry`, `@safe-global/safe-gateway-typescript-sdk` and all 13 high `npm audit` findings come only through `@cartridge/controller@0.13.16`; 0.14.x fixes them but `starkzap@4.0.1` (latest) requires `^0.13.13`. ESLint 10 is blocked by the peer ranges of `eslint-plugin-react` / `-import` / `-jsx-a11y` under `eslint-config-next@16.4.6`.
- **Verify:** `scripts/verify.sh` **RESULT: OK** — snforge **76 passed / 0 failed**; app lint, typecheck, vitest **26 files / 282 tests passed**, build; enable-ci tests **21 PASS**.
- **Pushed to `main`:** `18b4116` (plain push, fast-forward from `f6b435c`). Hosted CI: https://github.com/binharold/altinginibe/actions/runs/46261073666 — **success** (App, Contracts, Shell scripts), **0 annotations** in each job.
- **Netlify:** config ready on `main` (`netlify.toml`, edge function `country-gate`). **No real Netlify deploy yet** (needs the owner's account; steps in [MORNING.md](../MORNING.md) item 3 (renumbered at the R7 finish step), checks in [DEPLOY.md → After the first Netlify deploy](../DEPLOY.md#after-the-first-netlify-deploy)).

## Round 4 — Netlify gate review, merge to `main`, CI without Node 20 warnings

- **Merged** `ai-panel/973520a9-3-1` (`68ffa3c`, proxy always defers to the Netlify edge gate) and `ai-panel/973520a9-3-2` (`3b1417f`, Netlify owner guide) into `ai-panel/973520a9-4-1`. No conflicts. This also brings the Node 24 CI actions (`actions/checkout@v7`, `actions/setup-node@v7`) and the storeConfig lint fix to `main`.
- **Independent review:** [reviews/R4-netlify-gate-review.md](../reviews/R4-netlify-gate-review.md). Checks (a), (b), (c), (e) and (f) pass. (d) found **R4-01**: with `VERCEL=1` plus the Netlify build marker, the proxy deferred and left Vercel with no country gate. Fixed in `app/src/lib/countryGate.ts` (Vercel wins, same as the paymaster), with a regression test.
- **Warning cleanup:** `app/vitest.config.ts` → `app/vitest.config.mts` (git mv). `__dirname` → `import.meta.dirname` in both Vitest configs. Vitest now prints no config warning. `package.json` is unchanged.
- **Verify:** `scripts/verify.sh` **RESULT: OK**. Results: snforge **76 passed / 0 failed**; app lint **0 errors / 0 warnings**; typecheck; vitest **25 files / 273 tests passed**; build; enable-ci tests **21 PASS**.
- **Pushed to `main`:** `edb2db7` (fast-forward from `e6dc236`, plain push). Branch `ai-panel/973520a9-4-1` pushed too.
- **Hosted CI on `edb2db7`:** https://github.com/binharold/altinginibe/actions/runs/46259314585 — **success**. Jobs: Contracts (Cairo), App (Next.js) and Shell scripts all succeeded. **Annotations: 0 / 0 / 0**, so no Node.js 20 or deprecation annotation remains. Lint passed with no warnings, and the Vite `vitest.config` warning is gone.
- **Left as is (not annotations):** the `npm ci` log prints `npm warn deprecated` for dependencies (`starknet@8.9.2`, `eslint@9.39.5`, `axios-retry`, `@safe-global/safe-gateway-typescript-sdk`). Fixing them needs `package.json`/lockfile upgrades, which were out of scope for this task.

## CI — GitHub Actions enabled, first run green

- **Workflow:** `.github/workflows/ci.yml` (published by `scripts/enable-ci.sh` as a fast-forward of `main`; byte-identical to `scripts/ci/github-ci.yml`, which stays the template and must be kept in sync).
- **First hosted run:** https://github.com/binharold/altinginibe/actions/runs/46253588143 — trigger `push` on `main`, commit `857a248f2f33df3c48ff62391f559a0ab9e4006e`, conclusion **success**.
  - Contracts (Cairo): **success** (setup-scarb@v1 + setup-snfoundry@v4 from `contracts/.tool-versions`; setup-snfoundry installs universal-sierra-compiler itself).
  - App (Next.js): **success** (Node 22, `npm ci`, lint/typecheck/test/build).
  - Shell scripts: **success** (`bash -n` + `shellcheck scripts/*.sh`).
- **Preflight (local, before publishing):** shellcheck 0.11.0 reported no findings; `scripts/verify.sh` contracts/app paths have no macOS-only constructs; action inputs (`tool-versions`, `scarb-lock`) are valid for the pinned action majors. No script or template change was needed. `scripts/verify.sh`: **RESULT: OK**; `scripts/tests/enable-ci.test.sh`: all PASS.
- **Annotations — resolved on branch, pending merge to `main`:** CI now uses `actions/checkout@v7` and `actions/setup-node@v7` (Node 24 runtime); the no-lockfile setup-node step sets `package-manager-cache: false`; the app itself stays on Node 22. `setup-scarb@v1` already runs on node24 and `setup-snfoundry@v4` is a composite action. Green run on branch `ai-panel/973520a9-1-1`: https://github.com/binharold/altinginibe/actions/runs/46255124086 (zero annotations for Contracts and Shell scripts). The 2 lint warnings in `app/src/lib/metadata/storeConfig.ts` are fixed on the Netlify hosting branch. Both changes reach `main` with the next merge round.
- **Flake fixed after enabling CI:** a local `verify.sh` run after the docs commit failed `R6-03: a write that never settles blocks its slot only up to the cap` (5 s timeout, 1 of 6 full-suite runs). Same root cause as the `r6ChainFixes` flake (WebCrypto hash before slot entry → either caller may get the hanging request). Test-only fix in `app/src/lib/__tests__/r6ChainReview.test.ts`: 30/30 isolated, 10/10 full-suite runs, `scripts/verify.sh` **RESULT: OK**.
- All earlier "CI staged, not active" / "`workflow` scope missing" lines below are **resolved** by this section.
- **Closing step (2026-11-29 13:51 Europe/Istanbul):** branch `ai-panel/e216f019-1-1` was already on `main` as a fast-forward (tip `2aff567` = `main` = `origin/main`), so no merge commit was needed. `.github/workflows/ci.yml` is still byte-identical to `scripts/ci/github-ci.yml`. Own run on `main`: `scripts/verify.sh` **RESULT: OK** (snforge **76 passed / 0 failed**; app lint 0 errors / 2 warnings, typecheck, vitest **24 files / 245 tests passed**, build; enable-ci tests **21 PASS**). Latest hosted run on `2aff567`: https://github.com/binharold/altinginibe/actions/runs/46254032823 — **success** (Contracts, App, Shell scripts). All 3 hosted runs so far (`857a248`, `7fe9752`, `2aff567`) succeeded.

## Netlify hosting support (on `main` since round 4)

- **Branches:** `ai-panel/973520a9-1-2` (app code: edge country gate `app/netlify/edge-functions/country-gate.ts`, Netlify detection, metadata store and paymaster client IP) and `ai-panel/973520a9-1-3` (owner guide in [DEPLOY.md](../DEPLOY.md#netlify-free-plan--free-upstash-redis)). Design and sources: [notes/netlify-hosting.md](../notes/netlify-hosting.md).
- **Config:** repo-root `netlify.toml` — `base = "app"`, `command = "npm run build"`, `publish = ".next"`, `NODE_VERSION = "22"`, edge function `country-gate` on `/*` (static assets excluded). No secrets in the file.
- **Local check only:** `netlify-cli build --offline` passes (with and without the adapter added for the test). Round 5 also ran `netlify serve --offline --geo=mock` in a scratch copy (local-only workarounds listed in [notes/netlify-local-smoke.md](../notes/netlify-local-smoke.md)); all gate checks passed. **No real Netlify deploy yet** (needs the owner's account; see [MORNING.md](../MORNING.md)).
- **Done in round 4:** independent review ([reviews/R4-netlify-gate-review.md](../reviews/R4-netlify-gate-review.md)) and merge to `main`. Netlify is the main publishing path; Vercel stays an option.

## Closing step — every round branch is on `main`

- **Remaining review-only branches merged** on top of `a8601e3`: `ai-panel/47b5a601-2-2` ([reviews/R5-crosscheck.md](../reviews/R5-crosscheck.md)) and `-2-3` ([reviews/R5-navinvite-review.md](../reviews/R5-navinvite-review.md)) merged cleanly (content already identical on `main`). `-2-4` had an add/add conflict: round 6 reused the file name `docs/archive/notes/r6-sepolia-readcheck.md` for a different check. Resolved by keeping `main`'s round-6 note and preserving the round-5 note as [notes/r5-sepolia-payoutreleased-readcheck.md](notes/r5-sepolia-payoutreleased-readcheck.md) with a header pointing to the R5-C-01 fix. Docs only; no code, contract or Sepolia changes.
- All 19 `ai-panel/47b5a601-*` branches (1-1 … 5-1) are now ancestors of `main`.
- **Verification (own runs after the merges):**
  - `scripts/verify.sh`: **RESULT: OK** — scarb fmt/build, snforge **76 passed / 0 failed / 0 ignored**; app lint (0 errors, 2 warnings), typecheck, vitest **24 files / 245 tests passed**, build; scripts: enable-ci tests **PASS**.
  - `DEVNET_PORT=53301 scripts/verify.sh e2e`: **RESULT: OK** — devnet-smoke, deploy-testnet, demo-seed, app devnet integration (**3 passed, 1 skipped**), Playwright Chromium **1 passed**. Regenerated `docs/assets/safe-area-iphone-390x844.png` restored.
- Open items and owner-only steps are unchanged from the section below.

## Round 6 final integration — merged on `main` and pushed (branch `ai-panel/47b5a601-5-1`)

- Octopus-merged on top of `1ef5fe8`, **0 conflicts**: `ai-panel/47b5a601-4-1` (docs sync), `-4-2` (independent R6 chain review + fixes, [reviews/R6-chain-fixes-review.md](../reviews/R6-chain-fixes-review.md)), `-4-3` (R6 paymaster review + fixes, [reviews/R6-paymaster-review.md](../reviews/R6-paymaster-review.md)), `-4-4` (enable-ci review + hardening, [reviews/R6-enable-ci-review.md](../reviews/R6-enable-ci-review.md)), `-4-5` (deterministic Redis concurrency test + read-only Sepolia check, [notes/r6-sepolia-readcheck.md](notes/r6-sepolia-readcheck.md)). All of these contain 3-1..3-4 (round 5/6 fixes R5-C-01..C-09). `contracts/` unchanged by this step; no Sepolia transactions.
- **`r6ChainFixes.test.ts` flake fixed (test-only).** Root cause: `claimName` awaits `sha256Hex` (WebCrypto `crypto.subtle.digest`, thread pool) *before* it enters the replay slot, so two overlapping callers can take the slot in either order. The server still always received writes in issued_at order (`arrivals` was always `[NOW, NOW + 1]`); only "the caller labelled first finishes first" was asserted, which is not an invariant. Both affected tests (serialization and "a failed write does not block the slot") now assert by issued_at: arrival order strict, completion order `[NOW, NOW + 1]`, and the fulfilled write carries `NOW + 1`. Reproduced 1/20 before; **20/20** isolated runs pass after.
- **`scripts/verify.sh` (`all`)** now also runs `scripts/tests/enable-ci.test.sh` as `scripts: enable-ci tests` (R6-E-07; offline, ~12 s; SKIP without jq). `.gitignore` ignores its `.enable-ci-test.*/` temp dir.
- `docs/DECISIONS.md`: added the ready-made lines from the R6 chain, paymaster and enable-ci reviews, plus the flake fix and the verify step.
- **Verification (own runs on this branch):**
  - `scripts/verify.sh`: **RESULT: OK** — scarb fmt/build, snforge **76 passed / 0 failed / 0 ignored**; app lint (0 errors, 2 warnings), typecheck, vitest **24 files / 245 tests passed**, build; scripts: enable-ci tests **21 passed / 0 failed**.
  - `npm --prefix app test -- --run` ×3: **24/24 files, 245/245 tests** each run.
  - `npx vitest run src/lib/__tests__/r6ChainFixes.test.ts` ×20: **20/20** (18 tests each).
  - `DEVNET_PORT=53301 scripts/verify.sh e2e`: **RESULT: OK (48 s)** — devnet-smoke (14 PASS lines), deploy-testnet, demo-seed, app devnet integration (**3 passed, 1 skipped**), Playwright Chromium **1 passed**. Regenerated `docs/assets/safe-area-iphone-390x844.png` restored.
  - `bash scripts/tests/enable-ci.test.sh`: **21 passed / 0 failed**.
  - Secret check of `1ef5fe8..HEAD`: no `.env*`, key, keystore or account JSON files; no private key or `PAYMASTER_API_KEY` values in the diff.
- **Open low-priority items:**
  - **R6-07** (low): an organizer who is not a member and claims a name via their own invite in the same second as a register/add_code can get HTTP 409 (separate client slots, shared server counter). Normal flow never calls `claimName` for the organizer.
  - **R6-08** (info): a compromised metadata server could send `fromBlock = 1` and force a slow near-full event scan on Sepolia (nothing hidden).
  - **N-01** (low): bottom-nav `Invite` visibility relies on a DOM link scan.
  - **X-02** stays open on purpose.
- **Owner-only:** Sepolia round 2 (window 2026-11-30 08:42:01 → before 2026-12-08 08:42:01 Istanbul), ~~CI~~ (resolved: CI enabled, see CI section), passkey on a phone, Vercel + free Upstash, `[OWNER]` fields in `docs/GRANT_DRAFT.md`, repo visibility / license / brand.

## Round 6 integration (branch `ai-panel/47b5a601-4-1`; superseded by the final integration above)

- Octopus-merged `ai-panel/47b5a601-3-1`, `ai-panel/47b5a601-3-2`, `ai-panel/47b5a601-3-3`, `ai-panel/47b5a601-3-4` on top of `ai-panel/47b5a601-2-1`, **0 conflicts**. No contract changes, no Sepolia transactions.
- **R5-C-01..C-09 fixed and merged:**
  - **3-1 (R5-C-01, R5-C-02, R5-C-03):** earliest-bound event scanning with built-in Sepolia factory default `18866511` and "history unavailable" (`null` `late`/`payoutReleased`, pending-request notice) when unbounded off devnet; `handleRegister` stores `fromBlock` only from the configured factory bound; separate hash-less `recorded` notice when a payment is already on-chain after revert/missing receipt (wallet rejection final on retry too); per-slot serialized monotonic `issued_at` capped at +600 s (`r6ChainFixes.test.ts`, 18 tests).
  - **3-2 (R5-C-06..C-09):** `scripts/enable-ci.sh` publishes from fetched `origin/main` in an isolated worktree, verifies sole parent and tree, retains rejected pushes at `refs/enable-ci/pending` for verified retry, handles active-account JSON/legacy `gh auth status` scopes, and handles identical/different remote workflows (`scripts/tests/enable-ci.test.sh`, 14 scenarios).
  - **3-3 (R5-C-04, R5-C-05):** `/api/paymaster` trusts IP headers only when `VERCEL === "1"` with `node:net` `isIP` single-IP validation, enforces an in-memory per-process overall cap (120 req/60 s) alongside the per-client/shared limit (30 req/60 s), and refuses off-Vercel sponsorship with HTTP 503 unless server-only `PAYMASTER_ALLOW_SELF_HOSTED=1` is set (`paymasterRateLimit.test.ts`).
  - **3-4 (N-03/N-01 doc sync + read-only Sepolia dry run):** synced R4-09/N-01 docs and verified read-only `scripts/sepolia-e2e.sh --resume` exits 0 without sending transactions before round 2 opens.
- **Docs synced:** `docs/DECISIONS.md` (6 R6 lines), `docs/DEPLOY.md` (`Paymaster sponsorship (/api/paymaster)` section + `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511` retained), `docs/MORNING.md` (updated CI wording and 6-item owner checklist), `docs/STATUS.md`.
- **Verification runs on this branch:**
  - `scripts/verify.sh`: contracts PASS (`scarb fmt --check`, `scarb build`, `snforge test` **76 passed, 0 failed, 0 ignored**); app `lint` PASS (0 errors, 2 warnings), `typecheck` PASS, `build` PASS; `npm test` **22/23 files, 225/226 passed, 1 failed** (flake in `r6ChainFixes.test.ts`, see below).
  - `npm --prefix app test -- --run` (3 additional runs): Run 1 **23/23 files, 226/226 passed**; Run 2 **23/23 files, 226/226 passed**; Run 3 **22/23 files, 225/226 passed, 1 failed** (same `r6ChainFixes.test.ts` flake). The `redisMetadataStore` `'conflicted too often'` flake did **not** appear in any of the 4 runs (0/4).
  - `DEVNET_PORT=53101 scripts/verify.sh e2e`: **RESULT: OK (53 s)** — `devnet-smoke.sh` (12/12 PASS), `deploy-testnet.sh` PASS, `demo-seed.sh` PASS, app devnet integration (**3 passed, 1 skipped**), Playwright Chromium (**1 passed**, 18.5 s). Restored `docs/assets/safe-area-iphone-390x844.png` after Playwright regenerated it.
  - `bash scripts/tests/enable-ci.test.sh`: **14 passed / 0 failed**.
- **Open items:**
  - **N-01** (low): bottom-nav `Invite` visibility relies on a DOM link scan; later replace with an explicit data attribute or context.
  - **`redisMetadataStore` flake** (`conflicted too often`): being fixed on another branch (0/4 occurrences in this round's runs).
  - **`r6ChainFixes.test.ts` flake** (`R5-C-03 > serializes concurrent writes in one slot so they reach the server in issued_at order`): failed in 2/4 runs with `expected [ 'second', 'first' ] to deeply equal [ 'first', 'second' ]` at line 566 (while `arrivals` matched `[NOW, NOW + 1]`). Not touched here (`app/` is outside this branch's scope).
  - **Independent reviews of 3-1, 3-2, and 3-3** running on separate branches this round.
  - **X-02** stays open on purpose.

## Round 5 integration (branch `ai-panel/47b5a601-2-1`; now on `main` via the final integration above)

- Merged onto `main` (`1ef5fe8`) with `--no-ff` in order, **no conflicts**: 1-1 (`997a570`) as `146e435`, 1-2 (`260a614`) as `c44c017`, 1-3 (`9b30ca4`) as `28b8cbe`, 1-4 (`ccbb051`) as `13e000b`, 1-5 (`085ac6c`) as `bc8808c`. App and contract code from these branches unchanged here; the branches are under independent review this round. `contracts/` unchanged.
  - **1-1 (R4-09):** fixed — bottom-nav `Invite` now appears only for the connected organizer of a circle in the `Forming` phase (hidden while loading, on read errors, when signed out, and after start; `app/src/lib/navInvite.ts`, `app/src/components/navInvite.tsx`, `AppShell.tsx`), plus unit and Playwright checks. Independent review: `merge OK` ([reviews/R5-navinvite-review.md](../reviews/R5-navinvite-review.md)).
  - **1-2 (F2R-13, X-01, X-03):** `StarknetCircleService` derives `payoutReleased` from one bounded event scan, makes SNIP-12 metadata `issued_at` monotonic per instance, and reads `round_info` once in `alreadyPaidResult` (`r5ServiceFixes.test.ts`).
  - **1-3 (F2R-09):** paymaster rate limiter trusts `x-forwarded-for`/`x-real-ip` only on Vercel and fails closed into one shared bucket elsewhere (`paymasterRateLimit.test.ts`).
  - **1-4:** plain-Turkish `docs/MORNING.md` rewrite, verifiable facts prefilled in `docs/GRANT_DRAFT.md`, owner-run `scripts/enable-ci.sh` (fast-forward push only).
  - **1-5:** `docs/research/EMAIL_LOGIN_R5.md` — email sign-in stays disabled; passkey covers "email or passkey".
- **X-02** (`register`/`add_code` sharing `organizerIssuedAt` across two organizer devices with clock skew) stays **open on purpose**: not a lock-out, and changing the replay guard is riskier (see `docs/archive/notes/r5-paymaster-ratelimit.md`).
- **N-01** (open low-priority follow-up from [reviews/R5-navinvite-review.md](../reviews/R5-navinvite-review.md)): bottom-nav `Invite` visibility currently relies on a DOM link scan; later replace with an explicit data attribute or context.
- `docs/DECISIONS.md`: added the 7 proposed lines from `docs/notes/r5-*.md` and `docs/research/EMAIL_LOGIN_R5.md`.
- `scripts/verify.sh` (own run on this branch): `RESULT: OK` — scarb fmt/build, snforge **76 passed / 0 failed**, app lint, typecheck, vitest **22 files / 205 tests passed**, build.
- `scripts/verify.sh e2e` (own run, `DEVNET_PORT=49436`): `RESULT: OK` — devnet-smoke, deploy-testnet, demo-seed, app devnet integration (**3 passed, 1 skipped** by its `skipIf` config guard), Playwright Chromium **1 passed**.
- `shellcheck scripts/*.sh`: clean (exit 0).
- Secret scan of `main..HEAD`: no `.env`, key, keystore or account file; none of the private keys in `~/.altinginibe-secrets/*.json` appear in the diff or commit log.
- Not fast-forwarded to `main`, not pushed: the manager decides after this round's reviews.

## Finish step (2026-11-29 08:51 Europe/Istanbul)

- All 14 round branches `ai-panel/934f4013-1-1` … `-5-1` are ancestors of `main` (`f5ccdeb`); nothing left to merge.
- `scripts/verify.sh` on `main`: `RESULT: OK` — scarb fmt/build, snforge **76 passed / 0 failed**, app lint, typecheck, vitest **19 files / 183 tests passed**, build.
- Read-only Sepolia check: STRK `balanceOf` for `circle-f0` (`0x37b8…eac30`) = `0xab864be3b31568820` = **197.754394699185424416 STRK** (includes the owner's faucet top-up). No more STRK needed.
- `scripts/sepolia-e2e.sh --resume` run at block time 2026-11-29 05:52:07 UTC: "Round 2 is not open yet … No transactions sent." Round 2 opens 2026-11-30 05:42:01 UTC (08:42:01 Istanbul) and must be paid before 2026-12-08 08:42:01 Istanbul.
- CI: `gh auth status` scopes still `gist, read:org, repo` (no `workflow`); `scripts/ci/github-ci.yml` stays staged.

## Round 4 merge on main (4-2, 4-3, 4-4) — final integration

- Merged with `--no-ff` in order, **no conflicts**: 4-2 (`5989d8d`, independent review R4 + fixes of 3-2 home gating and 3-3 Redis store) as `dda892b`; 4-3 (`7c408e9`, iOS safe areas with `viewport-fit=cover`) as `52e78c8`; 4-4 (`69aaeee`, README, DEMO_SCRIPT, GRANT_DRAFT) as `4679fad`. `contracts/` unchanged.
- Merge-caused fix (`0f301e2`): 4-3's safe-area check required a visible button or link in `main`, but after 4-2 (R4-01) the organizer of an Active circle before the round opens has none (no Invite, no Pay). `app/e2e/safeArea.ts` now checks the last action only if one exists; the "last content block ends above the bottom nav" check always runs. Screenshot `docs/assets/safe-area-iphone-390x844.png` regenerated.
- `docs/DECISIONS.md`: added the 3 proposed lines from `docs/reviews/R4-app-review.md`.
- `docs/DEMO_SCRIPT.md`: labels checked against `app/messages/en.json`; added the closed-round notice and "Invite members only for the organizer while Forming". `scripts/make-demo-video.sh` parser output unchanged (7 scenes, 0:00–2:14).
- `app/next.config.ts`: `devIndicators: false` (dev-only); the Next.js "N" badge no longer appears in demo frames.
- `scripts/verify.sh`: `RESULT: OK` — scarb fmt/build, snforge **76 passed / 0 failed**, app lint, typecheck, vitest **19 files / 183 tests passed**, build.
- `scripts/verify.sh browser`: `RESULT: OK` — deploy-testnet.sh, Playwright Chromium **1 passed** (includes the safe-area check, Chromium CDP inset emulation 390×844, 47/34 px; not a real iPhone).
- Demo video regenerated locally (git-ignored `demo-output/`): `demo-final.mp4` 390×844, H.264 + AAC, 134.37 s; frames at 10 s, 75 s, 120 s checked (captions readable, no "N" badge).
- Secret scan of `c29fd9a..HEAD`: no `.env`, key, keystore or account file; only public Sepolia contract addresses.
- CI: `gh auth status` token scopes are `gist, read:org, repo` (no `workflow`), so `scripts/ci/github-ci.yml` stays staged.
- Read-only Sepolia check: STRK `balanceOf` for `circle-f0` at block 18869268 (2026-11-29 05:49 UTC) = `0xab864be3b31568820` = **197.754394699185424416 STRK**. No transaction sent; `--resume` not run (round 2 opens 2026-11-30 08:42:01 Europe/Istanbul).
- **Open items:**
  - **R4-09** (bottom-nav `Invite` tab): **fixed in Round 5 (1-1)** — now appears only for the connected organizer of a circle in the `Forming` phase, and is hidden while loading, on read errors, when signed out, and after start ([reviews/R5-navinvite-review.md](../reviews/R5-navinvite-review.md)).
  - Sepolia round 2: window 2026-11-30 08:42:01 → before 2026-12-08 08:42:01 Istanbul. Not automatic: the owner runs `scripts/sepolia-e2e.sh --resume` in the deployment checkout or asks an agent to do it.
  - Owner-only: `gh auth refresh -h github.com -s workflow` (CI), device passkey test on Sepolia, Vercel + Upstash (`docs/DEPLOY.md`), `[OWNER]` fields in `docs/GRANT_DRAFT.md`, repo visibility, license and brand.
- Push: one normal `git push origin main` attempt follows this commit; if it fails, the exact error is recorded below.

## Phase 3 merge on main (3-2, 3-3, 3-4)

- Merged with `--no-ff`, no conflicts: 3-2 (`839f156`, home actions gated on wallet, membership and round opening) as `2eec6b6`; 3-3 (`a354bec`, Redis REST metadata store for Vercel, file store stays default) as `e7a7aec`; 3-4 (`5d32e9c`, captioned + narrated demo video builder) as `1b30d29`. No merge-caused fixes were needed; `contracts/` unchanged.
- `scripts/verify.sh`: `RESULT: OK` — scarb fmt/build, snforge 76 passed / 0 failed, app lint, typecheck, vitest 18 files / 175 tests passed, build.
- `scripts/verify.sh browser`: `RESULT: OK` — deploy-testnet.sh, Playwright Chromium 1 passed.
- `scripts/verify.sh e2e`: `RESULT: OK` — devnet-smoke (13 steps PASS), deploy-testnet.sh, demo-seed.sh, app devnet integration (3 passed, 1 skipped), Playwright Chromium 1 passed.
- `shellcheck scripts/*.sh`: clean (10 scripts, exit 0).
- Demo video regenerated from the merged tree with `scripts/make-demo-video.sh` (local devnet only, no Sepolia transactions). Files are in the git-ignored project folder `demo-output/`: `demo-final.mp4` (H.264 + AAC, 390x844, 134.23 s, 4,312,874 bytes), `demo-captions-only.mp4` (134.23 s, 2,192,050 bytes), `demo-final.srt` (16 cues). Three frames (85 s, 104 s, 112 s) checked: captions sit above the bottom nav and do not cover the home-screen status/action card. The recording uses the signed-in devnet wallet on open rounds, so the 3-2 states "Sign in to pay" and "Payments open …" do not appear in the video; at 85 s the caption partly overlaps the transient "Start circle" tx toast. Scene timing still fits; no script changes.
- Read-only Sepolia check: STRK `balanceOf` for `circle-f0` (`0x37b8…eac30`) at block 18868787 (block time 2026-11-29 05:36:01 UTC) returned `0xab864be3b31568820` = **197.754394699185424416 STRK**. No Sepolia transaction was sent; `scripts/sepolia-e2e.sh --resume` was not run (round 2 opens 2026-11-30 08:42:01 Europe/Istanbul).
- Still open: round 2 on Sepolia (agents, from 30 Nov 08:42 Istanbul); CI workflow push needs the owner's `workflow` scope; device passkey test; Vercel + Upstash setup (`docs/DEPLOY.md`); `[OWNER]` fields in `docs/GRANT_DRAFT.md`; repo visibility, license and brand. The Next.js dev indicator ("N" badge) is visible in demo frames.
- Push: one normal `git push origin main` attempt follows this commit; if it fails, the exact error is recorded below.

## Sepolia integration on main

- Branches 2-2 (`2ad4914`) and 2-3 (`1e28c0a`) merged without conflicts. The fixes in `4dfb687` remain in the merge history.
- The Sepolia passkey wallet now defaults to ZAN. The opt-in read-only browser check covers the deployed circles. See the [browser check and device sign-in instructions](notes/sepolia-passkey-and-ui.md) and [screenshots](../assets/sepolia/). Sign-in with a real device passkey still needs the owner.
- `scripts/record-demo.sh` records a silent mobile demo on local devnet, approximately 70 seconds. Narration is optional. See the [recording notes](../notes/demo-recording.md).
- At 05:21 UTC on 29 November, a read-only STRK `balanceOf` call on Sepolia block 18868280 returned **197.754394699185424416 STRK** for `circle-f0`. No additional STRK is needed. This integration sent no Sepolia transactions.
- Round 1 released 10 MockUSDC. Agents can resume round 2 in the original deployment checkout from 30 November 2026 08:42:01 until before 8 December 2026 08:42:01 Istanbul (05:42:01 UTC on both dates).
- The merged tree passed `scripts/verify.sh` with `RESULT: OK` (76 contract tests, 16 files / 146 app tests, lint, typecheck and build) and `scripts/verify.sh browser` with `RESULT: OK` (Playwright Chromium `1 passed`). With the local devnet environment set, `npx playwright test --list` listed only `circle.spec.ts`, one Chromium test.
- The deployment review covers all 35 transaction receipts and corrects the CircleVault declaration fee. See the [independent review](../reviews/R2-sepolia-branch-review.md).
- The previous CI push required the GitHub OAuth `workflow` scope. The owner can grant it with `gh auth refresh -h github.com -s workflow` and browser approval. Agents handle the subsequent push and hosted checks.

## Sepolia deployment, demo seed, on-chain E2E and app read check (2026-11-29)

Branch `sepolia-deploy-e2e` from `main` (`70be062`). Only this worker sent Sepolia transactions. Chain ID `SN_SEPOLIA` (`0x534e5f5345504f4c4941`), Starknet 0.14.4. Mainnet: never. The accounts file was backed up first to `~/.altinginibe-secrets/sepolia-accounts.backup-20261129T042531Z.json` (mode 600).

| Item | Address / class hash |
|---|---|
| Deployer / organizer `circle-f0` | [`0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30`](https://sepolia.voyager.online/contract/0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30) |
| Member `circle-m1` | [`0x149a043a71e73733b0dbac0a1d2e7e788ff5ee3f9d0d94b603e7fceed47aae9`](https://sepolia.voyager.online/contract/0x149a043a71e73733b0dbac0a1d2e7e788ff5ee3f9d0d94b603e7fceed47aae9) |
| MockUSDC (6 decimals, public test mint) | [`0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0`](https://sepolia.voyager.online/contract/0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0) |
| CircleFactory | [`0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83`](https://sepolia.voyager.online/contract/0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83) |
| CircleVault class hash (pinned by the app) | [`0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f`](https://sepolia.voyager.online/class/0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f) |
| MockUSDC class hash | [`0x0742d7d7e61bb81a2aac436d0e88f5ff71bee51162342e370f37cc3547dcc190`](https://sepolia.voyager.online/class/0x0742d7d7e61bb81a2aac436d0e88f5ff71bee51162342e370f37cc3547dcc190) |
| CircleFactory class hash | [`0x03e20c2a8dd2c53ffe25cf550c410dd5bb0adb608f07ddae839d4694c17eb1a4`](https://sepolia.voyager.online/class/0x03e20c2a8dd2c53ffe25cf550c410dd5bb0adb608f07ddae839d4694c17eb1a4) |
| Deploy-check vault (3 members, 1.25 USDC/month, Forming) | [`0xe141d8b0ba6095fef4f6fd24d47a74364598fe0d7c0c8b67a2eadbd44a24de`](https://sepolia.voyager.online/contract/0xe141d8b0ba6095fef4f6fd24d47a74364598fe0d7c0c8b67a2eadbd44a24de) |
| Demo `forming` vault (capacity 4, 50 USDC/month, 1 approved) | [`0x56197a2e8e4341bf5cdba19280977b8a975f82838f11a7b9f55a089696d3096`](https://sepolia.voyager.online/contract/0x56197a2e8e4341bf5cdba19280977b8a975f82838f11a7b9f55a089696d3096) |
| Demo `active` vault (2 members, 25 USDC/week, started, round 1 open) | [`0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a`](https://sepolia.voyager.online/contract/0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a) |
| E2E vault (2 members, 10 USDC/week, round 1 paid out) | [`0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55`](https://sepolia.voyager.online/contract/0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55) |

**Deployment transactions**

| Step | Tx |
|---|---|
| deploy account `circle-f0` | [`0x05d7860ec45812443a3811e2809cc2bd86011833f24b3c0aa5fe3d6bcc7853ca`](https://sepolia.voyager.online/tx/0x05d7860ec45812443a3811e2809cc2bd86011833f24b3c0aa5fe3d6bcc7853ca) |
| declare MockUSDC | [`0x0645b1ddc65db156dd5aa5b4ef9baab9e9b66ce4f30763990b684e1807914fde`](https://sepolia.voyager.online/tx/0x0645b1ddc65db156dd5aa5b4ef9baab9e9b66ce4f30763990b684e1807914fde) |
| declare CircleVault | [`0x00927928a25df6261454025e8cba9c8b79899df47980ee29dbfcdfdd4828d194`](https://sepolia.voyager.online/tx/0x00927928a25df6261454025e8cba9c8b79899df47980ee29dbfcdfdd4828d194) |
| declare CircleFactory | [`0x034f21b4fe02c3bdf8a50fa9f644288229ed7f5c5e7b3d0d72089b215351bc87`](https://sepolia.voyager.online/tx/0x034f21b4fe02c3bdf8a50fa9f644288229ed7f5c5e7b3d0d72089b215351bc87) |
| deploy MockUSDC | [`0x0158e025d0a0d6e65944bf833ce5fcc4abd1e9b92f36da41ff8ec0c4bfadcc03`](https://sepolia.voyager.online/tx/0x0158e025d0a0d6e65944bf833ce5fcc4abd1e9b92f36da41ff8ec0c4bfadcc03) |
| deploy CircleFactory | [`0x01a39cd28c707f012d9a2b1578fe54657067097e77e6b9ea56e3597e9de7807c`](https://sepolia.voyager.online/tx/0x01a39cd28c707f012d9a2b1578fe54657067097e77e6b9ea56e3597e9de7807c) |
| create_circle (deploy check) | [`0x01880d6c0660972b7d10f58a63c92177198708bca8a4ac531fa9a848eb33c0cc`](https://sepolia.voyager.online/tx/0x01880d6c0660972b7d10f58a63c92177198708bca8a4ac531fa9a848eb33c0cc) |
| fund `circle-m1` with 3 STRK | [`0x03ce31526cacc4abb9c4b0b0314976555246d57530c8f2ba60e225f02547d5dd`](https://sepolia.voyager.online/tx/0x03ce31526cacc4abb9c4b0b0314976555246d57530c8f2ba60e225f02547d5dd) |
| deploy account `circle-m1` | [`0x03a1601999cee4f0e0753b7b3f67796dd84477a80a6d4400fa500ce10cfab603`](https://sepolia.voyager.online/tx/0x03a1601999cee4f0e0753b7b3f67796dd84477a80a6d4400fa500ce10cfab603) |

**Demo seed (`scripts/demo-seed.sh --sepolia`)**

| Step | Tx |
|---|---|
| `mint_organizer` | [`0x0648ac649701c3617ddc931ddf5ec1683e17630b21d8db334fb81a3c43aa36ca`](https://sepolia.voyager.online/tx/0x0648ac649701c3617ddc931ddf5ec1683e17630b21d8db334fb81a3c43aa36ca) |
| `create_forming` | [`0x079cd7b7847fb40da284fb7e6b9735000b4f693501d22858f977010e45a984a9`](https://sepolia.voyager.online/tx/0x079cd7b7847fb40da284fb7e6b9735000b4f693501d22858f977010e45a984a9) |
| `forming_join_organizer` | [`0x072f65912aa4d24258a12d3a90758f3bf51a32c8891a4d0046808aab0ba3a3d9`](https://sepolia.voyager.online/tx/0x072f65912aa4d24258a12d3a90758f3bf51a32c8891a4d0046808aab0ba3a3d9) |
| `forming_approve_organizer` | [`0x0244d96e965d5762ef9d316f7a5a967d0881d73c2d111c145767e1708ab93099`](https://sepolia.voyager.online/tx/0x0244d96e965d5762ef9d316f7a5a967d0881d73c2d111c145767e1708ab93099) |
| `mint_member` | [`0x04aa11102323938d28345c9715d6e76860e7a62fa04fe8da4f336bd4c28f30ee`](https://sepolia.voyager.online/tx/0x04aa11102323938d28345c9715d6e76860e7a62fa04fe8da4f336bd4c28f30ee) |
| `create_active` | [`0x0447cf56c4db3e4a810298d0a2358d5f3eabc3de468a343b53fe6229280c7f8e`](https://sepolia.voyager.online/tx/0x0447cf56c4db3e4a810298d0a2358d5f3eabc3de468a343b53fe6229280c7f8e) |
| `active_join_organizer` | [`0x01a6ee4573eb7ccdc0cca060277e5469ebd6468560d44f4378c6ff7f281c6c5e`](https://sepolia.voyager.online/tx/0x01a6ee4573eb7ccdc0cca060277e5469ebd6468560d44f4378c6ff7f281c6c5e) |
| `active_join_member` | [`0x0325bcd213d68ab1fd4e7e033d19fbcaadcccd35665bef327e65b8e0804f5621`](https://sepolia.voyager.online/tx/0x0325bcd213d68ab1fd4e7e033d19fbcaadcccd35665bef327e65b8e0804f5621) |
| `active_approve_organizer` | [`0x016cf86bc7edd0582b20824d044ebc8e6944c60eb622de6780edd32310bcc3e0`](https://sepolia.voyager.online/tx/0x016cf86bc7edd0582b20824d044ebc8e6944c60eb622de6780edd32310bcc3e0) |
| `active_approve_member` | [`0x06a9d5e9564bf4a59c24d1e82363c72f70dd01f1e092412a7d70e22443538f48`](https://sepolia.voyager.online/tx/0x06a9d5e9564bf4a59c24d1e82363c72f70dd01f1e092412a7d70e22443538f48) |
| `active_set_order` | [`0x0152744116195cad1c3a47395e83924ab833e57bc8e8bde003134ce985b0b16d`](https://sepolia.voyager.online/tx/0x0152744116195cad1c3a47395e83924ab833e57bc8e8bde003134ce985b0b16d) |
| `active_confirm_organizer` | [`0x051242173b22a8d9c169cdd6f28bac2273e7bb32e87f23100b6f1f2ea1c6bef2`](https://sepolia.voyager.online/tx/0x051242173b22a8d9c169cdd6f28bac2273e7bb32e87f23100b6f1f2ea1c6bef2) |
| `active_confirm_member` | [`0x059038b7529b2e4d3b604b3736e653e3c579ed5d961cf945b41c650cec5b1bac`](https://sepolia.voyager.online/tx/0x059038b7529b2e4d3b604b3736e653e3c579ed5d961cf945b41c650cec5b1bac) |
| `active_start` | [`0x06fa877d75cc3a516b559e293fd9ef8c97580d77fd59c4ed37e73deb90261dee`](https://sepolia.voyager.online/tx/0x06fa877d75cc3a516b559e293fd9ef8c97580d77fd59c4ed37e73deb90261dee) |

**On-chain E2E round 1 (`scripts/sepolia-e2e.sh`)**

| Step | Tx |
|---|---|
| `mint_organizer` | [`0x072fd6734e3588ee045f6cc853044ba0efd1c42b6cfff82c354b54e3b5d51477`](https://sepolia.voyager.online/tx/0x072fd6734e3588ee045f6cc853044ba0efd1c42b6cfff82c354b54e3b5d51477) |
| `mint_member` | [`0x00bc6866b4cc00ab0c7e1ca1df4f67a9d6c0ab04a40c5a2c20afaf0271df78de`](https://sepolia.voyager.online/tx/0x00bc6866b4cc00ab0c7e1ca1df4f67a9d6c0ab04a40c5a2c20afaf0271df78de) |
| `create_circle` | [`0x0303256f8f0fb87067499afa499a1b42ef66efa02016bb765f8e96930718dc19`](https://sepolia.voyager.online/tx/0x0303256f8f0fb87067499afa499a1b42ef66efa02016bb765f8e96930718dc19) |
| `join_organizer` | [`0x017404f48a55d8cb951b4fff2010e78129c77b6d2b825099f19d23d93f656381`](https://sepolia.voyager.online/tx/0x017404f48a55d8cb951b4fff2010e78129c77b6d2b825099f19d23d93f656381) |
| `join_member` | [`0x04be9754e3edc93a4f8e2350aea73b40960500a1b872b30ae7cda89d0d54ee35`](https://sepolia.voyager.online/tx/0x04be9754e3edc93a4f8e2350aea73b40960500a1b872b30ae7cda89d0d54ee35) |
| `approve_organizer` | [`0x03ea1289b3d909c1dc066f414bbe21950a01e039df58a52b30f457573699ebb8`](https://sepolia.voyager.online/tx/0x03ea1289b3d909c1dc066f414bbe21950a01e039df58a52b30f457573699ebb8) |
| `approve_member` | [`0x018253f16a2f61157d45e1fea0a6da8edfa3ce43361fbc5e95e871fe11830425`](https://sepolia.voyager.online/tx/0x018253f16a2f61157d45e1fea0a6da8edfa3ce43361fbc5e95e871fe11830425) |
| `set_payout_order` | [`0x0073cecaaf0e6732dbc30e1b2ef5bfd2d452df58e545b77b5f5ff3d320fa6d97`](https://sepolia.voyager.online/tx/0x0073cecaaf0e6732dbc30e1b2ef5bfd2d452df58e545b77b5f5ff3d320fa6d97) |
| `confirm_organizer` | [`0x05343019404edf337ebae3de745dff321fa224e33ff09d98e75846b98e8931a2`](https://sepolia.voyager.online/tx/0x05343019404edf337ebae3de745dff321fa224e33ff09d98e75846b98e8931a2) |
| `confirm_member` | [`0x01545c4c85f81d37b4efc6822ae4eafc0fea00918b238f38d92cc4e056bae1ef`](https://sepolia.voyager.online/tx/0x01545c4c85f81d37b4efc6822ae4eafc0fea00918b238f38d92cc4e056bae1ef) |
| `start` | [`0x022f51db80bc8ffaa43e2f705c5c0d8d23afb904cd80097eca26156a7b330d89`](https://sepolia.voyager.online/tx/0x022f51db80bc8ffaa43e2f705c5c0d8d23afb904cd80097eca26156a7b330d89) |
| `pay_round1` | [`0x06a47912b6490f8feec10dfb2f8965354819449a957bb6b18461412ef6dc512a`](https://sepolia.voyager.online/tx/0x06a47912b6490f8feec10dfb2f8965354819449a957bb6b18461412ef6dc512a) |

**Round-1 result (asserted on-chain by the script):** recipient (`circle-f0`, slot 1) MockUSDC balance 1,020,000,000 → 1,030,000,000 base units = **+10,000,000 = required_payers (1) × contribution (10 USDC)**; `round_info(1)`: settled, not forfeited, payers 1/1, payout_owed 0; `current_round() = 2`; vault MockUSDC balance **0**. The pot left in the same multicall as the last contribution (`approve` + `contribute(1)` + `release_payout(1)`). Deadlines: round 1 `1796017321` (2026-11-30 05:42:01 UTC = 08:42:01 Europe/Istanbul), round 2 `1796622121` (2026-12-07 05:42:01 UTC); round 2 closes at 2026-12-08 05:42:01 UTC. **Round 2 is open from 2026-11-30 08:42:01 Europe/Istanbul; run `scripts/sepolia-e2e.sh --resume` then** (before 2026-12-08 08:42 Istanbul). The resume run is expected to end in phase Completed with vault balance 0.

**STRK used** (sum of `actual_fee` over all 35 receipts above, all `SUCCEEDED`): **69.52 test STRK** = declares and deploys 64.91 (CircleVault declare alone 49.94, MockUSDC declare 11.34, CircleFactory declare 2.94), demo seed 2.33, E2E round 1 2.07, `circle-m1` funding transfer fee 0.08 and account deploy 0.12. In addition 3 STRK were moved to `circle-m1` (2.17 left there). `circle-f0` read 197.75 STRK at the end: the end balance was about 169 test STRK above the expected 28.3. A faucet top-up is the likely source. Attribution is unconfirmed and no action is needed.

| Check | Result |
|---|---|
| `deploy-testnet.sh --sepolia` | declare via the script's ZAN RPC failed (`-32603 Internal error`, no tx sent, nonce unchanged); classes then declared once via `https://starknet-sepolia.drpc.org` with explicit fee bounds and recorded in the manifest; rerun deployed token, factory and the check circle and verified `factory.token()`, `vault_class_hash()`, `is_circle(vault)`. Second rerun: **no new transaction** (nonce 0x7 before and after). |
| `demo-seed.sh --sepolia` | PASS (14 steps); rerun **no-op** (nonces `circle-f0` 0x14, `circle-m1` 0x3 unchanged) |
| `sepolia-e2e.sh` | PASS round 1; rerun prints "Round 1 already complete", no tx; `--resume` before opening prints the opening time in UTC and Europe/Istanbul and exits 0, no tx (nonces 0x1d / 0x6 unchanged) |
| `shellcheck scripts/*.sh` | clean |
| App read path (`next build && next start`, `NEXT_PUBLIC_WALLET_MODE=starkzap`, network sepolia, ZAN RPC, temporary gitignored env file removed afterwards) | `/?circle=<vault>` shows on-chain state for all three Sepolia circles: forming (1 member, 50 USDC/month, 1 of 4 capacity, order not set), active (25 USDC/week, round 1 of 2, recipient `0x37b8…ac30`, `0x149a…aae9` unpaid, 0 of 1 paid), E2E (10 USDC/week, round 2 of 2, recipient `0x149a…aae9`, organizer unpaid for round 2). Passkey sign-in not automated (human step). |
| `scripts/verify.sh` | **RESULT: OK**. fmt, build, snforge **76 passed**; app lint, typecheck, Vitest **15 files, 141 tests passed**, build PASS |

App fixes found during the read check (tests in `app/src/lib/__tests__/sepoliaReadPath.test.ts`):
- Without off-chain metadata the vault event scan started at block 0, which on Sepolia pages through millions of empty blocks and triggers the public RPC rate limit (HTTP 429). New optional `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` (Sepolia: `18866511`, the factory deploy block) is the lower bound; a recorded creation block still wins.
- A failed read (e.g. 429) was shown as "The app is misconfigured for this network." The home page now separates configuration errors from network errors (`app/src/lib/circleLoad.ts`, message `home.loadError`).

Script changes: `scripts/demo-seed.sh --sepolia` is now step-logged and resumable (pending guard, 20 STRK floor, read-only verification and no-op on rerun); new `scripts/sepolia-e2e.sh` (see DEPLOY.md).

Still open: `sepolia-e2e.sh --resume` after 2026-11-30 08:42 Istanbul; human Cartridge passkey test on Sepolia; the script's ZAN RPC cannot declare classes (documented workaround in DEPLOY.md); the Cartridge public Sepolia RPC answers "starknet sepolia is discontinued" (the app uses the ZAN URL instead).

## Phase 3 finish step: re-verify on `main` and push (2026-11-29)

- Task type: split. All Phase 3 branches `ai-panel/2efaa880-1-1` … `ai-panel/2efaa880-4-1` are on `main`: seven are ancestors of `main`; the four with commits not reachable from `main` (`2-1`, `2-3`, `3-2`, `3-3`) contain only cherry-picked commits that `git cherry main <branch>` marks as already applied (`-`), plus one merge commit in `2-3` whose parents are ancestors of `main`. No further merge was needed, no conflicts.
- Checks run on `main` (`1d8ec39`, macOS arm64):

| Command | Result |
|---|---|
| `scripts/verify.sh` | **RESULT: OK**. fmt, build, snforge **76 passed, 0 failed, 0 ignored**; app lint, typecheck, Vitest **14 files, 136 tests passed**, build PASS |
| `scripts/verify.sh e2e` | **RESULT: OK**. `devnet-smoke.sh`, `deploy-testnet.sh`, `demo-seed.sh` PASS; app devnet integration `3 passed, 1 skipped`; Playwright Chromium `1 passed (16.7s)` |
| Sepolia deployer balance (read-only `starknet_call` `balanceOf` on STRK) | `0x0` → still unfunded, no transaction sent |

- No devnet or Next.js process left running; `~/.altinginibe-secrets/` holds only the two existing account files; `git status` clean before this docs commit.

## Phase 3 closing step: XC-02 review and DX-05 confirmation (2026-11-29)

Branch `ai-panel/2efaa880-4-1` = `main` (`98b62a0`) + cherry-picked `4398d32` (codex, salt-0 factory test) + `ee60aa9` (DX-05 check report) + this review.

- **XC-02 closed and reviewed** ([reviews/F3-xc02-review.md](../reviews/F3-xc02-review.md), reviewer account differs from the author account codex): **MERGE OK**, no changes. The test computes the salt-0 vault address independently (OZ `calculate_contract_address_from_deploy_syscall`, same calldata layout, deployer = factory) and asserts that the four rejected calls emit 0 events. Mutation check: with the first salt set to 1, `snforge test factory_create_circle_rejects_invalid_config_without_side_effects` **FAILS**; with `contracts/src/` restored it **PASSES**. No contract source change was committed.
- **DX-05 independently confirmed** ([reviews/F3-dx05-check.md](../reviews/F3-dx05-check.md)): `scripts/verify.sh e2e` still runs the devnet steps when Chromium is missing and does not false-pass.

Checks run on `ai-panel/2efaa880-4-1` (macOS arm64):

| Command | Result |
|---|---|
| `scripts/verify.sh` | RESULT: OK (~17 s). fmt, build, snforge **76 passed, 0 failed, 0 ignored**; app lint, typecheck, Vitest **14 files, 136 tests passed**, build PASS |
| `scripts/verify.sh e2e` | RESULT: OK (~47 s). `devnet-smoke.sh`, `deploy-testnet.sh`, `demo-seed.sh` PASS; app devnet integration `3 passed, 1 skipped`; Playwright Chromium `1 passed (17.5s)` |

## Phase 3: quality and grant file (final, on `main`, 2026-11-29)

Branch chain: `main` (`86f29aa`) + `ai-panel/2efaa880-1-2` (contract hardening, F3-SEC) + `ai-panel/2efaa880-1-1` (Playwright E2E) + `ai-panel/2efaa880-1-3` (README, `docs/DEMO_SCRIPT.md`, `scripts/demo.sh`) + `ai-panel/2efaa880-1-4` (`docs/GRANT_DRAFT.md`) → `ai-panel/2efaa880-2-2` (integration) → `ai-panel/2efaa880-3-1` (F3-FINAL: both cross-check reports + their findings) → `main`.

- **Contract security review** (different account than the contract authors): [reviews/F3-contract-security-review.md](../reviews/F3-contract-security-review.md) — 0 High, 0 Medium, 3 Low (F3C-01..03, fixed, no ABI change), 2 Info (F3C-04/05, open client/deployment items).
- **Fix cross-check** ([reviews/F3-fix-crosscheck.md](../reviews/F3-fix-crosscheck.md), different account than the fix author): **MERGE OK**, no important findings, all nine gas measurements reproduced. XC-01 (interface wording for the factory fast-fail) fixed in `docs/CONTRACT_INTERFACE.md`; XC-02 (stronger factory salt-0 test in `contracts/tests/scaffold.cairo`) **closed**, see below; XC-03/04 doc nits fixed.
- **Docs/demo/E2E fact-check** ([reviews/F3-docs-crosscheck.md](../reviews/F3-docs-crosscheck.md)): DX-01..DX-13 applied (DX-05 was already fixed in `1a6313a`). README and grant draft now say which red lines are enforced on-chain, at the app/edge proxy, or by absence of code; invite-code wording is exact (kept out of URLs/Referer, sent in the JSON POST body, server stores only the SHA-256 hash); demo script uses `Confirm order & dates (v4)`; `scripts/demo.sh` also checks `sncast`/`python3`, detects a busy app port with `lsof` (curl exit ≠ 7 fallback) and backs up/restores an existing `app/.env.development.local`; `app/playwright.config.ts` also requires `NEXT_PUBLIC_STARKNET_NETWORK=devnet` and an RPC hostname of `127.0.0.1`; `scripts/verify.sh` exports `OFFCHAIN_SEED_FILE=""` for the browser target.
- **Browser E2E** (`app/e2e/circle.spec.ts`): one Chromium test on a fresh local devnet — organizer creates a 3-person circle, shares the invite (WhatsApp/Telegram/SMS links checked), two members join in separate browser contexts, organizer approves, proposes order and dates, all three confirm, start, two contributions, pot released to the first recipient in the same transaction as the last contribution; balances and vault balance checked on-chain.

Class hashes after Phase 3 (Scarb 2.22.0, `sncast utils class-hash`, reproduced by the fix cross-check): CircleVault `0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f`, CircleFactory `0x03e20c2a8dd2c53ffe25cf550c410dd5bb0adb608f07ddae839d4694c17eb1a4`, MockUSDC `0x0742d7d7e61bb81a2aac436d0e88f5ff71bee51162342e370f37cc3547dcc190` (unchanged). Gas table: [notes/f3-contracts.md](notes/f3-contracts.md).

Checks run on `ai-panel/2efaa880-3-1` (F3-FINAL, macOS arm64):

| Command | Result |
|---|---|
| `scripts/verify.sh` | RESULT: OK (15 s). fmt, build, snforge **76 passed, 0 failed, 0 ignored**; app lint, typecheck, Vitest **14 files, 136 tests passed**, build PASS |
| `scripts/verify.sh e2e` | RESULT: OK (47 s). `devnet-smoke.sh`, `deploy-testnet.sh`, `demo-seed.sh` PASS; app devnet integration `3 passed, 1 skipped`; Playwright Chromium `1 passed (16.8s)` |
| `scripts/verify.sh browser` | RESULT: OK (25 s). `deploy-testnet.sh` PASS, Playwright Chromium `1 passed (21.8s)` |
| `shellcheck scripts/*.sh` | exit 0, no findings |
| Playwright guard (`npx playwright test --list`) | network `sepolia` → rejected; RPC `https://example.com/rpc` → rejected; devnet + `127.0.0.1` → 1 test listed |
| `DEVNET_PORT=5091 DEMO_APP_PORT=3091 scripts/demo.sh` with a dummy `app/.env.development.local` | ready after ~11 s; `GET /` → 200, `GET /create` → 200; second run on busy port 3091 → `ERROR: A service is already listening`; after SIGTERM ports 5091/3091 free, dummy env file restored byte-identical (same SHA-1), no `demo.*`/`devnet-up.*` left in `~/.altinginibe-secrets/`; dummy file then removed |

Main merge and the checks on `main` are recorded in `docs/MORNING.md` ("Dallar").

- Sepolia: still **not deployed** (deployer unfunded; no transaction sent). Mainnet: never.

## Phase 2 finish step: re-verify on `main` and push (2026-11-29)

- All Phase 2 branches `ai-panel/16786e4e-1-1` … `ai-panel/16786e4e-4-1` are ancestors of `main` (`git merge-base --is-ancestor`), so no further merge was needed. `main` (`0d0d1d9`) has no `contracts/` changes since Phase 1 (`git diff b85b80e..main -- contracts` empty).
- **Pushed:** `git push origin main` → `b85b80e..0d0d1d9  main -> main` (normal fast-forward push, no force). `origin/main` = `main` = `0d0d1d9` after `git fetch`.

Checks run on `main` (`0d0d1d9`) before the push:

| Command | Result |
|---|---|
| `scripts/verify.sh` (all) | **RESULT: OK** (16 s). `contracts`: `scarb fmt --check`, `scarb build`, `snforge test` PASS (`74 passed, 0 failed, 0 ignored, 0 filtered out`). `app`: `lint`, `typecheck`, `npm test` (`Test Files 14 passed (14)`, `Tests 136 passed (136)`), `build` PASS. |
| `scripts/verify.sh e2e` | **RESULT: OK** (29 s). `devnet-smoke.sh`, `deploy-testnet.sh`, `demo-seed.sh`, `app devnet integration` PASS (`Tests 3 passed \| 1 skipped (4)`; `httpMetadata.devnet.test.ts` skipped without `APP_BASE_URL`). |
| Live HTTP `test:devnet` (`DEVNET_PORT=5097 scripts/devnet-up.sh --write-app-env`, devnet env sourced into `npm run build`, `GEO_MISSING_POLICY=allow npx next start -p 3097`, `APP_BASE_URL=http://127.0.0.1:3097 npm run test:devnet`) | **PASS**: `Test Files 2 passed (2)`, `Tests 4 passed (4)` (17.54 s). |
| Country-block spot check (same devnet build, `VERCEL=1 npx next start -p 3098`, `x-vercel-ip-country` header) | **PASS**: `IN`, `GH`, `ZA` → `307` to `/blocked`; `TR`, `US` → `200`; no header → `307` (production fails closed); `GET /api/circles` with `IN` → `451`. Without `VERCEL=1` the client header is ignored by design (spoof protection), so all requests pass with `GEO_MISSING_POLICY=allow`. |
| `SNCAST_ACCOUNTS_FILE=~/.altinginibe-secrets/sepolia-accounts.json scripts/deploy-testnet.sh --sepolia` | **0 balance, no tx sent** (`has 0 fri … Unfunded. No transactions submitted.`). |

Devnet node, servers, `app/.env.development.local`, `app/.data` and the devnet run dir under `~/.altinginibe-secrets/` were removed afterwards; `git status` clean.

Still open (owner actions in `docs/MORNING.md`): Sepolia faucet + deploy/seed, real-browser Cartridge passkey test, optional AVNU paymaster key, CI activation (token has scopes `gist, read:org, repo`; `workflow` missing), free persistent metadata store for Vercel, email-login key-custody decision, minor review items F2R-09..15 and X-01..X-03.

## Phase 2 on `main` (2026-11-29)

Task type: split (each worker had a distinct folder/scope), so every Phase 2 branch reached `main` through this integration branch (`ai-panel/16786e4e-4-1`): merge chain `ai-panel/16786e4e-1-1` (F2-A app) + `ai-panel/16786e4e-1-2` (F2-B devnet/demo scripts) → `ai-panel/16786e4e-2-1` (F2-INT) + `ai-panel/16786e4e-2-2` (F2-REV review & fixes) → `ai-panel/16786e4e-3-1` (final integration) + `ai-panel/16786e4e-3-2` (F2-XCHK cross-check) → `ai-panel/16786e4e-4-1` (fast-forwarded onto `main` from `b85b80e`, no conflicts, no rewritten history).

Checks run on `ai-panel/16786e4e-4-1` before fast-forwarding `main` (2026-11-29):

| Command | Result |
|---|---|
| `scripts/verify.sh` (all) | **RESULT: OK** (21 s). `contracts`: `scarb fmt --check` PASS, `scarb build` PASS, `snforge test` PASS (`74 passed, 0 failed, 0 ignored, 0 filtered out`). `app`: `npm run lint` PASS, `npm run typecheck` PASS, `npm test` PASS (`Test Files 14 passed (14)`, `Tests 136 passed (136)`), `npm run build` PASS. |
| `scripts/verify.sh e2e` | **RESULT: OK** (28 s). `e2e: scripts/devnet-smoke.sh` PASS (12/12), `e2e: deploy-testnet.sh` PASS, `e2e: scripts/demo-seed.sh` PASS, `e2e: app devnet integration` PASS (`Test Files 1 passed \| 1 skipped (2)`, `Tests 3 passed \| 1 skipped (4)` — `httpMetadata.devnet.test.ts` skipped without `APP_BASE_URL`). |
| Live HTTP `test:devnet` (`DEVNET_PORT=5097 scripts/devnet-up.sh --write-app-env`, devnet `npm --prefix app run build`, `GEO_MISSING_POLICY=allow npx next start -p 3097`, `APP_BASE_URL=http://127.0.0.1:3097 npm --prefix app run test:devnet`) | **PASS**: `Test Files 2 passed (2)`, `Tests 4 passed (4)` (17.38 s) — both `circleFlow.devnet.test.ts` (3/3) and `httpMetadata.devnet.test.ts` (1/1) passed. Server, devnet, `app/.env.development.local` and `app/.data` cleaned up afterwards. |
| `SNCAST_ACCOUNTS_FILE=~/.altinginibe-secrets/sepolia-accounts.json scripts/deploy-testnet.sh --sepolia` | **0 balance, no tx sent** (`Sepolia deployer 0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30 has 0 fri (10^18 fri per test STRK). Unfunded. No transactions submitted.`). |
| Secret scan (`b85b80e..HEAD`) | **CLEAN**: only `app/.env.example` (no secrets), no account JSON, keystore, `.pem`/`.key` or private-key material; 0 occurrences of the Sepolia deployer private key. |

## Phase 2: app wired to contracts + devnet demo seed + independent review fixes (now merged to `main`)

Integrated from `main` (`b85b80e`):
- `ai-panel/16786e4e-2-1` (fast-forward): `ai-panel/16786e4e-1-1` (F2-A: `StarknetCircleService`, devnet local test wallet, Starkzap `4.0.1` + Cartridge `0.13.16` passkey wallet, chain-backed paymaster allowlist, SNIP-12 off-chain metadata API `/api/circles/**`, country gate route coverage, `app/scripts/test-devnet.mjs`), `ai-panel/16786e4e-1-2` (F2-B: `scripts/devnet-up.sh`, `scripts/demo-seed.sh` with MockUSDC + 3 demo circles, `scripts/verify.sh e2e` wiring, `docs/DEPLOY.md`), and `docs/CONTRACT_INTERFACE.md` predicate 6 clarification (optimistic `[contribute (+ settle_round) + release_payout]` bundling with mandatory retry without `release_payout` on revert; no contract change).
- `ai-panel/16786e4e-2-2` (F2-REV, clean merge `7ef0753`, 0 conflicts): independent review of the Phase 2 app by a different account ([docs/reviews/F2-app-review.md](../reviews/F2-app-review.md)) plus fixes and tests (`app/src/lib/__tests__/f2ReviewFixes.test.ts`, 26 tests) for all 4 important findings (F2R-01 chain-id guard `withChainGuard`, F2R-02 atomic metadata store `MetadataStore.update`, F2R-03 payment fallback checking `has_paid` first, F2R-04 viewer local timezone rendering) and 4 minor findings (F2R-05 replay guard, F2R-06 organizer-signed `add_code` for second-device invites, F2R-07 post-join claim re-verification, F2R-08 CSPRNG-only invite codes). F2R-16 is resolved by the F2-INT predicate 6 clarification.
- `ai-panel/16786e4e-3-2` (F2-XCHK, clean merge `d2adf23`, 0 conflicts): independent cross-check of the F2-REV review fixes by a different account than the F2-REV author — **no important findings**, app code unchanged ([docs/reviews/F2-fix-crosscheck.md](../reviews/F2-fix-crosscheck.md)).
- Open minor findings from [docs/reviews/F2-app-review.md](../reviews/F2-app-review.md) and [docs/reviews/F2-fix-crosscheck.md](../reviews/F2-fix-crosscheck.md): **F2R-09..15** (F2R-09 paymaster rate-limit header off Vercel, F2R-10 malformed `%` in `[vault]` route, F2R-11 unknown-vault timing before code hash, F2R-12 single-process JSON file store / Vercel persistence, F2R-13 `payoutReleased` heuristic when C-01 nets full pot, F2R-14 unverified name claim for undeployed address, F2R-15 unreachable devnet module emitted when `NEXT_PUBLIC_STARKNET_NETWORK` is unset) and **X-01..X-03** (X-01 same-second re-claim 409 in `requestJoin`, X-02 cross-device clock skew on `organizerIssuedAt`, X-03 `alreadyPaidResult` generic toast flags). None is a red-line or custody issue.
- Details: [docs/reviews/F2-app-review.md](../reviews/F2-app-review.md), [docs/reviews/F2-fix-crosscheck.md](../reviews/F2-fix-crosscheck.md), [docs/archive/notes/f2-integration.md](notes/f2-integration.md), [docs/archive/notes/f2-app.md](notes/f2-app.md), [docs/archive/notes/f2-scripts.md](notes/f2-scripts.md).

Checks run on `ai-panel/16786e4e-3-1` (2026-11-29):

| Command | Result |
|---|---|
| `scripts/verify.sh` (all) | **RESULT: OK** (14 s). `contracts`: `scarb fmt --check` PASS, `scarb build` PASS, `snforge test` PASS (`74 passed, 0 failed, 0 ignored, 0 filtered out`). `app`: `npm run lint` PASS, `npm run typecheck` PASS, `npm test` PASS (`Test Files 14 passed (14)`, `Tests 136 passed (136)`), `npm run build` PASS. |
| `scripts/verify.sh e2e` | **RESULT: OK** (29 s). `e2e: scripts/devnet-smoke.sh` PASS (12/12), `e2e: deploy-testnet.sh` PASS, `e2e: scripts/demo-seed.sh` PASS, `e2e: app devnet integration` PASS (`Test Files 1 passed \| 1 skipped (2)`, `Tests 3 passed \| 1 skipped (4)` — `httpMetadata.devnet.test.ts` skipped without `APP_BASE_URL`). |
| Live HTTP `test:devnet` (`scripts/devnet-up.sh --write-app-env`, devnet `next build`, `GEO_MISSING_POLICY=allow next start -p 3097`, `APP_BASE_URL=http://127.0.0.1:3097 npm --prefix app run test:devnet`) | **PASS**: `Test Files 2 passed (2)`, `Tests 4 passed (4)` (17.41 s) — both `httpMetadata.devnet.test.ts` (1/1) and `circleFlow.devnet.test.ts` (3/3) passed; without `GEO_MISSING_POLICY=allow`, production mode failed closed as designed (`Service unavailable in your region.`). Devnet, server, `app/.env.development.local` and `app/.data` cleaned up afterwards. |
| `scripts/deploy-testnet.sh --sepolia` | **0 balance, no tx sent** (`Sepolia deployer 0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30 has 0 fri (10^18 fri per test STRK). Unfunded. No transactions submitted.`). |

Still open: Sepolia funding (faucet CAPTCHA) + Sepolia deploy/seed, real-browser Cartridge passkey test on Sepolia, optional AVNU paymaster key, email login key-custody decision, free persistent metadata store for Vercel, open minor review items F2R-09..15 and X-01..X-03, Playwright browser E2E (Phase 3), CI activation (`workflow` scope).

## Phase 1 on `main` (2026-11-29)

Task type: race (round 1 branches `ai-panel/5dc90be5-1-1..1-5` had the same task), so only the best branch goes to `main`: `ai-panel/5dc90be5-3-1` (`8900fef`). It already contains the winner `1-2` (`ceea92d`), the ported tests `2-1` (`0e90759`) and the review `2-2` (`dd5dc98`) (checked with `git merge-base --is-ancestor`). The losing race branches `1-1`, `1-3`, `1-4`, `1-5` are not merged on purpose; their good tests came in through `2-1`. `main` was fast-forwarded from `10a18e8` to `8900fef` (no conflicts, no rewritten history).

Checks run on `main` after the merge:

| Command | Result |
|---|---|
| `scripts/verify.sh all` | RESULT: OK (15 s). `scarb fmt --check`, `scarb build`, `snforge test` (74 passed, 0 failed, 0 ignored) PASS; `npm run lint`, `npm run typecheck`, `npm test -- --run` (10 files, 64 tests passed), `npm run build` PASS |
| `scripts/verify.sh e2e` (local starknet-devnet) | RESULT: OK, devnet smoke 12/12 steps PASS (full lifecycle, non-payment, C-01 netting, completion, no fee, empty vault) |
| Sepolia deployer STRK balance (read-only `balanceOf` via public RPC) | `0` → **not deployed to Sepolia** |
| Secret scan of `10a18e8..8900fef` | no `.env`, key or account file; only the public deployer address, class hashes and the devnet smoke script reading devnet's public predeployed accounts at runtime |

Still open: Sepolia funding (faucet CAPTCHA), app follow-ups F1-03 (`phase() == Forming` before `is_pending`) and `NOT_IMPLEMENTED` removal in `app/src/lib/contract/names.ts`, CI activation (`workflow` scope).

## Phase 1: vault contract (branch `ai-panel/5dc90be5-3-1`, now merged to `main`)

Phase 0 outputs were checked on `main` first (factory, vault skeleton, spec, 12 tests, devnet smoke, deploy script, Sepolia deployer account): all present.

| Item | State |
|---|---|
| Spec first | `docs/CONTRACT_INTERFACE.md` updated before code: C-01 netting rule, C-03 views `order_hash()` / `proposed_schedule()`, C-04 "Issuer controls", C-06 swap-and-pop roster, C-07 `RequestWithdrawn`, check order. ABI otherwise unchanged. |
| Vault | Winner `ai-panel/5dc90be5-1-2`: all 13 lifecycle writes implemented in `contracts/src/circle_vault.cairo`; no owner, admin, upgrade, pause, sweep or rescue. Factory unchanged. `NOT_IMPLEMENTED` removed. |
| Tests | 74 snforge tests, 0 ignored: `forming` 12, `schedule` 7, `rounds` 19, `exits` 8, `tokens` 9, `gas` 7 (includes F1-01 cascade tests), `scaffold` 12. Ported tests from `ai-panel/5dc90be5-2-1` + test-only `contracts/src/mocks/test_token.cairo` (pause, blocklist, false return, wrong deltas, reentry from transfer and from `balance_of`). `common::assert_conserved` checks vault balance == Σ(settled ? payout_owed : total) (+ explicit untracked surplus). |
| Devnet E2E | `scripts/devnet-smoke.sh` runs the full lifecycle with 3 funded devnet accounts: 12/12 steps PASS. |
| Sepolia | Deployer `circle-f0` `0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30` exists; STRK balance 0 (read-only check 2026-11-29); `deploy-testnet.sh --sepolia` exits with "Unfunded. No transactions submitted." **Not deployed.** |
| Independent review (vault) | **MERGE OK** — 0 High, 0 Medium, 1 Low (F1-01 cascade gas, tests now added), 3 Info (F1-02..F1-04 accepted as Info, no MVP code change). Report: [docs/reviews/F1-vault-review.md](../reviews/F1-vault-review.md) (`ai-panel/5dc90be5-2-2`). |
| Independent review (2-1 tests) | **MERGE OK** — 0 High, 0 Medium, 0 Low, 1 Info (F1T-01). Report: [docs/reviews/F1-tests-review.md](../reviews/F1-tests-review.md). |

Required scenarios → tests:

| Scenario | Tests |
|---|---|
| Late payment | `rounds::contribution_window_boundaries_and_late_flag`, `rounds::late_payment_on_deadline_plus_one_is_accepted` |
| Non-payment | `rounds::non_payment_then_arrears_go_directly_to_the_recipient`, `rounds::settle_rules_empty_partial_and_out_of_order`, `exits::two_overlapping_exits_keep_never_paid_debts` |
| Recipient stops paying after payout | `rounds::recipient_stops_paying_after_payout` |
| Defaulter collects before paying (C-01) | `rounds::c01_defaulter_pot_is_reduced_by_their_unpaid_rounds`, `rounds::c01_netting_is_capped_by_the_pot`, `rounds::release_can_repeat_after_netting_grows_an_earlier_round` |
| Exit | `exits::*` (8), `forming::every_roster_change_bumps_version_and_clears_order` |
| Double payment | `rounds::double_payment_and_ineligible_payers`, `tokens::*` (arrears `ALREADY_PAID`) |
| Wrong amount | `rounds::wrong_amount_is_impossible_and_shortfalls_revert_atomically`, `rounds::insufficient_balance_reverts_without_state_change`, `tokens::wrong_deltas_raise_bad_amount_on_every_path`, `tokens::false_return_raises_token_failed_on_every_path` |
| Out-of-order withdrawal / settlement | `rounds::release_goes_to_the_fixed_recipient_and_cannot_repeat`, `rounds::next_round_paid_during_grace_waits_for_the_head`, `rounds::settle_rules_empty_partial_and_out_of_order` |
| Reentrancy | `tokens::reentry_from_transfer_from_during_contribute_is_blocked` (5 entrypoints), `tokens::reentry_from_transfer_during_release_is_blocked`, `tokens::reentry_during_arrears_is_blocked`, `tokens::reentry_from_balance_of_snapshot_is_blocked_on_every_path` |
| Rounding | `rounds::rounding_one_base_unit`, `rounds::rounding_max_u128_contribution`, `gas::rounding_max_u128_times_29_payers` |
| Final-round close | `rounds::three_member_happy_path_completes_once`, `rounds::final_round_close_and_post_completion_calls`, `exits::two_overlapping_exits_keep_never_paid_debts` (completion by skip) |
| Untracked direct transfer | `rounds::delayed_settlement_across_openings_and_unsolicited_direct_transfer` |
| Pause / blocklist (C-04) | `tokens::pause_only_delays_and_settlement_needs_no_token`, `tokens::blocked_recipient_keeps_credit_and_others_progress`, `tokens::blocked_vault_freezes_everything` |

Tests added from the losing Phase 1 branches (branch `ai-panel/5dc90be5-2-1`, 68 → 72):

| Test | Source branch |
|---|---|
| `common::assert_conserved` general invariant Σ(settled ? payout_owed : total), now also called after money moves in `tokens`, `rounds`, `exits` | `ai-panel/5dc90be5-1-3` |
| `rounds::delayed_settlement_across_openings_and_unsolicited_direct_transfer` (+ `assert_conserved_with_surplus`, `transfer_direct`) | `ai-panel/5dc90be5-1-4` |
| `tokens::reentry_from_balance_of_snapshot_is_blocked_on_every_path` (contribute, release_payout, pay_arrears) | `ai-panel/5dc90be5-1-4` (`MODE_REENTER_IN_BALANCE_OF`) |
| `exits::active_exit_drains_forfeited_head_without_closing_unopened_payable_round` | `ai-panel/5dc90be5-1-5` |
| `exits::exit_keeps_debts_for_already_open_rounds` | `ai-panel/5dc90be5-1-3` |
| Extra assertions only (near-duplicates): `empty_round_settles_at_zero` → `rounds::settle_rules_empty_partial_and_out_of_order`; `full_three_member_circle_pays_everyone_exactly` → `rounds::final_round_close_and_post_completion_calls` | `ai-panel/5dc90be5-1-3` |

No added test exposed a vault bug (0 ignored). 1-5's release-time netting tests were not ported (different design).

Gas at 30 members (C-08), measured per call with `get_available_gas` in `tests/gas.cairo`; each must stay below 500,000,000 (half of the smallest `execute_max_sierra_gas`, 1,000,000,000, in the versioned constants shipped with snforge 0.65 / devnet 0.12):

| Call | Sierra gas |
|---|---|
| `set_payout_order` (30, replacing a previous proposal) | 16,770,062 |
| `start` (30) | 4,951,320 |
| `leave` recomputing 28 future rounds | 4,650,060 |
| `contribute` closing a 29-payer round | 3,366,380 |
| `contribute` + 28 skipped rounds + Completed | 10,382,690 |
| `contribute` + 29 netted debts + Completed | 20,974,430 |
| `release_payout` of 29 × max u128 | 1,843,050 |
| `settle_round(1)` + drain 29 full rounds + 29 nettings + Completed (F1-01) | 105,258,530 |
| `settle_round(15)` + drain 15 full rounds + 225 nettings + Completed (F1-01) | 166,658,920 |

Class hashes (Scarb 2.22.0, dev profile; updated after the Phase 3 contract hardening): CircleFactory `0x03e20c2a8dd2c53ffe25cf550c410dd5bb0adb608f07ddae839d4694c17eb1a4`, CircleVault `0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f`, MockUSDC `0x0742d7d7e61bb81a2aac436d0e88f5ff71bee51162342e370f37cc3547dcc190`. Development only; not published for release.

| Command (2026-11-29, this branch) | Result |
|---|---|
| `scripts/verify.sh all` | RESULT: OK (branch `ai-panel/5dc90be5-3-1`). fmt, build, snforge (74 passed, 0 failed, 0 ignored); app lint, typecheck, tests (10 files, 64 passed), build PASS |
| `scripts/verify.sh e2e` | RESULT: OK, devnet smoke 12/12 PASS (re-run on `ai-panel/5dc90be5-3-1`) |
| `DEVNET_PORT=5061 scripts/deploy-testnet.sh` (local devnet, seed 42) | exit 0; factory and `is_circle(vault) == true` verified (throwaway node) |
| `scripts/deploy-testnet.sh --sepolia` | exit 0, balance 0, no transactions |
| `shellcheck scripts/*.sh` | no findings |

Follow-ups outside `contracts/`: `app/src/lib/contract/names.ts` now has `order_hash`, `proposed_schedule`, `RequestWithdrawn` (done on `ai-panel/5dc90be5-2-1`); it should still drop `NOT_IMPLEMENTED`; the app must check `phase() == Forming` before showing `is_pending` (F1-03), and show the expected pot after exits (C-12) and the net pot after C-01 netting.


## Phase 0 on `main` (2026-11-29)

Task type: split (each worker had a different task), so every finished branch goes to `main`. `ai-panel/eae63fec-5-1` already contains every other `ai-panel/*` branch (checked with `git merge-base --is-ancestor`; round-1 `eae63fec-1-*` refs point at the initial commit, their work came in through `f0-b/c/d/e-*`). The one exception, `ai-panel/f0-a-tooling` (`1bd4d1d`), is superseded on purpose: its files are in `main`, but the CI workflow lives at `scripts/ci/github-ci.yml` because the token has no `workflow` scope, and `docs/notes/tooling.md` (exists only on that branch, never on `main`; read it with `git show 1bd4d1d:docs/notes/tooling.md`) was folded into `AGENTS.md` and `docs/DECISIONS.md`. `main` was fast-forwarded from `89254e3` to `ai-panel/eae63fec-5-1` (no conflicts, no rewritten history).

Checks run on `main` after the merge:

| Command | Result |
|---|---|
| `npm ci` (in `app/`) | exit 0 |
| `scripts/verify.sh all` | RESULT: OK (14 s). `scarb fmt --check`, `scarb build`, `snforge test` (12 passed, 0 failed) PASS; `npm run lint`, `npm run typecheck`, `npm test -- --run` (10 files, 64 tests passed), `npm run build` PASS |
| `scripts/verify.sh e2e` (local starknet-devnet 0.12.0) | RESULT: OK, 8/8 smoke steps PASS |
| Sepolia deployer STRK balance (read-only `balanceOf` call) | `0` → **not deployed to Sepolia** |
| Secret scan | only `app/.env.example` (empty values) is env-like; neither private key in `~/.altinginibe-secrets/` appears in any commit |

Phase 1 starts from this `main`. Still open: contract finding C-01 (high), Phase 1 MUSTs C-03, C-04, C-11, app findings A-08, A-09, the vault lifecycle (contribute, payout, exit), CI activation, Sepolia funding.

## Phase 0 final — branch `ai-panel/eae63fec-5-1` (now merged to `main`)

Merged in this order, each without a conflict: `ai-panel/eae63fec-4-1` (fast-forward; rounds 1-3 integration), `-4-2` (app fixes A-01..A-07, local only), `-4-3` (contract review r3), `-4-4` (deploy script + DEPLOY.md), `-4-5` (R4 fact checks). `git ls-files` tracks no secrets: the only env-like file is `app/.env.example` (empty values); no account JSON, keystore, `.pem`/`.key` or `contracts/target` file.

| Item | Status | Files |
|---|---|---|
| A. Agent rules, tooling, CI | Done. CI staged, not active (token lacks `workflow` scope) — **resolved 2026-11-29: CI enabled, first run green.** | `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.gitignore`, `scripts/setup.sh`, `scripts/verify.sh`, `scripts/devnet-smoke.sh`, `scripts/deploy-testnet.sh`, `scripts/ci/github-ci.yml` |
| B. Plan and docs | Done | `docs/PLAN.md`, `docs/DECISIONS.md`, `docs/STATUS.md`, `docs/MORNING.md`, `docs/DEPLOY.md` |
| C. Toolchain + contracts skeleton + interface | Done for Phase 0: factory, vault constructor, views, events ABI, MockUSDC; lifecycle writes revert `NOT_IMPLEMENTED` until Phase 1. Independent review r3 done. | `contracts/`, `docs/CONTRACT_INTERFACE.md`, `docs/reviews/F0-contract-review-r3.md` |
| D. App PWA skeleton (mock data, create, invite, home) | Done, app findings A-01..A-07 fixed | `app/`, `docs/reviews/F0-app-review.md` |
| E. Ramps + legal questions | Done (UNVERIFIED items marked) | `docs/RAMPS.md`, `docs/LEGAL_QUESTIONS.md`, `docs/research/` |

### Test results (2026-11-29, this branch)

| Command | Result |
|---|---|
| `npm ci` (in `app/`, fresh worktree) | exit 0 |
| `scripts/verify.sh` (all) | RESULT: OK. `scarb fmt --check` PASS, `scarb build` PASS, `snforge test` PASS: 12 passed, 0 failed, 0 ignored, 0 filtered out. `npm run lint` PASS, `npm run typecheck` PASS, `npm test -- --run` PASS: 10 files, 64 tests passed. `npm run build` PASS. |
| `scripts/devnet-smoke.sh` | exit 0, 8/8 steps PASS |
| `DEVNET_PORT=49795 ./scripts/deploy-testnet.sh` (local devnet, seed 42, chain id TESTNET) | exit 0; declared MockUSDC, CircleVault, CircleFactory; deployed token and factory; created a 3-member circle; verified `factory.token()` and `factory.is_circle(vault) == true` |
| `./scripts/deploy-testnet.sh --sepolia` (balance check only) | exit 0; "has 0 fri ... Unfunded. No transactions submitted." |
| `shellcheck scripts/*.sh` (0.11.0) | no findings |

Devnet deployment (throwaway node, gone after the run; manifest in gitignored `contracts/target/deployments/devnet.json`): factory `0x005dba2ee78a8d7f75e0471b6c9115e4a68407cf8e8754254994f877914dcdda`, MockUSDC `0x05881434c51fd03cccd4e3c8f9fa2e240ddd0133dd310e9f393032e692213ece`, circle vault `0x724d4853d643f108f6bf33e85e5648f4af87a282b7eee8d8544cc6107ab405e`.

**Sepolia:** deployer `circle-f0` `0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30`, balance 0, **not deployed**. The faucet needs a Cloudflare Turnstile CAPTCHA (see MORNING.md).

### App spot-checks (2026-11-29)

| Check | Result |
|---|---|
| A-02: mainnet `USDC.e` `0x053c9125…ecf368a8` (RAMPS.md) in `app/` | Only in `app/src/lib/contract/network.ts` as `FORBIDDEN_MAINNET_USDC_ADDRESS` (deny-list; configuring it throws). Mock token fallback is `0x…dead`. PASS |
| A-01: mock-wallet mode labelled | `AppShell.tsx` shows a "Simulated" badge and the banner "Simulated mode — no real on-chain transactions." when `isMockMode`; pay button and confirmation say "Simulated"; production refuses mock without `ALLOW_MOCK_IN_PRODUCTION=1`. PASS |
| `app/src/proxy.ts` vs R4_CHECKS section 3 | Exports `proxy()`, keeps `config.matcher`, no `runtime` config, `middleware.ts` removed; Next 16.4.6. PASS. (R4 also suggests `geolocation()` from `@vercel/functions`; the app reads `x-vercel-ip-country` only when `VERCEL=1`, which R4 section 2 confirms Vercel overwrites. Not a red line.) |
| Red-line words in `app/messages`, `app/src` | No yield, interest, bidding/auction, lottery, public listing/search or %-of-pot fee. Hits read in context: `feeHint` "never a percentage of the pot"; `useSearchParams`/`URLSearchParams` (URL parsing); `crypto.getRandomValues` (invite token, not payout order). PASS, no fix needed |

### Open contract findings (review r3, [F0-contract-review-r3.md](../reviews/F0-contract-review-r3.md))

| ID | Severity | Summary | State |
|---|---|---|---|
| C-01 | high | A member who never paid can still collect a full pot | **closed in Phase 1** (netting at settlement, reviewed MERGE OK) |
| C-02 | medium | DECISIONS.md contradicts the spec | **closed** (superseding lines added 2026-11-29) |
| C-03 | medium | Proposed order and deadlines not readable on-chain before start | **applied in Phase 1** |
| C-04 | medium | USDC pause / blacklist behaviour incomplete | **applied in Phase 1** |
| C-05 | low | Invite-only enforced only off-chain; `request_join` spam | open |
| C-06 | low | No roster index; `members()` counter after start | **applied in Phase 1** |
| C-07 | low | Event gaps for rebuilding state | partly applied (`RequestWithdrawn`) |
| C-08 | low | Gas and steps at 30 members unmeasured | **applied in Phase 1** (measured, see top) |
| C-09 | low | Join/leave/reset griefing loops in Forming | open |
| C-10 | low | Start window can expire while members confirm | open |
| C-11 | medium | No placeholder tests for lifecycle scenarios | **applied in Phase 1** (real tests) |
| C-12 | info | Exits shrink later pots (UI must disclose) | open |
| C-13 | info | Factory events let anyone list circles | open |
| C-14 | info | Devnet smoke not in default verify; CI not active | open (`verify.sh e2e` exists; CI waits on owner) |

### App findings ([F0-app-review.md](../reviews/F0-app-review.md))

| ID | State | Tests (`app/src/lib/__tests__/`) |
|---|---|---|
| A-01 mock wallet silently in production | closed | `paymaster.test.ts` |
| A-02 mainnet `USDC.e` as mock token | closed | `paymaster.test.ts` |
| A-03 paymaster proxy allowlist | closed | `paymaster.test.ts` |
| A-04 join flow vs request/approve | closed | `mockService.test.ts` |
| A-05 invite secret / privacy before approval | closed | `mockService.test.ts`, `securityBoundaries.test.ts` |
| A-06 country gate fail-open / spoofable | closed | `countryBlock.test.ts` |
| A-07 monthly payout label | closed | `dates.test.ts` |
| A-08 organizer row bound to index; A-09 security headers; lower | open, app backlog | — |

`contractInterfaceDrift.test.ts` also checks that app call names match CONTRACT_INTERFACE.md.

### R4_CHECKS summary ([research/R4_CHECKS.md](research/R4_CHECKS.md))

1. `0x053c9125…ecf368a8` is mainnet bridged `USDC.e`; production must use Circle native USDC, never `USDC.e`. Vercel overwrites `x-vercel-ip-country`, so the header is trustworthy only on Vercel.
2. Next.js 16 renames `middleware` to `proxy` (Node.js runtime only, no edge config); the app follows this.
3. Brand screen (informal, not legal advice): Turnwise is cleanest, Rondo and Kinloop medium, Orbita high and Sava very high conflict; no official trademark search was done. The Sepolia faucet needs a Turnstile CAPTCHA.

### Other open items

| Item | State |
|---|---|
| Email login vs non-custodial signer | open decision: passkey first; email pending counsel |
| Phase 1 lifecycle implementation + independent review | implemented on `ai-panel/5dc90be5-1-2`, integrated on `ai-panel/5dc90be5-3-1`; vault & test reviews MERGE OK |
| CI on GitHub, Vercel, paymaster keys, Sepolia funding | owner actions in MORNING.md |

## History

### Round-4 integration (`ai-panel/eae63fec-4-1`), kept for history

Round 4 integration (F0-INT3) merged all round-3 branches in this order. No merge produced a conflict.

| Branch | Content | Merge | Notes |
|---|---|---|---|
| `ai-panel/eae63fec-3-1` | Round-2 integration + opt-in `verify.sh e2e` | fast-forward | base of this branch |
| `ai-panel/eae63fec-3-2` | Contract decisions D1–D12 applied to the spec, CONTRACT_INTERFACE.md, vault skeleton + tests, devnet smoke update, review response | merge commit, clean | independent contract review: **in progress** |
| `ai-panel/eae63fec-3-3` | App security / red-line review (`docs/reviews/F0-app-review.md`) | merge commit, clean | findings A-01..A-07 being fixed in round 4 |
| `ai-panel/eae63fec-3-5` | App aligned with the new decisions (tip `a27c5ad`, local branch only; not on origin) | merge commit, clean | app/ is owned by the round-4 app worker; not edited here |
| `ai-panel/eae63fec-3-4` | Research: AUTH_PAYMASTER, STARKNET_FACTS, notes, LEGAL_QUESTIONS update | merge commit, clean | based on round-2 docs, so no add/add conflict; RAMPS.md unchanged by 3-4 |

| Workstream | State |
|---|---|
| A. Tooling / CI | Done. CI staged at `scripts/ci/github-ci.yml` (token lacks `workflow` scope); not run on GitHub yet — **resolved 2026-11-29: `.github/workflows/ci.yml` live, first run green.** |
| B. Docs | Done. DECISIONS.md has D1–D12, round-3 refinements and research decisions (signer, paymaster, USDC controls, network limits). |
| C. Contracts | Skeleton done: factory, vault constructor, views, events ABI and mock USDC run; all lifecycle writes revert by design until Phase 1. 12 snforge tests pass. |
| D. App | Mock PWA aligned with D1–D12 (Forming confirmation panel, explicit schedule, call builder). 36 Vitest tests (8 files), lint, typecheck and build pass. Mock wallet and data only. |
| E. Ramps / legal | Done. RAMPS.md (sourced, UNVERIFIED marked) + issuer-control note; LEGAL_QUESTIONS.md with round-3 questions (account custody, exit forfeiture, keeper, gas sponsorship). |
| Devnet smoke | `verify.sh e2e`: 8/8 steps pass on a throwaway starknet-devnet. |

Phase 0 exit criteria: `scripts/verify.sh` passes locally (met) and in CI on main (pending: CI not enabled, see MORNING.md) — **resolved 2026-11-29: met, first hosted run green.**

Toolchain (user-local, `~/.local/bin`): Scarb/Cairo 2.22.0, snforge/sncast 0.65.0, universal-sierra-compiler 2.11.0, starknet-devnet 0.12.0, Node v26.13.1, shellcheck 0.11.0.

### Open findings

| Item | Source | State |
|---|---|---|
| Independent review of the 3-2 contract/spec changes | AGENTS.md security rule | **in progress** (different account than the author) |
| A-01 mock wallet can run silently in production | [F0-app-review.md](../reviews/F0-app-review.md) | being fixed in round 4 (app only) |
| A-02 `MOCK_USDC_ADDRESS` = mainnet bridged `USDC.e` (`0x053c9125…ecf368a8`, confirmed in RAMPS.md) | F0-app-review.md | being fixed in round 4 (app only) |
| A-03 paymaster proxy needs a strict allowlist before forwarding | F0-app-review.md | being fixed in round 4 (app only); blocker for the forwarding phase |
| A-04 join flow vs request/approve | F0-app-review.md | being fixed in round 4 (app only) |
| A-05 invite secret / privacy before approval | F0-app-review.md | being fixed in round 4 (app only) |
| A-06 country gate fail-open / spoofable off Vercel | F0-app-review.md | being fixed in round 4 (app only) |
| A-07 monthly payout label (duplicate month names) | F0-app-review.md | being fixed in round 4 (app only) |
| A-08, A-09 and lower | F0-app-review.md | open, app backlog |
| Email login vs non-custodial signer | DECISIONS.md signer line | open: passkey first; email option pending counsel |
| Circle USDC blocklist/pause and `SafeDispatcher` hardening | research/STARKNET_FACTS.md | open, Phase 1 contract author + reviewer |

### Later phases

| Phase | Status |
|---|---|
| 1. Contracts + independent review | spec revised per D1–D12 (3-2); independent review of 3-2 in progress; lifecycle not implemented |
| 2. App + Starkzap | not started |
| 3. Devnet e2e | Phase 0 smoke test only (`verify.sh e2e`) |
| 4. Sepolia + PWA polish | not started |
| 5. Grant application | not started |

### Accounts and deployments

Sepolia deployer account `circle-f0`: `0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30`.
Created locally with sncast; **unfunded** (faucet needs GitHub sign-in), **no deployments**. Key file only under `~/.altinginibe-secrets/`.

| Network | Contract | Address |
|---|---|---|
| starknet-devnet | — | (local, changes per run) |
| Sepolia | CircleFactory | _pending (account unfunded)_ |
| Sepolia | Mock USDC | _pending (account unfunded)_ |
| Mainnet | — | never (forbidden) |

### Contract review round 2: findings (applied to the spec in round 3, branch 3-2)

Review: [docs/reviews/F0-contracts-review.md](../reviews/F0-contracts-review.md) — blocker 1, high 3, medium 7, low 9, info 4. Manager decisions D1–D12 in [DECISIONS.md](../DECISIONS.md) map them onto the interface. 3-2 applied them to CONTRACT_INTERFACE.md, the views/events ABI and the tests ([F0-review-response.md](../reviews/F0-review-response.md)); lifecycle logic comes in Phase 1. "being applied in round 3" below now means: in the spec, awaiting independent review and Phase 1 code.

| Finding | Severity | Decision | State |
|---|---|---|---|
| F-01 pot push can deadlock the circle | blocker | D1 `payout_owed` + `release_payout` | being applied in round 3 |
| F-02 round overlap / single accumulator | high | D2 independent rounds | being applied in round 3 |
| F-03 members never confirm the order | high | D3 `confirm_order(order_version)` | being applied in round 3 |
| F-04 app-layer signing trust boundary | high | D11 | open until signer research (Phase 2) |
| F-05 unbounded member count / full-list event | medium | D5 `MAX_MEMBERS = 30`, D9 `order_hash` | being applied in round 3 |
| F-06 arbitrary token | medium | D6 token per factory | being applied in round 3 |
| F-07 vault provenance | medium | D6 `is_circle`, `factory()` | being applied in round 3 |
| F-08 30-day "monthly" drift | medium | D4 explicit deadlines | being applied in round 3 (app dates too) |
| F-09 payer count after exits | medium | D8 | being applied in round 3 |
| F-10 no remove/reject before start | medium | D5, D7 | being applied in round 3 |
| F-11 missing views, unindexed events | medium | D9 + views | being applied in round 3 |
| F-12 nobody owns settle duty | low | D12 keeper | Phase 3+ |
| F-13 boundary predicates | low | D2 | being applied in round 3 |
| F-14, F-18, F-19 types, overflow, token selectors | low | D10 | being applied in round 3 |
| F-15 anyone can `request_join` | low | D7 (signed invites later) | MVP: request + approve/reject |
| F-16, F-17 recipient pays self / balance deltas | low | D8 recipient exempt; D1 separates calls | being applied in round 3 |
| F-20 missing scaffold tests | low | test list in review | being applied in round 3 |
| F-21–F-23 salt, ownership, direct transfers | info | doc notes | being applied in round 3 |
| F-24 exit forfeiture | info | D8; question for counsel | LEGAL_QUESTIONS (owner sends) |

### Test results

| Date | Command (branch `ai-panel/eae63fec-4-1`) | Result |
|---|---|---|
| 2026-11-29 | `bash scripts/setup.sh` (fresh `npm ci`) | exit 0 (4 s) |
| 2026-11-29 | `bash scripts/verify.sh all` (run 1, 13 s) | RESULT: OK — snforge 12 passed; Vitest 8 files / 36 tests passed |
| 2026-11-29 | `bash scripts/verify.sh all` (run 2, 6 s) | RESULT: OK (identical) |
| 2026-11-29 | `bash scripts/verify.sh e2e` (2 s) | RESULT: OK, devnet smoke 8/8 PASS |
| 2026-11-29 | `shellcheck scripts/*.sh` (0.11.0) | no findings |
| 2026-11-29 | secret scan, tree + full history (all branches) | clean (see below) |

Earlier runs (round-3 integration `ai-panel/eae63fec-3-1`): setup exit 0; verify all OK twice (snforge 3, Vitest 26); e2e 8/8; shellcheck clean.

Verify summary 2026-11-29 (both runs identical apart from duration):

```
PASS  contracts: scarb fmt --check
PASS  contracts: scarb build
PASS  contracts: snforge test
PASS  app: npm run lint
PASS  app: npm run typecheck
PASS  app: npm test -- --run
PASS  app: npm run build
RESULT: OK
```

snforge: 12 passed, 0 failed. Vitest: 8 files, 36 tests passed.

### Secret scan (2026-11-29, branch `ai-panel/eae63fec-4-1`)

- `git ls-files` and every file name in `git log --all`: only `app/.env.example`; no `.env`, account, keystore, `.pem` or `.key` file was ever committed.
- `git log -p --all` for private-key PEM headers, `private_key = 0x…`, mnemonics and literal API keys: no key material (only code reading env vars and docs text).
- The private keys in `~/.altinginibe-secrets/sepolia-accounts.json` and `devnet-accounts.json` were compared, without printing, against the full history and the tree: 0 occurrences.
- `~/.altinginibe-secrets` is 700; both json files are 600.

### Secret scan (2026-11-29, branch `ai-panel/eae63fec-3-1`)

- `git ls-files`: no `.env*` (only `app/.env.example` with empty values), account, keystore, `.pem` or `.key` files; `app/.env.local` is ignored.
- `git log -p --all` for private_key / privateKey / PRIVATE KEY / mnemonic / secret_key: only the devnet smoke script's jq filter for a temporary devnet account and documentation text; no key material.
- Long hex values in the tree are public addresses (USDC/CCTP in RAMPS.md, deployer public address) or mock addresses in `app/src/lib/`.
- The Sepolia deployer private key was compared against the full history of all branches without printing it: 0 occurrences.
- `~/.altinginibe-secrets` is 700; `sepolia-accounts.json` is 600.

### Secret scan (2026-11-28, round 2 integration branch)

- `git log -p` searched for private_key / privateKey / seed / mnemonic / BEGIN PRIVATE: only documentation text, UI copy ("no seed phrase") and a mock-data function name; no key material.
- All long hex values in history are public contract addresses (Circle USDC/CCTP in RAMPS.md, deployer public address) or mock addresses in `app/src/lib/`.
- The deployer's private key value was checked against the full history without printing it: not present.
- No `.env*`, account, keystore, `.pem` or `.key` file was ever committed; `git ls-files` shows only `app/.env.example` (no values).
- `~/.altinginibe-secrets` is `drwx------` (700); `sepolia-accounts.json` is `-rw-------` (600).

---

## Appendix: text removed from `docs/STATUS.md` after 2026-11-30

Added after the verbatim copy above. Each block is the removed text as it stood, with only relative
links adjusted for this folder.

### Date-locked savings mode details (removed 2026-12-01, R10 finish step; was on `main` at `8d298b6`)

Replaced in STATUS by a pointer to [R10](../reviews/R10-savings-vault-review.md). The author's own
evidence for `SavingsVault` (PR #4), before the independent review:

- `scripts/verify.sh contracts`: **RESULT: OK**, snforge **106 passed / 0 failed** (30 new in
  `tests/savings_*.cairo`). Mutation check: 17 of 18 deliberate bugs caught; the 18th (not clearing
  stale deadlines beyond the new length) is unobservable through any entrypoint.
- Local starknet-devnet 0.12.0 end to end: `scripts/devnet-smoke-savings.sh` **11/11 PASS** (unchanged
  factory deploys the savings vault; consent; a late payment; an exit; early release refused with
  `TOO_EARLY`; at unlock anyone releases and each member gets back exactly their own 2-3 payments;
  vault empty, no fee). Added to `scripts/verify.sh e2e`; the rotating `devnet-smoke.sh` still 12/12.
- **Not deployed. Needs an independent review by a different account (AGENTS.md) before any
  deployment.** App support (create, home, release screens) comes after that review.
- Open items line: "Signed invites and date-locked savings need separately reviewed contract work."
- R9 section: "R9-5: `SavingsVault` is on `main` (PR #4) without a recorded different-account review;
  it is not deployed. Review it before any savings deployment."
- Latest results, 2026-12-01 sync line ended: "`SavingsVault` (PR #4) still has no different-account
  review (R9-5); not deployed." The PR #9 line ended: "it is not deployed and still needs a
  different-account review before any deployment (R9-5)." The PRs #8/#6/#7 line ended: "Still open:
  [#4](https://github.com/binharold/altinginibe/pull/4) (date-locked savings vault), waiting for a
  review by a different account."

### Exact lines behind the R10 summary above (added 2026-12-01, savings Sepolia branch)

Archive check against `git diff 8d298b6 c164208 -- docs/STATUS.md` and `git diff 7c83a78 b23124e`:
every removed sentence is above, but two items were missing or reflowed. They follow verbatim,
with the full original lines (from `8d298b6`) for the shortened bullets.

- Section heading replaced in `b23124e`:

  ```text
  ## Date-locked savings mode (PR #4, not deployed)
  ```

- Open items bullet (lines 47-49) and R9 bullet (lines 105-106), as wrapped:

  ```text
  - Organizer-only admission is enforced on-chain. Pending requests still bypass the web invite check.
    Signed invites and date-locked savings need separately reviewed contract work. The existing Sepolia
    vaults are immutable. Licensed ramps, selective disclosure and jurisdiction review remain pilot work.
  - R9-5: `SavingsVault` is on `main` (PR #4) without a recorded different-account review; it is not
    deployed. Review it before any savings deployment.
  ```

- Latest verified results, full original bullets:

  - **Local `main` synced with GitHub (2026-12-01 finish step):** worker branch `ai-panel/17d912c8-1-1` (read-only review of the owner's 52 commits, PRs #1–#10) fast-forwarded local `main` from `efa8f6c` to `origin/main` `0db8ebf`; no conflicts, no code change by the agent. After `npm ci` (new dependency `geist`), `scripts/verify.sh` on `0db8ebf`: **RESULT: OK** (106 snforge, 71 files / 971 vitest, enable-ci tests, lint, typecheck, build). `scripts/verify.sh e2e` not re-run. `SavingsVault` (PR #4) still has no different-account review (R9-5); not deployed.
  - **PR #9 merged into `main` (2026-11-30, owner's approval):** security review R9 plus the R9-1/R9-2 session fix and R9-4, as `ec0c923`. `scripts/verify.sh` on `main`: **RESULT: OK** (106 snforge incl. the 30 `SavingsVault` tests from PR #4, 69 files / 957 vitest, enable-ci tests, lint, typecheck, build). Hosted CI on `ec0c923`: **success**: https://github.com/binharold/altinginibe/actions/runs/46535688446. No pull request is open. PR #4 (`SavingsVault`) was merged by the owner on GitHub earlier the same evening; it is not deployed and still needs a different-account review before any deployment (R9-5).
  - **PRs #8, #6 and #7 merged into `main` (2026-11-30, owner's approval):** [#8](https://github.com/binharold/altinginibe/pull/8) docs as `54278b1`, [#6](https://github.com/binharold/altinginibe/pull/6) paymaster quota as `92d44d9`, [#7](https://github.com/binharold/altinginibe/pull/7) e2e fixes as `ce62ddd` (its branch first took in `main`; the only conflict, two STATUS sections, kept both). On that tree (`bda512f` = `ce62ddd`): `scripts/verify.sh` **RESULT: OK** (76 snforge, 68 files / 950 vitest, enable-ci tests, lint, typecheck, build) and `scripts/verify.sh e2e` **RESULT: OK** with `PW_CHROMIUM_PATH` (devnet smoke 12/12, deploy, demo seed, app devnet integration, Playwright Chromium 1/1). Hosted CI on the PR head: success. `contracts/` unchanged. Still open: [#4](https://github.com/binharold/altinginibe/pull/4) (date-locked savings vault), waiting for a review by a different account.

### Savings Sepolia deployment and STATUS trim (removed 2026-12-01; was on `main` at `b23124e`)

Replaced when phase 1 of the savings vault ran on Sepolia (see STATUS, "Sepolia savings deployment").

- Section heading, R10 bullet and R10 follow-ups bullet, as they stood:

  ```text
  ## Date-locked savings mode (PR #4, reviewed R10, not deployed on Sepolia)
  - [Independent R10 review](reviews/R10-savings-vault-review.md) approved the reviewed class for
    devnet/Sepolia with MockUSDC. One Low and two Info findings cover view and client behavior.
    Savings smoke passed 11/11. Public deployment and savings app support remain pending.
    Author-side evidence (mutation check, devnet smoke detail) moved to
    [archive/STATUS-history.md](archive/STATUS-history.md#appendix-text-removed-from-docsstatusmd-after-2026-11-30).
  - Follow-ups from R10: R10-1 (spec: add `is_eligible` to the views that revert with `WRONG_ROUND`),
    R10-2 (spec: a token pause that spans unlock means missed contributions cannot be retried; saved
    funds stay releasable), R10-3 (app: show a join request as actionable only while Forming),
    then a Sepolia deployment of the reviewed class with MockUSDC.
  ```

- Latest verified results: the 2026-11-30 docs cleanup and R8-era bullets, moved verbatim:

  - **Docs cleanup finish step (2026-11-30):** `main` = `origin/main` = `21245eb` already contained all three branches (`ai-panel/080729e8-1-1`, `-1-2`, `-2-1`); nothing left to merge. `scripts/verify.sh` re-run on `21245eb`: **RESULT: OK** (76 snforge, 53 files / 702 vitest, 22 enable-ci, lint, typecheck, build). Hosted CI checked with `gh run list`: runs `46313025624` (`7535011`) and `46313206078` (`21245eb`) both **success**.
  - **Docs cleanup pushed to `main` (2026-11-30):** `7535011` (plain fast-forward push, `--no-ff` merges of `ai-panel/080729e8-1-1` and `-1-2` plus follow-ups). `scripts/verify.sh` RESULT: OK (76 snforge, 53 files / 702 vitest, 22 enable-ci). Hosted CI: https://github.com/binharold/altinginibe/actions/runs/46313025624 — **success** (Contracts, App, Shell scripts).
  - **Merged into `main`** (`--no-ff`, no conflicts): `ai-panel/eff16823-5-1` (all R8 rounds 1-5) with merge commit `be34933`, then `ai-panel/eff16823-5-2` (`docs/reviews/R8-round5-clock-scan.md`) with `0917c12`.
  - **`scripts/verify.sh` on merged `main`: RESULT: OK** — snforge **76 passed / 0 failed**, vitest **53 files / 702 tests passed**, lint, typecheck, build, enable-ci tests **22 PASS**. `scripts/verify.sh e2e` was not run in R8.
  - Former F4 flaky file `r8Round3ChainClient.test.ts` run 20 times: **20/20 passed**. Whole vitest suite with only `Date` faked to 2027-02-02 and 2027-07-01: **702/702 passed** both times.
  - **`contracts/` unchanged:** `git diff --stat 0a381e0 HEAD -- contracts/` is empty.
  - **Pushed to `main`:** `4cd9a09` (plain fast-forward push). Hosted CI: https://github.com/binharold/altinginibe/actions/runs/46310458662 — **success** (Contracts, App, Shell scripts), 0 annotations.
  - Last recorded `scripts/verify.sh e2e` **RESULT: OK** (local starknet-devnet) was in R7 round 5 on tree `71bcab6`; see the history.

R11 integration: original STATUS lines preserved with their exact indentation.

```text
## Date-locked savings mode (PR #4, reviewed R10, not deployed on Sepolia)
  Savings smoke passed 11/11. Public deployment and savings app support remain pending.
- Follow-ups from R10: R10-1 (spec: add `is_eligible` to the views that revert with `WRONG_ROUND`),
  R10-2 (spec: a token pause that spans unlock means missed contributions cannot be retried; saved
  funds stay releasable), R10-3 (app: show a join request as actionable only while Forming),
  then a Sepolia deployment of the reviewed class with MockUSDC.
- **Docs cleanup finish step (2026-11-30):** `main` = `origin/main` = `21245eb` already contained all three branches (`ai-panel/080729e8-1-1`, `-1-2`, `-2-1`); nothing left to merge. `scripts/verify.sh` re-run on `21245eb`: **RESULT: OK** (76 snforge, 53 files / 702 vitest, 22 enable-ci, lint, typecheck, build). Hosted CI checked with `gh run list`: runs `46313025624` (`7535011`) and `46313206078` (`21245eb`) both **success**.
- **Docs cleanup pushed to `main` (2026-11-30):** `7535011` (plain fast-forward push, `--no-ff` merges of `ai-panel/080729e8-1-1` and `-1-2` plus follow-ups). `scripts/verify.sh` RESULT: OK (76 snforge, 53 files / 702 vitest, 22 enable-ci). Hosted CI: https://github.com/binharold/altinginibe/actions/runs/46313025624 — **success** (Contracts, App, Shell scripts).
- **Merged into `main`** (`--no-ff`, no conflicts): `ai-panel/eff16823-5-1` (all R8 rounds 1-5) with merge commit `be34933`, then `ai-panel/eff16823-5-2` (`docs/reviews/R8-round5-clock-scan.md`) with `0917c12`.
- **`scripts/verify.sh` on merged `main`: RESULT: OK** — snforge **76 passed / 0 failed**, vitest **53 files / 702 tests passed**, lint, typecheck, build, enable-ci tests **22 PASS**. `scripts/verify.sh e2e` was not run in R8.
- Former F4 flaky file `r8Round3ChainClient.test.ts` run 20 times: **20/20 passed**. Whole vitest suite with only `Date` faked to 2027-02-02 and 2027-07-01: **702/702 passed** both times.
- **Pushed to `main`:** `4cd9a09` (plain fast-forward push). Hosted CI: https://github.com/binharold/altinginibe/actions/runs/46310458662 — **success** (Contracts, App, Shell scripts), 0 annotations.
- Last recorded `scripts/verify.sh e2e` **RESULT: OK** (local starknet-devnet) was in R7 round 5 on tree `71bcab6`; see the history.
  funds stay releasable), R10-3 (app: show a join request as actionable only while Forming).
  The Sepolia deployment of the reviewed class with MockUSDC is done: phase 1 passed (below).
- **Savings vault on Sepolia, phase 1 (2026-12-01, branch `ai-panel/f82eaa43-1-2`):** `scripts/verify.sh` **RESULT: OK** (106 snforge, 71 files / 971 vitest, enable-ci tests, lint, typecheck, build) and `scripts/verify.sh e2e` **RESULT: OK** (rotating smoke 12/12, savings smoke 11/11, deploy, demo seed, app devnet integration, Playwright Chromium) before any Sepolia write. `scripts/sepolia-savings-e2e.sh` phase 1: **PASS**, 13 transactions, all `SUCCEEDED` ([details](#sepolia-savings-deployment-phase-1-done-2026-12-01---resume-pending)). `contracts/` and `app/` unchanged. Older bullets: [archive appendix](archive/STATUS-history.md#appendix-text-removed-from-docsstatusmd-after-2026-11-30).
```

### Integration-branch result line (replaced 2026-12-01 finish step; was on branch `ai-panel/f82eaa43-2-1` at `7b1ad16`)

Replaced in STATUS by the merged-into-`main` result line.

```text
- **R10 spec and Sepolia phase 1 merged on the integration branch** (`2247b7f`). All [13 phase-1 receipts](#sepolia-savings-deployment-phase-1-done-2026-12-01---resume-pending) succeeded. [R11](reviews/R11-sepolia-savings-script-review.md) approved the corrected release script after unlock. Merged-tree `scripts/verify.sh` **RESULT: OK** (106 contract tests, 971 app tests).
```

### STATUS trim after R13 (removed 2026-12-01; was on `main` at `8ac338f`)

Moved verbatim when `docs/STATUS.md` was cut back to the current state after the R13 review
([PR #18](https://github.com/binharold/altinginibe/pull/18)): the per-PR sections, the older
result lines and one finished owner action. Headings are two levels lower and relative links
are adjusted for this folder; nothing else changed.

#### Modern mobile UI/UX redesign (merged into `main`, PR #17)

- Reviewed before merge. With `main` (PRs #13, #15, #16) merged in, the earlier fixes all survive:
  `<bdi>`/`dir="ltr"`, dates in the active locale, "Verify my name" on both screens, the idempotent
  organizer join, and the `InviteView`/join-page hardening. The circle switcher reads only this
  device's keyring (no server listing, no RPC). `scripts/verify.sh`: **RESULT: OK** (106 snforge,
  84 files / 1074 vitest). `scripts/verify.sh e2e` failed once: the new card shows the payer count
  twice, so the Playwright selector was ambiguous. After making it exact: **RESULT: OK**.
- Refreshed the mobile-first PWA UI across every screen (`AppShell`, `WalletBar`, `LanguageSwitcher`, `HomeDashboard`, `FormingConfirmationPanel`, `OrderScheduleEditor`, `InviteView`, `PaymentReminderCard`, `TxStatusToast`, `/create`, `/join/[id]`, `/stats`, `/blocked`) while preserving all 7 RFP red lines, `<bdi>` / `dir="ltr"` bidi safety, iOS safe-area CSS contracts, and Tailwind `teal-*` white-label palette remapping.
- Added custom SVG geometric `BrandMark` and lightweight stroke iconography (`Icons.tsx`), shimmer skeleton loaders (`Skeletons.tsx`), visual payment and confirmation progress bars, member avatar monograms with status indicators, a 3-step empty-state guide, live estimated pot preview on `/create`, and a strictly device-local `CircleSwitcher` routed through `services.listKnownCirclesOnDevice` (Red Line 4 compliant).
- Streamlined `WalletBar` and `/join/[id]` by removing the dead disabled email placeholder button, and fixed `/stats` numeric counts to format with the active locale instead of hardcoded `en-US`.
- Added i18n keys in `en.json`, `ur.json`, and `tl.json` with identical placeholders and zero red-line wording. `contracts/` unchanged.
- New test `modernUi.test.ts`; verified with `scripts/verify.sh` and Chromium 390×844 viewport checks (English and Urdu RTL, zero horizontal overflow).

#### Owner's new PRs reviewed (2026-12-01)

- **Merged after review and full verification:**
  - PR #13 (Codex, wallet and API boundaries) as `4b467a1`.
  - PR #15 (Red Team hardening) as `0b9ee73`. Its conflicts with #13 were resolved by keeping both
    hardenings.
- **Not merged as-is:**
  - PR #11 (Codex, the same audit as PR #12) is superseded by PR #12 plus its own follow-up, PR #13.
  - PR #14 (R12 deep audit) duplicates PRs #12, #13 and #15 and conflicts with them.
  - Both stay open for the owner to close.
- **Ported from PR #14 in PR #16** (merged as `9177443`; the fixes nothing else covered): 503 instead of 500 on metadata RPC
  outages, address bounds, the vault's `MAX_DEADLINE`, bounded wallet discovery and names, a
  15 s metadata timeout with Retry-After, stats cache checks, and C1 controls in names. Mapping:
  [reviews/R12-deep-audit-response.md](../reviews/R12-deep-audit-response.md).
- Three test files held literal invisible and text-direction characters (one from PR #12). They
  are now escapes, and a test keeps `app/src` free of them.

#### Red Team security hardening & optimizations (merged into `main`, PR #15)

- Line-by-line Red Team security audit and optimization pass over the whole repo (`contracts/`, `app/`, `scripts/`, CI). `contracts/src/` verified clean and left unchanged.
- **Security & reliability fixes:**
  - **Event scan DoS (closes XR4-1):** `readDetails` scopes vault `getEvents` selectors by phase (`JoinRequested` in Forming, `Contributed` + `PayoutReleased` in Active/Completed, skipped in Cancelled) and skips `exit_round` RPCs in Forming/Cancelled; `ChainRpc.getEvents` detects multi-page token cycles (`A -> B -> A`).
  - **Account-binding & wallet-session races:** `organizerAction` binds the starting account across `ensureSessionCovers`; `signedWrite` re-checks `assertStillAccount` after `signTypedData` and binds `createCircle` / `addDeviceInviteCode`; `payContribution` treats `NETWORK` as fatal (no blind duplicate retry); `connectCartridge` / `connectDevnet` / `ensureSessionCovers` drop active signers before async teardown; late private wallet connections are disconnected.
  - **Paymaster hardening:** `PAYMASTER_MAX_BODY_BYTES` fits maximal 128-felt WebAuthn signatures (`8_192 + MAX_SIGNATURE_JSON_BYTES`); pure multicall and `set_payout_order` (min 2 unique addresses) checks run before vault RPCs; `PAYMASTER_DAILY_EXECUTION_BUDGET=0` short-circuits before signature RPC and account quota; upstream HTTP 200 replies are bounded (64 KB) and recursively secret-redacted; `redactSecrets` covers trimmed and URL-encoded forms; guarded `ChainRpc` cached per `(network, rpcUrl)`.
  - **Rate limiter & country gate:** `clientBucketId` canonicalizes IPv6 via `URL` (fixes hex IPv4-mapped and embedded-IPv4 `/64` bucketing); `MemoryRateLimiter` & `InMemoryRateLimiter` refresh LRU order and protect `OVERALL_ID` buckets during key floods; country-gate 451/307 responses set `cache-control: no-store`.
  - **Metadata hardening & scaling:** per-vault serialization queues in `RedisRestMetadataStore` and `MemoryMetadataStore`; upfront `< FELT_PRIME` validation in handlers and `verifyAccountSignature`; full-field TOCTOU check in `releaseUnlinked`; bounded burst eviction in `linkCache`; non-string name rejection; single `sha256Hex` per invite-gated call; backward-clock and infra-key guards in `privateClaimChecks`.
  - **STRK20, codec, stats & UI:** unsigned u128/felt bounds in `combineU256`, `FeltReader`, and STRK20 shadow-call guard; `displayNameKey`-based duplicate wallet spoofing detection and hidden-char stripping in `walletOptions`; 64 KB icon cap and safe address parsing in `privateWallet`; precompiled zero-padded hex felt matching in `mapTxError`; per-vault `Started`/`Completed` deduplication and integer base-unit cache validation in `stats.ts`; `Intl.DateTimeFormat` caching in `schedule.ts`; RFC 5545 C0 control stripping in `escapeIcsText`; `InviteView` error handling + bidi stripping and `join/[id]` safe active-member check.
- **Tests:** added `redteamHardening.test.ts` (28) and `redteamSessionHardening.test.ts` (3). Verified with `scripts/verify.sh`: **RESULT: OK** (106 snforge, 82 files / 1048 vitest, enable-ci tests, lint, typecheck, build). After merging `main` (with PR #13): `scripts/verify.sh` **RESULT: OK** (106 snforge, 82 files / 1057 vitest) and `scripts/verify.sh e2e` **RESULT: OK**.

#### Follow-up security review (merged into `main`, PR #13)

- HTTP body reads now have a byte and elapsed-time budget. The paymaster rejects upstream redirects, bounds response reads, and excludes upstream payloads from logs.
- RPC receipts need an explicit success status. Cartridge session methods and approvals are scoped to verified vaults.
- Pending circle operations keep their initiating account across prompts and session refreshes. The previous signer is unavailable during a wallet replacement.


#### 2026-12-01 audit fixes (merged into `main`, PR #12)

- The owner's three audit PDFs (aq1 = aq3: G1-G6; aq2: Bulgu 1-12) were checked against `main` at
  `0db8ebf`. The fixes were merged into `main` as `3500a83` ([PR #12](https://github.com/binharold/altinginibe/pull/12)) on the owner's
  instruction. `contracts/` unchanged. Per finding: [reviews/audit-2026-12-01-response.md](../reviews/audit-2026-12-01-response.md).
- **Fixed:**
  - G1: re-application after a rejection, and release of stale names (new route `claims/release`).
  - G2: a private wallet choice counts from the first click.
  - G3: a shared daily sponsor budget, `PAYMASTER_DAILY_EXECUTION_BUDGET`; memory counting is a local trial only.
  - Bulgu 1: "Verify my name" button (forming screen and, after start, the dashboard).
  - Bulgu 2: one signature limit (128 felts).
  - Bulgu 3: the private pre-check ignores stale names.
  - Bulgu 4: no direction controls in names; `<bdi>` and `dir="ltr"`.
  - Bulgu 5: idempotent organizer join.
  - Bulgu 6: one CSP source.
  - Bulgu 7: exact SDK pins tested.
  - Bulgu 8: a passive paymaster exits before RPC.
  - Bulgu 10: dates in the active language.
  - Bulgu 11: the keyring is bounded.
  - Bulgu 12: docs updated, plus [SECURITY.md](../../SECURITY.md).
- **Not changed:**
  - G4 (revocable invites): needs a product decision.
  - Bulgu 9 (contract re-apply guard): V2 contract and a different-account review.
  - The Bulgu 1 session message policy: needs the phone test.
  - The edge-header HMAC: reason in DECISIONS.
  - G5/G6: owner and upstream.

#### Corridor languages (merged into `main`, PR #3)

- PR #1 (STRK20 private mode, beta) and PR #2 (audit follow-up) are merged into `main` (`28e1b95`,
  `ac28bde`). Private mode stays off unless `NEXT_PUBLIC_PRIVATE_MODE=1` and is not yet tried with a
  real Ready or Xverse wallet ([STRK20_PRIVATE_MODE.md](../STRK20_PRIVATE_MODE.md)). Their pre-merge notes
  are in [archive/STATUS-history.md](STATUS-history.md#moved-from-statusmd-2026-12-01).
- UI now offers **English, Urdu (RTL) and Tagalog** (UK-Pakistan and Gulf-Philippines corridors).
  Choice order: saved cookie `NEXT_LOCALE`, then the browser's `Accept-Language` (`fil` maps to
  Tagalog), then English. A header switcher saves the choice; missing keys fall back to English.
- Translations are **machine-drafted**; a native speaker must review them before a public launch.
- CSP (report-only) no longer lists the local devnet RPC `http://127.0.0.1:5050` (app and `netlify.toml`).
- New test `i18nLocales.test.ts`: resolver, RTL, fallback, identical keys and ICU placeholders
  in every locale, no red-line wording. `scripts/verify.sh app`: **RESULT: OK**. Checked in
  Chromium at phone width: no horizontal scroll in any locale, switcher sets the cookie and the
  page re-renders in Urdu with `dir="rtl"`. `contracts/` unchanged.

#### White-label settings (merged into `main`, PR #5)

- A partner deployment can set `NEXT_PUBLIC_BRAND_NAME` and `NEXT_PUBLIC_BRAND_COLOR` (build time) to
  show its own product name and colour: header, tab title, home-screen manifest, blocked page, invite
  warning and calendar reminders; the teal accent palette is remixed from the one colour. Invalid
  values fall back to the defaults; contracts, red lines and country blocking do not change.
  Guide: [WHITE_LABEL.md](../WHITE_LABEL.md).
- `public/manifest.webmanifest` became `app/src/app/manifest.ts` (same default content, still served
  at `/manifest.webmanifest`, outside the country gate). The offline page title is now generic.
- New test `brand.test.ts`. `scripts/verify.sh app`: **RESULT: OK**. Checked in Chromium with a
  partner name and colour (English, Urdu, blocked page): name, colour and theme colour applied, no
  console errors. Default build: manifest identical to before, no extra CSS.

#### Paymaster per-account quota (merged into `main`, PR #6)

- Closes owner review R8 A-8, the last code precondition before `PAYMASTER_API_KEY` may be set:
  a sponsored execution counts against its account's budget (100 per UTC day, shared Redis
  limiter) only after the account itself confirmed the signature on-chain (`is_valid_signature`),
  so nobody can use up another account's budget by naming it. Unconfirmed signatures get 401, an
  RPC outage 503; neither counts or reaches the upstream. Quotes keep the per-IP and overall limits.
- The proxy stays passive (Cartridge sponsors its own transactions); keep `PAYMASTER_API_KEY` empty.
- New test `paymasterAccountQuota.test.ts` (8); included in the `main` results below.

#### E2E maintenance (merged into `main`, PR #7)

- `scripts/verify.sh e2e` failed outside macOS: Debian's `mawk` buffers its input, so the
  `awk` filter never wrote the devnet port ("devnet did not become alive"). `verify.sh` and
  `record-demo.sh` now use `grep --line-buffered` (GNU and BSD grep).
- `circleFlow.devnet.test.ts` still expected a join's name to be verified at once. Since the audit
  follow-up (PR #2) the verified claim is the background re-claim right after `request_join`
  (intended); the test now awaits it. No app code change.
- Optional `PW_CHROMIUM_PATH` lets the Chromium suite use a preinstalled browser.
- Full `scripts/verify.sh e2e` on this branch (= `main` + these fixes): **RESULT: OK**: devnet
  smoke 12/12, deploy, demo seed, app devnet integration (3 passed, 1 skipped), Playwright
  Chromium golden path 1/1. This is the first full e2e run since R7 round 5.

#### Security review R9 and session fix (merged into `main`, PR #9)

- Whole-repo review on `main` `a3c359b`: [reviews/R9-security-review.md](../reviews/R9-security-review.md).
  No Critical/High finding in code that holds or moves money.
- **R9-1 fixed in code:** the passkey session no longer holds a method-only `token.approve` (any
  spender, any amount). Each covered vault that passes the pin check gets one bounded approval
  (spender = the vault, amount = its on-chain contribution) through Cartridge's object-form policies;
  checked against the real Cartridge 0.13.16 conversion in `r9SecurityReview.test.ts`.
- **R9-2 fixed in code:** `leave` is out of the session, so every exit shows Cartridge's confirmation;
  `confirm_order` stays (moves no money, on everyone's path to start).
- **Phone check still needed:** sign-in, a gasless contribution with no extra prompt, and the `leave`
  confirmation (and whether Cartridge sponsors it). R9-4 fixed (`poweredByHeader: false`).
- R9-5 closed by [R10](../reviews/R10-savings-vault-review.md). Approved for testnet deployment.

#### Codex review fixes (merged into `main`, PR #10)

- Three findings from a Codex review of `e0f3917`, all verified and fixed:
  [reviews/codex-2026-12-01-response.md](../reviews/codex-2026-12-01-response.md).
- **1:** names of rejected, removed or departed applicants are released when they block a write
  (on-chain re-check, bounded, fail-safe). **2:** an identity generation stops late Cartridge or
  devnet connects and session refreshes from replacing a newer choice or a sign-out. **3:** the
  sponsorship quota counts only in the shared Redis store; without it sponsored executions answer 503.
- New tests: `codexStaleClaims.test.ts`, `codexSessionRace.test.ts`, 4 more in
  `paymasterAccountQuota.test.ts`; the finding-1 and finding-2 tests fail on the old code.

#### Sepolia round 2 (done 2026-11-30)

- `scripts/sepolia-e2e.sh --resume` (owner's run in the original deployment checkout) sent one multicall,
  `pay_round2` (approve + contribute(2) + release_payout(2)): [`0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65`](https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65).
  Result: phase Completed, vault MockUSDC balance 0 (see the round-2 result above). The circle is finished; a
  rerun of `--resume` only re-checks and sends no transaction.
- `contracts/` was not changed. The Sepolia contracts are immutable; any contract change needs a new Sepolia deploy and a review by a different account.

#### Latest verified results lines (moved)

- **PR #17 merged into `main` (2026-12-01, owner's instruction):** the mobile UI redesign, as `c99b109`. On the branch with `main` merged in: `scripts/verify.sh` **RESULT: OK** (106 snforge, 84 files / 1074 vitest) and `scripts/verify.sh e2e` **RESULT: OK** after one selector fix; hosted CI success.
- **PR #16 merged into `main` (2026-12-01, owner's instruction):** the R12 fixes ported from PR #14, as `9177443`. On the branch: `scripts/verify.sh` **RESULT: OK** (106 snforge, 83 files / 1067 vitest) and `scripts/verify.sh e2e` **RESULT: OK**; hosted CI success.
- **PRs #13 and #15 merged into `main` (2026-12-01, owner's instruction):** as `4b467a1` and `0b9ee73`. Before each merge: `scripts/verify.sh` **RESULT: OK** (PR #13: 106 snforge, 80 files / 1026 vitest; PR #15 with #13: 82 files / 1057 vitest) and `scripts/verify.sh e2e` **RESULT: OK**. Hosted CI success on both heads.
- **PR #12 merged into `main` (2026-12-01, owner's instruction):** the 2026-12-01 audit fixes, as `3500a83`. On the branch: `scripts/verify.sh` **RESULT: OK** (106 snforge, 80 files / 1017 vitest, enable-ci tests, lint, typecheck, build) and `scripts/verify.sh e2e` **RESULT: OK** with `PW_CHROMIUM_PATH` (devnet smoke, savings smoke, deploy, demo seed, app devnet integration, Playwright Chromium 1/1). `contracts/` unchanged. Hosted CI on the branch head: **success**: https://github.com/binharold/altinginibe/actions/runs/46672518962.
- **R10 spec fix, savings Sepolia phase 1 and R11 merged into `main` (2026-12-01 finish step):** `ai-panel/f82eaa43-2-1` (`7b1ad16`, which already merges `-1-1` `d7f8cfb` and `-1-2` `306b350`) merged with `--no-ff` as `7f8670e`, no conflicts; `contracts/` and `app/` unchanged since `b23124e`. Rechecked read-only on Sepolia before merging: chain ID `SN_SEPOLIA`, all [13 phase-1 receipts](../STATUS.md#sepolia-savings-deployment-phase-1-done-2026-12-01---resume-pending) `SUCCEEDED` and matching the gitignored manifest, vault class = `SavingsVault` class hash, `total_saved` and vault MockUSDC balance `20000000`, `unlock_at` `1796302416`. The 14 STATUS lines the branch removed are verbatim in the [archive appendix](STATUS-history.md#appendix-text-removed-from-docsstatusmd-after-2026-11-30). [R11](../reviews/R11-sepolia-savings-script-review.md) approved the corrected `--resume` after unlock. `scripts/verify.sh` on merged `main`: **RESULT: OK** (106 snforge, 71 files / 971 vitest, enable-ci tests, lint, typecheck, build); ShellCheck and `bash -n` clean for `scripts/sepolia-savings-e2e.sh`. `scripts/verify.sh e2e` not re-run. Pushed to `origin/main`.
- **R10 review merged into `main` (2026-12-01 finish step):** `ai-panel/43c930be-1-1` (`c164208`, Codex's independent `SavingsVault` review; a different account from the author, Claude) merged with `--no-ff` as `7c83a78`, no conflicts. Docs only: `git diff --stat 8d298b6 HEAD -- contracts app scripts` is empty. Spot-checked against the source: `savings_vault.cairo` blob `cd6abb2` matches the review, and R10-1..3 match the code and spec lines cited. `scripts/verify.sh` on the merged tree: **RESULT: OK** (106 snforge, 71 files / 971 vitest, 22 enable-ci, lint, typecheck, build). `scripts/verify.sh e2e` not re-run in this step (the reviewer's run on `8d298b6`: OK, savings smoke 11/11, rotating 12/12, Chromium 1/1). The STATUS lines the branch dropped are kept in the [archive appendix](STATUS-history.md#appendix-text-removed-from-docsstatusmd-after-2026-11-30).
- **Local `main` synced with GitHub (2026-12-01 finish step):** worker branch `ai-panel/17d912c8-1-1` (read-only review of the owner's 52 commits, PRs #1–#10) fast-forwarded local `main` from `efa8f6c` to `origin/main` `0db8ebf`; no conflicts, no code change by the agent. After `npm ci` (new dependency `geist`), `scripts/verify.sh` on `0db8ebf`: **RESULT: OK** (106 snforge, 71 files / 971 vitest, enable-ci tests, lint, typecheck, build). `scripts/verify.sh e2e` not re-run.
- **PR #10 merged into `main` (2026-12-01, owner's approval):** the three Codex review fixes, as `dc55cfd`. `scripts/verify.sh` on `main`: **RESULT: OK** (106 snforge, 71 files / 971 vitest, enable-ci tests, lint, typecheck, build); before the merge `scripts/verify.sh e2e` on the branch (devnet and savings smoke, deploy, demo seed, app devnet integration, Playwright Chromium): **RESULT: OK**. Hosted CI on `dc55cfd`: **success**: https://github.com/binharold/altinginibe/actions/runs/46599038778. No pull request is open.
- **PR #9 merged into `main` (2026-11-30, owner's approval):** security review R9 plus the R9-1/R9-2 session fix and R9-4, as `ec0c923`. `scripts/verify.sh` on `main`: **RESULT: OK** (106 snforge incl. the 30 `SavingsVault` tests from PR #4, 69 files / 957 vitest, enable-ci tests, lint, typecheck, build). Hosted CI on `ec0c923`: **success**: https://github.com/binharold/altinginibe/actions/runs/46535688446. No pull request is open. PR #4 (`SavingsVault`) was merged by the owner on GitHub earlier the same evening; its independent review is recorded in R10.

#### Owner action done (moved)

- Close PRs #11 and #14 on GitHub: both are superseded and their fixes are on `main` (PRs #12, #13, #15 and #16). Closing them was not part of the review request, so the agent left them open. (Done on 2026-12-01: both PRs closed with a comment on the owner's instruction.)

#### Lines replaced in STATUS.md by the R13 update (verbatim)

Each line below was replaced in `docs/STATUS.md` by a longer version of itself (new pointer targets,
R13-1 and the R13 `zod` re-check added).

```text
- Older merge and verification notes (PRs #1 to #8, Sepolia round 2, docs cleanup, R8): [archive/STATUS-history.md](archive/STATUS-history.md#moved-from-statusmd-2026-12-01).
| A-8 paymaster quota, upstream timeout, and `no-store` | Fixed | Timeout and no-store (PR #2); per-account quota (PR #6); shared daily budget and early exit when passive (PR #12). The proxy stays passive. |
`PAYMASTER_API_KEY`), npm audit `zod`, the RFP gaps from the owner review section 4 (response doc section 3).
```

#### Line replaced in STATUS.md after the PR #20 merge (verbatim)

The branch result line that PR #20 added was replaced by the merged-into-`main` line.

```text
- **Branch `audit/code-review-fixes` (full-repo audit & hardening fixes), 2026-12-01:** `scripts/verify.sh app` **RESULT: OK** (87 files / 1100 vitest, lint, typecheck, build) and `scripts/tests/enable-ci.test.sh` PASS. `contracts/` unchanged (audited read-only; no issues found).
```

### STATUS trim after PR #20 (removed 2026-12-01; was on `main` at `e2d5443`)

Moved verbatim during the owner's general cleanup: the long "Current state" bullets (replaced by a
short summary) and the PR #18 and PR #19 result lines.

```text
## Current state

- **Name: Crewturn** (owner's choice, 2026-12-01; [PR #19](https://github.com/binharold/altinginibe/pull/19); candidates and domain checks in
  [PLAN.md section 9](PLAN.md#9-brand-name-proposals)).
  - Every user-facing default says Crewturn: the app in en, ur and tl, the manifest, reminders, READMEs,
    `SECURITY.md`, LICENSE, the grant draft and demo docs.
  - The repository name, local paths and internal identifiers keep `altinginibe` on purpose
    (DECISIONS 2026-12-01 brand).
- **Product:** testnet MVP of the savings circle, end to end on a local devnet and on Sepolia with
  mock USDC; never on mainnet. `CircleFactory`, `CircleVault` and `SavingsVault` have no admin key,
  no upgrade and no sweep. The app is a mobile-first PWA in English, Urdu (right to left) and
  Tagalog, with white-label settings, the country gate (IN, GH and ZA blocked by default) and a
  passive AVNU paymaster proxy (per-account quota, shared daily budget, each signed execution
  counted once).
- **Merged on 2026-12-01:** [PR #12](https://github.com/binharold/altinginibe/pull/12) (owner audit fixes), [#13](https://github.com/binharold/altinginibe/pull/13) (wallet and API
  boundaries), [#15](https://github.com/binharold/altinginibe/pull/15) (Red Team hardening), [#16](https://github.com/binharold/altinginibe/pull/16) (R12 fixes ported from #14),
  [#17](https://github.com/binharold/altinginibe/pull/17) (mobile UI redesign), [#18](https://github.com/binharold/altinginibe/pull/18) (R13 review fix and docs trim),
  [#19](https://github.com/binharold/altinginibe/pull/19) (the Crewturn name) and [#20](https://github.com/binharold/altinginibe/pull/20) (full-codebase audit fixes: paymaster typed data,
  STRK20 recovery, event checks, exited-member status, fail-closed config). Their
  per-PR notes are in
  [archive/STATUS-history.md](archive/STATUS-history.md#status-trim-after-r13-removed-2026-12-01-was-on-main-at-8ac338f).
- **Closed without merging:** [PR #11](https://github.com/binharold/altinginibe/pull/11) and [PR #14](https://github.com/binharold/altinginibe/pull/14). Both are superseded: every
  fix in them is on `main`, and a comment on each PR says where. Their branches are kept.
- **Security reviews:** index in [reviews/README.md](reviews/README.md). The latest,
  [R13](reviews/R13-main-review.md), found one Medium (R13-1, replayed sponsored executions used up
  the quotas), fixed in PR #18.

- **PR #19 (Crewturn name), 2026-12-01:** `scripts/verify.sh` **RESULT: OK** (106 snforge, 86 files / 1086 vitest, lint, typecheck, build) and `scripts/verify.sh e2e` **RESULT: OK** on the branch. `contracts/` unchanged.
- **PR #18 (R13-1 replay guard, docs trim), 2026-12-01:** `scripts/verify.sh` **RESULT: OK** (106 snforge, 85 files / 1082 vitest, lint, typecheck, build) and `scripts/verify.sh e2e` **RESULT: OK** on the branch. `contracts/` unchanged.
```

The pointer line below was replaced by a longer version that also points to this subsection:

```text
- Older merge and verification notes: PRs #9 to #17 in [archive/STATUS-history.md](archive/STATUS-history.md#latest-verified-results-lines-moved); PRs #1 to #8, Sepolia round 2, docs cleanup and R8 in [archive/STATUS-history.md](archive/STATUS-history.md#moved-from-statusmd-2026-12-01).
```

#### Lines replaced in STATUS.md by PR #22 (verbatim)

```text
  Savings smoke passed 11/11. Deployed on Sepolia (below); savings app support remains pending.
- R10-1 and R10-2 are closed in the interface spec. R10-3 remains open for the savings UI.
```

## STATUS trim after PR #27 (removed 2026-12-02)

Moved verbatim when `docs/STATUS.md` was shortened: the old `main` summary line and two older result lines.

```text
- **`main`:** no open PRs. Merged on 2026-12-01: PRs #12, #13, #15, #16, #17, #18, #19 and #20; #11 and
  #14 were closed as superseded. Per-PR notes: [archive/STATUS-history.md](archive/STATUS-history.md).
  The 39 old branches are still on GitHub: removing them was stopped by the session's safety check and
  waits for the owner. Each head commit is in `main` or kept by a closed pull request; the list, with
  restore commands, is [archive/branches.md](archive/branches.md).
- **PR #22 (date-locked savings mode in the app), 2026-12-02:** `scripts/verify.sh` **RESULT: OK** (106 snforge, 89 files / 1116 vitest, lint, typecheck, build) and `scripts/verify.sh e2e` **RESULT: OK** with the new savings devnet flow passing. `contracts/` unchanged.
- **PR #20 (full-codebase audit fixes), merged 2026-12-01 as `035b46c`:** reviewed line by line, and its 14 new tests all fail on the code before the fix. On the branch: `scripts/verify.sh` **RESULT: OK** (106 snforge, 87 files / 1100 vitest, lint, typecheck, build) and `scripts/verify.sh e2e` **RESULT: OK**; hosted CI success. `contracts/` unchanged.
```
