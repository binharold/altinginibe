# DECISIONS

One line per decision. Format: `YYYY-MM-DD | area | decision (reason)`. Newest at the bottom.
Workers append here when they make a choice under uncertainty.

- 2026-11-28 | product | Match the StarkWare idea page "Savings circle vaults the organizer holds, not you" exactly; the 7 red lines in PLAN.md are fixed (source of truth for scope).
- 2026-11-28 | custody | No admin, owner, backup, pause, upgrade or sweep key in any contract; only the organizer's account controls a vault (red line 1).
- 2026-11-28 | fees | MVP is free; any future fee is a flat software fee, never a % of the pot (red line 2).
- 2026-11-28 | order | Payout order is set by the organizer from the group's agreement before start and is immutable after `start`; no lottery or random draw (red line 3). (superseded 2026-11-29 by D3)
- 2026-11-28 | access | Invite-only via links shared on WhatsApp, Telegram or SMS; no public listing, search or matching (red line 4).
- 2026-11-28 | product | No bidding / auction for early payout (red line 5).
- 2026-11-28 | product | No yield, interest or DeFi integrations (Vesu, Endur, etc.); no points or credits convertible to money (red line 6).
- 2026-11-28 | compliance | Country blocking at the app edge via the host's IP country header and `BLOCKED_COUNTRIES` env var, default `IN,GH,ZA` (red line 7; contracts stay country-agnostic).
- 2026-11-28 | contracts | Cairo 2.x + Scarb + Starknet Foundry + OpenZeppelin Cairo; versions verified from current docs by the contracts worker.
- 2026-11-28 | contracts | `CircleFactory.create_circle(token, member_count, contribution, period_kind)` deploys one `CircleVault` per circle with the caller as organizer; factory has no owner and no upgrade. Details: [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md). (superseded 2026-11-29 by D6)
- 2026-11-28 | contracts | Vault lifecycle: Forming -> Active -> Completed, or Forming -> Cancelled before start.
- 2026-11-28 | contracts | Joining is `request_join` then organizer `approve_member`; invite secret is checked off-chain so it is never public on-chain. (superseded 2026-11-29 by D7)
- 2026-11-28 | contracts | Organizer calls `set_payout_order` then `start` while Forming; the order cannot change after start. (superseded 2026-11-29 by D3)
- 2026-11-28 | contracts | `contribute(round)` pulls the exact contribution via `transferFrom`; double payment and wrong amount are rejected; payments after the deadline are accepted and flagged late until the fixed grace window closes (see [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md#lifecycle-and-accounting)). (superseded 2026-11-29 by D2)
- 2026-11-28 | contracts | Pot is pushed to the round recipient when the last contribution lands; otherwise anyone may call `settle_round` after deadline + grace to pay out what was collected; later `pay_arrears` transfers go directly to that round's original recipient. (superseded 2026-11-29 by D1)
- 2026-11-28 | contracts | Exit is free before start; after start a member may exit only while their own slot is still in the future (rules in [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md#lifecycle-and-accounting)). (superseded 2026-11-29 by D8)
- 2026-11-28 | contracts | ReentrancyGuard plus checks-effects-interactions on every token transfer; pot = contribution x payers, so no division and no rounding.
- 2026-11-28 | contracts | docs/CONTRACT_INTERFACE.md is the single source of truth for functions, events and errors; other docs link to it instead of copying.
- 2026-11-28 | security | Any change touching contracts is reviewed by a different account than its author (no admin key means bugs are permanent).
- 2026-11-28 | wallet | Login and gasless transactions through Starkzap SDK (email/passkey) with an AVNU or Cartridge paymaster; API keys only from env vars; fall back to a local test wallet when no key is set.
- 2026-11-28 | app | Next.js + Tailwind + i18n, mobile-first PWA; UI English only for now with i18n ready for more locales.
- 2026-11-28 | app | Times are stored on-chain as UTC unix seconds and rendered in the user's local timezone.
- 2026-11-28 | data | Invite codes, display names and contact info stay off-chain; money and circle rules stay on-chain.
- 2026-11-28 | networks | starknet-devnet end-to-end first, then Sepolia; never mainnet; mock USDC on testnets.
- 2026-11-28 | secrets | Testnet keys only under `~/.altinginibe-secrets/` with chmod 600; never commit keys, seeds or .env files.
- 2026-11-28 | risk | "Recipient runs away" is handled by social trust in the MVP; next version explores non-debt, non-interest options (recipient-last for new members, refundable deposit in the vault, in-group reputation, organizer vouching). (superseded 2026-11-29 by 2026-11-29 risk line)
- 2026-11-28 | privacy | STRK20 privacy and date-locked savings mode are next-version features, not MVP.
- 2026-11-28 | brand | Five brand-name proposals in PLAN.md are unverified; trademark and domain checks pending before any public use.
- 2026-11-28 | docs | Product, code and docs in English; owner-facing reports and docs/MORNING.md in simple Turkish.
- 2026-11-28 | docs | The RFP page's market figures and partner user counts are not repeated in our docs (they are third-party claims we have not verified).
- 2026-11-28 | contracts | Periods are fixed: weekly = 7 days, monthly = 30 days; grace is a fixed 86400 s; start time is the block timestamp of `start()` (no start-time or grace parameter at creation). (superseded 2026-11-29 by D4)
- 2026-11-28 | contracts | Phase 0 vault write methods revert with `NOT_IMPLEMENTED`; the lifecycle is implemented in Phase 1 against CONTRACT_INTERFACE.md.
- 2026-11-28 | contracts | The organizer is not a member by default; to take part they request and get approved like everyone else. MVP fees are zero.
- 2026-11-28 | tooling | Pin Scarb/Cairo 2.22.0, Starknet Foundry (snforge, sncast) 0.65.0, starknet-devnet 0.12.0 and Universal Sierra Compiler 2.11.0 in `contracts/.tool-versions`; installed user-local (starkup / upstream release archives).
- 2026-11-28 | contracts | Pin `starknet` and `assert_macros` 2.22.0, OpenZeppelin Cairo 4.0.1 and `snforge_std` 0.65.0; commit `Scarb.lock` for reproducible builds.
- 2026-11-28 | tooling | `setup.sh` prefers pins in `contracts/.tool-versions` (asdf, else official Scarb installer and `snfoundryup`); starkup is only a fallback when no pins exist and a tool is missing.
- 2026-11-28 | tooling | `setup.sh` refreshes `universal-sierra-compiler` when missing, after a Starknet Foundry (re)install, or with `SETUP_UPDATE_USC=1` (a stale USC breaks `snforge test`).
- 2026-11-28 | tooling | starknet-devnet falls back to `cargo install starknet-devnet --locked` when neither asdf nor starkup provides it.
- 2026-11-28 | tooling | `verify.sh [all|contracts|app]` is the single check entrypoint, shared by local runs and CI.
- 2026-11-28 | tooling | `verify.sh` reports a missing app npm script as SKIP (not FAIL) and forces a single vitest run (`npm test -- --run`).
- 2026-11-28 | tooling | `verify.sh` fails instead of auto-installing when `app/node_modules` is missing, to stay fast and deterministic; run `scripts/setup.sh` first.
- 2026-11-28 | ci | CI uses `software-mansion/setup-scarb@v1` and `foundry-rs/setup-snfoundry@v4` with `contracts/.tool-versions`, Node 22 with npm cache keyed on `app/package-lock.json`, and a shellcheck job for `scripts/*.sh`; no secrets in CI.
- 2026-11-28 | ci | The CI workflow is staged at `scripts/ci/github-ci.yml` (not `.github/workflows/`) because the GitHub token lacks the `workflow` scope; move it back once the scope is granted (see MORNING.md).
- 2026-11-28 | secrets | `.gitignore` ignores `*account*.json` and `*keystore*.json`; app files must not use those names.
- 2026-11-28 | app | Next.js 16.4.6 (App Router, TypeScript, `src/`), Tailwind CSS v4, ESLint, `next-intl` 4.16.2 and Vitest 5.1.2; `@types/node` ^22 for the Vitest 5 peer range.
- 2026-11-28 | app | Keep `src/middleware.ts` for `x-vercel-ip-country` blocking for now; migrating to Next.js 16 `proxy.ts` is deferred. (superseded 2026-11-29 by the Phase 0 final proxy line)
- 2026-11-28 | app | Next.js `cacheComponents` is disabled so `next-intl` server helpers and dynamic invite/join routes build without extra Suspense boundaries.
- 2026-11-28 | app | Hand-written `public/sw.js` and `manifest.webmanifest` with SVG icons instead of a PWA plugin (fast, dependency-light build).
- 2026-11-28 | app | Mock `CircleService` uses `sessionStorage` in the browser and an in-memory seed on the server until real contract calls land.
- 2026-11-28 | wallet | Wallet/paymaster configuration comes from env vars with automatic fallback to the local mock wallet when Starkzap or paymaster keys are unset; the paymaster key is being moved server-side (final env names in round 3). (superseded 2026-11-29 by 2026-11-29 wallet env names)
- 2026-11-28 | ramps | Production targets Circle's native USDC on Starknet (address in RAMPS.md); devnet/Sepolia use mock USDC; never mix in bridged `USDC.e`.
- 2026-11-28 | ramps | Fiat on/off-ramps stay external and non-custodial (hosted widget or deep-link handoff), driven by a configurable per-country routing table.
- 2026-11-28 | ramps | MVP ramp UX is USDC-only (no ETH/STRK gas purchase prompt) because the paymaster sponsors gas.
- 2026-11-28 | ramps | Treat QA, KW, SA, OM and PK as bring-your-own-USDC (or counsel-gated) until local ramp rails and legality are verified.
- 2026-11-28 | legal | The IN, GH, ZA blocklist section in LEGAL_QUESTIONS.md is a configurable placeholder pending counsel; no legal conclusions are asserted.

## 2026-11-29: decisions after contract review round 2 ([docs/reviews/F0-contracts-review.md](reviews/F0-contracts-review.md))

The interface below is the target for round 3; [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md) is being revised to match and the vault lifecycle is not implemented yet.

- 2026-11-29 | contracts | D1: Closing a round (automatically on the last required payment, or permissionless `settle_round` after close) only records `payout_owed[r]`; permissionless `release_payout(r)` transfers it once to `recipient(r)`; the client bundles `release_payout` after the last `contribute` (review F-01: a failing transfer must not deadlock the circle). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | contracts | D2: Rounds are independent (per-round total, payers, settled, `payout_owed`); `contribute(r)` is allowed iff `opens_at(r) <= now < closes_at(r)` and r is not settled; rounds settle strictly in order; `opens_at(1) = started_at`, `opens_at(r) = deadline(r-1)`, `closes_at = deadline + 86400` grace; the late flag is informational only (review F-02, F-13). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | contracts | D3: The group sets the order: the organizer proposes `set_payout_order(order, deadlines)` while Forming (bumps `order_version`, clears confirmations); every approved member calls `confirm_order(order_version)`; `start()` requires all confirmed; any approve, remove, leave or new order bumps the version (red line 3, review F-03). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | contracts | D4: The schedule is explicit deadlines computed client-side in the circle's home timezone and validated on-chain: strictly increasing; spacing Weekly 7 d +/- 1 h, Monthly 28 d - 1 h .. 31 d + 1 h; at start the first deadline is >= 1 day and <= max spacing away (review F-08). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | contracts | D5: `MAX_MEMBERS = 30` (vault constructor); `member_count` becomes `member_capacity`; `start` is allowed with 2 <= approved <= capacity; `size` = approved at start = number of rounds (review F-05, F-10). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | contracts | D6: Token is fixed per factory: `CircleFactory` constructor `(vault_class_hash, token)`; `create_circle(member_capacity, contribution, period_kind)`; factory `is_circle(vault)`; vault `factory()` view; no enumerating views (red line 4, review F-06, F-07). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | contracts | D7: The organizer may `reject_request` / `remove_member` while Forming; the invite secret stays off-chain (organizer-signed invites are a later option) (review F-10, F-15). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | contracts | D8: The recipient is exempt from paying their own round; exit after start only while the member's own slot is in the future, effective next round, slot forfeited, no refunds, debts remain (review F-09, F-16, F-24). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | contracts | D9: Event fields `member` and `round` are `#[key]`; `OrderSet` emits `order_version` + `order_hash`, not the full list (review F-05, F-11). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | contracts | D10: Rounds are `u16` everywhere; time math in `u64`; snake_case `IERC20` calls; the client approves exactly one contribution, never unlimited (review F-14, F-18, F-19). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | custody | D11: Trust boundary: neither the operator, its backend nor any API key may be able to sign for user accounts; the paymaster only sponsors calls the user signed; the signer mode is chosen after research (red line 1, review F-04). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | ops | D12: An app-run keeper may call `settle_round` / `release_payout` with no special rights; Phase 3+ (review F-12). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | wallet | Final env names: `NEXT_PUBLIC_STARKZAP_APP_ID` (public); `PAYMASTER_API_KEY` and `PAYMASTER_URL` (server-only, read only in `app/src/app/api/paymaster/route.ts`, never `NEXT_PUBLIC_`); the route returns HTTP 501 when the key is unset.
- 2026-11-29 | risk | "Recipient runs away" stays social trust in the MVP; next-version options (none debt, none interest) are listed in [docs/reviews/F0-contracts-review.md](reviews/F0-contracts-review.md#if-the-recipient-runs-away-next-version-options-not-debt-not-interest) and summarized in PLAN.md section 6.
- 2026-11-29 | app | Mock data keeps `startedAt = 0` for Forming circles with a UI-only `plannedStartAt`, matching the contract invariant until `start()`.
- 2026-11-29 | app | The home summary line is rendered from the i18n template `home.summaryLine`; invite sharing uses pure WhatsApp/Telegram/SMS URL builders plus the Web Share API when available.
- 2026-11-29 | app | UI copy must not contain red-line words ("interest", "yield", "lottery", "bidding"), even negated; an i18n test enforces it.
- 2026-11-29 | app | Money is handled as 6-decimal base units with `BigInt`/string arithmetic only (no floating point).
- 2026-11-29 | app | App date math still uses the round-2 model (fixed 30-day monthly, `started_at + r * period`); it is aligned with D2/D4 in round 3. (superseded 2026-11-29: round 4 app fixes use explicit deadlines, A-07)
- 2026-11-29 | tooling | `scripts/devnet-smoke.sh` runs a throwaway `starknet-devnet` (seed 42, one predeployed account, port 0 on 127.0.0.1, chain id TESTNET) with logs and the account file in a private temp dir removed on exit.
- 2026-11-29 | tooling | `verify.sh e2e` is opt-in and runs `scripts/devnet-smoke.sh`; it prints SKIP and exits 0 when `starknet-devnet` is missing; `verify.sh all` (and CI) stays fast without devnet.
- 2026-11-29 | docs | Worker notes in `docs/notes/` (devnet, app-qa) were folded into DECISIONS/STATUS/MORNING and deleted; research notes had already been folded in round 2.

## 2026-11-29: round-3 integration (`ai-panel/eae63fec-4-1`)

D1–D12 above are all present; round 3 (`ai-panel/eae63fec-3-2`) refined them as follows (details in [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md) and [reviews/F0-review-response.md](reviews/F0-review-response.md)).

- 2026-11-29 | contracts | D1 refined: closing a round never calls the token; `release_payout(r)` runs in its own transaction and may be retried by anyone after completion, so a failed payout cannot roll back settlement (review F-01).
- 2026-11-29 | contracts | D2 refined: a fully funded later round waits behind its predecessor and closes during bounded, in-order cursor advancement (review F-02).
- 2026-11-29 | contracts | D3 refined: the confirmation version covers roster, order and deadlines; a pending applicant withdrawing does not invalidate member consent, only an approved member's departure does (review F-03).
- 2026-11-29 | contracts | D8 refined: an exit after start takes effect after the latest scheduled opening, keeps past debts and forfeits the future slot without refunds (review F-09, F-24).
- 2026-11-29 | contracts | Lifecycle writes still revert in Phase 0; the refined spec is implemented in Phase 1 and needs an independent review by a different account (in progress for 3-2).
- 2026-11-29 | signer | Primary signer: Cartridge Controller passkey (WebAuthn, key stays on the user's device); devnet/tests use `StarkSigner`; never Privy server-managed wallets (operator could sign); Privy user-owned email wallets deferred pending counsel and Starknet policy support ([research/AUTH_PAYMASTER.md](research/AUTH_PAYMASTER.md)). Email login therefore stays an open MVP item.
- 2026-11-29 | paymaster | Code the paymaster against the SNIP-29 `PaymasterRpc` interface: Cartridge policy-based sponsorship for Cartridge sessions, AVNU sponsored mode only behind `/api/paymaster` with a strict server-side contract and selector allowlist (also review A-03) ([research/AUTH_PAYMASTER.md](research/AUTH_PAYMASTER.md)).
- 2026-11-29 | usdc | Circle native USDC on Starknet can blocklist, pause and upgrade (verified ABI); the D1 pull-style `release_payout` already keeps one blocked recipient from stalling the circle; a `SafeDispatcher` catch is optional hardening left to the Phase 1 contract author and reviewer ([research/STARKNET_FACTS.md](research/STARKNET_FACTS.md)).
- 2026-11-29 | usdc | Vaults use snake_case ERC-20 entrypoints with 6 decimals; Circle native USDC exposes both snake_case and camelCase (matches D10).
- 2026-11-29 | network | Starknet 0.14.4 limits (calldata 5,000 felts; event data 300 felts, keys 50) are well above our needs; research suggested a cap of <= 50 members, we keep the stricter D5 cap of 30 ([research/STARKNET_FACTS.md](research/STARKNET_FACTS.md)).
- 2026-11-29 | app | Accepted from round 3 app notes: one file for contract names (`app/src/lib/contract/names.ts`), client-side deadlines in the home timezone validated against D4 bounds, invite links `/join/<vault>?code=<code>` checked with `factory.is_circle`, exact single-contribution approve with `[approve, contribute, release_payout]` only for the final payer, mock persona switcher for Forming. App review A-01..A-07 is being fixed in round 4.
- 2026-11-29 | security | Review A-02 confirmed from RAMPS.md sources: the app's `MOCK_USDC_ADDRESS` equals Starknet mainnet bridged `USDC.e` (`0x053c9125…ecf368a8`); it must be replaced in round 4 (app only).
- 2026-11-29 | docs | 3-4 was based on the round-2 docs, so RAMPS.md and LEGAL_QUESTIONS.md merged without add/add conflicts; RAMPS.md was unchanged by 3-4 and LEGAL_QUESTIONS.md took 3-4's added questions; the keeper question now names `settle_round` / `release_payout`.

## 2026-11-29: Phase 0 final (`ai-panel/eae63fec-5-1`)

Superseding lines asked for by contract review C-02 ([reviews/F0-contract-review-r3.md](reviews/F0-contract-review-r3.md#c-02-medium-decisionsmd-contradicts-the-spec)). The old 2026-11-28 lines above stay for history and are marked "superseded"; [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md) wins on any conflict.

- 2026-11-29 | contracts | Supersedes the 2026-11-28 push-payout line: closing a round makes no token call and only records `payout_owed[r]`; a separate permissionless `release_payout(r)` transfers it (D1, review F-01). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | contracts | Supersedes the 2026-11-28 `create_circle(token, ...)` line: the token is fixed per factory (`CircleFactory` constructor `(vault_class_hash, token)`), `create_circle(member_capacity, contribution, period_kind)` has no token parameter (D6, review F-06). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | contracts | Supersedes the 2026-11-28 "monthly = 30 days, fixed grace, start-time = `start()` block" line: the schedule is explicit calendar deadlines proposed with the order, validated on-chain against D4 spacing bounds, plus 86400 s grace per round (D4, review F-08). See [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).
- 2026-11-29 | contracts | Supersedes the 2026-11-28 exit line: the exit rule is the one in [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md#lifecycle-and-accounting) (free in Forming; after start only while the member's own slot is in the future, effective after the latest scheduled opening, slot forfeited, no refunds, past debts remain) (D8, review F-09, F-24).
- 2026-11-29 | contracts | C-01 accepted for Phase 1: at release of round r, net the recipient's unpaid earlier rounds into those rounds' `payout_owed` (move `c` per unpaid round j from `payout_owed[r]` to `payout_owed[j]`, mark paid, emit `ArrearsPaid`), as the round-3 review describes; listed in CONTRACT_INTERFACE.md "Accepted review findings (Phase 1 MUST)".
- 2026-11-29 | contracts | C-03, C-04 and C-11 are must-do before the Phase 1 lifecycle implementation; signatures, events and errors in CONTRACT_INTERFACE.md are unchanged in Phase 0 final (contract changes need an independent reviewer).
- 2026-11-29 | networks | Sepolia deploy deferred: the official faucet (https://starknet-faucet.vercel.app/) requires a Cloudflare Turnstile CAPTCHA, which agents must not solve; the deployer stays at balance 0 until the owner funds it ([research/R4_CHECKS.md](research/R4_CHECKS.md)).
- 2026-11-29 | app | Country gate lives in `app/src/proxy.ts` (Next.js 16 proxy, Node.js runtime, no `runtime` config) calling `src/lib/countryGate.ts`; `middleware.ts` was removed in the round-4 app fixes (A-06, R4_CHECKS section 3).

- 2026-11-29 | git | Phase 0 lands on `main` by fast-forwarding to `ai-panel/eae63fec-5-1`, which already contains every finished branch; `ai-panel/f0-a-tooling` is superseded (CI staged at `scripts/ci/github-ci.yml`, its notes folded into AGENTS.md and this file), so it is not merged on its own.

## 2026-11-29: Phase 1 vault contract (`ai-panel/5dc90be5-1-2`)

- 2026-11-29 | contracts | C-01 netting runs when a round closes (fill or partial settle), not at release: debts are fixed once earlier rounds are settled, so one place is enough and `release_payout` stays a pure transfer; `RoundSettled.amount` is the net `payout_owed`.
- 2026-11-29 | contracts | Netting stops as soon as the remaining pot is below one contribution; uncovered debts stay voluntary `pay_arrears` (safest: never blocks a release, never creates debt-like state).
- 2026-11-29 | contracts | C-03 solved with two views (`order_hash`, `proposed_schedule`) instead of a new `confirm_order(version, hash)` signature: the version already identifies exactly one proposal and the app's call builder stays unchanged.
- 2026-11-29 | contracts | Check order: reentrancy guard, phase, organizer, round range, then row preconditions; in Forming a round argument therefore fails `WRONG_PHASE` first.
- 2026-11-29 | contracts | An already-exited member calling `leave` gets `BAD_MEMBER` (they are no longer an active member), not `EXIT_LOCKED`.
- 2026-11-29 | contracts | Re-confirming the same version is a no-op without a second `OrderConfirmed` event.
- 2026-11-29 | contracts | `set_payout_order` does not check the first deadline against "now"; `start` does (spec), so a proposal can be prepared early.
- 2026-11-29 | contracts | Every lifecycle write (not only token paths) holds the OZ reentrancy guard; views are not guarded.
- 2026-11-29 | contracts | C-05/C-09 (on-chain invite gate, request spam) not changed in Phase 1: pending requests have no rights and never touch consent (tested with 50 requests); a rejected address may request again.
- 2026-11-29 | tests | C-11 placeholders replaced by real tests; a test-only `TestToken` (pause, blocklist, false return, short/extra/no-op delta, armed reentry) is deployed directly, never through the factory.
- 2026-11-29 | tests | Gas budget per heavy call = 500,000,000 Sierra gas, half of the smallest `execute_max_sierra_gas` (1,000,000,000) found in the versioned constants inside snforge 0.65 / starknet-devnet 0.12.
- 2026-11-29 | networks | Sepolia still unfunded (read-only `balanceOf` = 0 on 2026-11-29); deploy skipped, devnet used end to end.
- 2026-11-29 | tests | Ported candidates that repeat an existing 1-2 test (1-3 `empty_round_settles_at_zero`, `full_three_member_circle_pays_everyone_exactly`) only as their unique assertions inside the existing test, not as new tests.
- 2026-11-29 | contracts | F1-02/F1-03/F1-04 from `docs/reviews/F1-vault-review.md` accepted as Info with no MVP code change; the app must check `phase() == Phase::Forming` before showing `is_pending` (F1-03).
- 2026-11-29 | git | Phase 1 was a race, so only the best branch `ai-panel/5dc90be5-3-1` was fast-forwarded into `main`; losing race branches stay local and unmerged (their good tests arrived via `2-1`).
- 2026-11-29 | app | F2-A: wallet modes are `mock` (default), `devnet` and `starkzap`; `NEXT_PUBLIC_STARKZAP_APP_ID` is dropped because Starkzap 4.0.1 `SDKConfig` and its Cartridge docs need no app ID or API key ([notes/f2-app.md](notes/f2-app.md)).
- 2026-11-29 | app | F2-A: the devnet local test wallet is enabled only when network=devnet AND the RPC answers `devnet_getConfig`; keys come from `devnet_getPredeployedAccounts` at runtime, live in memory only, and `lib/wallets/devnetWallet.ts` is the single file allowed to build an `Account` from a key (guarded by `securityBoundaries.test.ts`).
- 2026-11-29 | app | F2-A: starkzap mode signs in with Cartridge Controller passkey only on Sepolia; on devnet it falls back to the local test wallet, and on Sepolia without Cartridge the app stays read-only (no mock fallback).
- 2026-11-29 | app | F2-A: Cartridge session policies cover `factory.create_circle`, token `approve` and the 13 vault writes for vaults this device already knows; a new vault is added by reconnecting (user re-approves) instead of any wildcard policy.
- 2026-11-29 | app | F2-A: email sign-in stays disabled ("coming soon"): Privy is forbidden (backend in the signing path) and the Starkzap/Cartridge docs do not state who holds the key behind Cartridge social login, so no email/social signer was confirmed operator-proof.
- 2026-11-29 | app | F2-A: the final payer's bundle is `[approve(exact), contribute(r), release_payout(r)]` only when r is the head round, this payment fills it, and the predicted C-01 net payout is > 0; if that bundle fails the app retries once without the release (CONTRACT_INTERFACE predicate 6) and the paymaster allowlist accepts this 3-call shape for the same round only.
- 2026-11-29 | app | F2-A: off-chain metadata (name, home timezone, deadline time, sha256 of the invite code, display names) lives behind `/api/circles/**` with no list/search route; reads need the code in the POST body; writes are SNIP-12 (revision 1) signatures verified with the account's `is_valid_signature`, valid for 10 minutes; undeployed accounts are stored as "unverified" and never overwrite a verified name.
- 2026-11-29 | app | F2-A: the invite code stays in the `#t=` URL fragment (A-05); a `?code=` query parameter is ignored so codes never reach server logs.
- 2026-11-29 | app | F2-A: proposed deadlines are computed from the latest block timestamp (not the device clock): first deadline is the first home-timezone deadline time at least 2 days away, so members have about 1 day to confirm before `start` must happen.
- 2026-11-29 | app | F2-A: seeded demo names from `OFFCHAIN_SEED_FILE` are labelled "demo" and never "verified"; seeding runs only when both the app network and the manifest network are devnet.
- 2026-11-29 | spec | F2-INT: clarified `CONTRACT_INTERFACE.md` predicate 6 — the final contributor's multicall MAY optimistically include `settle_round` + `release_payout`, and MUST resubmit without `release_payout` if that bundle reverts so a reverting or blocked recipient can never block the last contributor; no contract change.
- 2026-11-29 | app | F2-REV: every chain read goes through withChainGuard: SN_MAIN is refused on any network, "sepolia" requires SN_SEPOLIA; the devnet test wallet additionally needs devnet_getConfig and a non-mainnet chain id, and is only dynamically imported in builds whose NEXT_PUBLIC_STARKNET_NETWORK is literally "devnet".
- 2026-11-29 | app | F2-REV: metadata writes are atomic read-modify-write (MetadataStore.update) and each signed write must carry an issued_at strictly newer than the last accepted one for the same slot (replay guard on top of the 10-minute window).
- 2026-11-29 | app | F2-REV: device-bound invites are solved by organizer-signed add_code (SNIP-12, signer == vault.organizer(), max 4 extra code hashes); old links keep working; the server still never stores a code.
- 2026-11-29 | app | F2-REV: after a failed contribution bundle the app checks has_paid before any retry and shows an existing payment as paid; only release-side errors (WRONG_ROUND, NOTHING_OWED, TOKEN_FAILED, unknown) get the one release-free retry.
- 2026-11-29 | app | F2-REV: contract deadlines are displayed in the viewer's own time zone; the circle's home-zone time is shown as a second line when it differs. Supersedes the F2-A home-zone rendering.
- 2026-11-29 | app | F2-XCHK: minor notes X-01..X-03 from `docs/reviews/F2-fix-crosscheck.md` are deferred (no red-line or custody impact; no app code change).
- 2026-11-29 | git | Phase 2 was a split task, so every Phase 2 branch (`1-1`, `1-2` -> `2-1`, `2-2` -> `3-1`, `3-2`) lands on `main` by fast-forwarding to `ai-panel/16786e4e-4-1`.
- 2026-11-29 | contracts | F3-SEC: Phase 3 independent security review (`docs/reviews/F3-contract-security-review.md`): 0 High, 0 Medium; applied defense-in-depth in `settle_round` (F3C-01/F1-04), cached the contribution in the `close_round` netting loop (F3C-02/F1-02) and added a fast-fail `INVALID_CONFIG` check in `CircleFactory::create_circle` (F3C-03); zero ABI changes.
- 2026-11-29 | e2e | F3-E2E: the opt-in browser path runs on a fresh loopback devnet deployment with isolated browser contexts per person and server-side temporary metadata.
- 2026-11-29 | e2e | F3-E2E: Playwright starts Next.js in dev mode for repeated local runs; devnet configuration is supplied through the process environment.
- 2026-11-29 | e2e | F3-E2E: Playwright DOM/network snapshots stay disabled in traces so local wallet fixture responses never land in failure artifacts.
- 2026-11-29 | scripts | F3-DOCS: one-command demo `scripts/demo.sh` wraps `scripts/devnet-up.sh --seed-demo --write-app-env` + `npm --prefix app run dev` (`DEMO_APP_PORT`, default 3000); devnet only (never Sepolia or mainnet); removes `app/.env.development.local` on exit only when that run created it.
- 2026-11-29 | docs | F3-DOCS: no `LICENSE` file yet; `README.md` says "License: to be decided by the owner" (owner decision).
- 2026-11-29 | docs | F3-GRANT: `docs/GRANT_DRAFT.md` is a draft for the owner to submit personally; every amount, target, team and contact field is an `[OWNER: ...]` placeholder and every number is traced in `docs/notes/f3-grant.md`.
- 2026-11-29 | scripts | F3-INT: default `scripts/verify.sh` stays fast without devnet; browser E2E runs via `scripts/verify.sh browser` and inside `e2e`.
- 2026-11-29 | scripts | F3-INT: when the Chromium binary is missing, `scripts/verify.sh e2e` still runs smoke, deploy, demo seed and app devnet integration and only SKIPs the Playwright step; `browser` SKIPs entirely; any other Chromium launch failure FAILs.
- 2026-11-29 | docs | F3-FINAL: README and GRANT_DRAFT red-line tables say "enforced or upheld": red lines 2, 5, 6 hold because no fee/auction/yield code exists (a flat future fee is a policy commitment), red line 7 is app/edge proxy only (DX-01, DX-07).
- 2026-11-29 | docs | F3-FINAL: invite-code wording is exact: the code stays out of page URLs, query strings and Referer headers, the client sends it in the JSON POST body to /view and /claims, and the server stores only its SHA-256 hash (DX-02, DX-03; checked in `app/src/lib/metadata/handlers.ts`).
- 2026-11-29 | docs | F3-FINAL: DEMO_SCRIPT scene 4 uses `Confirm order & dates (v4)` because three approvals plus `set_payout_order` bump `order_version` four times; the label comes from `circle.orderVersion` (DX-04). Scene 1 quotes the full en.json form labels (optional DX-13 applied).
- 2026-11-29 | scripts | F3-FINAL: `scripts/demo.sh` checks sncast/python3 up front, treats any LISTEN socket on the app port as busy (lsof; curl exit != 7 fallback) and backs up an existing `app/.env.development.local` into its temp dir and restores it on exit (DX-08, DX-09).
- 2026-11-29 | e2e | F3-FINAL: `app/playwright.config.ts` refuses to boot Next.js unless network is devnet and the RPC hostname is 127.0.0.1; `scripts/verify.sh` exports `OFFCHAIN_SEED_FILE=""` so a stale `.env.development.local` cannot inject seed data (DX-10, DX-11).
- 2026-11-29 | docs | F3-FINAL: XC-01 applied in `docs/CONTRACT_INTERFACE.md` (docs only, no contract change); XC-03/XC-04 doc nits fixed; XC-02 (factory salt-0 test) is left to the worker that owns `contracts/tests/scaffold.cairo` this round.
- 2026-11-29 | git | F3-FINAL: Phase 3 lands on `main` from `ai-panel/2efaa880-3-1` (fast-forward when `main` is still `86f29aa`), then one normal `git push origin main`, never forced.
- 2026-11-29 | sepolia | Second Sepolia account `circle-m1` (`0x149a043a71e73733b0dbac0a1d2e7e788ff5ee3f9d0d94b603e7fceed47aae9`) lives in the same mode-600 `~/.altinginibe-secrets/sepolia-accounts.json`; funded with 3 STRK from `circle-f0` (cap 5) because member calls cost well under 0.1 STRK each.
- 2026-11-29 | sepolia | The ZAN public RPC rejects `declare` with `-32603 Internal error` and publicnode's node cannot compile Sierra 1.10.0, while the Sepolia gateway accepts only Sierra 1.10.0; classes were declared once via `https://starknet-sepolia.drpc.org` from the unchanged Cairo 2.22 build (CircleVault with explicit fee bounds that fit the balance) and recorded in the manifest so `deploy-testnet.sh` skips declaring. No contract source change.
- 2026-11-29 | scripts | `demo-seed.sh --sepolia` was not idempotent (a rerun would create new circles and spend STRK); it now logs each step in `demo-sepolia.json` with a `pending` guard and a 20 STRK floor, and a completed manifest is verified read-only.
- 2026-11-29 | e2e | In a 2-member circle round 1 has one eligible payer (the recipient never owes their own round, CONTRACT_INTERFACE predicate 4), so `sepolia-e2e.sh` asserts the recipient gain equals `required_payers x contribution` (= 1 x 10 USDC) rather than 2 x contribution, and only the non-recipient contributes.
- 2026-11-29 | app | Optional `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` bounds vault event scans when no creation block is recorded (Sepolia: 18866511), and read failures show a retry message instead of "misconfigured".
- 2026-11-29 | app | Sepolia read check uses `https://api.zan.top/public/starknet-sepolia/rpc/v0_10` because `https://api.cartridge.gg/x/starknet/sepolia` answers "starknet sepolia is discontinued".

- R2: Restrict both Sepolia test runners to regular, owned mode-600 account files directly in the project secrets directory.
- R2: Keep uncertain payment submissions pending. Require a confirmed revert and an unpaid on-chain state before a fallback payment.
- R2: Keep the dashboard scoped to the requested vault and account and surface event scan failures.
- R2: Publish the reviewed Sepolia work on main and gate CI activation on three successful GitHub jobs on the separate CI branch.
- UI-3: Home actions come from one pure helper (`app/src/lib/homeActions.ts` `getHomeActions`) so each rule is unit-tested without a component-test setup or new dependency.
- UI-3: Pay shows only for a connected session whose address is an approved, non-exited member, not this round's recipient and unpaid; addresses compare by value (BigInt) so zero padding cannot hide or show the button.
- UI-3: A visitor without a wallet gets "Sign in to pay"; in starkzap mode it is a button that calls the existing passkey `connectCartridge()`, in other modes it is plain text. A connected non-member gets a read-only notice.
- UI-3: "Round not open yet" (chain time < `opensAt`) wins over every other pay state, also for visitors, because nobody can pay before the contract's TOO_EARLY gate; if a snapshot has no chain time the device clock is the fallback.
- UI-3: "Payments open" shows the viewer's local time plus the circle home-zone line via `formatDeadlineForViewer`, the same formatter as the deadline.
- UI-3: Release payout and Close round stay permissionless but are shown only with a connected wallet; Invite members only to the connected organizer.
- UI-3: The Leave section shows only to a connected approved or pending member, so visitors and non-members no longer see "You can only leave…".
- UI-3: Bottom nav height is a CSS variable (3.5rem); main gets padding = nav height + `env(safe-area-inset-bottom)` + 1rem gap, the nav itself adds the safe-area inset, and the tx toast sits above it. `viewport-fit=cover` is not turned on (would need top safe-area work too).
- UI-3: Sepolia read-check screenshots are taken by growing the viewport to the page height instead of Playwright `fullPage`, which pins fixed elements to the first viewport and drew the nav over mid-page content.
- UI-4: Viewport uses `viewport-fit=cover`; AppShell pads the sticky header (incl. Simulated banner) with `env(safe-area-inset-top)`, content/header/nav sides with the left/right insets and the bottom nav with the bottom inset (CSS vars `--safe-*`, all 0 on desktop/Android); verified only with Chromium CDP inset emulation (390×844, 47/34 px), not on a real iPhone.
- 2026-11-29 | app | Home gating: Invite CTA is shown only to the connected organizer while Forming; Pay hides at/after closesAt ("closed") and remains available to an exited member while currentRound < exitEffectiveRound (R4-01..R4-03).
- 2026-11-29 | app | Arrears & addresses: forfeited rounds are never counted as arrears (CONTRACT_INTERFACE predicate 4), and UI/domain address matching uses BigInt felt comparison rather than string equality (R4-04, R4-05).
- 2026-11-29 | app | Metadata store: fail closed on VERCEL_ENV as well as VERCEL, skip backoff after the final failed CAS attempt, and return 400/404 instead of 500 on malformed percent-encoded vault route params (R4-10..R4-12).
