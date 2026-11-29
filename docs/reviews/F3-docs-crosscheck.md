# Phase 3 Docs, Demo & E2E Independent Fact-Check (`F3-DOCS-XC`)

- **Date:** 2026-11-29
- **Base commit:** `main` (`86f29aa`)
- **Reviewed branches (merged locally for read/run verification only):**
  - `ai-panel/2efaa880-1-1` (`app/e2e/circle.spec.ts`, `app/playwright.config.ts`, `scripts/verify.sh`, `scripts/setup.sh`)
  - `ai-panel/2efaa880-1-3` (`README.md`, `docs/DEMO_SCRIPT.md`, `scripts/demo.sh`)
  - `ai-panel/2efaa880-1-4` (`docs/GRANT_DRAFT.md`, `docs/notes/f3-grant.md`)
- **Scope:** Independent accuracy review only. No reviewed source, doc, or script files were modified.

## Verdict

**FIX BEFORE MERGE / SUBMISSION** — **4 important**, **7 minor**, and **2 nit** findings.

The core technical work is solid: all referenced file paths, contract functions, environment variables, toolchain versions, and test counts match the codebase and `docs/STATUS.md`; there are **no invented metrics, market/user figures, or instructions telling agents to change GitHub settings, create accounts, or submit applications**; `scripts/demo.sh` works cleanly on non-default ports; and the Playwright E2E test (`app/e2e/circle.spec.ts`) genuinely executes and verifies the full create → invite → join → approve → propose → confirm → start → pay → atomic payout lifecycle on-chain (`scripts/verify.sh browser` passed in 23 s).

Four important issues should be fixed before merging or submitting the grant:
1. `README.md:11` overclaims that every RFP rule is enforced in code (red lines 2, 5, 6 hold by omission/policy; red line 7 is app/edge proxy only).
2. `README.md:18` and `docs/DEMO_SCRIPT.md:38` inaccurately claim invite codes are never sent in HTTP requests / to servers (they stay out of page URLs/query strings/`Referer` headers, but the client sends the raw code in the JSON POST body to `/api/circles/[vault]/view` and `/claims`, where the server hashes it with SHA-256).
3. `docs/DEMO_SCRIPT.md:40` says the UI button shows `Confirm order & dates (v1)`, whereas after 3 member approvals + `set_payout_order`, `order_version` is `4` (`Confirm order & dates (v4)`).
4. `scripts/verify.sh:144-160` aborts the entire `e2e` target (skipping `devnet-smoke.sh`, `deploy-testnet.sh`, `demo-seed.sh`, and `test:devnet`) and exits `0` (`RESULT: OK`) if Playwright Chromium is missing.

---

## Findings table

