# STATUS

Last updated: 2026-12-01. Current state only. Finished round notes and the full status history
(every phase and round, all Sepolia transactions) are in
[archive/STATUS-history.md](archive/STATUS-history.md); see [archive/](archive/README.md).

## Modern mobile UI/UX redesign (merged into `main`, PR #17)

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

## Owner's new PRs reviewed (2026-12-01)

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
  [reviews/R12-deep-audit-response.md](reviews/R12-deep-audit-response.md).
- Three test files held literal invisible and text-direction characters (one from PR #12). They
  are now escapes, and a test keeps `app/src` free of them.

## Red Team security hardening & optimizations (merged into `main`, PR #15)

- Line-by-line Red Team security audit and optimization pass over the whole repo (`contracts/`, `app/`, `scripts/`, CI). `contracts/src/` verified clean and left unchanged.
- **Security & reliability fixes:**
  - **Event scan DoS (closes XR4-1):** `readDetails` scopes vault `getEvents` selectors by phase (`JoinRequested` in Forming, `Contributed` + `PayoutReleased` in Active/Completed, skipped in Cancelled) and skips `exit_round` RPCs in Forming/Cancelled; `ChainRpc.getEvents` detects multi-page token cycles (`A -> B -> A`).
  - **Account-binding & wallet-session races:** `organizerAction` binds the starting account across `ensureSessionCovers`; `signedWrite` re-checks `assertStillAccount` after `signTypedData` and binds `createCircle` / `addDeviceInviteCode`; `payContribution` treats `NETWORK` as fatal (no blind duplicate retry); `connectCartridge` / `connectDevnet` / `ensureSessionCovers` drop active signers before async teardown; late private wallet connections are disconnected.
  - **Paymaster hardening:** `PAYMASTER_MAX_BODY_BYTES` fits maximal 128-felt WebAuthn signatures (`8_192 + MAX_SIGNATURE_JSON_BYTES`); pure multicall and `set_payout_order` (min 2 unique addresses) checks run before vault RPCs; `PAYMASTER_DAILY_EXECUTION_BUDGET=0` short-circuits before signature RPC and account quota; upstream HTTP 200 replies are bounded (64 KB) and recursively secret-redacted; `redactSecrets` covers trimmed and URL-encoded forms; guarded `ChainRpc` cached per `(network, rpcUrl)`.
  - **Rate limiter & country gate:** `clientBucketId` canonicalizes IPv6 via `URL` (fixes hex IPv4-mapped and embedded-IPv4 `/64` bucketing); `MemoryRateLimiter` & `InMemoryRateLimiter` refresh LRU order and protect `OVERALL_ID` buckets during key floods; country-gate 451/307 responses set `cache-control: no-store`.
  - **Metadata hardening & scaling:** per-vault serialization queues in `RedisRestMetadataStore` and `MemoryMetadataStore`; upfront `< FELT_PRIME` validation in handlers and `verifyAccountSignature`; full-field TOCTOU check in `releaseUnlinked`; bounded burst eviction in `linkCache`; non-string name rejection; single `sha256Hex` per invite-gated call; backward-clock and infra-key guards in `privateClaimChecks`.
  - **STRK20, codec, stats & UI:** unsigned u128/felt bounds in `combineU256`, `FeltReader`, and STRK20 shadow-call guard; `displayNameKey`-based duplicate wallet spoofing detection and hidden-char stripping in `walletOptions`; 64 KB icon cap and safe address parsing in `privateWallet`; precompiled zero-padded hex felt matching in `mapTxError`; per-vault `Started`/`Completed` deduplication and integer base-unit cache validation in `stats.ts`; `Intl.DateTimeFormat` caching in `schedule.ts`; RFC 5545 C0 control stripping in `escapeIcsText`; `InviteView` error handling + bidi stripping and `join/[id]` safe active-member check.
- **Tests:** added `redteamHardening.test.ts` (28) and `redteamSessionHardening.test.ts` (3). Verified with `scripts/verify.sh`: **RESULT: OK** (106 snforge, 82 files / 1048 vitest, enable-ci tests, lint, typecheck, build). After merging `main` (with PR #13): `scripts/verify.sh` **RESULT: OK** (106 snforge, 82 files / 1057 vitest) and `scripts/verify.sh e2e` **RESULT: OK**.

## Follow-up security review (merged into `main`, PR #13)

- HTTP body reads now have a byte and elapsed-time budget. The paymaster rejects upstream redirects, bounds response reads, and excludes upstream payloads from logs.
- RPC receipts need an explicit success status. Cartridge session methods and approvals are scoped to verified vaults.
- Pending circle operations keep their initiating account across prompts and session refreshes. The previous signer is unavailable during a wallet replacement.


## 2026-12-01 audit fixes (merged into `main`, PR #12)

- The owner's three audit PDFs (aq1 = aq3: G1-G6; aq2: Bulgu 1-12) were checked against `main` at
  `0db8ebf`. The fixes were merged into `main` as `3500a83` ([PR #12](https://github.com/binharold/altinginibe/pull/12)) on the owner's
  instruction. `contracts/` unchanged. Per finding: [reviews/audit-2026-12-01-response.md](reviews/audit-2026-12-01-response.md).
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
  - Bulgu 12: docs updated, plus [SECURITY.md](../SECURITY.md).
- **Not changed:**
  - G4 (revocable invites): needs a product decision.
  - Bulgu 9 (contract re-apply guard): V2 contract and a different-account review.
  - The Bulgu 1 session message policy: needs the phone test.
  - The edge-header HMAC: reason in DECISIONS.
  - G5/G6: owner and upstream.

## Corridor languages (merged into `main`, PR #3)

- PR #1 (STRK20 private mode, beta) and PR #2 (audit follow-up) are merged into `main` (`28e1b95`,
  `ac28bde`). Private mode stays off unless `NEXT_PUBLIC_PRIVATE_MODE=1` and is not yet tried with a
  real Ready or Xverse wallet ([STRK20_PRIVATE_MODE.md](STRK20_PRIVATE_MODE.md)). Their pre-merge notes
  are in [archive/STATUS-history.md](archive/STATUS-history.md#moved-from-statusmd-2026-12-01).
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

## Latest verified results (`main`)

- **PR #17 merged into `main` (2026-12-01, owner's instruction):** the mobile UI redesign, as `c99b109`. On the branch with `main` merged in: `scripts/verify.sh` **RESULT: OK** (106 snforge, 84 files / 1074 vitest) and `scripts/verify.sh e2e` **RESULT: OK** after one selector fix; hosted CI success.
- **PR #16 merged into `main` (2026-12-01, owner's instruction):** the R12 fixes ported from PR #14, as `9177443`. On the branch: `scripts/verify.sh` **RESULT: OK** (106 snforge, 83 files / 1067 vitest) and `scripts/verify.sh e2e` **RESULT: OK**; hosted CI success.
- **PRs #13 and #15 merged into `main` (2026-12-01, owner's instruction):** as `4b467a1` and `0b9ee73`. Before each merge: `scripts/verify.sh` **RESULT: OK** (PR #13: 106 snforge, 80 files / 1026 vitest; PR #15 with #13: 82 files / 1057 vitest) and `scripts/verify.sh e2e` **RESULT: OK**. Hosted CI success on both heads.
- **PR #12 merged into `main` (2026-12-01, owner's instruction):** the 2026-12-01 audit fixes, as `3500a83`. On the branch: `scripts/verify.sh` **RESULT: OK** (106 snforge, 80 files / 1017 vitest, enable-ci tests, lint, typecheck, build) and `scripts/verify.sh e2e` **RESULT: OK** with `PW_CHROMIUM_PATH` (devnet smoke, savings smoke, deploy, demo seed, app devnet integration, Playwright Chromium 1/1). `contracts/` unchanged. Hosted CI on the branch head: **success**: https://github.com/binharold/altinginibe/actions/runs/46672518962.
- **R10 spec fix, savings Sepolia phase 1 and R11 merged into `main` (2026-12-01 finish step):** `ai-panel/f82eaa43-2-1` (`7b1ad16`, which already merges `-1-1` `d7f8cfb` and `-1-2` `306b350`) merged with `--no-ff` as `7f8670e`, no conflicts; `contracts/` and `app/` unchanged since `b23124e`. Rechecked read-only on Sepolia before merging: chain ID `SN_SEPOLIA`, all [13 phase-1 receipts](#sepolia-savings-deployment-phase-1-done-2026-12-01---resume-pending) `SUCCEEDED` and matching the gitignored manifest, vault class = `SavingsVault` class hash, `total_saved` and vault MockUSDC balance `20000000`, `unlock_at` `1796302416`. The 14 STATUS lines the branch removed are verbatim in the [archive appendix](archive/STATUS-history.md#appendix-text-removed-from-docsstatusmd-after-2026-11-30). [R11](reviews/R11-sepolia-savings-script-review.md) approved the corrected `--resume` after unlock. `scripts/verify.sh` on merged `main`: **RESULT: OK** (106 snforge, 71 files / 971 vitest, enable-ci tests, lint, typecheck, build); ShellCheck and `bash -n` clean for `scripts/sepolia-savings-e2e.sh`. `scripts/verify.sh e2e` not re-run. Pushed to `origin/main`.
- **R10 review merged into `main` (2026-12-01 finish step):** `ai-panel/43c930be-1-1` (`c164208`, Codex's independent `SavingsVault` review; a different account from the author, Claude) merged with `--no-ff` as `7c83a78`, no conflicts. Docs only: `git diff --stat 8d298b6 HEAD -- contracts app scripts` is empty. Spot-checked against the source: `savings_vault.cairo` blob `cd6abb2` matches the review, and R10-1..3 match the code and spec lines cited. `scripts/verify.sh` on the merged tree: **RESULT: OK** (106 snforge, 71 files / 971 vitest, 22 enable-ci, lint, typecheck, build). `scripts/verify.sh e2e` not re-run in this step (the reviewer's run on `8d298b6`: OK, savings smoke 11/11, rotating 12/12, Chromium 1/1). The STATUS lines the branch dropped are kept in the [archive appendix](archive/STATUS-history.md#appendix-text-removed-from-docsstatusmd-after-2026-11-30).
- **Local `main` synced with GitHub (2026-12-01 finish step):** worker branch `ai-panel/17d912c8-1-1` (read-only review of the owner's 52 commits, PRs #1–#10) fast-forwarded local `main` from `efa8f6c` to `origin/main` `0db8ebf`; no conflicts, no code change by the agent. After `npm ci` (new dependency `geist`), `scripts/verify.sh` on `0db8ebf`: **RESULT: OK** (106 snforge, 71 files / 971 vitest, enable-ci tests, lint, typecheck, build). `scripts/verify.sh e2e` not re-run.
- **PR #10 merged into `main` (2026-12-01, owner's approval):** the three Codex review fixes, as `dc55cfd`. `scripts/verify.sh` on `main`: **RESULT: OK** (106 snforge, 71 files / 971 vitest, enable-ci tests, lint, typecheck, build); before the merge `scripts/verify.sh e2e` on the branch (devnet and savings smoke, deploy, demo seed, app devnet integration, Playwright Chromium): **RESULT: OK**. Hosted CI on `dc55cfd`: **success**: https://github.com/binharold/altinginibe/actions/runs/46599038778. No pull request is open.
- **PR #9 merged into `main` (2026-11-30, owner's approval):** security review R9 plus the R9-1/R9-2 session fix and R9-4, as `ec0c923`. `scripts/verify.sh` on `main`: **RESULT: OK** (106 snforge incl. the 30 `SavingsVault` tests from PR #4, 69 files / 957 vitest, enable-ci tests, lint, typecheck, build). Hosted CI on `ec0c923`: **success**: https://github.com/binharold/altinginibe/actions/runs/46535688446. No pull request is open. PR #4 (`SavingsVault`) was merged by the owner on GitHub earlier the same evening; its independent review is recorded in R10.
- Older merge and verification notes (PRs #1 to #8, Sepolia round 2, docs cleanup, R8): [archive/STATUS-history.md](archive/STATUS-history.md#moved-from-statusmd-2026-12-01).
- Per-finding status: [reviews/R8-owner-review-response.md](reviews/R8-owner-review-response.md) and [reviews/R7-owner-audit-response.md](reviews/R7-owner-audit-response.md). Review index: [reviews/README.md](reviews/README.md).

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
| A-8 paymaster quota, upstream timeout, and `no-store` | Fixed | Timeout and no-store (PR #2); per-account quota (PR #6); shared daily budget and early exit when passive (PR #12). The proxy stays passive. |
| F-2 Vercel and Netlify both supported | Deferred | Not in scope yet. |
| F-3 docs pile, `SECURITY.md`, `docs/archive/` | Done (PR #12) | `docs/archive/` created in the 2026-11-30 docs cleanup; root `SECURITY.md` added 2026-12-01. |
| F-4 large mock layer | Deferred | Existing guard: no production `mock.ts` imports (R7 D-8 scan test). |
| "Verify my name" button | Done (PR #12) | One tap on the forming screen (2026-12-01 audit, Bulgu 1); the background re-claim after `request_join` stays. Check it on the phone. |
| G4 revocable / expiring invites | Deferred | Product decision first: the invite code also lets existing members read names (DECISIONS 2026-12-01). |

Other deferred items (reasons in the response docs): R7 XCF-7, XCF-8, XST-3, XST-7..9,
XR4-3..6, organizer-signed invites (needs a contract change), live AVNU test (needs
`PAYMASTER_API_KEY`), npm audit `zod`, the RFP gaps from the owner review section 4 (response doc section 3).

Latent, test/mock only (from the R8 round-5 clock scan, no chain-mode bug):
`mockService.test.ts` start test with fixed `2027-04-05` (mock `startCircle` has no 24 h check),
`e2e/sepolia-read.sepolia.ts` fixed `E2E_DEADLINES` vs the real clock, mock seed `2027-01-01` plus
real-clock `late` in `MockCircleService.contribute`.

## Owner actions

- Close PRs #11 and #14 on GitHub: both are superseded and their fixes are on `main` (PRs #12, #13, #15 and #16). Closing them was not part of the review request, so the agent left them open.
- Phone passkey test on Sepolia (iOS Safari / Android Chrome): Cartridge gasless create, join, pay and test USDC (A-9); check the console for CSP report-only messages.
- STRK20 private mode (beta, draft PR): manual test with Ready and with Xverse on Sepolia ([STRK20_PRIVATE_MODE.md section 7](STRK20_PRIVATE_MODE.md#7-manual-test-steps-sepolia-real-wallet)); decide the token route if the wallets refuse mUSDC (section 5); keep `NEXT_PUBLIC_PRIVATE_MODE` unset on public deployments until then.
- A-9 on the live site: N-2 Netlify header spoof (two live tries) and R8-BUG-02a (Forming "retry" re-sends a join request; the create-page cause is fixed by PR #12, Bulgu 5).
- First Netlify deploy plus the post-deploy checks in [DEPLOY.md](DEPLOY.md#after-the-first-netlify-deploy); configure Redis (`UPSTASH_REDIS_REST_*` or `KV_REST_API_*`).
- Before ever enabling `PAYMASTER_API_KEY`: set `PAYMASTER_FORWARDER_ADDRESS` from AVNU and a spending cap in the provider's dashboard (the per-account quota and the shared daily budget are in place).
- If the repository is made public: enable GitHub private vulnerability reporting (`SECURITY.md` points to it; agents may not change GitHub settings).
- Revoke the GitHub PAT at https://github.com/settings/tokens if it was ever pasted into a chat.
- Commit e-mail with local host name (low; fixing it needs a history rewrite, which agents may not do).
- Counsel review ([LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md) section 5) and an external human security audit before any mainnet plan.
- Step-by-step owner instructions (Turkish): [MORNING.md](MORNING.md).
