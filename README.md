<div align="center">
  <img src="docs/assets/banner.svg" alt="Crewturn — Invite-only savings circle (ROSCA) vaults on Starknet" width="100%" />

  <br />
  <br />

  <a href="https://strk20.starknet.io/rfp/savings-circle-vaults"><img src="https://img.shields.io/badge/StarkWare_RFP-Savings_Circle_Vaults-0f766e?style=flat-square" alt="StarkWare RFP: Savings Circle Vaults" /></a>
  <a href="#sepolia-deployment"><img src="https://img.shields.io/badge/Network-Starknet_Sepolia_(Testnet)-1e293b?style=flat-square" alt="Starknet Sepolia Testnet" /></a>
  <a href="contracts/"><img src="https://img.shields.io/badge/Contracts-Cairo_2.x_%C2%B7_snforge-0d9488?style=flat-square" alt="Cairo 2.x · snforge tests" /></a>
  <a href="app/"><img src="https://img.shields.io/badge/App-Next.js_16_%C2%B7_Vitest-0d9488?style=flat-square" alt="Next.js 16 · Vitest tests" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-334155?style=flat-square" alt="MIT License" /></a>

  <p>
    <strong>Crewturn</strong> (<em>"Your crew, your turn"</em>) — invite-only global savings circles (<em>tanda, susu, pardner, stokvel, kameti, paluwagan, ayuuto, altın günü</em>) on Starknet, built for the StarkWare RFP
    <a href="https://strk20.starknet.io/rfp/savings-circle-vaults">Savings circle vaults the organizer holds, not you</a>.
  </p>

  <p>
    <a href="#how-it-works">How it works</a> ·
    <a href="#product-red-lines--enforcement">Red lines</a> ·
    <a href="#highlights">Highlights</a> ·
    <a href="#quickstart">Quickstart</a> ·
    <a href="#sepolia-deployment">Sepolia deployment</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#security-model">Security</a> ·
    <a href="#documentation">Docs</a>
  </p>
</div>