| ID | Severity | File:Line | Problem | Exact replacement text or fix |
|---|---|---|---|---|
| **DX-01** | **important** | `README.md:11`, `README.md:16`, `README.md:21` | **Overclaim:** Line 11 states `"Every rule from the RFP is enforced in code rather than policy alone:"`. In reality, red lines 2 (flat future fee), 5 (no bidding/auction), and 6 (no yield/interest) hold because no fee/auction/yield code exists (keeping any future fee flat is policy, not on-chain enforcement), red line 7 (country blocking) is app/edge proxy only (on-chain contracts are permissionless), and red line 4 (invite-only) relies on off-chain invite codes plus organizer `approve_member` (`request_join` and `CircleCreated` events are public on-chain; `C-05`, `C-13`). | Replace `README.md:11` with: `How the MVP enforces or upholds each RFP red line (some rules are enforced on-chain, some at the web-app proxy layer, and some by deliberate omission of prohibited features):`<br>In `README.md:16`, replace the enforcement cell with: `MVP is free: the vault contains no fee logic and conserves exact contributions (assert_conserved). Keeping any future fee flat (never a percentage of the pot) is a product policy commitment stated in the UI and docs.`<br>In `README.md:21`, prefix the enforcement cell with: `App/edge proxy only (contracts are permissionless on-chain). ` |
| **DX-02** | **important** | `README.md:18` | **Factual error:** States `"Off-chain invite codes live in URL fragments (#t=..., never sent in HTTP requests)"`. While `#t=...` is never sent in the browser's `GET /join/<vault>` URL (keeping it out of URL logs and `Referer` headers), the client JS reads `#t=...` and sends the raw invite code in the JSON POST body to `POST /api/circles/[vault]/view` (`app/src/app/api/circles/[vault]/view/route.ts:16`, `app/src/lib/metadata/handlers.ts:260-271`) and `POST /api/circles/[vault]/claims`, where the server SHA-256 hashes it to match the stored hash. | Replace the second sentence of `README.md:18` with: `Off-chain invite codes live in URL fragments (#t=..., never sent in page URLs, query strings, or Referer headers; the client sends the code in the JSON POST body to /api/circles/[vault]/view and /claims, and the server stores only its SHA-256 hash). /api/circles has no list or search endpoint.` |
| **DX-03** | **important** | `docs/DEMO_SCRIPT.md:38` | **Factual error (same as DX-02):** Scene 2 voiceover says `"The secret invite code lives only in the URL fragment, never sent to our servers."` The raw code is sent in the POST body to `/api/circles/[vault]/view` and `/claims` for SHA-256 verification. | Replace that sentence in `docs/DEMO_SCRIPT.md:38` with: `"The secret invite code lives in the URL fragment so it never appears in page URLs, server access logs, or Referer headers; the server stores only its SHA-256 hash."` |
| **DX-04** | **important** | `docs/DEMO_SCRIPT.md:40` | **Wrong UI version label:** Scene 4 says `"propose order v1"`, `"Click Confirm order & dates (v1)"` (three times), and voiceover `"confirms order version 1 on-chain"`. In `contracts/src/circle_vault.cairo:246-249,266,576`, each `approve_member` calls `invalidate_order` → `bump_version()`, and `set_payout_order` calls `bump_version()` again. After approving 3 members (`#0`, `#1`, `#2`), `order_version` is `3`, and `set_payout_order` bumps it to **`4`**. The live button shows `Confirm order & dates (v4)`. | In `docs/DEMO_SCRIPT.md:40`, replace `order v1` with `order v4`, replace all three occurrences of `Confirm order & dates (v1)` with `Confirm order & dates (v4)`, and replace `order version 1` in the voiceover with `order version 4` (or `the proposed order`). |
| **DX-05** | **important** | `scripts/verify.sh:144-160` | **False-pass risk on `verify.sh e2e`:** The Chromium binary check runs at the top of `verify_e2e()` for both `TARGET == e2e` and `TARGET == browser`. If Chromium is missing (`probe == 77`), `verify_e2e()` calls `skip` and `return`s immediately, skipping `devnet-smoke.sh`, `deploy-testnet.sh`, `demo-seed.sh`, and `app devnet integration` (`npm run test:devnet`) while exiting `0` (`RESULT: OK`). | In `scripts/verify.sh:144-160`, only `return` early on `probe == 77` when `TARGET == browser`. When `TARGET == e2e`, set `chromium_missing=1`, continue running `devnet-smoke.sh`, `deploy-testnet.sh`, `demo-seed.sh`, and `npm run test:devnet`, and skip only the final `e2e: Playwright Chromium` step at line 244. |
| **DX-06** | **minor** | `README.md:42`, `README.md:57-61`, `README.md:72-85` | **Stale against Phase 3 branches:** Line 42 omits `universal-sierra-compiler` and Playwright Chromium installed by `scripts/setup.sh:112-116,142-143`; lines 57-61 omit `scripts/verify.sh browser` and Playwright Chromium in `e2e`; lines 72-85 omit `docs/GRANT_DRAFT.md`. | Update `README.md:42` to mention `universal-sierra-compiler` and Playwright Chromium headless shell; add `scripts/verify.sh browser` and mention Playwright Chromium under `e2e` in lines 60-61; add `docs/GRANT_DRAFT.md` to the Documentation index table. |
| **DX-07** | **minor** | `docs/GRANT_DRAFT.md:42`, `docs/GRANT_DRAFT.md:46`, `docs/GRANT_DRAFT.md:51`, `docs/GRANT_DRAFT.md:52` | **Precision in RFP-fit table:** (1) Line 42 header `"How it is enforced"` covers red lines 2/5/6 (absence of code / policy for future flat fee) and 7 (app/edge only). (2) Line 46 `"pot = contribution × payers"` holds for `total(r)`, while `payout_owed(r)` can be reduced by C-01 arrears netting (with total funds conserved across rounds, 0% fee). (3) Line 51 does not note that country blocking is app/edge-level only. (4) Line 52 `"release_payout bundled with the last payment"` does not clarify that bundling is an app-level optimistic multicall with independent fallback (`CONTRACT_INTERFACE.md` predicate 6). | (1) Line 42: `How it is enforced or upheld`.<br>(2) Line 46: `round total = contribution × payers (0% fee; total funds conserved across payouts and C-01 netted arrears)`.<br>(3) Line 51: prefix with `App/edge-level only (contracts are permissionless on-chain). `<br>(4) Line 52: `release_payout (optimistically bundled by the app in the last payer's multicall, with independent permissionless retry)`. |
| **DX-08** | **minor** | `scripts/demo.sh:46-55` | **Missing prerequisite checks:** Checks `starknet-devnet` (exact `0.12.0`), `scarb`, `node`, `npm`, and `app/node_modules`, but does not check `jq` (line 179 and sub-scripts), `curl` (lines 61, 154), `sncast` (used by `deploy-testnet.sh`/`demo-seed.sh`), or `python3` (used by `demo-seed.sh`). Missing tools fail late after devnet starts. | Add after `scripts/demo.sh:54`: `for cmd in curl jq sncast python3; do command -v "$cmd" >/dev/null 2>&1 || die "$cmd is missing (run scripts/setup.sh)"; done` |
| **DX-09** | **minor** | `scripts/demo.sh:61`, `scripts/demo.sh:66-70`, `scripts/demo.sh:113-115` | **Port check & `.env` backup:** (1) Line 61 `curl -fsS "$app_url/"` misses non-HTTP listeners or HTTP servers returning 4xx/5xx on `/`. (2) If `app/.env.development.local` existed before running `demo.sh` (`had_app_env=1`), `devnet-up.sh --write-app-env` overwrites it and `cleanup()` does not restore the prior file. | (1) Check port occupancy with `lsof -iTCP:"$app_port" -sTCP:LISTEN` (or treat any `curl` exit code other than `7` as port-in-use). (2) When `had_app_env == 1`, back up `app/.env.development.local` into `$demo_tmp/env.bak` and restore it in `cleanup()`. |
| **DX-10** | **minor** | `app/playwright.config.ts:3-6` | **Defense-in-depth for devnet guard:** Config checks `NEXT_PUBLIC_WALLET_MODE === "devnet"`, `METADATA_FILE`, and non-empty `NEXT_PUBLIC_STARKNET_RPC_URL`, but does not assert `NEXT_PUBLIC_STARKNET_NETWORK === "devnet"` or `new URL(rpcUrl).hostname === "127.0.0.1"` before starting `webServer` (`npm run dev`). `circle.spec.ts:12-15` enforces both before any RPC/wallet call, so no Sepolia/mainnet tx can be sent, but failing fast in `playwright.config.ts` prevents even booting Next.js against a remote RPC. | Extend the guard in `app/playwright.config.ts:3-6` to also reject `process.env.NEXT_PUBLIC_STARKNET_NETWORK !== "devnet"` and `new URL(process.env.NEXT_PUBLIC_STARKNET_RPC_URL).hostname !== "127.0.0.1"`. |
| **DX-11** | **minor** | `scripts/verify.sh:236` | **Stale `.env.development.local` leakage:** `unset OFFCHAIN_SEED_FILE` lets Next.js `npm run dev` load a stale `OFFCHAIN_SEED_FILE` if `app/.env.development.local` exists in the workspace (Next.js skips `.env*` keys only when defined in `process.env`). | Replace `unset OFFCHAIN_SEED_FILE` on `scripts/verify.sh:236` with `export OFFCHAIN_SEED_FILE=""`. |
| **DX-12** | **nit** | `docs/GRANT_DRAFT.md:64` | Section 4 lists `"passkey wallet (Starkzap SDK + Cartridge Controller) ... paymaster route"` alongside `"136 app unit tests passing"`. Clarifying inline that passkey/paymaster is wired and unit-tested (pending live Sepolia test, as noted in line 67 and Milestone 2) avoids any ambiguity for reviewers. | Change `passkey wallet (Starkzap SDK + Cartridge Controller)` to `passkey wallet (Starkzap SDK + Cartridge Controller; wired and unit-tested, pending live Sepolia test)`. |
| **DX-13** | **nit** | `docs/DEMO_SCRIPT.md:37` | Scene 1 abbreviates three form labels compared to `app/messages/en.json`: `Member capacity` (`Member capacity (2–30)`), `Contribution` (`Contribution per period (USDC)`), and `I also save in this circle` (`I also save in this circle (I request and approve my own spot)`). All other labels match `en.json` verbatim. | Optionally quote the full `en.json` labels in Scene 1. |

