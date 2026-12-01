# Crewturn (ROSCA vaults on Starknet)

An invite-only savings circle (ROSCA — *tanda, susu, pardner, stokvel, kameti*) application on Starknet, built to match the StarkWare RFP [Savings circle vaults the organizer holds, not you](https://strk20.starknet.io/rfp/savings-circle-vaults).

The product name is **Crewturn** ("Your crew, your turn"). The repository keeps its working name, `altinginibe`.

An organizer creates a circle with fixed rules (member capacity, USDC per round, weekly or monthly schedule), shares a private invite link, and proposes the payout order and dates. Every approved member confirms the order on-chain before the circle starts. In each round, eligible members contribute exact USDC amounts; the app can release the pot to the round’s fixed recipient in the last contribution bundle. Partial rounds require a separate settlement call after the grace period.

> **Status note:** This repository is a working testnet MVP: end to end on a local devnet, and deployed to **Starknet Sepolia** with mock USDC (see [Sepolia deployment](#sepolia-deployment)). A full 2-member circle completed end to end on Sepolia (2 rounds, vault balance 0; round-2 payout tx [`0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65`](https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65)). It is **never** deployed to mainnet.

## Product red lines & enforcement

How the MVP enforces or upholds each RFP red line (some rules are enforced on-chain, some at the web-app proxy layer, and some by deliberate omission of prohibited features):

| # | Red line | How it is enforced or upheld | Key files |
|---|---|---|---|
| 1 | **No custody** — no admin key, no backdoor, no upgrade, no sweep/rescue | `CircleVault` has no owner, admin, upgrade, pause, sweep, or rescue functions; funds move only via `contribute`, `release_payout`, and `pay_arrears`. The app backend never holds keys or signs for user accounts. | `contracts/src/circle_vault.cairo`, `contracts/src/circle_factory.cairo`, `app/src/lib/wallets/starkzapWallet.ts`, `app/src/lib/wallets/session.ts` |
| 2 | **Flat software fee** (MVP: free; never a percentage of the pot) | MVP is free: the vault contains no fee logic and conserves exact contributions (`assert_conserved`). Keeping any future fee flat (never a percentage of the pot) is a product policy commitment stated in the UI and docs. | `contracts/src/circle_vault.cairo`, `contracts/tests/common.cairo`, `app/messages/en.json` |
| 3 | **Fixed payout order up front** — no lottery, no randomness | The organizer proposes the order and explicit per-round deadlines (`set_payout_order`); every approved member must call `confirm_order(order_version)` on-chain before `start()` succeeds. No VRF or randomness exists. | `contracts/src/circle_vault.cairo`, `app/src/components/FormingConfirmationPanel.tsx`, `app/src/lib/schedule.ts` |
| 4 | **Invite-only** — no public listing, search, or matching | The app checks the invite code. The vault accepts public pending requests, and only the organizer can approve membership. Factory events are public. Off-chain invite codes live in URL fragments (`#t=...`, never sent in page URLs, query strings, or `Referer` headers; the client sends the code in the JSON POST body to `/api/circles/[vault]/view`, `/claims` and `/claims/release`, and the server stores only its SHA-256 hash). `/api/circles` has no list or search endpoint. | `contracts/src/circle_vault.cairo`, `app/src/app/api/circles/route.ts`, `app/src/components/InviteView.tsx`, `app/src/app/join/[id]/page.tsx` |
| 5 | **No bidding / auction** for early payout | Holds because no such code exists: neither the contract interface nor the vault has any bidding, auction, or dynamic slot-reordering mechanism. | `docs/CONTRACT_INTERFACE.md`, `contracts/src/circle_vault.cairo` |
| 6 | **No yield or interest** (no Vesu, Endur, or convertible points/credit) | Holds because no such code exists: the vault interacts only with the circle's fixed ERC-20 token and never deposits into external yield protocols or issues points/credit. | `contracts/src/circle_vault.cairo`, `contracts/tests/common.cairo` |
| 7 | **Country blocking** — India (`IN`), Ghana (`GH`), South Africa (`ZA`) blocked by default, configurable | App/edge proxy only (contracts are permissionless on-chain). Request proxy blocks `IN`, `GH`, `ZA` by default (overridable via `BLOCKED_COUNTRIES`), redirects page requests to `/blocked`, returns HTTP `451` on `/api/*`, trusts only the hosting platform's own geo data on Vercel or Netlify (`x-vercel-ip-country` on Vercel; on Netlify the edge function `app/netlify/edge-functions/country-gate.ts` reads `context.geo`, details in [docs/notes/netlify-hosting.md](docs/notes/netlify-hosting.md)), and fails closed in production when trusted geo data is missing. | `app/src/lib/countryBlock.ts`, `app/src/lib/countryGate.ts`, `app/src/proxy.ts`, `app/src/lib/netlifyEdgeGate.ts`, `app/netlify/edge-functions/country-gate.ts`, `app/src/app/blocked/page.tsx` |

## Architecture

- **Smart contracts (`contracts/`):** Cairo 2.x with Scarb, Starknet Foundry (`snforge` / `sncast`), and OpenZeppelin Cairo. One `CircleFactory` deploys one immutable `CircleVault` per circle bound to a single ERC-20 token (`MockUSDC` on devnet/testnet). `docs/CONTRACT_INTERFACE.md` is the single source of truth for functions, events, and errors.
- **Web app (`app/`):** Mobile-first Next.js 16 + Tailwind CSS PWA with `next-intl` i18n: English, Urdu (right-to-left) and Tagalog, with a language switcher; English fills any missing text, and dates follow the chosen language. Renders deadlines in the viewer's local timezone alongside the circle's home timezone.
- **Sign-in & gasless transactions:**
  - **Local devnet:** Built-in test wallet persona switcher (`WalletBar`) using devnet predeployed accounts.
  - **Sepolia / browser:** Starkzap SDK + Cartridge Controller passkey sign-in (`app/src/lib/wallets/starkzapWallet.ts`). Email sign-in is marked **coming soon** pending non-custodial key-custody sign-off.
  - **STRK20 private mode (beta, off by default, Sepolia only):** behind `NEXT_PUBLIC_PRIVATE_MODE=1`, a member can join, pay and receive the pot through a per-circle STRK20 shadow account from Ready or Xverse, so the vault never sees their main wallet. No contract change. Not yet tested with a real wallet. See [docs/STRK20_PRIVATE_MODE.md](docs/STRK20_PRIVATE_MODE.md).
  - **Paymaster proxy (`app/src/app/api/paymaster/route.ts`):** Server-only `PAYMASTER_API_KEY` / `PAYMASTER_URL` (never `NEXT_PUBLIC_`), gated by a chain-backed allowlist (`app/src/lib/paymasterPolicy.ts`, `app/src/lib/paymasterHandler.ts`). *Currently passive:* today the only browser wallet is Cartridge Controller, which uses Cartridge's own policy sponsorship (`starkzap`'s `connectCartridge` does not forward `paymaster.nodeUrl`), so no wallet calls `/api/paymaster`. The proxy is kept for mainnet, non-Cartridge wallets, and STRK20. Upstream calls have a timeout and responses use `Cache-Control: no-store`. Sponsored executions also have an authenticated per-account quota (100 per account per UTC day, counted only after the account confirms the signature on-chain; owner review R8 A-8). The quota is counted in the shared Redis store only: without Redis, or when Redis fails, sponsored executions answer 503 instead of counting per server instance (Codex review, finding 3). A second shared budget caps sponsored executions for the whole deployment per UTC day (`PAYMASTER_DAILY_EXECUTION_BUDGET`, default 500), and a passive proxy answers before any RPC read (2026-12-01 audit).
- **Off-chain metadata API (`app/src/app/api/circles/**`):** Stores circle names, home timezones, invite code hashes, and SNIP-12-verified display name claims without exposing any public list or search endpoint. Names of applicants the chain no longer links (rejected, removed, left while Forming) are released, and the same account may apply again.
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

## Demo video

Generate an upload-ready, captioned and locally narrated mobile demo (`390×844`, ~2:14) on a fresh local `starknet-devnet` using free local tools (Playwright Chromium, macOS `say`, and `ffmpeg`):

```bash
scripts/make-demo-video.sh          # record fresh devnet video, narrate, and burn in 16 captions
scripts/make-demo-video.sh --reuse  # re-render using the newest demo-output/demo-*.webm
```

All outputs are written to git-ignored `demo-output/` (never committed):
- `demo-output/demo-final.mp4` — H.264 + AAC with burned-in captions and voiceover
- `demo-output/demo-captions-only.mp4` — H.264 with burned-in captions, no audio
- `demo-output/demo-final.srt` — synced SRT subtitles

**Swap in your own narration:** record `scene-1.*` through `scene-7.*` (`.wav`, `.aiff`, `.m4a`, `.mp3`, `.flac`, or `.ogg`) following [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) and run:

```bash
DEMO_VOICE_DIR=/path/to/my-voice scripts/make-demo-video.sh --reuse
```

Each scene's freeze-frame padding and SRT timestamps adjust automatically to your audio. You can also tune the local macOS voice with `DEMO_VOICE="Daniel" DEMO_RATE=160 scripts/make-demo-video.sh --reuse`, or mux a single track onto `demo-output/demo-captions-only.mp4` with `ffmpeg` (see [docs/notes/demo-recording.md](docs/notes/demo-recording.md)).

## Repository layout

```text
contracts/   Cairo 2.x contracts (CircleFactory, CircleVault, MockUSDC) and snforge tests
app/         Next.js 16 + Tailwind + next-intl mobile-first PWA and Vitest tests
docs/        Interface spec, plan, decisions, status, deploy guide, security reviews, demo script, screenshots
scripts/     setup.sh, demo.sh, devnet-up.sh, demo-seed.sh, deploy-testnet.sh, devnet-smoke.sh,
             sepolia-e2e.sh, record-demo.sh, make-demo-video.sh, verify.sh
```

## Documentation index

| Document | Purpose |
|---|---|
| [docs/CONTRACT_INTERFACE.md](docs/CONTRACT_INTERFACE.md) | Single source of truth for contract entrypoints, views, events, and errors |
| [docs/PLAN.md](docs/PLAN.md) | Phased delivery plan |
| [docs/STATUS.md](docs/STATUS.md) | Current state: latest verified results, Sepolia deployment and completed E2E circle, open items |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Architecture and product decision log |
| [docs/DEPLOY.md](docs/DEPLOY.md) | Local devnet and Sepolia deployment, demo seeding, and hosting the app on [Netlify](docs/DEPLOY.md#netlify-free-plan--free-upstash-redis) (main path; repo-root `netlify.toml`: base `app`, `npm run build`, publish `.next`, Node 22, edge function `country-gate`) or Vercel (alternative), free plans only |
| [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) | 2–3 minute demo video script and recording checklist |
| [docs/GRANT_DRAFT.md](docs/GRANT_DRAFT.md) | Starknet Foundation Seed Grant application draft (owner fills `[OWNER: ...]` placeholders and submits) |
| [docs/reviews/README.md](docs/reviews/README.md) | Review index: every security review, cross-check, author response and owner audit (phase, scope, verdict) |
| [docs/reviews/F3-fix-crosscheck.md](docs/reviews/F3-fix-crosscheck.md) | Phase 3 contract fix cross-check (`MERGE OK`) |
| [docs/reviews/F3-docs-crosscheck.md](docs/reviews/F3-docs-crosscheck.md) | Phase 3 docs, demo and E2E fact-check |
| [docs/STRK20_PRIVATE_MODE.md](docs/STRK20_PRIVATE_MODE.md) | STRK20 private mode (beta): shadow-account design, what stays public, limits, MockUSDC shielding check, manual test steps |
| [docs/RAMPS.md](docs/RAMPS.md) | On/off-ramp research and USDC issuer-control notes |
| [docs/LEGAL_QUESTIONS.md](docs/LEGAL_QUESTIONS.md) | Open legal and regulatory questions for counsel |
| [docs/MORNING.md](docs/MORNING.md) | Owner handoff and manual follow-up steps (Turkish) |
| [docs/archive/](docs/archive/README.md) | Read-only history: finished round notes and the full old STATUS log |

## Current status

Facts from [docs/STATUS.md](docs/STATUS.md) (`main` at `3500a83`, 2026-12-01 audit fixes merged):

- **Smart contracts:** `scarb fmt --check`, `scarb build`, and `snforge test` pass (**106 passed / 0 failed**: 76 for the rotating circle, 30 for the date-locked `SavingsVault`), covering late payment, non-payment, post-payout default, C-01 netting, exits, double payment, wrong amounts, out-of-order withdrawals, reentrancy, rounding, final-round close, and 30-member gas bounds. `CircleFactory` and `CircleVault` are unchanged since the Sepolia deploy; `SavingsVault` passed an independent review (R10) and runs on Sepolia with mock USDC (phase 1; the release step runs after the unlock date).
- **Web app:** lint, typecheck, `npm test` (**1017 tests across 80 files passed**), and build pass. Offline CI script tests pass. `scripts/verify.sh`: **RESULT: OK**.
- **Hosted CI:** green on `main` at `dc55cfd` ([run 46599038778](https://github.com/binharold/altinginibe/actions/runs/46599038778): Contracts, App, Shell scripts).
- **Devnet E2E and browser golden path:** `scripts/verify.sh e2e` (`devnet-smoke.sh`, `devnet-smoke-savings.sh`, `deploy-testnet.sh`, `demo-seed.sh`, app devnet integration, Playwright Chromium) **RESULT: OK** on 2026-12-01. The Playwright test: on a fresh local devnet, an organizer creates a 3-person circle and shares the invite, two members join in separate browser contexts, the organizer approves them and proposes the order and dates, all three confirm on-chain, the circle starts, both members pay, and the last payment releases the 4 USDC pot to the first recipient in the same transaction.
- **Security reviews:** every independent review, author response and owner audit is listed in [docs/reviews/README.md](docs/reviews/README.md) (see also [Security model](#security-model)).
- **Sepolia:** deployed 2026-11-29 with mock USDC. A full 2-member circle completed end to end on Sepolia (`scripts/sepolia-e2e.sh`, then `--resume` on 2026-11-30): 2 rounds paid out, vault balance 0 (round-2 payout tx [`0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65`](https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65)). See [Sepolia deployment](#sepolia-deployment).
- **Open items:** A-5, A-6, F-2, F-4, revocable invites (G4) and owner actions (phone passkey test, first Netlify deploy); list in [docs/STATUS.md](docs/STATUS.md#open-items). Security policy: [SECURITY.md](SECURITY.md).
- **Mainnet:** Never deployed (forbidden by project rules).
- **Email sign-in:** Disabled (`coming soon`) until a non-custodial signer option is approved; passkey sign-in via Starkzap + Cartridge Controller is used on testnet.

## Sepolia deployment

Testnet only. The token is a mock USDC with public test minting. Addresses and key transactions: [docs/STATUS.md](docs/STATUS.md#sepolia-deployment-testnet-only-2026-11-29); the first 35 transactions: [docs/archive/STATUS-history.md](docs/archive/STATUS-history.md); all 13 E2E circle steps, including round 2: [docs/STATUS.md](docs/STATUS.md#sepolia-deployment-testnet-only-2026-11-29). How to run it: [docs/DEPLOY.md](docs/DEPLOY.md).

| Item | Address |
|---|---|
| CircleFactory | [`0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83`](https://sepolia.voyager.online/contract/0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83) |
| MockUSDC | [`0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0`](https://sepolia.voyager.online/contract/0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0) |
| CircleVault class hash | [`0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f`](https://sepolia.voyager.online/class/0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f) |
| Factory deploy block | `18866511` (`NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK`) |
| Demo forming vault | [`0x56197a2e8e4341bf5cdba19280977b8a975f82838f11a7b9f55a089696d3096`](https://sepolia.voyager.online/contract/0x56197a2e8e4341bf5cdba19280977b8a975f82838f11a7b9f55a089696d3096) |
| Demo active vault | [`0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a`](https://sepolia.voyager.online/contract/0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a) |
| E2E vault (completed: 2 rounds, balance 0) | [`0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55`](https://sepolia.voyager.online/contract/0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55) |
| E2E round-1 payout tx | [`0x06a47912b6490f8feec10dfb2f8965354819449a957bb6b18461412ef6dc512a`](https://sepolia.voyager.online/tx/0x06a47912b6490f8feec10dfb2f8965354819449a957bb6b18461412ef6dc512a) |
| E2E round-2 payout tx | [`0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65`](https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65) |

Open a circle read-only at `/?circle=<vault>` with `NEXT_PUBLIC_STARKNET_NETWORK=sepolia` and `NEXT_PUBLIC_STARKNET_RPC_URL=https://api.zan.top/public/starknet-sepolia/rpc/v0_10`.

### Sepolia read-only screenshots

Captured by the opt-in Playwright Chromium read check (`cd app && npx playwright test -c playwright.sepolia.config.ts`; notes in [docs/notes/sepolia-passkey-and-ui.md](docs/notes/sepolia-passkey-and-ui.md)):

| Forming (`0x5619…3096`, Istanbul) | Active round 1 (`0x602e…8c8a`, Istanbul) | E2E round 2 pre-open (`0x57d2…ef55`, Mexico City) |
|---|---|---|
| ![Forming circle on Sepolia (Istanbul)](docs/assets/sepolia/home-forming-istanbul.png) | ![Active circle on Sepolia (Istanbul)](docs/assets/sepolia/home-active-istanbul.png) | ![E2E circle round 2 pre-open on Sepolia (Mexico City)](docs/assets/sepolia/home-e2e-mexico-city.png) |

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
  - [docs/reviews/F3-fix-crosscheck.md](docs/reviews/F3-fix-crosscheck.md) — Phase 3 fix cross-check (`MERGE OK`; XC-02 reviewed and closed)
  - [docs/reviews/F3-docs-crosscheck.md](docs/reviews/F3-docs-crosscheck.md) — Phase 3 docs, demo and E2E fact-check (findings applied)
  - Later rounds (Sepolia branch, R4–R8 cross-reviews, owner audits and responses): see the index [docs/reviews/README.md](docs/reviews/README.md)

## License

MIT — see [LICENSE](LICENSE).
