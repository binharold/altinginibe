# STATUS

Last updated: 2026-11-29 (Phase 3 finish step: every Phase 3 branch confirmed on `main`, `scripts/verify.sh` and `scripts/verify.sh e2e` re-run on `main` = `1d8ec39`, both OK; Sepolia still unfunded). Update this file when a workstream finishes.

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

- **XC-02 closed and reviewed** ([reviews/F3-xc02-review.md](reviews/F3-xc02-review.md), reviewer account differs from the author account codex): **MERGE OK**, no changes. The test computes the salt-0 vault address independently (OZ `calculate_contract_address_from_deploy_syscall`, same calldata layout, deployer = factory) and asserts that the four rejected calls emit 0 events. Mutation check: with the first salt set to 1, `snforge test factory_create_circle_rejects_invalid_config_without_side_effects` **FAILS**; with `contracts/src/` restored it **PASSES**. No contract source change was committed.
- **DX-05 independently confirmed** ([reviews/F3-dx05-check.md](reviews/F3-dx05-check.md)): `scripts/verify.sh e2e` still runs the devnet steps when Chromium is missing and does not false-pass.

Checks run on `ai-panel/2efaa880-4-1` (macOS arm64):

| Command | Result |
|---|---|
| `scripts/verify.sh` | RESULT: OK (~17 s). fmt, build, snforge **76 passed, 0 failed, 0 ignored**; app lint, typecheck, Vitest **14 files, 136 tests passed**, build PASS |
| `scripts/verify.sh e2e` | RESULT: OK (~47 s). `devnet-smoke.sh`, `deploy-testnet.sh`, `demo-seed.sh` PASS; app devnet integration `3 passed, 1 skipped`; Playwright Chromium `1 passed (17.5s)` |

## Phase 3: quality and grant file (final, on `main`, 2026-11-29)

Branch chain: `main` (`86f29aa`) + `ai-panel/2efaa880-1-2` (contract hardening, F3-SEC) + `ai-panel/2efaa880-1-1` (Playwright E2E) + `ai-panel/2efaa880-1-3` (README, `docs/DEMO_SCRIPT.md`, `scripts/demo.sh`) + `ai-panel/2efaa880-1-4` (`docs/GRANT_DRAFT.md`) → `ai-panel/2efaa880-2-2` (integration) → `ai-panel/2efaa880-3-1` (F3-FINAL: both cross-check reports + their findings) → `main`.

- **Contract security review** (different account than the contract authors): [reviews/F3-contract-security-review.md](reviews/F3-contract-security-review.md) — 0 High, 0 Medium, 3 Low (F3C-01..03, fixed, no ABI change), 2 Info (F3C-04/05, open client/deployment items).
- **Fix cross-check** ([reviews/F3-fix-crosscheck.md](reviews/F3-fix-crosscheck.md), different account than the fix author): **MERGE OK**, no important findings, all nine gas measurements reproduced. XC-01 (interface wording for the factory fast-fail) fixed in `docs/CONTRACT_INTERFACE.md`; XC-02 (stronger factory salt-0 test in `contracts/tests/scaffold.cairo`) **closed**, see below; XC-03/04 doc nits fixed.
- **Docs/demo/E2E fact-check** ([reviews/F3-docs-crosscheck.md](reviews/F3-docs-crosscheck.md)): DX-01..DX-13 applied (DX-05 was already fixed in `1a6313a`). README and grant draft now say which red lines are enforced on-chain, at the app/edge proxy, or by absence of code; invite-code wording is exact (kept out of URLs/Referer, sent in the JSON POST body, server stores only the SHA-256 hash); demo script uses `Confirm order & dates (v4)`; `scripts/demo.sh` also checks `sncast`/`python3`, detects a busy app port with `lsof` (curl exit ≠ 7 fallback) and backs up/restores an existing `app/.env.development.local`; `app/playwright.config.ts` also requires `NEXT_PUBLIC_STARKNET_NETWORK=devnet` and an RPC hostname of `127.0.0.1`; `scripts/verify.sh` exports `OFFCHAIN_SEED_FILE=""` for the browser target.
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
- `ai-panel/16786e4e-2-2` (F2-REV, clean merge `7ef0753`, 0 conflicts): independent review of the Phase 2 app by a different account ([docs/reviews/F2-app-review.md](reviews/F2-app-review.md)) plus fixes and tests (`app/src/lib/__tests__/f2ReviewFixes.test.ts`, 26 tests) for all 4 important findings (F2R-01 chain-id guard `withChainGuard`, F2R-02 atomic metadata store `MetadataStore.update`, F2R-03 payment fallback checking `has_paid` first, F2R-04 viewer local timezone rendering) and 4 minor findings (F2R-05 replay guard, F2R-06 organizer-signed `add_code` for second-device invites, F2R-07 post-join claim re-verification, F2R-08 CSPRNG-only invite codes). F2R-16 is resolved by the F2-INT predicate 6 clarification.
- `ai-panel/16786e4e-3-2` (F2-XCHK, clean merge `d2adf23`, 0 conflicts): independent cross-check of the F2-REV review fixes by a different account than the F2-REV author — **no important findings**, app code unchanged ([docs/reviews/F2-fix-crosscheck.md](reviews/F2-fix-crosscheck.md)).
- Open minor findings from [docs/reviews/F2-app-review.md](reviews/F2-app-review.md) and [docs/reviews/F2-fix-crosscheck.md](reviews/F2-fix-crosscheck.md): **F2R-09..15** (F2R-09 paymaster rate-limit header off Vercel, F2R-10 malformed `%` in `[vault]` route, F2R-11 unknown-vault timing before code hash, F2R-12 single-process JSON file store / Vercel persistence, F2R-13 `payoutReleased` heuristic when C-01 nets full pot, F2R-14 unverified name claim for undeployed address, F2R-15 unreachable devnet module emitted when `NEXT_PUBLIC_STARKNET_NETWORK` is unset) and **X-01..X-03** (X-01 same-second re-claim 409 in `requestJoin`, X-02 cross-device clock skew on `organizerIssuedAt`, X-03 `alreadyPaidResult` generic toast flags). None is a red-line or custody issue.
- Details: [docs/reviews/F2-app-review.md](reviews/F2-app-review.md), [docs/reviews/F2-fix-crosscheck.md](reviews/F2-fix-crosscheck.md), [docs/notes/f2-integration.md](notes/f2-integration.md), [docs/notes/f2-app.md](notes/f2-app.md), [docs/notes/f2-scripts.md](notes/f2-scripts.md).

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
| Independent review (vault) | **MERGE OK** — 0 High, 0 Medium, 1 Low (F1-01 cascade gas, tests now added), 3 Info (F1-02..F1-04 accepted as Info, no MVP code change). Report: [docs/reviews/F1-vault-review.md](reviews/F1-vault-review.md) (`ai-panel/5dc90be5-2-2`). |
| Independent review (2-1 tests) | **MERGE OK** — 0 High, 0 Medium, 0 Low, 1 Info (F1T-01). Report: [docs/reviews/F1-tests-review.md](reviews/F1-tests-review.md). |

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