---

## Verification log

### 1. `README.md` & `docs/GRANT_DRAFT.md` audit
- **Paths:** Every file and directory path referenced in `README.md` (41 paths) and `docs/GRANT_DRAFT.md` (all cited paths) exists on disk.
- **Versions & numbers:** `Scarb 2.22.0`, `OpenZeppelin Cairo 4.0.1`, `starknet-devnet 0.12.0`, `Next.js 16` (`16.4.6`), `74` snforge tests, `136` app unit tests across `14` files, `12/12` devnet smoke steps, `30`-member cap, `24 h` grace (`86400`), Sepolia deployer `0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30` (`0` STRK) all match `contracts/Scarb.toml`, `contracts/.tool-versions`, `app/package.json`, and `docs/STATUS.md` on `main` (`86f29aa`).
- **No invented metrics or banned agent instructions:** Zero market-size or user numbers; all pilot targets and budget figures are `[OWNER: ...]` placeholders. No text instructs an agent to change GitHub settings, create accounts, or submit applications (repo visibility and submission are explicitly marked as owner-only actions in `docs/GRANT_DRAFT.md:3,110,195-205`).
- **Cross-references:** `docs/PLAN.md` sections 2, 4, 8, 9; `docs/LEGAL_QUESTIONS.md` section 2 question 11; `docs/RAMPS.md` corridors (`UK`, `PK`, `AE/SA/QA/KW/BH/OM`, `PH`); and `docs/DECISIONS.md` (`D11`, `fees`, `signer`) all match.

