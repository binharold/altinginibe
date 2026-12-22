# STATUS

Last updated: 2026-12-22. Current state only. Finished round notes and the full status history
(every phase and round, all Sepolia transactions) are in
[archive/STATUS-history.md](archive/STATUS-history.md); see [archive/](archive/README.md).

## Current state

- **2026-12-22, RFP gaps and Cloudflare:** Cloudflare Workers hosting (Netlify stays as the alternative; Next.js 16.5.3);
  a member's payment also closes overdue rounds and pays them out, one-tap "Close round", `keeper.sh --loop`;
  member-made activity record with a partner check (partner API v2); Ramp Network adapter (buy only, mainnet only, off);
  [PARTNER_OUTREACH.md](PARTNER_OUTREACH.md) drafts; plain wording, 16-digit check codes, 44 px targets, Urdu and
  Tagalog corrections. Cross-reviewed by Codex and Gemini; `contracts/` unchanged. Not verified: a real Cloudflare
  deploy, a real phone, passkey or privacy wallet, a live ramp partner.
- **Name: Crewturn** (owner's choice, 2026-12-01; [PR #19](https://github.com/binharold/altinginibe/pull/19); candidates and domain checks in
  [PLAN.md section 9](PLAN.md#9-brand-name-proposals)). The repository name, local paths and internal
  identifiers keep `altinginibe` on purpose (DECISIONS 2026-12-01 brand).
- **Product:** testnet MVP of the savings circle, end to end on a local devnet and on Sepolia with
  mock USDC; never on mainnet. `CircleFactory`, `CircleVault` and `SavingsVault` have no admin key,
  no upgrade and no sweep. The app is a mobile-first PWA in English, Urdu (right to left) and
  Tagalog, with white-label settings, the country gate (IN, GH and ZA blocked by default) and a
  passive AVNU paymaster proxy (per-account quota, shared daily budget, each signed execution
  counted once).
- **`main`:** merged on 2026-12-02: PRs #22, #23, #24 (README, owner), #25, #26 and #27, each with green CI. On 2026-12-04: PR #32 (audit fixes) and [PR #28](https://github.com/binharold/altinginibe/pull/28) (`CircleVaultV2`, the V2 invites contract, at the owner's request; not deployed), then [PR #33](https://github.com/binharold/altinginibe/pull/33) (audit fixes). The old branches are still on GitHub: removing them was stopped by the session's safety check (2026-12-01, 2026-12-02) and refused by the session's GitHub proxy (HTTP 403, 2026-12-04); it is left to the owner. The list, with restore commands, is [archive/branches.md](archive/branches.md).
- **Security reviews:** index in [reviews/README.md](reviews/README.md). Latest: [R13](reviews/R13-main-review.md)
  (one Medium, fixed in PR #18) and the full-codebase audit in PR #20 (14 fixes, no funds at risk,
  `contracts/` unchanged). Newest: the [2026-12-04 audit](reviews/audit-2026-12-04-response.md)
  (14 findings on `6eb3454`, none with funds at risk; fixes in PR #32 and PR #33 (both merged) and [PR #34](https://github.com/binharold/altinginibe/pull/34): finding 4, finding 14 (CSP enforced by default) and a full read of the wallet, STRK20 and partner code).

- **V2 invites in the app (off by default):** `NEXT_PUBLIC_INVITE_TICKETS=1` with the factory
  and class variables of a compatible CircleVaultV2 deployment. After creating a circle, the
  organizer signs a 30-day ticket for each applicant on the invite page. The link carries the
  ticket in its fragment, and the applicant joins with `request_join_with_ticket`. V2 has no
  Sepolia deployment. The real Cartridge passkey flow still needs verification. The vault
  forwards at most 128 signature felts, which the app checks before displaying the link.
- **Audit follow-up:** new metadata
  invite links expire after 30 days and organizers can replace individual links, revoking the
  previous link. Organizer write quotas count authenticated requests. The keeper saves its scan
  progress per factory, stats scans are cancelled on deadline, and the paymaster recovers a
  previously returned transaction hash without resending. The vulnerable `ws` 8.x copies were
  updated. Nested `zod` 3.x advisories remain under the currently compatible Cartridge release.

- Follow-up audit fixes: the app verifies the displayed proposal and its version at one
  block. V2 issues account-bound tickets on the invite page. Invite codes and pending
  private proofs use separate browser storage keys, and DST gaps resolve forward.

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
  Savings smoke passed 11/11. Deployed on Sepolia (below). App support: [PR #22](https://github.com/binharold/altinginibe/pull/22) (create, join,
  agree, pay, leave and release screens; devnet end to end in `savingsFlow.devnet.test.ts`).
  Author-side evidence (mutation check, devnet smoke detail) moved to
  [archive/STATUS-history.md](archive/STATUS-history.md#appendix-text-removed-from-docsstatusmd-after-2026-11-30).
- R10-1 and R10-2 are closed in the interface spec. R10-3 is closed in the app (PR #22): join requests are read and
  actionable only while Forming.

### Sepolia savings deployment (complete 2026-12-22)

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
re-verified; `--resume` refused before unlock. **Resume, 2026-12-22:**
`release_both` [`0x010c94e9…`](https://sepolia.voyager.online/tx/0x010c94e900a54d22d556fda106150bafd2cbf0e12262c07b9922e3eac30d9fb5)
paid +10000000 to each member; phase Completed, `total_saved` 0, vault MockUSDC 0
(`scripts/sepolia-savings-e2e.sh --resume`: PASS; its local manifest was rebuilt from the table above).

## Latest verified results (`main`)

- **Keeper scan progress (`fix/keeper-scan-progress`, PR open, not merged, 2026-12-19):** the keeper's factory scan no longer passes silently when a provider keeps returning empty pages with new continuation tokens (before: exit 0, no circles, the same blocks again next run). Each run fixes a verified head block and reads fixed block windows; the cursor (`block skip`, same file per network and factory) moves only past events that were completely read. Repeated or looping tokens, malformed pages, RPC errors and a page limit without progress now fail the run visibly; a page limit after progress saves it and warns. `scripts/tests/keeper.test.sh` 26/26, `shellcheck scripts/keeper.sh` clean, `scripts/verify.sh e2e` **RESULT: OK** on a temporary local devnet (the keeper paid the round 1 recipient exactly 2 test USDC; Playwright Chromium skipped, not installed). `contracts/` unchanged.
- **Status note, other branches (checked 2026-12-19, not merged into `main`):** [PR #37](https://github.com/binharold/altinginibe/pull/37) (`fix/closed-round-reminders`, head `5d08e22`) and [PR #38](https://github.com/binharold/altinginibe/pull/38) (`fix/stats-stop-on-rpc-failure`, head `a857ee2`) are open; their CI jobs (Contracts, App, Shell scripts) passed on those heads. The test counts in their own status notes were not re-run here. `fix/savings-dashboard-refresh` had no branch or pull request on GitHub, so its status is unknown.

- **Full line-by-line codebase audit & optimization pass (`fix/full-audit-security-and-optimizations`, PR #36, 2026-12-04):** audited every file across `contracts/` (clean and unchanged), `app/`, and `scripts/`. Fixed: rate-limiter cap-without-overcount (`MemoryRateLimiter`, `RATE_LIMIT_SCRIPT`, `ONCE_SCRIPT`) so refused bursts/replays cannot swallow `release()` quota refunds (plus TTL repair on capped keys and `limit <= 0` guard); `redirect: "error"` on all credentialed Redis REST fetches (`rateLimit.ts`, `redisStore.ts`, `stats.ts`); iterative JSON secret redaction in `paymasterHandler.ts` (eliminates call-stack overflow DoS on deeply nested upstream JSON and avoids `__proto__` mutation); `handleRegister` pruning dead/expired code hashes from `inviteCodeExpiresAt` and refreshing TTL on re-registration of an expired code; `GET /api/circles/[vault]/codes` `Allow: POST, PATCH` header; felt normalization of `approval.spender` in `buildControllerSessionPolicies`; `createCircle` zero-contribution & `mode === "rotating"` guards; Enter-key duplicate-vault submit guards in `create/page.tsx` and `SavingsCreateForm.tsx`; and `SavingsDashboard` forming-leaver filtering + pending withdraw support (V2 invite-ticket flows left untouched for PR #35). Optimized RPC reads (`verifyVault` mode cache, `readDetails` skipping redundant `is_confirmed` and unsettled empty-round `has_paid`, `readSavingsDetails` skipping `is_confirmed` at v0, `saved_of` pre-start, and provable `has_paid`, plus idempotent `finishSavingsSetup`). Verified with `scripts/verify.sh app` (99 files / 1222 vitest, lint, typecheck, build) and shell script tests (`enable-ci.test.sh` 22/22, `keeper.test.sh`, `bash -n`).
- **2026-12-04 audit fixes (`claude/friendly-heisenberg-ogufcr`, PR #33 open, merged with `main` after PR #32):** the paymaster's overall cap counts only valid requests (junk can no longer stop sponsored calls); sponsored quota is handed back when the upstream definitely refuses (4xx or JSON-RPC error; never the nonce); 5 sponsored new circles per account per day; a failed register after `create_circle` is retried and then finished with a "Finish setup" button instead of a second vault; a full unverified-name cap no longer blocks joins. Keeper, stats, organizer-bucket and invite-rotation findings are covered by PR #32. Details: [reviews/audit-2026-12-04-response.md](reviews/audit-2026-12-04-response.md).
- **Deep security audit hardening (`fix/security-audit-hardening`), 2026-12-02:** closed verified issues across shell scripts (RPC arithmetic injection, TLS enforcement, keeper vault pinning & head-of-line isolation), STRK20 private mode (`WalletAccountV6` account-switch detection, immutable shadow recipient, SavingsVault rejection, spent private-claim replay), server/geo/rate-limit (`Accept-Language` prototype DoS, percent-encoded `/api` path consistency, Netlify edge-meta length & `sharedLimit` downgrade, `/api/stats` RPC hang timeout, `/api/paymaster` SavingsVault isolation, metadata `savingsDeployBlock` & claim replay/rollback), Wallet/Cartridge/Partner SDK (hide fiat ramp for shadow accounts, Cartridge savings factory policy & <8 KB 4-vault policy URL, Partner mainnet USDC & custom-RPC guards), and `SavingsDashboard`/`SavingsCreateForm` (invite-only `claimMatched` filtering, identity badges, `VerifyMyName`, `eventHistoryNotice`, `SessionRefreshError` recovery). `scripts/verify.sh` **RESULT: OK** (106 snforge, 96 files / 1185 vitest, lint, typecheck, build, 22 enable-ci tests). `contracts/` audited clean and unchanged.
- **Vercel removed, 2026-12-02:** the owner cancelled Vercel; Netlify is the only hosting platform (DECISIONS 2026-12-02 hosting). Off Netlify no geo or IP header is trusted, and the old Vercel markers, headers and KV names are ignored, with tests pinning that. `scripts/verify.sh` **RESULT: OK** (106 snforge, 95 files / 1153 vitest, lint, typecheck, build) and `scripts/verify.sh browser` **RESULT: OK** (5 tests). `contracts/` unchanged.
- **Ramp rail, partner client and sign-in check, 2026-12-02:** `scripts/verify.sh app` **RESULT: OK** (95 files / 1154 vitest, lint, typecheck, build) and `scripts/verify.sh browser` **RESULT: OK** (5 tests; with the testnet `mock` ramp, **Add money** minted exactly 1,000 test USDC to the member's own wallet and **Cash out** showed the partner note). `contracts/` unchanged. In short:
  - provider-agnostic ramp rail behind `NEXT_PUBLIC_RAMP_PROVIDER`, off by default, with a testnet `mock` ([RAMPS.md section 5](RAMPS.md#5-app-integration-applibramps-2026-12-02));
  - white-label partner client v1 ([PARTNER_SDK.md](PARTNER_SDK.md));
  - email sign-in re-checked: Cartridge 0.13.16 has Google, SMS and password sign-in but no email option (DECISIONS 2026-12-02 sign-in).
- **Amounts as dollars, 2026-12-02:** member screens, reminders and share messages show "$25" instead of "25 USDC", with one USDC note (1 USDC = $1, test dollars only) on the create and join pages (owner review R8, "not crypto-looking"). `scripts/verify.sh app` **RESULT: OK** (93 files / 1145 vitest, lint, typecheck, build) and `scripts/verify.sh browser` **RESULT: OK** (4 tests; the circle flow pays "$2" and shows a "$4" pot). `contracts/` unchanged.
- **Page script policy and exact-once replay guard, 2026-12-02:** every page response carries a script policy with a fresh nonce (A-5, R9-3, G5). It is report-only until `CSP_SCRIPT_POLICY=enforce` after the phone test ([DEPLOY.md](DEPLOY.md#page-script-policy-csp_script_policy)). The paymaster's per-nonce guard is now exact once until the signed `execute_before` (R13-1 residual closed). `scripts/verify.sh` **RESULT: OK** (106 snforge, 92 files / 1137 vitest, lint, typecheck, build). `scripts/verify.sh browser` **RESULT: OK**: the new `pagePolicy.spec.ts` checks the nonce on every rendered script, with no violation on `/`, `/create` and `/stats`. A production build with `CSP_SCRIPT_POLICY=enforce` (mock mode) loaded `/`, `/create`, `/stats`, `/blocked`, `/invite` and `/join/…` with every script carrying the nonce, no CSP violation, no console error and a working create form. `contracts/` unchanged.
- **README refresh, 2026-12-02:** the [README](../README.md) now leads with a custom vector hero banner (`docs/assets/banner.svg`), status badges, Sepolia payout evidence, both savings modes, Mermaid lifecycle and architecture diagrams, the 7 RFP red lines, the round keeper and the local demo, with full deployment and review details linked.
- **Round keeper (`scripts/keeper.sh`), 2026-12-02:** a round nobody finished is settled and its collected pot released to the fixed recipient without anyone pressing a button (dry run by default, `--send` to submit; [DEPLOY.md](DEPLOY.md#round-keeper-scriptskeepersh)). `scripts/verify.sh` **RESULT: OK** (106 snforge, 90 files / 1122 vitest, lint, typecheck, build) and `scripts/verify.sh e2e` **RESULT: OK**: on devnet the script's dry run sent nothing, then `--send` settled round 1 and paid the recipient exactly the collected 2 USDC. The e2e devnet smoke tests no longer hang when the node log does not exist yet. `contracts/` unchanged.
- Older merge and verification notes: PRs #18 and #19 in [archive/STATUS-history.md](archive/STATUS-history.md#status-trim-after-pr-20-removed-2026-12-01-was-on-main-at-e2d5443); PRs #9 to #17 in [archive/STATUS-history.md](archive/STATUS-history.md#latest-verified-results-lines-moved); PRs #1 to #8, Sepolia round 2, docs cleanup and R8 in [archive/STATUS-history.md](archive/STATUS-history.md#moved-from-statusmd-2026-12-01).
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

## Open items

From [reviews/R8-owner-review-response.md](reviews/R8-owner-review-response.md) (status words as there):

| ID | Status | Note |
|---|---|---|
| A-5 enforced CSP (nonce), drop `127.0.0.1:5050` from production | Fixed | Nonce policy on every page since 2026-12-02, enforced by default since 2026-12-04 (`CSP_SCRIPT_POLICY=report` is the rollback); `127.0.0.1` only on a local devnet build. |
| A-6 `/stats` RPC cost, per-instance cache, `ArrearsPaid` in the payment count | Partly addressed in draft PR #2 | Shared Redis cache and bounded scan range implemented. Incremental indexing remains open. The API exposes contributions and arrears counts separately. |
| A-8 paymaster quota, upstream timeout, and `no-store` | Fixed | Timeout and no-store (PR #2); per-account quota (PR #6); shared daily budget and early exit when passive (PR #12); each signed execution counted once (R13-1, PR #18), exactly once until its `execute_before` since 2026-12-02. The proxy stays passive. |
| F-2 Vercel and Netlify both supported | Closed (2026-12-02) | The owner cancelled Vercel; Vercel support was removed and Netlify is the only hosting platform. |
| F-3 docs pile, `SECURITY.md`, `docs/archive/` | Done (PR #12) | `docs/archive/` created in the 2026-11-30 docs cleanup; root `SECURITY.md` added 2026-12-01. |
| F-4 large mock layer | Deferred | Existing guard: no production `mock.ts` imports (R7 D-8 scan test). |
| "Verify my name" button | Done (PR #12) | One tap on the forming screen (2026-12-01 audit, Bulgu 1); the background re-claim after `request_join` stays. Check it on the phone. |
| G4 revocable / expiring invites | In V2 on `main` ([PR #28](https://github.com/binharold/altinginibe/pull/28), merged 2026-12-04) | `CircleVaultV2`: organizer-signed tickets with expiry and revocation, plus a rejected list (C-09, XR4-1, Bulgu 9). Not deployed; the app is not wired to it yet. Before deploying: check `MAX_INVITE_SIGNATURE_LEN` (128 felts) against a real Cartridge passkey signature and that the organizer's account answers `'VALID'`. |

Other deferred items (reasons in the response docs): R7 XCF-7, XCF-8, XST-3, XST-7..9,
XR4-3..6, V2 invites on Sepolia (in the app behind `NEXT_PUBLIC_INVITE_TICKETS`; not deployed; ticket renewal and revoke screens not built), live AVNU test (needs
`PAYMASTER_API_KEY`), npm audit `zod` (re-checked in R13: still no upstream fix), the RFP gaps from the owner review section 4 (response doc section 3).

Latent, test/mock only (from the R8 round-5 clock scan, no chain-mode bug):
`mockService.test.ts` start test with fixed `2027-04-05` (mock `startCircle` has no 24 h check),
`e2e/sepolia-read.sepolia.ts` fixed `E2E_DEADLINES` vs the real clock, mock seed `2027-01-01` plus
real-clock `late` in `MockCircleService.contribute`.

## Owner actions

- Register `crewturn.com`, `crewturn.app` and `crewturn.net` (unregistered on 2026-12-01; agents cannot pay), then run a trademark search for "Crewturn" (WIPO Global Brand Database, USPTO, EUIPO) before public use. Optional: rename the GitHub repository (Settings → General; GitHub redirects the old URL; agents may not change GitHub settings).
- Phone passkey test on Sepolia (iOS Safari / Android Chrome): Cartridge gasless create, join, pay and test USDC (A-9); the page policy (CSP) is now enforced by default: check the console for `Refused to ...` messages. If sign-in or a payment breaks because of it, set `CSP_SCRIPT_POLICY=report`, redeploy with the cache cleared and tell the agent ([DEPLOY.md](DEPLOY.md#page-script-policy-csp_script_policy)).
- **STRK20 private mode (beta).** Mock-wallet tests cover wallet capability checks, invalid API responses and the rejection of reused identities across circles in one connection. Test [Ready and Xverse on Sepolia](STRK20_PRIVATE_MODE.md#7-manual-test-steps-sepolia-real-wallet) with two circles in one connection. If a wallet refuses mUSDC, decide the token route (section 5). Keep `NEXT_PUBLIC_PRIVATE_MODE` unset on public deployments until these checks pass.
- A-9 on the live site: N-2 Netlify header spoof (two live tries) and R8-BUG-02a (Forming "retry" re-sends a join request; the create-page cause is fixed by PR #12, Bulgu 5).
- First Netlify deploy plus the post-deploy checks in [DEPLOY.md](DEPLOY.md#after-the-first-netlify-deploy); configure Redis (`UPSTASH_REDIS_REST_*`).
- Before ever enabling `PAYMASTER_API_KEY`: set `PAYMASTER_FORWARDER_ADDRESS` from AVNU and a spending cap in the provider's dashboard (the per-account quota and the shared daily budget are in place).
- If the repository is made public: enable GitHub private vulnerability reporting (`SECURITY.md` points to it; agents may not change GitHub settings).
- Revoke the GitHub PAT at https://github.com/settings/tokens if it was ever pasted into a chat.
- Commit e-mail with local host name (low; fixing it needs a history rewrite, which agents may not do).
- Counsel review ([LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md) section 5) and an external human security audit before any mainnet plan.
- Step-by-step owner instructions (Turkish): [MORNING.md](MORNING.md).
