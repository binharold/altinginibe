# Reviews index

Independent security and cross-reviews, author responses and owner audits. Every file stays in
place: they are security-review evidence for the grant, and test comments point to them. Each
row is taken from the file itself; open the file for details. Files ending in `.tr.md` are the
owner's audits in Turkish.

| File | Phase / round | Scope | Verdict / outcome (as stated in the file) |
| --- | --- | --- | --- |
| [F0-contracts-review.md](F0-contracts-review.md) | Phase 0 | Contract skeleton and `CONTRACT_INTERFACE.md` (branch `ai-panel/f0-c-contracts` at `c8b7909`) | The skeleton is fine; the interface needs changes before the lifecycle is implemented. |
| [F0-review-response.md](F0-review-response.md) | Phase 0 | Contract author's response to F0-contracts-review | Per-finding decision (changed / accepted) with reason. |
| [F0-contract-review-r3.md](F0-contract-review-r3.md) | Phase 0, round 3 | Round-3 spec, `contracts/src/*`, scaffold tests, devnet smoke | Spec satisfies every red line; 12 tests and devnet smoke pass. Fix C-01 and add C-11 placeholder tests before Phase 1; C-02/C-03 before UI relies on the schedule. |
| [F0-app-review.md](F0-app-review.md) | Phase 0 | App, PWA files and scripts (branch `ai-panel/eae63fec-3-3` at `4d3e7b2`) | Acceptable as a Phase 0 mock UI; not ready for a real wallet, paymaster or public deployment. |
| [F1-vault-review.md](F1-vault-review.md) | Phase 1 | CircleVault and CircleFactory (`ceea92d`) | MERGE OK — 0 High, 0 Medium, 1 Low, 3 Info. |
| [F1-tests-review.md](F1-tests-review.md) | Phase 1 | Ported contract tests (`2-1`) | MERGE OK — 0 High, 0 Medium, 0 Low, 1 Info. |
| [F2-app-review.md](F2-app-review.md) | Phase 2 | Phase 2 app wiring and devnet/demo scripts | 4 important found, 4 fixed; 12 minor found, 4 fixed, 8 left documented. |
| [F2-fix-crosscheck.md](F2-fix-crosscheck.md) | Phase 2 | The 8 F2-REV app fixes | No important findings; three minor notes. |
| [F3-contract-security-review.md](F3-contract-security-review.md) | Phase 3 | Contracts and `contracts/tests/**` at `86f29aa` | PASS WITH MINOR HARDENING APPLIED — 0 High, 0 Medium, 3 Low (fixed, no ABI change), 2 Info (open client/deployment items). |
| [F3-fix-crosscheck.md](F3-fix-crosscheck.md) | Phase 3 | Contract fixes `edcda0c` and measurements `5230422` | MERGE OK; all nine published gas measurements reproduce. |
| [F3-xc02-review.md](F3-xc02-review.md) | Phase 3 | Salt-0 factory test (`4398d32`) | MERGE OK — merged unchanged. |
| [F3-docs-crosscheck.md](F3-docs-crosscheck.md) | Phase 3 | README, DEMO_SCRIPT, GRANT_DRAFT, E2E and verify scripts | FIX BEFORE MERGE / SUBMISSION — 4 important, 7 minor, 2 nit (incl. DX-05). |
| [F3-dx05-check.md](F3-dx05-check.md) | Phase 3 | `verify.sh e2e` without Chromium (`1a6313a`) | CONFIRMED FIXED. |
| [R2-sepolia-branch-review.md](R2-sepolia-branch-review.md) | Round 2 (Sepolia) | Sepolia deployment branch `70be062..532e363` | Findings listed with the fixes made (secrets-file checks, receipt-timeout resubmission, home-screen vault handling, fee figures corrected). |
| [R4-app-review.md](R4-app-review.md) | Round 4 | Home-screen gating (3-2) and Redis metadata store (3-3) | R4-01…R4-13: all 5 important and 6 minor items Fixed (all but R4-08 with Vitest); R4-09 info open (other worker); R4-13 documented tradeoff. |
| [R4-netlify-gate-review.md](R4-netlify-gate-review.md) | Round 4 | Netlify edge country gate (`68ffa3c`) | Checks (a), (b), (c), (e), (f) PASS; (d) FAIL → fixed (R4-01) with a regression test. |
| [R5-crosscheck.md](R5-crosscheck.md) | Round 5 | Branches `47b5a601-1-2`, `-1-3`, `-1-4` | Each branch: merge after fix (findings R5-C-01…). |
| [R5-navinvite-review.md](R5-navinvite-review.md) | Round 5 | Bottom-nav Invite gating (`997a570`) | merge OK; N-01 low follow-up, N-03 docs step. |
| [R6-chain-fixes-review.md](R6-chain-fixes-review.md) | Round 6 | Chain-service fixes R5-C-01/02/03 (`2ec2c5c`) | Merge with the review's fixes; R6-07 and R6-08 can wait. |
| [R6-enable-ci-review.md](R6-enable-ci-review.md) | Round 6 | `scripts/enable-ci.sh` (`09c56f1`) | Merge after this review's fixes (included in the same commit). |
| [R6-paymaster-review.md](R6-paymaster-review.md) | Round 6 | Paymaster fixes for R5-C-04/05 (`d50330c`) | Approve with both fixes (R6-P-01 Medium, R6-P-02 Low) in the review commit. |
| [R7-owner-audit.tr.md](R7-owner-audit.tr.md) | R7 owner audit (Turkish) | Whole repo at `901ef0c` | No bug found in the money-holding contract; main risks are around it (paymaster server, passkey session, …). |
| [R7-owner-audit-response.md](R7-owner-audit-response.md) | R7 | Per-finding status for the R7 owner audit | Status per row: Fixed · Not reproduced · Deferred · Owner action; no row "In progress". |
| [R7-xreview-paymaster.md](R7-xreview-paymaster.md) | R7 round 2 | Y-1 strict SNIP-29 paymaster proxy (`065e9c4`) | Findings X-1…X-12 (2 Medium, 3 Low, Info, 1 Owner, 1 Deferred: live AVNU test needs `PAYMASTER_API_KEY`). |
| [R7-xreview-server-headers.md](R7-xreview-server-headers.md) | R7 round 2 | Rate limits (`bc8d799`) and security headers (`c012afd`) | Findings X-1…X-11 (2 High, 4 Medium, Low, Info); X-10 deferred. |
| [R7-xreview-passkey.md](R7-xreview-passkey.md) | R7 round 2 | Passkey session coverage and Sepolia test USDC (`5a9cb68`) | Findings XR-P1 (High) … XR-P7 (Info); several fixed in the review. |
| [R7-xreview-forming.md](R7-xreview-forming.md) | R7 round 2 | Forming UI (`d52736e`) | Findings R7-XF-01…05 (2 Medium, 2 Low, 1 Info) with targeted fixes and tests. |
| [R7-xreview-stats.md](R7-xreview-stats.md) | R7 round 4 | Public stats page (`d9dc2af`) | No red-line violation and no blocker; two Medium issues, patches proposed for round 5. |
| [R7-xreview-client-fixes.md](R7-xreview-client-fixes.md) | R7 round 4 | Client fixes and stats (`e124b4a`) | XCF-1 Medium fixed; XCF-2…XCF-9 deferred to round 5. |
| [R7-xreview-round4-code.md](R7-xreview-round4-code.md) | R7 round 4 | D-6/D-8 (`ea5ad23`) and H-4/env docs (`c684eb5`) | Findings XR4-1 (Medium), XR4-2…4 (Low), XR4-5…6 (Nit); verify RESULT: OK. |
| [R8-owner-review.tr.md](R8-owner-review.tr.md) | R8 owner review (Turkish) | `main` at `0a381e0` | Most R7 fixes confirmed; new issues, the most important being the leave screen under-showing what the member owes. |
| [R8-owner-review-response.md](R8-owner-review-response.md) | R8 | Per-finding status for the R8 owner review | Status per row: Fixed · Not reproduced · Deferred · Owner action. |
| [R8-xreview-leave.md](R8-xreview-leave.md) | R8 round 2 | A-1 leave `k` formula (`c7677b1`) | CHANGES REQUESTED. |
| [R8-xreview-chain-metadata.md](R8-xreview-chain-metadata.md) | R8 round 2 | A-2, A-3, A-4 (`f992399`) | APPROVE. |
| [R8-xreview-start-session.md](R8-xreview-start-session.md) | R8 round 2 | A-7 session refresh, Start gate, README paymaster note | APPROVE. |
| [R8-round3-xreview-client.md](R8-round3-xreview-client.md) | R8 round 3 | `eff16823-3-1` (F1, F2, F4, F5) and `-3-2` (F3, F6) | CHANGES REQUESTED for `3-1` (1 must-fix in F4); APPROVE for `3-2`. |
| [R8-round3-xreview-leave.md](R8-round3-xreview-leave.md) | R8 round 4 | 3-3 leave/start logic (`332fa2f`) | CHANGES REQUESTED. |
| [R8-round5-clock-scan.md](R8-round5-clock-scan.md) | R8 round 5 | Future-date clock scan and F4 flakiness run (`c838c78`) | 688/688 pass at 2027-01-02, 686/688 at later dates; F4 test failed 6 of 20 runs; time-bomb suspects listed. |
| [PR1-strk20-review-response.md](PR1-strk20-review-response.md) | PR #1 (STRK20 private mode, beta) | Author response to the owner-shared PR #1 code review (Turkish PDF, 30 Nov 2026) | A1–A6, S1–S6, O1–O5 Fixed (S4, S5, A4, A6 partly agreed, reasons given); manual real-wallet test and different-account review still open. |
| [R9-security-review.md](R9-security-review.md) | R9 (2026-11-30) | Whole repo on `main` at `a3c359b` (incl. `SavingsVault`), deps, CI, secrets scan | No Critical/High in money-holding code. R9-1/R9-2 Medium (passkey session pre-authorized unbounded `approve` and `leave`), fixed in code the same day (bounded approval per vault; `leave` always asks), phone check pending, R9-3 Low (A-5), R9-4 fixed, R9-5 process (savings vault needs independent review before deployment), R9-6 upstream deps. |
| [codex-2026-12-01-response.md](codex-2026-12-01-response.md) | Codex review (2026-12-01) | `main` at `e0f3917`: metadata claims, wallet session races, paymaster quota store | 3 findings, all verified and fixed with tests that fail on the old code (stale claims released on contention; identity generation for connects; quota counted only in the shared store). |
| [R10-savings-vault-review.md](R10-savings-vault-review.md) | R10 (2026-12-01) | Independent SavingsVault review on main at `8d298b6` | APPROVED for testnet (devnet/Sepolia) deployment. 1 Low, 2 Info. |
| [R11-sepolia-savings-script-review.md](R11-sepolia-savings-script-review.md) | R11 | Sepolia savings release script at `306b350` | One Medium fixed. Corrected resume approved after unlock. |
| [R12-deep-audit.md](R12-deep-audit.md) | R12 (2026-12-01, came with PR #14) | Whole repo on `main` at `7f8670e` | F-01 to F-08 (1 High, 5 Medium, 2 Low to Medium). PR #14 not merged as-is; see the response. |
| [R12-deep-audit-response.md](R12-deep-audit-response.md) | R12 | Where each R12 finding is fixed on `main` | Covered by PRs #12, #13 and #15, plus the ported remainder (503s, bounds, deadlines, wallet list, timeouts, stats cache, C1 controls). |
| [audit-2026-12-01-response.md](audit-2026-12-01-response.md) | Owner audit PDFs aq1/aq2/aq3 (2026-12-01) | `main` at `0db8ebf`: membership, wallet session, paymaster budget, names and RTL, CSP, docs | G1, G2, G3 and Bulgu 2-8, 10-12 fixed with tests (G1/G2 tests fail with the fix off); Bulgu 1 partly (Verify my name button; session message policy waits for the phone test); G4 and Bulgu 9 deferred (product decision / contract review); G5 partly; G6 owner. Merged as `3500a83` ([PR #12](https://github.com/binharold/altinginibe/pull/12)). |
| [R13-main-review.md](R13-main-review.md) | R13 (2026-12-01) | `main` at `8ac338f` after PRs #12, #13, #15, #16, #17: day's diff, deps, secrets, browser sinks | R13-1 Medium (replayed signed sponsored executions used up the account quota and the shared daily budget) fixed with tests; R13-2 zod advisory unchanged (upstream). |
| [audit-2026-12-04-response.md](audit-2026-12-04-response.md) | Audit 2026-12-04 | `main` at `6eb3454` (after PR #31): paymaster proxy, metadata server, create and join flows, keeper, stats | 14 findings, none with funds at risk. Fixed here: 1 (High), 2, 3, 5, 8, 12; fixed in PR #32: 6, 9, 10, 11, 13; 7 partly; 4 and 14 not changed (reasons given). `contracts/` unchanged. |
| [audit-2026-12-20-server.md](audit-2026-12-20-server.md) | Audit 2026-12-20 | `main` at `bc58414`: API routes, request gate and country block, rate limits, metadata store, logs and stored data, client write paths | No funds at risk. S-1 Medium (a create whose receipt was lost could deploy a second vault), S-2 Low (late payment not read back after a lost receipt), S-3 Low-Medium (a `BLOCKED_COUNTRIES` typo could unblock IN/GH/ZA) fixed with tests; N-1 to N-4 noted (N-3 data retention is an owner decision). |

Later rounds superseded some findings; the per-finding status files (`*-response.md`) and
[`docs/STATUS.md`](../STATUS.md) hold the current state.