### 2. `docs/DEMO_SCRIPT.md` UI & timing check
- Checked all UI strings against `app/messages/en.json` and component code (`app/src/app/join/[id]/page.tsx`, `app/src/app/create/page.tsx`, `app/src/components/WalletBar.tsx`, `app/src/components/HomeDashboard.tsx`).
- Verified `Email sign-in (coming soon)` renders on `/join/[id]` in devnet mode (`app/src/app/join/[id]/page.tsx:236-243`).
- Verified `Software fee: Free during MVP` and custody note render on `/create` (`create/page.tsx:488-491`) and dashboard footer (`HomeDashboard.tsx:693-695`).
- Verified `Monthly Savings Circle` active circle in `scripts/demo-seed.sh` has 4 members, Round 2 active with 2 of 3 payers paid.
- Recordability: 2:40 total duration is realistic on local devnet (the full Playwright flow in `circle.spec.ts` completes create → invite → join → approve → propose → confirm → start → pay → payout in ~19 s).
- Flagged `v1` vs `v4` (`DX-04`) and the invite-code HTTP statement (`DX-03`).

### 3. `scripts/demo.sh` live run (`DEVNET_PORT=5071 DEMO_APP_PORT=3071`)
- `GET http://127.0.0.1:3071/` → **200**
- All 3 printed dashboard URLs (`forming`, `active`, `completed` `/?circle=0x...`) → **200**
- All 3 printed invite URLs (`/join/0x...`) → **200**
- Shutdown & cleanup: verified `cleanup()` stops both `next-server` (port `3071`) and `starknet-devnet` (port `5071`), frees both ports, removes `app/.env.development.local`, and removes only its own temp directories (`demo.*`, `devnet-up.*`) from `~/.altinginibe-secrets/` (existing `devnet-accounts.json` and `sepolia-accounts.json` untouched; `git status` clean). *(Note: in a non-interactive backgrounded subshell POSIX sets `SIGINT` to `SIG_IGN`, so cleanup was triggered via `SIGTERM`, which runs the same `cleanup()` trap as interactive `Ctrl-C` / `SIGINT`.)*

### 4. Playwright E2E & `scripts/verify.sh` audit + live run
- **Coverage (`app/e2e/circle.spec.ts`):** Covers create (`/create`, 3-member weekly circle, 2 USDC, organizer joins), invite (fragment `#t=...`, WhatsApp/Telegram/SMS share links), join (2 separate pages `Ben` and `Cora`), approve, propose order, verify `Start circle` disabled until all 3 confirm on-chain (`is_confirmed == 1` and `proposed_schedule` verified via RPC), start, pay (`Ben` pays → `1 of 2 payers paid` and recipient balance unchanged; `Cora` pays → `Round 2 of 3`), and atomic payout (verifies on-chain `round_info(1)`, `has_paid`, recipient balance `+4_000_000`, vault balance `0`, and `getEvents` confirming `PayoutReleased` shares `transaction_hash` with the final `Contributed` event).
- **Devnet guard:** Solid against Sepolia/mainnet transactions — `circle.spec.ts:12-15` asserts `new URL(rpcUrl).hostname === "127.0.0.1"`, `NEXT_PUBLIC_STARKNET_NETWORK === "devnet"`, and `assertChainIdAllowed("devnet", chainId)`, and `verify.sh:180,229-230` hardcodes `127.0.0.1`. (See `DX-10` for failing fast in `playwright.config.ts`.)
- **Live run (`bash scripts/verify.sh browser`):**
```text
Running 1 test using 1 worker

  ✓  1 …agree a weekly circle and the final payer releases the first pot (19.4s)

  1 passed (20.2s)

================ verify summary (23s) ================
PASS  e2e: deploy-testnet.sh
PASS  e2e: Playwright Chromium
RESULT: OK
```
- Post-run cleanup: `~/.altinginibe-secrets/` had no leftover `verify-e2e.*` directory and `git status` remained clean.
