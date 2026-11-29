# Savings Circle (ROSCA Vaults on Starknet)

An invite-only savings circle (ROSCA — *tanda, susu, pardner, stokvel, kameti*) application on Starknet, built to match the StarkWare RFP [Savings circle vaults the organizer holds, not you](https://strk20.starknet.io/rfp/savings-circle-vaults).

An organizer creates a circle with fixed rules (member capacity, USDC per round, weekly or monthly schedule), shares a private invite link, and proposes the payout order and dates. Every approved member confirms the order on-chain before the circle starts. In each round, eligible members contribute exact USDC amounts; when the last contribution closes the round, the pot is released to that round's fixed recipient.

> **Status note:** This repository is a working local devnet MVP. It has **not** been deployed to Sepolia yet (the deployer account is unfunded because the faucet requires a CAPTCHA) and is **never** deployed to mainnet.

## Product red lines & enforcement

How the MVP enforces or upholds each RFP red line (some rules are enforced on-chain, some at the web-app proxy layer, and some by deliberate omission of prohibited features):

| # | Red line | How it is enforced or upheld | Key files |
|---|---|---|---|
| 1 | **No custody** — no admin key, no backdoor, no upgrade, no sweep/rescue | `CircleVault` has no owner, admin, upgrade, pause, sweep, or rescue functions; funds move only via `contribute`, `release_payout`, and `pay_arrears`. The app backend never holds keys or signs for user accounts. | `contracts/src/circle_vault.cairo`, `contracts/src/circle_factory.cairo`, `app/src/lib/wallets/starkzapWallet.ts`, `app/src/lib/wallets/session.ts` |
| 2 | **Flat software fee** (MVP: free; never a percentage of the pot) | MVP is free: the vault contains no fee logic and conserves exact contributions (`assert_conserved`). Keeping any future fee flat (never a percentage of the pot) is a product policy commitment stated in the UI and docs. | `contracts/src/circle_vault.cairo`, `contracts/tests/common.cairo`, `app/messages/en.json` |
| 3 | **Fixed payout order up front** — no lottery, no randomness | The organizer proposes the order and explicit per-round deadlines (`set_payout_order`); every approved member must call `confirm_order(order_version)` on-chain before `start()` succeeds. No VRF or randomness exists. | `contracts/src/circle_vault.cairo`, `app/src/components/FormingConfirmationPanel.tsx`, `app/src/lib/schedule.ts` |
| 4 | **Invite-only** — no public listing, search, or matching | Joining requires `request_join` and organizer `approve_member`. Off-chain invite codes live in URL fragments (`#t=...`, never sent in page URLs, query strings, or `Referer` headers; the client sends the code in the JSON POST body to `/api/circles/[vault]/view` and `/claims`, and the server stores only its SHA-256 hash). `/api/circles` has no list or search endpoint. | `contracts/src/circle_vault.cairo`, `app/src/app/api/circles/route.ts`, `app/src/components/InviteView.tsx`, `app/src/app/join/[id]/page.tsx` |
| 5 | **No bidding / auction** for early payout | Holds because no such code exists: neither the contract interface nor the vault has any bidding, auction, or dynamic slot-reordering mechanism. | `docs/CONTRACT_INTERFACE.md`, `contracts/src/circle_vault.cairo` |
| 6 | **No yield or interest** (no Vesu, Endur, or convertible points/credit) | Holds because no such code exists: the vault interacts only with the circle's fixed ERC-20 token and never deposits into external yield protocols or issues points/credit. | `contracts/src/circle_vault.cairo`, `contracts/tests/common.cairo` |
| 7 | **Country blocking** — India (`IN`), Ghana (`GH`), South Africa (`ZA`) blocked by default, configurable | App/edge proxy only (contracts are permissionless on-chain). Request proxy blocks `IN`, `GH`, `ZA` by default (overridable via `BLOCKED_COUNTRIES`), redirects page requests to `/blocked`, returns HTTP `451` on `/api/*`, trusts `x-vercel-ip-country` only on Vercel, and fails closed in production when the header is missing. | `app/src/lib/countryBlock.ts`, `app/src/lib/countryGate.ts`, `app/src/proxy.ts`, `app/src/app/blocked/page.tsx` |

## Architecture

- **Smart contracts (`contracts/`):** Cairo 2.x with Scarb, Starknet Foundry (`snforge` / `sncast`), and OpenZeppelin Cairo. One `CircleFactory` deploys one immutable `CircleVault` per circle bound to a single ERC-20 token (`MockUSDC` on devnet/testnet). `docs/CONTRACT_INTERFACE.md` is the single source of truth for functions, events, and errors.
- **Web app (`app/`):** Mobile-first Next.js 16 + Tailwind CSS PWA with `next-intl` i18n scaffolding (English UI today, locale-ready structure). Renders deadlines in the viewer's local timezone alongside the circle's home timezone.
- **Sign-in & gasless transactions:**
  - **Local devnet:** Built-in test wallet persona switcher (`WalletBar`) using devnet predeployed accounts.
  - **Sepolia / browser:** Starkzap SDK + Cartridge Controller passkey sign-in (`app/src/lib/wallets/starkzapWallet.ts`). Email sign-in is marked **coming soon** pending non-custodial key-custody sign-off.
  - **Paymaster proxy (`app/src/app/api/paymaster/route.ts`):** Server-only `PAYMASTER_API_KEY` / `PAYMASTER_URL` (never `NEXT_PUBLIC_`), gated by a chain-backed allowlist (`app/src/lib/paymasterPolicy.ts`, `app/src/lib/paymasterHandler.ts`).
- **Off-chain metadata API (`app/src/app/api/circles/**`):** Stores circle names, home timezones, invite code hashes, and SNIP-12-verified display name claims without exposing any public list or search endpoint.
- **Country gate (`app/src/proxy.ts`):** Enforces configurable regional restrictions (`IN`, `GH`, `ZA` by default).

## Quickstart

### 1. Install toolchain and dependencies

```bash
scripts/setup.sh
```

Installs pinned Cairo/Starknet tools (`scarb`, `snforge`, `sncast`, `universal-sierra-compiler`, `starknet-devnet 0.12.0`) into user-local directories (no `sudo`), runs `npm ci` in `app/`, and installs the Playwright Chromium headless shell used by the browser test.

### 2. Run the one-command local demo (devnet only)

```bash
scripts/demo.sh
```

This starts a local `starknet-devnet` (seed 42, 10 accounts), deploys `MockUSDC`, `CircleVault`, and `CircleFactory`, seeds three demo circles (`forming`, `active`, `completed`), writes `app/.env.development.local`, and launches the Next.js app at `http://127.0.0.1:3000` (override ports with `DEMO_APP_PORT` and `DEVNET_PORT`).

Use the **Acting as** persona switcher in the header to step through organizer and member views. Press `Ctrl-C` to stop both the app and devnet and clean up temporary files.

### 3. Run verification checks

```bash
scripts/verify.sh            # all checks: contracts + app (default)
scripts/verify.sh contracts  # scarb fmt --check, scarb build, snforge test
scripts/verify.sh app        # lint, typecheck, unit tests, production build
scripts/verify.sh e2e        # opt-in: local devnet smoke, deploy, demo-seed, app integration, Playwright Chromium
scripts/verify.sh browser    # opt-in: fresh local devnet + Playwright Chromium golden path only
```

## Repository layout

```text
contracts/   Cairo 2.x contracts (CircleFactory, CircleVault, MockUSDC) and snforge tests
app/         Next.js 16 + Tailwind + next-intl mobile-first PWA and Vitest tests
docs/        Interface spec, plan, decisions, status, deploy guide, security reviews, demo script
scripts/     setup.sh, demo.sh, devnet-up.sh, demo-seed.sh, deploy-testnet.sh, devnet-smoke.sh, verify.sh
```

## Documentation index

| Document | Purpose |
|---|---|
| [docs/CONTRACT_INTERFACE.md](docs/CONTRACT_INTERFACE.md) | Single source of truth for contract entrypoints, views, events, and errors |
| [docs/PLAN.md](docs/PLAN.md) | Phased delivery plan |
| [docs/STATUS.md](docs/STATUS.md) | Verified test results, deployment status, and open items |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Architecture and product decision log |
| [docs/DEPLOY.md](docs/DEPLOY.md) | Local devnet and Sepolia deployment & demo-seeding guide |
| [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) | 2–3 minute demo video script and recording checklist |
| [docs/GRANT_DRAFT.md](docs/GRANT_DRAFT.md) | Starknet Foundation Seed Grant application draft (owner fills `[OWNER: ...]` placeholders and submits) |
| [docs/reviews/F3-fix-crosscheck.md](docs/reviews/F3-fix-crosscheck.md) | Phase 3 contract fix cross-check (`MERGE OK`) |
| [docs/reviews/F3-docs-crosscheck.md](docs/reviews/F3-docs-crosscheck.md) | Phase 3 docs, demo and E2E fact-check |
| [docs/RAMPS.md](docs/RAMPS.md) | On/off-ramp research and USDC issuer-control notes |
| [docs/LEGAL_QUESTIONS.md](docs/LEGAL_QUESTIONS.md) | Open legal and regulatory questions for counsel |
| [docs/MORNING.md](docs/MORNING.md) | Owner handoff and manual follow-up steps (Turkish) |

## Current status

Facts from [docs/STATUS.md](docs/STATUS.md) (Phase 3 integration branch, measured 2026-11-29):

- **Phase 3 done** (quality and grant file): contract hardening after an independent security review, browser end-to-end test, this README, a demo video script and a Seed Grant draft.
- **Smart contracts:** `scarb fmt --check`, `scarb build`, and `snforge test` pass (**76 passed, 0 failed, 0 ignored**), covering late payment, non-payment, post-payout default, C-01 netting, exits, double payment, wrong amounts, out-of-order withdrawals, reentrancy, rounding, final-round close, and 30-member gas bounds.
- **Web app:** `npm run lint`, `npm run typecheck`, `npm test` (**136 unit tests across 14 files passed**), and `npm run build` pass.
- **Devnet E2E:** `scripts/verify.sh e2e` passes (`devnet-smoke.sh` 12/12, `deploy-testnet.sh`, `demo-seed.sh`, app devnet integration, and Playwright Chromium).
- **Browser golden path (Playwright, `scripts/verify.sh browser`):** on a fresh local devnet, an organizer creates a 3-person circle and shares the invite, two members join in separate browser contexts, the organizer approves them and proposes the order and dates, all three confirm on-chain, the circle starts, both members pay, and the last payment releases the 4 USDC pot to the first recipient in the same transaction. **1 passed.**
- **Security reviews (Phase 3):** [docs/reviews/F3-contract-security-review.md](docs/reviews/F3-contract-security-review.md) — 0 High, 0 Medium, 3 Low fixed without ABI change, 2 Info open. Fix cross-check ([docs/reviews/F3-fix-crosscheck.md](docs/reviews/F3-fix-crosscheck.md)): **`MERGE OK`**, no important findings; XC-01 (interface wording) fixed, XC-02 (stronger factory salt-0 test) in progress, XC-03/04 doc nits fixed. Docs fact-check: [docs/reviews/F3-docs-crosscheck.md](docs/reviews/F3-docs-crosscheck.md).
- **Sepolia:** **Not deployed yet** — deployer account `circle-f0` (`0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30`) has `0` test STRK because the official faucet requires a CAPTCHA.
- **Mainnet:** Never deployed (forbidden by project rules).
- **Email sign-in:** Disabled (`coming soon`) until a non-custodial signer option is approved; passkey sign-in via Starkzap + Cartridge Controller is used on testnet.

## Security model

Because vaults have **no admin key and no upgradeability**, contract bugs are irreversible. Every change to `contracts/` and major app changes undergo independent review by a different account than the author.

- **Vault trust model:** The vault enforces exact token transfers, reentrancy guards, fixed payout order confirmation, and arrears netting (C-01). If a recipient stops paying after receiving their pot, MVP relies on social trust within the invite-only group (no debt or interest-like mechanisms).
- **App trust boundary:** Neither the app backend nor any API key can sign for user accounts. Paymaster credentials are server-only environment variables (`PAYMASTER_API_KEY`, `PAYMASTER_URL`), never exposed with `NEXT_PUBLIC_`.
- **Independent review reports:**
  - [docs/reviews/F0-contracts-review.md](docs/reviews/F0-contracts-review.md) — Phase 0 contract design review
  - [docs/reviews/F0-contract-review-r3.md](docs/reviews/F0-contract-review-r3.md) — Phase 0 spec & skeleton review (round 3)
  - [docs/reviews/F0-app-review.md](docs/reviews/F0-app-review.md) — Phase 0 app security & red-line review
  - [docs/reviews/F1-vault-review.md](docs/reviews/F1-vault-review.md) — Phase 1 vault implementation review (`MERGE OK`)
  - [docs/reviews/F1-tests-review.md](docs/reviews/F1-tests-review.md) — Phase 1 test suite review (`MERGE OK`)
  - [docs/reviews/F2-app-review.md](docs/reviews/F2-app-review.md) — Phase 2 app integration review
  - [docs/reviews/F2-fix-crosscheck.md](docs/reviews/F2-fix-crosscheck.md) — Phase 2 review-fix cross-check
  - [docs/reviews/F3-contract-security-review.md](docs/reviews/F3-contract-security-review.md) — Phase 3 independent contract security review
  - [docs/reviews/F3-fix-crosscheck.md](docs/reviews/F3-fix-crosscheck.md) — Phase 3 fix cross-check (`MERGE OK`; XC-02 test in progress)
  - [docs/reviews/F3-docs-crosscheck.md](docs/reviews/F3-docs-crosscheck.md) — Phase 3 docs, demo and E2E fact-check (findings applied)

## License

License: to be decided by the owner.
