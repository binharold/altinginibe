# STATUS

Last updated: 2026-12-01. Current state only. Finished round notes and the full status history
(every phase and round, all Sepolia transactions) are in
[archive/STATUS-history.md](archive/STATUS-history.md); see [archive/](archive/README.md).

## Corridor languages (merged into `main`, PR #3)

- PR #1 (STRK20 private mode) and PR #2 (audit follow-up) are merged into `main` (`28e1b95`); the
  two sections below describe them as they were before the merge.
- UI now offers **English, Urdu (RTL) and Tagalog** (UK-Pakistan and Gulf-Philippines corridors).
  Choice order: saved cookie `NEXT_LOCALE`, then the browser's `Accept-Language` (`fil` maps to
  Tagalog), then English. A header switcher saves the choice; missing keys fall back to English.
- Translations are **machine-drafted**; a native speaker must review them before a public launch.
- CSP (report-only) no longer lists the local devnet RPC `http://127.0.0.1:5050` (app and `netlify.toml`).
- New test `i18nLocales.test.ts`: resolver, RTL, fallback, identical keys and ICU placeholders
  in every locale, no red-line wording. `scripts/verify.sh app`: **RESULT: OK**. Checked in
  Chromium at phone width: no horizontal scroll in any locale, switcher sets the cookie and the
  page re-renders in Urdu with `dir="rtl"`. `contracts/` unchanged.

## White-label settings (merged into `main`, PR #5)

- A partner deployment can set `NEXT_PUBLIC_BRAND_NAME` and `NEXT_PUBLIC_BRAND_COLOR` (build time) to
  show its own product name and colour: header, tab title, home-screen manifest, blocked page, invite
  warning and calendar reminders; the teal accent palette is remixed from the one colour. Invalid
  values fall back to the defaults; contracts, red lines and country blocking do not change.
  Guide: [WHITE_LABEL.md](WHITE_LABEL.md).
- `public/manifest.webmanifest` became `app/src/app/manifest.ts` (same default content, still served
  at `/manifest.webmanifest`, outside the country gate). The offline page title is now generic.
- New test `brand.test.ts`. `scripts/verify.sh app`: **RESULT: OK**. Checked in Chromium with a
  partner name and colour (English, Urdu, blocked page): name, colour and theme colour applied, no
  console errors. Default build: manifest identical to before, no extra CSS.

## Audit follow-up (draft PR #2)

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

## Date-locked savings mode (PR #4, reviewed R10, deployed on Sepolia)

- New contract `SavingsVault` for the RFP's second mode: members save a fixed amount on a fixed
  schedule and everything stays locked until one unlock date that every member confirmed on-chain;
  then each member gets back exactly their own total. Late payment is accepted until the unlock date;
  leaving stops future payments but releases nothing early. No admin, sweep, redirect or yield.