Task type: split (each worker had a different task), so every finished branch goes to `main`. `ai-panel/eae63fec-5-1` already contains every other `ai-panel/*` branch (checked with `git merge-base --is-ancestor`; round-1 `eae63fec-1-*` refs point at the initial commit, their work came in through `f0-b/c/d/e-*`). The one exception, `ai-panel/f0-a-tooling` (`1bd4d1d`), is superseded on purpose: its files are in `main`, but the CI workflow lives at `scripts/ci/github-ci.yml` because the token has no `workflow` scope, and `docs/notes/tooling.md` was folded into `AGENTS.md` and `docs/DECISIONS.md`. `main` was fast-forwarded from `89254e3` to `ai-panel/eae63fec-5-1` (no conflicts, no rewritten history).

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
| A. Agent rules, tooling, CI | Done. CI staged, not active (token lacks `workflow` scope). | `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.gitignore`, `scripts/setup.sh`, `scripts/verify.sh`, `scripts/devnet-smoke.sh`, `scripts/deploy-testnet.sh`, `scripts/ci/github-ci.yml` |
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

### Open contract findings (review r3, [F0-contract-review-r3.md](reviews/F0-contract-review-r3.md))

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

### App findings ([F0-app-review.md](reviews/F0-app-review.md))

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
| A. Tooling / CI | Done. CI staged at `scripts/ci/github-ci.yml` (token lacks `workflow` scope); not run on GitHub yet. |
| B. Docs | Done. DECISIONS.md has D1–D12, round-3 refinements and research decisions (signer, paymaster, USDC controls, network limits). |
| C. Contracts | Skeleton done: factory, vault constructor, views, events ABI and mock USDC run; all lifecycle writes revert by design until Phase 1. 12 snforge tests pass. |
| D. App | Mock PWA aligned with D1–D12 (Forming confirmation panel, explicit schedule, call builder). 36 Vitest tests (8 files), lint, typecheck and build pass. Mock wallet and data only. |
| E. Ramps / legal | Done. RAMPS.md (sourced, UNVERIFIED marked) + issuer-control note; LEGAL_QUESTIONS.md with round-3 questions (account custody, exit forfeiture, keeper, gas sponsorship). |
| Devnet smoke | `verify.sh e2e`: 8/8 steps pass on a throwaway starknet-devnet. |

Phase 0 exit criteria: `scripts/verify.sh` passes locally (met) and in CI on main (pending: CI not enabled, see MORNING.md).

Toolchain (user-local, `~/.local/bin`): Scarb/Cairo 2.22.0, snforge/sncast 0.65.0, universal-sierra-compiler 2.11.0, starknet-devnet 0.12.0, Node v26.13.1, shellcheck 0.11.0.

### Open findings

| Item | Source | State |
|---|---|---|
| Independent review of the 3-2 contract/spec changes | AGENTS.md security rule | **in progress** (different account than the author) |
| A-01 mock wallet can run silently in production | [F0-app-review.md](reviews/F0-app-review.md) | being fixed in round 4 (app only) |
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

Review: [docs/reviews/F0-contracts-review.md](reviews/F0-contracts-review.md) — blocker 1, high 3, medium 7, low 9, info 4. Manager decisions D1–D12 in [DECISIONS.md](DECISIONS.md) map them onto the interface. 3-2 applied them to CONTRACT_INTERFACE.md, the views/events ABI and the tests ([F0-review-response.md](reviews/F0-review-response.md)); lifecycle logic comes in Phase 1. "being applied in round 3" below now means: in the spec, awaiting independent review and Phase 1 code.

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