> [!IMPORTANT]
> **Testnet MVP only — never deployed to mainnet.** Crewturn runs end to end on a local `starknet-devnet` and on **Starknet Sepolia** with **MockUSDC** (no real money). A two-member rotating circle completed both payout rounds on Sepolia with a final vault balance of `0` ([completed vault](https://sepolia.voyager.online/contract/0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55) · [final payout tx](https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65)), and the date-locked `SavingsVault` mode is live in the app and deployed on Sepolia (phase 1 funded; the unlock date `2026-12-03 12:53:36 UTC` has passed and the release run, `scripts/sepolia-savings-e2e.sh --resume`, is still pending). The repository keeps its working name `altinginibe`.

---

## How it works

Traditional savings circles run on cash, notebooks, and group chats. Earlier digital versions ran into banking and money-transmitter licensing because the company held the pooled money. **Crewturn never holds user funds.** Each circle deploys its own immutable Cairo vault with no administrator, no upgrade path, and no sweep function — members confirm the schedule on-chain before start, and the contract enforces every payout.

```mermaid
flowchart LR
  A["1. Create Vault<br/>Capacity · USDC · Period"] --> B["2. Share Private Invite<br/>#t link via WhatsApp/TG/SMS"]
  B --> C["3. Join & Approve<br/>Organizer approves while Forming"]
  C --> D["4. On-Chain Consensus<br/>All members confirm schedule"]
  D --> E["5. Contribute Each Round<br/>Exact 1-round USDC approval"]
  E --> F["6. Payout / Unlock<br/>Atomic pot release or unlock date"]
```

### Two vault modes (both supported in contracts & app)

| Mode | Contract | What members agree to | How funds are released | Testnet status |
| --- | --- | --- | --- | --- |
| **Rotating savings (ROSCA)** | [`CircleVault`](contracts/src/circle_vault.cairo) | Weekly or monthly contributions and a fixed payout order | Each round pays its fixed recipient. The final contribution can bundle `release_payout` in the same transaction; partial rounds settle permissionlessly (or via [`scripts/keeper.sh`](scripts/keeper.sh)) after the 24-hour grace period. | Completed end to end on Sepolia (2 rounds, vault balance `0`) & devnet. |
| **Date-locked savings** | [`SavingsVault`](contracts/src/savings_vault.cairo) | A fixed contribution schedule and one shared unlock date | Everything stays locked until the confirmed unlock date; then each member receives back exactly their own accumulated total. | Reviewed ([R10](docs/reviews/R10-savings-vault-review.md)), full app UI ([PR #22](https://github.com/binharold/altinginibe/pull/22)) + devnet E2E passing, Sepolia phase 1 funded. |

---

## Product red lines & enforcement

Crewturn enforces all seven non-negotiable RFP red lines on-chain, at the edge proxy, or by deliberate omission:

| # | Red line | How it is enforced or upheld | Key files |
| --- | --- | --- | --- |
| 1 | **No custody** — no admin key, backdoor, upgrade, or sweep | `CircleVault`, `SavingsVault`, and `CircleFactory` have no owner, admin, upgrade, pause, sweep, or rescue functions; payouts follow only fixed vault rules. The backend never holds keys or signs for users. | [`circle_vault.cairo`](contracts/src/circle_vault.cairo), [`savings_vault.cairo`](contracts/src/savings_vault.cairo), [`circle_factory.cairo`](contracts/src/circle_factory.cairo), [`starkzapWallet.ts`](app/src/lib/wallets/starkzapWallet.ts) |
| 2 | **Flat software fee** (MVP: free; never a % of the pot) | MVP is free: contracts contain no fee logic and conserve exact contributions (`assert_conserved`). Any future software fee is strictly flat — never a share of the pot. | [`circle_vault.cairo`](contracts/src/circle_vault.cairo), [`common.cairo`](contracts/tests/common.cairo), [`en.json`](app/messages/en.json) |
| 3 | **Fixed payout order up front** — no lottery or randomness | Organizer proposes the payout order and explicit per-round deadlines (`set_payout_order` / `set_schedule`); every approved member confirms that version on-chain before `start()` succeeds. Zero randomness anywhere. | [`circle_vault.cairo`](contracts/src/circle_vault.cairo), [`FormingConfirmationPanel.tsx`](app/src/components/FormingConfirmationPanel.tsx), [`schedule.ts`](app/src/lib/schedule.ts) |
| 4 | **Invite-only** — no public listing, search, or matching | The app verifies the invite code; on-chain vaults accept public pending requests, and only the organizer approves membership (factory events remain public on-chain). Off-chain invite codes stay in URL fragments (`#t=...`, never sent in page URLs, query strings, or `Referer` headers; the client sends the code in the JSON POST body to `/api/circles/[vault]/view`, `/claims`, and `/claims/release`, and the server stores only its SHA-256 hash). `/api/circles` has no list or search endpoint, and circle/invite/join pages (`/`, `/invite/*`, `/join/*`) send `X-Robots-Tag: noindex, nofollow`. | [`route.ts`](app/src/app/api/circles/route.ts), [`InviteView.tsx`](app/src/components/InviteView.tsx), [`join/[id]/page.tsx`](app/src/app/join/[id]/page.tsx), [`securityHeaders.ts`](app/src/lib/securityHeaders.ts) |
| 5 | **No bidding / auction** for early payout | Absent by design: no bidding, auction, or dynamic slot-reordering function exists in any contract or screen. | [`CONTRACT_INTERFACE.md`](docs/CONTRACT_INTERFACE.md), [`circle_vault.cairo`](contracts/src/circle_vault.cairo) |
| 6 | **No yield or interest** (no Vesu, Endur, or convertible points) | Absent by design: vaults hold only the circle's fixed ERC-20 token and never interact with DeFi yield protocols or issue points/credit. | [`circle_vault.cairo`](contracts/src/circle_vault.cairo), [`common.cairo`](contracts/tests/common.cairo) |
| 7 | **Country blocking** — `IN`, `GH`, `ZA` blocked by default | App/edge proxy only (contracts are permissionless on-chain). Blocks `IN`, `GH`, `ZA` by default (`BLOCKED_COUNTRIES` configurable), redirects pages to `/blocked`, returns HTTP `451` on `/api/*`, trusts only the geo data of the hosting platform (Cloudflare [`worker.ts`](app/cloudflare/worker.ts), Netlify [`country-gate.ts`](app/netlify/edge-functions/country-gate.ts)), and fails closed in production when geo data is missing. | [`countryBlock.ts`](app/src/lib/countryBlock.ts), [`countryGate.ts`](app/src/lib/countryGate.ts), [`proxy.ts`](app/src/proxy.ts), [`blocked/page.tsx`](app/src/app/blocked/page.tsx) |

---

## Highlights

- **Passkey sign-in & gasless UX:** Wired via **Starkzap SDK + Cartridge Controller** passkeys on Sepolia (no seed phrase; live phone verification tracked in [`docs/STATUS.md`](docs/STATUS.md#open-items); email sign-in stays *coming soon* until an operator-proof non-custodial option is approved). Local devnet includes a one-click persona switcher.
- **Corridor languages & dual timezones:** Mobile-first PWA in **English**, **Urdu (full RTL with bidi safety)**, and **Tagalog** for the UK ↔ Pakistan and Gulf ↔ Philippines corridors (machine-drafted, awaiting native review before launch). Deadlines display in both the viewer's local timezone and the circle's home timezone.
- **White-label rail:** Partner deployments configure their own brand name and primary colour (`NEXT_PUBLIC_BRAND_NAME`, `NEXT_PUBLIC_BRAND_COLOR`) while keeping identical contracts, red lines, and country blocking ([`docs/WHITE_LABEL.md`](docs/WHITE_LABEL.md)).
- **Permissionless round keeper (`scripts/keeper.sh`):** Automatically settles expired partial rotating rounds and releases collected funds to the contract's fixed recipient — dry run by default, `--send` to submit ([`docs/DEPLOY.md`](docs/DEPLOY.md#round-keeper-scriptskeepersh)).
- **Optional STRK20 private mode (beta, off by default):** Behind `NEXT_PUBLIC_PRIVATE_MODE=1` on Sepolia, members can interact through a per-circle shadow account from Ready or Xverse so their main wallet is not linked to the vault on-chain (no contract change; real-wallet test pending — [`docs/STRK20_PRIVATE_MODE.md`](docs/STRK20_PRIVATE_MODE.md)).
- **Public aggregate `/stats` & reminders:** Live on-chain totals computed directly from factory/vault events with zero circle names, member lists, or addresses exposed, plus `.ics` calendar and WhatsApp payment reminders.

---

## Quickstart

### 1. Install pinned toolchain & start the local demo

```bash
scripts/setup.sh   # scarb, snforge, sncast, universal-sierra-compiler, starknet-devnet 0.12.0, npm ci, Chromium (no sudo)
scripts/demo.sh    # fresh devnet + deployed contracts + 3 seeded circles + Next.js at http://127.0.0.1:3000
```

Open `http://127.0.0.1:3000` and use the **Acting as** header selector to switch between organizer and member test accounts. Press `Ctrl-C` to stop everything cleanly. See [`docs/DEPLOY.md`](docs/DEPLOY.md#one-command-local-demo) for port overrides (`DEMO_APP_PORT`, `DEVNET_PORT`).

### 2. Verify everything

```bash
scripts/verify.sh            # contracts (fmt, build, snforge) + app (lint, typecheck, vitest, build) + shell tests
scripts/verify.sh e2e        # opt-in: devnet smoke (circle + savings), deploy, seed, keeper, integration & Playwright
```

Narrower targets: `scripts/verify.sh contracts`, `scripts/verify.sh app`, `scripts/verify.sh browser`. Test counts and latest results: [`docs/STATUS.md#latest-verified-results-main`](docs/STATUS.md#latest-verified-results-main).

<details>
<summary><strong>Demo video pipeline</strong> (automated local devnet recording)</summary>

Run `scripts/make-demo-video.sh` to record a captioned (and optionally narrated) mobile demo (`390×844`) on a fresh local `starknet-devnet`. Outputs land in git-ignored `demo-output/` (`demo-final.mp4`, `demo-captions-only.mp4`, `demo-final.srt`).

```bash
scripts/make-demo-video.sh                             # record fresh devnet video & render captions
DEMO_VOICE_DIR=/path/to/my-voice scripts/make-demo-video.sh --reuse  # swap in owner narration
```

Guide: [`docs/notes/demo-recording.md`](docs/notes/demo-recording.md) · Script: [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md).

</details>

---

## Sepolia deployment

Testnet only (`SN_SEPOLIA`, MockUSDC with public test minting). Full receipts and assertions: [`docs/STATUS.md`](docs/STATUS.md) and [`docs/archive/STATUS-history.md`](docs/archive/STATUS-history.md). Deployment & hosting guide: [`docs/DEPLOY.md`](docs/DEPLOY.md).

### Rotating circle (`CircleVault`, deployed 2026-11-29; E2E completed 2026-11-30)

| Item / Env var | Sepolia address or value |
| --- | --- |
| `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS` | [`0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83`](https://sepolia.voyager.online/contract/0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83) |
| `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` (MockUSDC) | [`0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0`](https://sepolia.voyager.online/contract/0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0) |
| `NEXT_PUBLIC_VAULT_CLASS_HASH` (`CircleVault`) | [`0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f`](https://sepolia.voyager.online/class/0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f) |
| `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` | `18866511` |
| Demo `forming` vault | [`0x56197a2e8e4341bf5cdba19280977b8a975f82838f11a7b9f55a089696d3096`](https://sepolia.voyager.online/contract/0x56197a2e8e4341bf5cdba19280977b8a975f82838f11a7b9f55a089696d3096) |
| Demo `active` vault | [`0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a`](https://sepolia.voyager.online/contract/0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a) |
| E2E vault (`Completed`: 2 rounds, balance `0`) | [`0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55`](https://sepolia.voyager.online/contract/0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55) |
| E2E round-1 payout tx | [`0x06a47912b6490f8feec10dfb2f8965354819449a957bb6b18461412ef6dc512a`](https://sepolia.voyager.online/tx/0x06a47912b6490f8feec10dfb2f8965354819449a957bb6b18461412ef6dc512a) |
| E2E round-2 payout tx | [`0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65`](https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65) |

### Date-locked savings (`SavingsVault`, deployed 2026-12-01; phase 1 funded)

| Item | Sepolia address or hash |
| --- | --- |
| Savings `CircleFactory` (deploy block `18970285`) | [`0x018cc8f19f95f33706721087951827e68e00d1fb872e7b6c2e4c37340c0c89fd`](https://sepolia.voyager.online/contract/0x018cc8f19f95f33706721087951827e68e00d1fb872e7b6c2e4c37340c0c89fd) |
| `SavingsVault` class hash (R10-approved) | [`0x0407d7a18dec79d505fb9af57f82e3ea80eead0fd53793512a2f52f4a0d93f38`](https://sepolia.voyager.online/class/0x0407d7a18dec79d505fb9af57f82e3ea80eead0fd53793512a2f52f4a0d93f38) |
| E2E savings vault (2 members × 10 MockUSDC locked) | [`0x73c99e7bcdfc1e8b9b6d28019223579b8932a0554542a3bcc8810dd4cfb5c35`](https://sepolia.voyager.online/contract/0x73c99e7bcdfc1e8b9b6d28019223579b8932a0554542a3bcc8810dd4cfb5c35) |

Full savings factory configuration: [`docs/DEPLOY.md#savings-factory-on-sepolia`](docs/DEPLOY.md#savings-factory-on-sepolia).

### Sepolia read-only screenshots

Captured via `cd app && npx playwright test -c playwright.sepolia.config.ts` ([capture notes](docs/archive/notes/sepolia-passkey-and-ui.md)):

<table>
  <tr>
    <th>Forming (<code>0x5619…3096</code>, Istanbul)</th>
    <th>Active round 1 (<code>0x602e…8c8a</code>, Istanbul)</th>
    <th>E2E round 2 pre-open (<code>0x57d2…ef55</code>, Mexico City)</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/sepolia/home-forming-istanbul.png" alt="Forming circle on Sepolia (Istanbul)" width="240" /></td>
    <td align="center"><img src="docs/assets/sepolia/home-active-istanbul.png" alt="Active circle on Sepolia (Istanbul)" width="240" /></td>
    <td align="center"><img src="docs/assets/sepolia/home-e2e-mexico-city.png" alt="E2E circle round 2 pre-open on Sepolia (Mexico City)" width="240" /></td>
  </tr>
</table>

---

## Architecture

```mermaid
flowchart TB
  subgraph Client["Member Device (Next.js 16 Mobile-First PWA)"]
    UI["Tailwind + next-intl (EN / UR RTL / TL)"]
    Wallet["Starkzap + Cartridge Passkey (Sepolia)<br/>Local Persona Wallet (Devnet)"]
  end

  subgraph Edge["Edge & App Server (Cloudflare Workers; Netlify as alternative)"]
    Geo["Country Gate (IN, GH, ZA default)<br/>307 /blocked · 451 /api/*"]
    Meta["Off-Chain Metadata API + Redis<br/>Names (SNIP-12) · Invite Hashes · Timezone"]
    PM["Passive Paymaster Proxy (/api/paymaster)<br/>Chain Allowlist · Per-Account & Daily Quotas"]
    Stats["Aggregate Stats API (/api/stats)<br/>Totals Only · Zero Private Lists"]
  end

  subgraph Chain["Starknet (Local Devnet · Sepolia Testnet)"]
    Factory["CircleFactory (immutable, no owner)"]
    Vault["CircleVault / SavingsVault (immutable, no admin)"]
    Token["MockUSDC (6 decimals, testnet only)"]
    Keeper["Optional Round Keeper (scripts/keeper.sh)<br/>Permissionless settle_round / release_payout"]
  end

  UI --> Geo
  Geo --> Meta
  Geo --> Stats
  Wallet -->|"User-signed calls"| Vault
  Wallet -.->|"Future non-Cartridge / STRK20"| PM
  PM -.-> Vault
  Keeper -.->|"Expired rounds"| Vault
  Factory -->|"deploys"| Vault
  Vault <-->|"exact transferFrom / transfer"| Token
  Stats -->|"event scan"| Factory
```

| Path | Purpose |
| --- | --- |
| [`contracts/`](contracts/) | Immutable Cairo 2.x vaults (`CircleVault`, `CircleVaultV2`, `SavingsVault`), `CircleFactory`, `MockUSDC` & `snforge` tests |
| [`app/`](app/) | Next.js 16 + Tailwind + `next-intl` PWA, Cloudflare/Netlify country gate, Starkzap/Cartridge passkeys, savings & rotating UI & Vitest tests |
| [`scripts/`](scripts/) | Setup, local demo, verification, deployment, Sepolia E2E, round keeper (`keeper.sh`) & demo recording |
| [`docs/`](docs/) | Contract interface spec, architecture decisions, deploy guides, ramps, legal questions, grant draft & review index |

> **Paymaster note:** `/api/paymaster` uses server-only `PAYMASTER_API_KEY` / `PAYMASTER_URL` (never `NEXT_PUBLIC_`), a chain-backed allowlist, upstream timeouts, `Cache-Control: no-store`, and shared Redis per-account (100/day) + global daily (500/day) quotas (failing closed with `503` if Redis is unavailable). It is **currently passive** because Cartridge Controller uses Cartridge's own policy sponsorship, and returns early before any RPC read while passive; it is retained for mainnet, non-Cartridge wallets, and STRK20.

---

## Security model

Because vaults have **no admin key and no upgradeability**, contract bugs are irreversible. Every change to `contracts/` and major app change is reviewed by a different account than its author (AI cross-reviews so far; **no external human security audit yet**). See [`SECURITY.md`](SECURITY.md) for responsible disclosure.

- **Vault trust model:** Exact balance-delta token checks, reentrancy guards on every external path, exact single-contribution approvals (never unlimited), on-chain schedule confirmation before start, and arrears netting (C-01). Post-payout default relies on social trust within the invite-only group (no debt or interest-like mechanisms).
- **App trust boundary:** Neither the app backend nor any API key can sign for user accounts. Off-chain metadata never holds money or keys, and rejected/removed applicants' display names are released automatically.

<details>
<summary><strong>Independent review & cross-check reports</strong> (F0–F3, R2–R13)</summary>

Full index with scope and verdicts: [`docs/reviews/README.md`](docs/reviews/README.md).

- [`docs/reviews/F0-contracts-review.md`](docs/reviews/F0-contracts-review.md) · [`F0-contract-review-r3.md`](docs/reviews/F0-contract-review-r3.md) · [`F0-app-review.md`](docs/reviews/F0-app-review.md) — Phase 0 design & red-line reviews
- [`docs/reviews/F1-vault-review.md`](docs/reviews/F1-vault-review.md) · [`F1-tests-review.md`](docs/reviews/F1-tests-review.md) — Phase 1 vault & test reviews (`MERGE OK`)
- [`docs/reviews/F2-app-review.md`](docs/reviews/F2-app-review.md) · [`F2-fix-crosscheck.md`](docs/reviews/F2-fix-crosscheck.md) — Phase 2 app integration review & fix check
- [`docs/reviews/F3-contract-security-review.md`](docs/reviews/F3-contract-security-review.md) · [`F3-fix-crosscheck.md`](docs/reviews/F3-fix-crosscheck.md) · [`F3-docs-crosscheck.md`](docs/reviews/F3-docs-crosscheck.md) — Phase 3 contract security review, fix check (`MERGE OK`) & docs audit
- [`docs/reviews/R10-savings-vault-review.md`](docs/reviews/R10-savings-vault-review.md) — Independent review of `SavingsVault` (approved for testnet)
- [`docs/reviews/R13-main-review.md`](docs/reviews/R13-main-review.md) — Latest `main` review (paymaster replay fixed in PR #18)

</details>

---

## Documentation

| Category | Document | Purpose |
| --- | --- | --- |
| **Core** | [`docs/CONTRACT_INTERFACE.md`](docs/CONTRACT_INTERFACE.md) | Single source of truth for contract entrypoints, views, events, and errors |
| **Core** | [`docs/STATUS.md`](docs/STATUS.md) | Verified milestones, Sepolia deployment evidence, and open items |
| **Core** | [`docs/PLAN.md`](docs/PLAN.md) · [`docs/DECISIONS.md`](docs/DECISIONS.md) | Phased delivery plan, brand naming, and architecture decision log |
| **Operations** | [`docs/DEPLOY.md`](docs/DEPLOY.md) | Local devnet, Sepolia, round keeper (`keeper.sh`), free Cloudflare or Netlify hosting and every environment variable |
| **Operations** | [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md) · [`docs/notes/demo-recording.md`](docs/notes/demo-recording.md) | Automated demo recording and walkthrough script |
| **Features** | [`docs/WHITE_LABEL.md`](docs/WHITE_LABEL.md) · [`docs/STRK20_PRIVATE_MODE.md`](docs/STRK20_PRIVATE_MODE.md) | Partner white-label branding and optional STRK20 private mode (beta) |
| **Grant & Compliance** | [`docs/GRANT_DRAFT.md`](docs/GRANT_DRAFT.md) | Starknet Foundation Seed Grant application draft |
| **Grant & Compliance** | [`docs/RAMPS.md`](docs/RAMPS.md) · [`docs/LEGAL_QUESTIONS.md`](docs/LEGAL_QUESTIONS.md) | Corridor on/off-ramp research and open legal counsel questions |
| **Security & History** | [`docs/reviews/README.md`](docs/reviews/README.md) · [`docs/archive/`](docs/archive/README.md) | Security review index and read-only historical archive |
| **Owner Guide** | [`docs/MORNING.md`](docs/MORNING.md) | Owner handoff checklist and manual follow-up steps (Turkish) |

---

## License

MIT — see [`LICENSE`](LICENSE).