- Deployed through a second instance of the **unchanged** `CircleFactory`; `CircleVault`,
  `CircleFactory` and `MockUSDC` compiled classes are byte-identical to `main` (sha256 checked).
  No new error constants. Spec: [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md#date-locked-savings-vault-second-mode-draft).
- [Independent R10 review](reviews/R10-savings-vault-review.md) approved the reviewed class for
  devnet/Sepolia with MockUSDC. One Low and two Info findings cover view and client behavior.
  Savings smoke passed 11/11. Deployed on Sepolia (below); savings app support remains pending.
  Author-side evidence (mutation check, devnet smoke detail) moved to
  [archive/STATUS-history.md](archive/STATUS-history.md#appendix-text-removed-from-docsstatusmd-after-2026-11-30).
- R10-1 and R10-2 are closed in the interface spec. R10-3 remains open for the savings UI.

### Sepolia savings deployment (phase 1 done 2026-12-01; `--resume` pending)

Run with [`scripts/sepolia-savings-e2e.sh`](../scripts/sepolia-savings-e2e.sh) (see
[DEPLOY.md](DEPLOY.md#savings-factory-on-sepolia)). Testnet only, chain ID `SN_SEPOLIA`, MockUSDC.
Local Sierra class hashes: `CircleFactory` equals the Sepolia factory class; `SavingsVault` built
from blob `cd6abb2` (the R10-approved source).

| Item | Value |
|---|---|
| Savings factory | [`0x018cc8f19f95f33706721087951827e68e00d1fb872e7b6c2e4c37340c0c89fd`](https://sepolia.voyager.online/contract/0x018cc8f19f95f33706721087951827e68e00d1fb872e7b6c2e4c37340c0c89fd) (deploy block 18970285) |
| `SavingsVault` class hash | [`0x0407d7a18dec79d505fb9af57f82e3ea80eead0fd53793512a2f52f4a0d93f38`](https://sepolia.voyager.online/class/0x0407d7a18dec79d505fb9af57f82e3ea80eead0fd53793512a2f52f4a0d93f38) |
| E2E savings vault | [`0x73c99e7bcdfc1e8b9b6d28019223579b8932a0554542a3bcc8810dd4cfb5c35`](https://sepolia.voyager.online/contract/0x73c99e7bcdfc1e8b9b6d28019223579b8932a0554542a3bcc8810dd4cfb5c35) |
| MockUSDC / `CircleFactory` class | unchanged, see [Sepolia deployment](#sepolia-deployment-testnet-only-2026-11-29) |
| Deadline (round 1) | 2026-12-02 12:23:36 UTC (`1796214216`) |
| `unlock_at` | **2026-12-03 12:53:36 UTC** (`1796302416`) = 15:53:36 Turkey time |

| Step | Call | Tx |
|---|---|---|
| declare_savings | Declare `SavingsVault` (public dRPC; ZAN rejects declare; fee 36.50 test STRK) | [`0x0788515e…`](https://sepolia.voyager.online/tx/0x0788515e8efd615ad109f310e2c38a3ade8b0e2b2330e99c7e95fd06eb495dbc) |
| deploy_factory | Deploy the savings factory (`CircleFactory` class, `SavingsVault` class, MockUSDC) | [`0x02798189…`](https://sepolia.voyager.online/tx/0x02798189ec360e36e36ce4640a38c46f3748411c5d71dd1f9b1cefd9828f769f) |
| create_circle | `create_circle(2, 10000000, weekly)` | [`0x05177e84…`](https://sepolia.voyager.online/tx/0x05177e84bc9afe8c1893d47f319078b3bafd74afdb20af7dca29aec0c8808c3e) |
| join_organizer | `request_join` (`circle-f0`) | [`0x01caddac…`](https://sepolia.voyager.online/tx/0x01caddac79cfaec08d4d87c98f3614ebdc8ae103451ac5a2847ebf05fab16626) |
| join_member | `request_join` (`circle-m1`) | [`0x003de596…`](https://sepolia.voyager.online/tx/0x003de596142e6e0e719e4a906a10c011b1c987f5bbeaad0219d6ea48e5ec4b2c) |
| approve_organizer | `approve_member(circle-f0)` | [`0x05bdd03c…`](https://sepolia.voyager.online/tx/0x05bdd03cebdfd70d9051b867b90d06f9c07cb3e4c6168f0b54f8abc3f01f995f) |
| approve_member | `approve_member(circle-m1)` | [`0x005ea597…`](https://sepolia.voyager.online/tx/0x005ea597280944707981ede299e2ed27c56b5dbe29361e3a214e76be915957e8) |
| set_schedule_1 | `set_schedule([deadline], unlock_at)` | [`0x01f819f2…`](https://sepolia.voyager.online/tx/0x01f819f2f43ba1a6f58f3dd48fdbf30461834aef724bd4fcf5c4ffc6f0974a9d) |
| confirm_organizer_1 | `confirm_schedule(1)` (`circle-f0`) | [`0x07974e85…`](https://sepolia.voyager.online/tx/0x07974e85d8555d47b04ed2b6750738189abc097f3b672cfb6e0a3f109bc5ba14) |
| confirm_member_1 | `confirm_schedule(1)` (`circle-m1`) | [`0x003d64f1…`](https://sepolia.voyager.online/tx/0x003d64f12d4dc19256de5e1227e35c3fac94b39a30f59529b2459edb5ad333df) |
| start | `start` | [`0x06b471d5…`](https://sepolia.voyager.online/tx/0x06b471d59818e8481d506aa6b1c6f2303ac1024661594f9259739c8fc5abe32e) |
| pay_organizer | `approve` + `contribute(1)` multicall (`circle-f0`) | [`0x05ed01b9…`](https://sepolia.voyager.online/tx/0x05ed01b9461d3436b7f706e5d7c82f2cbc53d23e88776c78549ac7126f8c2c66) |
| pay_member | `approve` + `contribute(1)` multicall (`circle-m1`) | [`0x01dcece2…`](https://sepolia.voyager.online/tx/0x01dcece2216e3f64a850603d18f36cb5fc2de8d33a898ea97a276a4acfe47fe9) |

Asserted on-chain after phase 1: `vault_class_hash()` and `token()` of the factory, `is_circle`, the
vault's class hash, `round_count = 1`, `unlock_at`, `current_round = 1`, `saved_of = 10000000` for
each member, `total_saved = 20000000`, vault MockUSDC balance `20000000`. `release_savings` before
unlock fails with `TOO_EARLY` (simulated with `starknet_call`; no failing transaction sent). No
mint was needed (both accounts already held at least 10 MockUSDC). A rerun sent nothing and
re-verified; `--resume` refused before unlock. **Next:** after 2026-12-03 12:53:36 UTC run
`scripts/sepolia-savings-e2e.sh --resume` (releases both, asserts +10000000 each, vault 0, Completed).

## Paymaster per-account quota (merged into `main`, PR #6)

- Closes owner review R8 A-8, the last code precondition before `PAYMASTER_API_KEY` may be set:
  a sponsored execution counts against its account's budget (100 per UTC day, shared Redis
  limiter) only after the account itself confirmed the signature on-chain (`is_valid_signature`),
  so nobody can use up another account's budget by naming it. Unconfirmed signatures get 401, an
  RPC outage 503; neither counts or reaches the upstream. Quotes keep the per-IP and overall limits.
- The proxy stays passive (Cartridge sponsors its own transactions); keep `PAYMASTER_API_KEY` empty.
- New test `paymasterAccountQuota.test.ts` (8); included in the `main` results below.

## E2E maintenance (merged into `main`, PR #7)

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

## Security review R9 and session fix (merged into `main`, PR #9)

- Whole-repo review on `main` `a3c359b`: [reviews/R9-security-review.md](reviews/R9-security-review.md).
  No Critical/High finding in code that holds or moves money.
- **R9-1 fixed in code:** the passkey session no longer holds a method-only `token.approve` (any
  spender, any amount). Each covered vault that passes the pin check gets one bounded approval
  (spender = the vault, amount = its on-chain contribution) through Cartridge's object-form policies;
  checked against the real Cartridge 0.13.16 conversion in `r9SecurityReview.test.ts`.
- **R9-2 fixed in code:** `leave` is out of the session, so every exit shows Cartridge's confirmation;
  `confirm_order` stays (moves no money, on everyone's path to start).
- **Phone check still needed:** sign-in, a gasless contribution with no extra prompt, and the `leave`
  confirmation (and whether Cartridge sponsors it). R9-4 fixed (`poweredByHeader: false`).
- R9-5 closed by [R10](reviews/R10-savings-vault-review.md). Approved for testnet deployment.

## Codex review fixes (merged into `main`, PR #10)

- Three findings from a Codex review of `e0f3917`, all verified and fixed:
  [reviews/codex-2026-12-01-response.md](reviews/codex-2026-12-01-response.md).
- **1:** names of rejected, removed or departed applicants are released when they block a write
  (on-chain re-check, bounded, fail-safe). **2:** an identity generation stops late Cartridge or
  devnet connects and session refreshes from replacing a newer choice or a sign-out. **3:** the
  sponsorship quota counts only in the shared Redis store; without it sponsored executions answer 503.
- New tests: `codexStaleClaims.test.ts`, `codexSessionRace.test.ts`, 4 more in
  `paymasterAccountQuota.test.ts`; the finding-1 and finding-2 tests fail on the old code.

## Deep security & engineering audit R12 (`security/deep-audit-and-optimizations`)

- Line-by-line review of `contracts/`, `app/`, and `scripts/` on `main` (`7f8670e`):
  [reviews/R12-deep-audit.md](reviews/R12-deep-audit.md). `contracts/` unchanged.
- **F-01–F-04 (server & chain guards):** shared 128-felt WebAuthn/multi-signer signature limit + 16 KB
  JSON body budgets across metadata and paymaster; bounded Starknet `ContractAddress` inputs to
  `[1, 2^251)` and wrapped metadata RPC calls to fail closed with 503 (never 500); allowed rejected
  applicants with a valid signature to re-apply and upgrade back to verified; split paymaster sync
  envelope checks so passive/disabled deployments make zero RPC calls and enforced `MAX_DEADLINE` on
  `set_payout_order`.
- **F-05–F-08 (session, STRK20, codec, rate limits, i18n/UI & setup):** account-switch/sign-out
  re-checks across `signedWrite` and `organizerAction` plus idempotent `completeOrganizerEnrollment`;
  STRK20 homoglyph/Bidi wallet duplicate detection, 64 KB icon / 32-wallet caps, mid-flight disconnect
  teardown, failed-bind cleanup, and stale blocker re-checks; strict `FeltReader` bounds, canonical IPv6
  `/64` bucketing, Redis stats clock-skew tolerance, `Retry-After` + 15 s metadata timeouts, Unicode
  Bidi stripping + `<bdi>`, geo-block `no-store`, cached `Intl.DateTimeFormat`, locale-aware dates, and
  prebuilt `starknet-devnet` archive support in `scripts/setup.sh`.
- Verified on the branch: `scripts/verify.sh` **RESULT: OK** (106 snforge, 72 files / 996 vitest incl.
  25 new in `deepAuditFixes.test.ts`, 22 enable-ci, lint, typecheck, build) and `scripts/verify.sh e2e`
  **RESULT: OK** (devnet smoke, savings smoke, deploy, demo seed, app devnet integration, Playwright
  Chromium 1/1).

## Latest verified results (`main`)

- **R10 spec fix, savings Sepolia phase 1 and R11 merged into `main` (2026-12-01 finish step):** `ai-panel/f82eaa43-2-1` (`7b1ad16`, which already merges `-1-1` `d7f8cfb` and `-1-2` `306b350`) merged with `--no-ff` as `7f8670e`, no conflicts; `contracts/` and `app/` unchanged since `b23124e`. Rechecked read-only on Sepolia before merging: chain ID `SN_SEPOLIA`, all [13 phase-1 receipts](#sepolia-savings-deployment-phase-1-done-2026-12-01---resume-pending) `SUCCEEDED` and matching the gitignored manifest, vault class = `SavingsVault` class hash, `total_saved` and vault MockUSDC balance `20000000`, `unlock_at` `1796302416`. The 14 STATUS lines the branch removed are verbatim in the [archive appendix](archive/STATUS-history.md#appendix-text-removed-from-docsstatusmd-after-2026-11-30). [R11](reviews/R11-sepolia-savings-script-review.md) approved the corrected `--resume` after unlock. `scripts/verify.sh` on merged `main`: **RESULT: OK** (106 snforge, 71 files / 971 vitest, enable-ci tests, lint, typecheck, build); ShellCheck and `bash -n` clean for `scripts/sepolia-savings-e2e.sh`. `scripts/verify.sh e2e` not re-run. Pushed to `origin/main`.
- **R10 review merged into `main` (2026-12-01 finish step):** `ai-panel/43c930be-1-1` (`c164208`, Codex's independent `SavingsVault` review; a different account from the author, Claude) merged with `--no-ff` as `7c83a78`, no conflicts. Docs only: `git diff --stat 8d298b6 HEAD -- contracts app scripts` is empty. Spot-checked against the source: `savings_vault.cairo` blob `cd6abb2` matches the review, and R10-1..3 match the code and spec lines cited. `scripts/verify.sh` on the merged tree: **RESULT: OK** (106 snforge, 71 files / 971 vitest, 22 enable-ci, lint, typecheck, build). `scripts/verify.sh e2e` not re-run in this step (the reviewer's run on `8d298b6`: OK, savings smoke 11/11, rotating 12/12, Chromium 1/1). The STATUS lines the branch dropped are kept in the [archive appendix](archive/STATUS-history.md#appendix-text-removed-from-docsstatusmd-after-2026-11-30).
- **Local `main` synced with GitHub (2026-12-01 finish step):** worker branch `ai-panel/17d912c8-1-1` (read-only review of the owner's 52 commits, PRs #1–#10) fast-forwarded local `main` from `efa8f6c` to `origin/main` `0db8ebf`; no conflicts, no code change by the agent. After `npm ci` (new dependency `geist`), `scripts/verify.sh` on `0db8ebf`: **RESULT: OK** (106 snforge, 71 files / 971 vitest, enable-ci tests, lint, typecheck, build). `scripts/verify.sh e2e` not re-run.
- **PR #10 merged into `main` (2026-12-01, owner's approval):** the three Codex review fixes, as `dc55cfd`. `scripts/verify.sh` on `main`: **RESULT: OK** (106 snforge, 71 files / 971 vitest, enable-ci tests, lint, typecheck, build); before the merge `scripts/verify.sh e2e` on the branch (devnet and savings smoke, deploy, demo seed, app devnet integration, Playwright Chromium): **RESULT: OK**. Hosted CI on `dc55cfd`: **success**: https://github.com/binharold/altinginibe/actions/runs/46599038778. No pull request is open.
- **PR #9 merged into `main` (2026-11-30, owner's approval):** security review R9 plus the R9-1/R9-2 session fix and R9-4, as `ec0c923`. `scripts/verify.sh` on `main`: **RESULT: OK** (106 snforge incl. the 30 `SavingsVault` tests from PR #4, 69 files / 957 vitest, enable-ci tests, lint, typecheck, build). Hosted CI on `ec0c923`: **success**: https://github.com/binharold/altinginibe/actions/runs/46535688446. No pull request is open. PR #4 (`SavingsVault`) was merged by the owner on GitHub earlier the same evening; its independent review is recorded in R10.
- **PRs #8, #6 and #7 merged into `main` (2026-11-30, owner's approval):** [#8](https://github.com/binharold/altinginibe/pull/8) docs as `54278b1`, [#6](https://github.com/binharold/altinginibe/pull/6) paymaster quota as `92d44d9`, [#7](https://github.com/binharold/altinginibe/pull/7) e2e fixes as `ce62ddd` (its branch first took in `main`; the only conflict, two STATUS sections, kept both). On that tree (`bda512f` = `ce62ddd`): `scripts/verify.sh` **RESULT: OK** (76 snforge, 68 files / 950 vitest, enable-ci tests, lint, typecheck, build) and `scripts/verify.sh e2e` **RESULT: OK** with `PW_CHROMIUM_PATH` (devnet smoke 12/12, deploy, demo seed, app devnet integration, Playwright Chromium 1/1). Hosted CI on the PR head: success. `contracts/` unchanged. PR #4 was open at that point.
- **PRs #3 and #5 merged into `main` (2026-11-30):** [#3](https://github.com/binharold/altinginibe/pull/3) (Urdu, Tagalog, language switcher) as `104daef`, then [#5](https://github.com/binharold/altinginibe/pull/5) (white-label settings) as `8e53738`, both with the owner's approval. `scripts/verify.sh` on merged `main`: **RESULT: OK** (76 snforge, 67 files / 942 vitest, 22 enable-ci, lint, typecheck, build). Hosted CI on `8e53738`: **success** (Contracts, App, Shell scripts): https://github.com/binharold/altinginibe/actions/runs/46489290654. `contracts/` unchanged.
- **Sepolia round-2 docs merged into `main` (2026-11-30):** `ai-panel/6991b122-1-1` (`c9a0f9d`) merged with `--no-ff`, no conflicts (merge commit `157e971`). Before merging, all 13 E2E step hashes in this file were checked against the gitignored `contracts/target/deployments/sepolia-e2e.json` (all match; round 2: recipient +10,000,000, `round2_complete = true`). `scripts/verify.sh` on merged `main`: **RESULT: OK** (76 snforge, 53 files / 702 vitest, 22 enable-ci, lint, typecheck, build). `contracts/` unchanged; no `/Users/` paths in the changed docs.
- **Sepolia E2E circle completed (2026-11-30):** a full 2-member circle ran end to end on Starknet Sepolia: **2 rounds paid out, phase Completed, vault MockUSDC balance 0**. Owner's run of `scripts/sepolia-e2e.sh --resume` printed `PASS sepolia-e2e --resume: phase Completed, vault balance 0`. Round-2 tx: [`0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65`](https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65). Details: [Sepolia round 2](#sepolia-round-2-done-2026-11-30). Docs-only update; `scripts/verify.sh` on this tree: **RESULT: OK** (76 snforge, 53 files / 702 vitest, 22 enable-ci, lint, typecheck, build); `contracts/` unchanged.
- Per-finding status: [reviews/R8-owner-review-response.md](reviews/R8-owner-review-response.md) and [reviews/R7-owner-audit-response.md](reviews/R7-owner-audit-response.md). Review index: [reviews/README.md](reviews/README.md).

## STRK20 private mode (beta), draft PR, not on `main` (2026-11-30)

- Branch `claude/strk20-private-mode`, opened as a **draft** pull request to `main`; not merged. Needs a review by a different account (AGENTS.md).
- What: optional private mode behind `NEXT_PUBLIC_PRIVATE_MODE=1` (default off, Sepolia only, member-only). A member joins, confirms, pays and receives the pot through a per-circle STRK20 shadow account from Ready/Xverse (starknet.js 10.8.0 `WalletAccountV6`, Wallet API 0.10.4); payments withdraw exactly one contribution from the shielded balance in the same transaction; "Return to private balance" collects the pot into an open note. Names of shadow accounts are unsigned **Private member** claims (`POST /api/circles/[vault]/private-claims`, chain-checked). Cartridge passkey flow unchanged. Design, limits and manual steps: [STRK20_PRIVATE_MODE.md](STRK20_PRIVATE_MODE.md).
- `contracts/` unchanged; nothing deployed; no new npm dependency.
- MockUSDC check: the Sepolia STRK20 pool (v2.1) has no token allowlist and already holds arbitrary test tokens, so mUSDC is expected to shield at protocol level; **wallet support (Ready/Xverse) is unverified**. Fallback options: [STRK20_PRIVATE_MODE.md section 5](STRK20_PRIVATE_MODE.md#5-token-support-check-can-mockusdc-be-shielded).
- `scripts/verify.sh` on the branch: **RESULT: OK** — snforge **76 passed / 0 failed**, vitest **63 files / 842 tests passed** (140 new in `strk20*.test.ts`), lint, typecheck, build, enable-ci tests **22 PASS**. Extra checks: production build with private mode on and the Sepolia config; the panel driven in Chromium against the live Sepolia anonymizer with a mocked wallet (warning → connect → bind), no console errors.
- Hosted CI on `1772a3c`: **success** for both the push and the pull-request run (Contracts, App, Shell scripts): https://github.com/binharold/altinginibe/actions/runs/46423048401
- **Not tested:** a real Ready or Xverse wallet (no browser extension here). Owner steps: [STRK20_PRIVATE_MODE.md section 7](STRK20_PRIVATE_MODE.md#7-manual-test-steps-sepolia-real-wallet). Turkish owner summary: [YAPTIKLARIM.md](YAPTIKLARIM.md).
- **PR #1 review fixes (2026-11-30, same branch):** all findings of the owner-shared code review fixed: A1 join-bound name-claim proof (zero-value marker transfer + secret; Save my name retry), A2 nickname hint and suggestion (warning v2), A3 same-name wallets listed by id with a warning, A4 member-only call guard, A5/S4 formula probe, 10-minute re-check and registry match before funds move, A6 own rate-limit bucket, S1–S6, O1–O5 (incl. lazy-loaded panel). Per finding: [reviews/PR1-strk20-review-response.md](reviews/PR1-strk20-review-response.md). `scripts/verify.sh` **RESULT: OK** — snforge **76 passed / 0 failed**, vitest **64 files / 902 tests passed** (200 in `strk20*.test.ts`), lint, typecheck, build, enable-ci tests **22 PASS**. Extra: production build with private mode on; Chromium check with two same-name mock wallets (warning v2 → duplicate warning with id/version → connect the chosen one by id → bind), the other wallet received no request, no console errors. `contracts/` unchanged. Still open: real-wallet test (now incl. the claim-proof transfer) and a different-account review.

## Docs cleanup (2026-11-30)

- Docs only, nothing deleted: 29 finished notes from `docs/notes/` and `docs/research/R4_CHECKS.md` moved with `git mv` to [archive/](archive/README.md); the old STATUS (738 lines) is [archive/STATUS-history.md](archive/STATUS-history.md). Reviews stay in place, indexed in [reviews/README.md](reviews/README.md). App changes are doc-path comments only; `contracts/` untouched.
- Both worker branches merged with `--no-ff`, no conflicts: `ai-panel/080729e8-1-1` (archive, STATUS trim, review index) and `ai-panel/080729e8-1-2` (short `MORNING.md`; old one verbatim in [archive/MORNING-history.md](archive/MORNING-history.md)), on branch `ai-panel/080729e8-2-1`.
- Relative link check over all 98 tracked `.md` files, now including `MORNING.md` and `archive/MORNING-history.md`, with `#anchors`: 258 links, 3 broken anchors fixed (`DEPLOY.md`, `PLAN.md` ×2), **0 broken**.
- `scripts/verify.sh` on the merged tree: **RESULT: OK** — snforge **76 passed / 0 failed**, vitest **53 files / 702 tests passed**, lint, typecheck, build, enable-ci tests **22 PASS / 0 FAIL**. `contracts/` unchanged since `7583ecf`.
- Checked in the finish step: the A-3 "remaining part" row in [reviews/R8-owner-review-response.md](reviews/R8-owner-review-response.md) already says *Superseded → Fixed in round 4* (`6f29bc6`, `nameConflict()`, `r8NameSquat.test.ts`; `nameHeldByOther` no longer exists in `app/src`). No edit needed.

## Sepolia deployment (testnet only, 2026-11-29)

Chain ID `SN_SEPOLIA` (`0x534e5f5345504f4c4941`), Starknet 0.14.4. Mainnet: never. Token is
MockUSDC (6 decimals, public test mint). Factory deploy block: `18866511`
(`NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK`). Account keys live only in `~/.altinginibe-secrets/`
(mode 600); the deployment manifest is the gitignored `contracts/target/deployments/<network>.json`
in the original deployment checkout ([DEPLOY.md](DEPLOY.md)).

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
| E2E vault (2 members, 10 USDC/week, Completed: 2 rounds paid out, balance 0) | [`0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55`](https://sepolia.voyager.online/contract/0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55) |

**Key transactions** (36 Sepolia transactions in total, all `SUCCEEDED`: the first 35 deployment, demo-seed and E2E
receipts are listed in
[archive/STATUS-history.md](archive/STATUS-history.md#sepolia-deployment-demo-seed-on-chain-e2e-and-app-read-check-2026-11-29);
the 36th is `pay_round2` below):

| Step | Tx |
|---|---|
| deploy CircleFactory | [`0x01a39cd28c707f012d9a2b1578fe54657067097e77e6b9ea56e3597e9de7807c`](https://sepolia.voyager.online/tx/0x01a39cd28c707f012d9a2b1578fe54657067097e77e6b9ea56e3597e9de7807c) |
| declare CircleVault | [`0x00927928a25df6261454025e8cba9c8b79899df47980ee29dbfcdfdd4828d194`](https://sepolia.voyager.online/tx/0x00927928a25df6261454025e8cba9c8b79899df47980ee29dbfcdfdd4828d194) |
| E2E `create_circle` | [`0x0303256f8f0fb87067499afa499a1b42ef66efa02016bb765f8e96930718dc19`](https://sepolia.voyager.online/tx/0x0303256f8f0fb87067499afa499a1b42ef66efa02016bb765f8e96930718dc19) |
| E2E `set_payout_order` | [`0x0073cecaaf0e6732dbc30e1b2ef5bfd2d452df58e545b77b5f5ff3d320fa6d97`](https://sepolia.voyager.online/tx/0x0073cecaaf0e6732dbc30e1b2ef5bfd2d452df58e545b77b5f5ff3d320fa6d97) |
| E2E `start` | [`0x022f51db80bc8ffaa43e2f705c5c0d8d23afb904cd80097eca26156a7b330d89`](https://sepolia.voyager.online/tx/0x022f51db80bc8ffaa43e2f705c5c0d8d23afb904cd80097eca26156a7b330d89) |
| E2E `pay_round1` (approve + contribute(1) + release_payout(1)) | [`0x06a47912b6490f8feec10dfb2f8965354819449a957bb6b18461412ef6dc512a`](https://sepolia.voyager.online/tx/0x06a47912b6490f8feec10dfb2f8965354819449a957bb6b18461412ef6dc512a) |
| E2E `pay_round2` (approve + contribute(2) + release_payout(2)) | [`0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65`](https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65) |

**E2E circle, all 13 steps** (order `[circle-f0, circle-m1]`, contribution 10,000,000 = 10 USDC,
deadlines `1796017321`, `1796622121`):

| # | Step | Tx |
|---|---|---|
| 1 | `mint_organizer` | [`0x072fd6734e3588ee045f6cc853044ba0efd1c42b6cfff82c354b54e3b5d51477`](https://sepolia.voyager.online/tx/0x072fd6734e3588ee045f6cc853044ba0efd1c42b6cfff82c354b54e3b5d51477) |
| 2 | `mint_member` | [`0x00bc6866b4cc00ab0c7e1ca1df4f67a9d6c0ab04a40c5a2c20afaf0271df78de`](https://sepolia.voyager.online/tx/0x00bc6866b4cc00ab0c7e1ca1df4f67a9d6c0ab04a40c5a2c20afaf0271df78de) |
| 3 | `create_circle` | [`0x0303256f8f0fb87067499afa499a1b42ef66efa02016bb765f8e96930718dc19`](https://sepolia.voyager.online/tx/0x0303256f8f0fb87067499afa499a1b42ef66efa02016bb765f8e96930718dc19) |
| 4 | `join_organizer` | [`0x017404f48a55d8cb951b4fff2010e78129c77b6d2b825099f19d23d93f656381`](https://sepolia.voyager.online/tx/0x017404f48a55d8cb951b4fff2010e78129c77b6d2b825099f19d23d93f656381) |
| 5 | `join_member` | [`0x04be9754e3edc93a4f8e2350aea73b40960500a1b872b30ae7cda89d0d54ee35`](https://sepolia.voyager.online/tx/0x04be9754e3edc93a4f8e2350aea73b40960500a1b872b30ae7cda89d0d54ee35) |
| 6 | `approve_organizer` | [`0x03ea1289b3d909c1dc066f414bbe21950a01e039df58a52b30f457573699ebb8`](https://sepolia.voyager.online/tx/0x03ea1289b3d909c1dc066f414bbe21950a01e039df58a52b30f457573699ebb8) |
| 7 | `approve_member` | [`0x018253f16a2f61157d45e1fea0a6da8edfa3ce43361fbc5e95e871fe11830425`](https://sepolia.voyager.online/tx/0x018253f16a2f61157d45e1fea0a6da8edfa3ce43361fbc5e95e871fe11830425) |
| 8 | `set_payout_order` | [`0x0073cecaaf0e6732dbc30e1b2ef5bfd2d452df58e545b77b5f5ff3d320fa6d97`](https://sepolia.voyager.online/tx/0x0073cecaaf0e6732dbc30e1b2ef5bfd2d452df58e545b77b5f5ff3d320fa6d97) |
| 9 | `confirm_organizer` | [`0x05343019404edf337ebae3de745dff321fa224e33ff09d98e75846b98e8931a2`](https://sepolia.voyager.online/tx/0x05343019404edf337ebae3de745dff321fa224e33ff09d98e75846b98e8931a2) |
| 10 | `confirm_member` | [`0x01545c4c85f81d37b4efc6822ae4eafc0fea00918b238f38d92cc4e056bae1ef`](https://sepolia.voyager.online/tx/0x01545c4c85f81d37b4efc6822ae4eafc0fea00918b238f38d92cc4e056bae1ef) |
| 11 | `start` | [`0x022f51db80bc8ffaa43e2f705c5c0d8d23afb904cd80097eca26156a7b330d89`](https://sepolia.voyager.online/tx/0x022f51db80bc8ffaa43e2f705c5c0d8d23afb904cd80097eca26156a7b330d89) |
| 12 | `pay_round1` | [`0x06a47912b6490f8feec10dfb2f8965354819449a957bb6b18461412ef6dc512a`](https://sepolia.voyager.online/tx/0x06a47912b6490f8feec10dfb2f8965354819449a957bb6b18461412ef6dc512a) |
| 13 | `pay_round2` | [`0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65`](https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65) |

**Round-1 result (asserted on-chain by `scripts/sepolia-e2e.sh`):** recipient (`circle-f0`, slot 1)
MockUSDC balance 1,020,000,000 → 1,030,000,000 base units = **+10,000,000 = required_payers (1) ×
contribution (10 USDC)**; `round_info(1)`: settled, not forfeited, payers 1/1, payout_owed 0;
`current_round() = 2`; vault MockUSDC balance **0**.

**Round-2 result (asserted on-chain by `scripts/sepolia-e2e.sh --resume`, owner's run 2026-11-30):** recipient
(`circle-m1`, slot 2) MockUSDC balance 1,010,000,000 → 1,020,000,000 base units = **+10,000,000 = required_payers
(1) × contribution (10 USDC)**; phase **Completed**; vault MockUSDC balance **0**. Re-checked read-only via ZAN
JSON-RPC on 2026-11-30: `pay_round2` receipt `SUCCEEDED` (block 18927931, 2026-11-30 11:32:20 UTC),
`balance_of(vault) = 0`, `phase() = 2` (Completed), `current_round() = 0`. The recipient balances were not
re-read (they come from the script's assertions).

**STRK:** the first 35 receipts used **69.52 test STRK** in total (the round-2 fee was not added up). Last read-only check: `circle-f0` held
**197.754394699185424416 STRK** (block 18869268, 2026-11-29 05:49 UTC). No more STRK is needed.

**RPC notes:** the app uses ZAN (`https://api.zan.top/public/starknet-sepolia/rpc/v0_10`). ZAN could
not declare classes (`-32603 Internal error`); the documented workaround is in [DEPLOY.md](DEPLOY.md).
The Cartridge public Sepolia RPC answers "starknet sepolia is discontinued".

## Sepolia round 2 (done 2026-11-30)

- `scripts/sepolia-e2e.sh --resume` (owner's run in the original deployment checkout) sent one multicall,
  `pay_round2` (approve + contribute(2) + release_payout(2)): [`0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65`](https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65).
  Result: phase Completed, vault MockUSDC balance 0 (see the round-2 result above). The circle is finished; a
  rerun of `--resume` only re-checks and sends no transaction.
- `contracts/` was not changed. The Sepolia contracts are immutable; any contract change needs a new Sepolia deploy and a review by a different account.

## Open items

From [reviews/R8-owner-review-response.md](reviews/R8-owner-review-response.md) (status words as there):

| ID | Status | Note |
|---|---|---|
| A-5 enforced CSP (nonce), drop `127.0.0.1:5050` from production | Deferred | The phone passkey test must pass first, so an enforced CSP does not break Cartridge sign-in. |
| A-6 `/stats` RPC cost, per-instance cache, `ArrearsPaid` in the payment count | Partly addressed in draft PR #2 | Shared Redis cache and bounded scan range implemented. Incremental indexing remains open. The API exposes contributions and arrears counts separately. |
| A-8 paymaster quota, upstream timeout, and `no-store` | Fixed (quota on branch `claude/paymaster-account-quota`) | Timeout and no-store in PR #2; authenticated per-account quota in the section above. The proxy stays passive. |
| F-2 Vercel and Netlify both supported | Deferred | Not in scope yet. |
| F-3 docs pile, `SECURITY.md`, `docs/archive/` | Partly done | `docs/archive/` created in the 2026-11-30 docs cleanup; `SECURITY.md` not written yet. |
| F-4 large mock layer | Deferred | Existing guard: no production `mock.ts` imports (R7 D-8 scan test). |
| "Verify my name" button | Deferred | UI not in scope. A name becomes verified through the background re-claim after `request_join`. |

Other deferred items (reasons in the response docs): R7 XCF-7, XCF-8, XST-3, XST-7..9, XR4-1,
XR4-3..6, organizer-signed invites (needs a contract change), live AVNU test (needs
`PAYMASTER_API_KEY`), npm audit `zod`, the RFP gaps from the owner review section 4 (response doc section 3).

Latent, test/mock only (from the R8 round-5 clock scan, no chain-mode bug):
`mockService.test.ts` start test with fixed `2027-04-05` (mock `startCircle` has no 24 h check),
`e2e/sepolia-read.sepolia.ts` fixed `E2E_DEADLINES` vs the real clock, mock seed `2027-01-01` plus
real-clock `late` in `MockCircleService.contribute`.

## Owner actions

- Phone passkey test on Sepolia (iOS Safari / Android Chrome): Cartridge gasless create, join, pay and test USDC (A-9); check the console for CSP report-only messages.
- STRK20 private mode (beta, draft PR): manual test with Ready and with Xverse on Sepolia ([STRK20_PRIVATE_MODE.md section 7](STRK20_PRIVATE_MODE.md#7-manual-test-steps-sepolia-real-wallet)); decide the token route if the wallets refuse mUSDC (section 5); keep `NEXT_PUBLIC_PRIVATE_MODE` unset on public deployments until then.
- A-9 on the live site: N-2 Netlify header spoof (two live tries) and R8-BUG-02a (Forming "retry" re-sends a join request).
- First Netlify deploy plus the post-deploy checks in [DEPLOY.md](DEPLOY.md#after-the-first-netlify-deploy); configure Redis (`UPSTASH_REDIS_REST_*` or `KV_REST_API_*`).
- Before ever enabling `PAYMASTER_API_KEY`: set `PAYMASTER_FORWARDER_ADDRESS` from AVNU (A-8 quota is in place once the quota PR is merged).
- Revoke the GitHub PAT at https://github.com/settings/tokens if it was ever pasted into a chat.
- Commit e-mail with local host name (low; fixing it needs a history rewrite, which agents may not do).
- Counsel review ([LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md) section 5) and an external human security audit before any mainnet plan.
- Step-by-step owner instructions (Turkish): [MORNING.md](MORNING.md).
