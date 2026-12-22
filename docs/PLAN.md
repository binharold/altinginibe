# PLAN: Global savings circles on Starknet

Product name: **Crewturn** (chosen 2026-12-01). The repository keeps the working name `altinginibe`. See [Brand name proposals](#9-brand-name-proposals).

## 1. What we are building

A rotating savings circle (ROSCA) app: tanda, susu, pardner, stokvel, kameti, paluwagan, ayuuto and similar.
A small group that already trusts each other agrees on a fixed contribution and a fixed payout order.
Every period each member pays in, and the full pot goes to the next member in the order.

Source and spec: StarkWare idea page "Savings circle vaults the organizer holds, not you"
(https://strk20.starknet.io/rfp/savings-circle-vaults). The product must match it exactly.
Note: the page is a community idea published by StarkWare, not a Starknet Foundation funding commitment.
Our goals are a working testnet MVP and a Starknet Foundation Seed Grant application.

The core idea from the RFP: digital circles failed when the company held the pooled money and fell under
bank / money-transmitter licensing. Here **the company never holds the money**. Each circle has its own vault
contract; only the organizer's account controls it, and the circle's rules run in the contract.

### Red lines (non-negotiable)

1. **No custody.** No admin key, backup key or sweep function. Only the organizer's account controls the vault; the rules execute in the contract.
2. **Flat software fee**, never a percentage of the pot or anything that scales with pooled money. The MVP is free.
3. **Payout order is fixed by the group up front.** The organizer proposes the order and dates; every approved member confirms them on-chain before the circle can start. No lottery, no draw, no bidding; the platform never chooses.
4. **Invite-only.** No public listing, search, discovery, stranger matching or advertising of individual circles.
5. **No bidding** for early payout.
6. **No yield or interest** (no Vesu, Endur or any lending/staking integration). No credits or points convertible to money.
7. **Country blocking infrastructure.** India (IN), Ghana (GH) and South Africa (ZA) blocked by default; the list is configurable.

## 2. Architecture

```mermaid
flowchart LR
  subgraph Device["Member device (mobile-first PWA)"]
    UI["Next.js + Tailwind + i18n (EN / UR / TL)"]
  end

  subgraph Edge["Edge / server (Cloudflare Worker or Netlify edge function + Next.js API routes)"]
    GEO["Country gate<br/>platform geo vs BLOCKED_COUNTRIES"]
    INV["Invite service<br/>invite codes, display names (off-chain)"]
  end

  subgraph Wallet["Wallet layer"]
    SZ["Starkzap SDK<br/>Cartridge passkey login"]
    PM["Paymaster<br/>AVNU or Cartridge (gasless)"]
    LW["Local test wallet<br/>(fallback when no API key)"]
  end

  subgraph Starknet["Starknet (devnet -> Sepolia; never mainnet)"]
    F["CircleFactory<br/>no owner, no upgrade<br/>token fixed at deploy"]
    V1["CircleVault #1"]
    V2["CircleVault #n"]
    T["USDC (mock USDC on testnet)"]
  end

  UI --> GEO --> INV
  UI --> SZ --> PM --> F
  UI -.no key.-> LW --> F
  F -- deploys --> V1
  F -- deploys --> V2
  V1 <-- transferFrom / transfer --> T
  V2 <-- transferFrom / transfer --> T
```

Text summary:

- **Contracts (`/contracts`)**: Cairo 2.x, Scarb, Starknet Foundry (snforge, sncast), OpenZeppelin Cairo.
  - `CircleFactory` deploys one `CircleVault` per circle. It has no owner and no upgrade path. The token (USDC, mock USDC on testnets) is fixed when the factory is deployed; `is_circle(vault)` proves a vault came from this factory.
  - `CircleVault` holds the contributions of one circle and runs its rules: membership, order confirmation, deadlines, independent rounds, late flags, payout release, exit.
  - No admin, pause, upgrade or sweep. Bugs cannot be patched after deploy, so contracts must be small and heavily tested.
- **App (`/app`)**: Next.js PWA, Tailwind, i18n (English, Urdu, Tagalog).
  - Sign-in and gasless transactions on Sepolia via Starkzap with the Cartridge Controller passkey (Cartridge sponsors its session policies; no app key). A server-only AVNU paymaster proxy (`/api/paymaster`) is optional. On devnet the app uses a local test wallet over the predeployed accounts.
  - Times stored on-chain as UTC unix seconds. The app computes the deadline schedule in the circle's home timezone and renders dates in each user's local timezone.
  - Trust boundary: neither we, our backend nor any API key can sign for a user's account; the paymaster only sponsors calls the user signed (signer: Cartridge Controller passkey first; email login stays open until a non-custodial option is cleared, see DECISIONS.md D11 and the 2026-11-29 signer line).
- **Edge**: our Cloudflare Worker entry (or, on Netlify, the edge function) reads the platform's own country value and blocks countries listed in `BLOCKED_COUNTRIES` (default `IN,GH,ZA`); on any other host, production fails closed.
- **Off-chain store**: invite codes, display names and the circle's home timezone only. It never holds money or keys.
- **Keeper**: `scripts/keeper.sh`, run by the owner (for example from cron), calls the permissionless `settle_round` / `release_payout`; it has no special rights, anyone can do the same. No hosted scheduler.
- **Networks**: starknet-devnet first (end-to-end), then Sepolia. Never mainnet.
- **On/off-ramps**: out of the app's custody path; members use licensed exchanges / on-ramps. See `docs/RAMPS.md`.

The contract interface (functions, events, errors, exit and late rules in detail) is defined in
**[docs/CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md)**, which is the single source of truth.
This plan only summarizes it.

## 3. User flows

### 3.1 Organizer: create a circle

1. Organizer opens the app, logs in with email or passkey (no seed phrase, no gas).
2. Sets: member capacity (2 to 30), USDC per period, period (weekly or monthly) and the circle's home timezone. Grace is fixed by the contract (24 h).
3. App calls `CircleFactory.create_circle(member_capacity, contribution, period_kind)` (the token is fixed per factory); a new `CircleVault` is deployed with the caller as organizer. The app reads the vault address from the `CircleCreated` event. State: **Forming**. The organizer is not a member unless they also request and get approved.
4. App creates an invite link (off-chain invite code) and opens the share sheet: WhatsApp, Telegram or SMS.

### 3.2 Member: join by invite

1. Member opens the invite link. Country gate runs first; blocked countries see a "not available in your country" page. The app checks `factory.is_circle(vault)` before showing the circle.
2. Member logs in with email or passkey; a Starknet account is created for them behind the scenes.
3. The invite secret is checked off-chain; the app then calls `request_join` on the vault.
4. Organizer sees the request and calls `approve_member` (or `reject_request`). While Forming the organizer can also `remove_member`.
5. There is no other way to find or join a circle (no listing, no search).

### 3.3 Order, dates and start (the group decides)

1. While **Forming**, the organizer proposes the order the group agreed (e.g. in their chat) together with the deadline dates: `set_payout_order(order, deadlines)`. The app computes the deadlines from calendar weeks or months in the circle's home timezone; the contract checks they are strictly increasing and evenly spaced (weekly 7 days +/- 1 h, monthly 28 days - 1 h to 31 days + 1 h).
2. Each proposal bumps `order_version` and clears all confirmations. Approving, removing or a member leaving also bumps it.
3. **Every approved member** sees the order and dates in the app and calls `confirm_order(order_version)` on-chain.
4. The organizer calls `start` only when all approved members (2 to capacity) have confirmed the current version and the first deadline is between 1 day and one period away. The vault becomes **Active**; `size` = approved members = number of rounds. Order and dates are immutable from now on.
5. Before start the organizer may cancel; the vault becomes **Cancelled**. Nothing has been collected yet.

### 3.4 Each period: contribute and payout

1. Each member signs one call bundle: approve exactly one contribution (never unlimited) and `contribute(round)`; the vault pulls the exact amount via `transfer_from`. The round's recipient does not pay their own round.
2. Wrong amount, a second payment for the same round, or a payment outside the round's window is rejected. Rounds are independent: round r opens at the previous deadline and closes 24 h after its own deadline, so the next round can be paid while the previous one is still in grace.
3. When the last required contribution lands, the round closes and records `payout_owed[r]`. The same bundle calls the permissionless `release_payout(r)`, which sends the pot once to that round's recipient. Closing and paying are separate so a failing transfer cannot freeze the whole circle.
4. Pot = contribution × number of payers. No division, so no rounding.
5. The home screen shows, for example:
   `Our circle · 10 members · $100/month · your payout: March`
   plus who has paid this round (visible only inside the group).
6. After the last round's payout the vault becomes **Completed**.

### 3.5 Late payment

1. A payment after the round deadline but within the fixed 24 h grace window is accepted and flagged **late** (visible to the group; informational only, no penalty).
2. If the round is not full by deadline + grace, contributions close and **anyone** can call `settle_round(r)` (rounds settle strictly in order); it records what was collected (even zero) as `payout_owed[r]`, and `release_payout(r)` sends it to the recipient. A permissionless keeper (`scripts/keeper.sh`) can also run this.
3. Arrears for a settled round are paid with `pay_arrears`, which transfers directly to that round's original recipient.
4. The app reminds members before the deadline (in their local timezone).

### 3.6 Exit

- **Before start**: a member can leave freely; nothing has been paid.
- **After start**: a member may leave only while their own payout slot is still in the future; the exit takes effect from the next round, they forfeit their payout slot, get no refund and keep earlier debts. Exact rules are in [docs/CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md#lifecycle-calls-and-reverts). The guiding principle: no one can take more than they are owed, and no one, including us, can sweep the vault.

## 4. Data model

| Data | Where | Why |
|---|---|---|
| Circle config: organizer, factory, token (fixed per factory), `member_capacity` (2..30), contribution, period kind (immutable); `started_at` and `size` (approved members at start = number of rounds) set by `start()` | On-chain (vault) | Rules must be enforced by the contract; see [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md) |
| Factory registry: `is_circle(vault)` (lookup only, no enumeration) | On-chain (factory) | Invite links can be verified; red line 4 |
| Organizer address | On-chain (vault) | Only the organizer controls the vault |
| Members list, join requests, approvals | On-chain (vault) | Needed for contribution and payout checks |
| Payout order, `deadlines`, `order_version` and per-member confirmations | On-chain (vault), immutable after start | Red line 3: the group confirms order and dates |
| Per-round state: paid flags, total, payers, settled flag, `payout_owed`; member exit round; late flags in `Contributed` events | On-chain (vault) | Who-paid visibility, payout logic, F-01/F-02 fixes |
| Lifecycle state (Forming / Active / Completed / Cancelled) | On-chain (vault) | |
| Invite codes / secrets | Off-chain store | Kept off-chain so they are not public on-chain |
| Circle home timezone | Off-chain (app metadata) | Deadlines are computed and labelled in it |
| Display names, phone/email for login | Off-chain (app store / Starkzap provider) | Personal data stays off-chain |
| Country gate decision | Edge, not stored | Red line 7 |
| Money | Only in each vault and in members' own accounts | Red line 1: never in our accounts |

Privacy note: on-chain data (addresses, amounts, who paid) is public on Starknet in the MVP.
STRK20 private mode (beta, off by default) lets a member use a per-circle shadow account so the main wallet is not linked to the vault: [STRK20_PRIVATE_MODE.md](STRK20_PRIVATE_MODE.md).

## 5. RFP to product mapping

| RFP requirement | Product answer | Where |
|---|---|---|
| Account only the organizer controls, holding digital dollars | One `CircleVault` per circle; organizer is the only controller; USDC (mock USDC on testnet) | contracts |
| Rules on-chain: schedule, payout order, late rules, exit rules, automatic payout | `set_payout_order(order, deadlines)`, `confirm_order`, `start`, `contribute`, late flag, `settle_round`, `release_payout` (bundled with the last payment), exit rules | contracts, CONTRACT_INTERFACE.md |
| We never hold funds: no admin keys, backup access or sweep | No owner, no upgrade, no sweep in factory or vault | contracts |
| Flat software fee only | MVP free; any future fee is flat, never % of pot | DECISIONS.md |
| Group sets payout order at start; platform never picks | Organizer proposes the group's order and dates; every member confirms on-chain; immutable after `start`; no random draw anywhere | contracts, app |
| Invite-only, no listing/search/matching/advertising | Invite links via WhatsApp/Telegram/SMS; no discovery UI or API; `X-Robots-Tag: noindex, nofollow` on circle, invite, and join pages | app |
| No bidding circles | No auction or discount-for-early-payout feature | contracts, app |
| No yield; no money-convertible credits | No DeFi integrations; no points system | contracts, app |
| Block countries that license organizers: IN, GH, ZA (a start, not complete) | Edge country gate with configurable `BLOCKED_COUNTRIES`; list reviewed with lawyers | app (Cloudflare Worker entry, Netlify edge function), LEGAL_QUESTIONS.md |
| App hides crypto: email/passkey, no seed phrase, no gas | Starkzap + Cartridge passkey (email sign-in "coming soon"); local test wallet on devnet | app |
| Date-locked savings mode | `SavingsVault`, in the app and on Sepolia | contracts, app |
| Licensed money companies for bank <-> digital dollar and identity checks | Members use licensed ramps; we document which ones per country | RAMPS.md |
| First corridors: UK <-> Pakistan, Gulf <-> Philippines | Ramps and legal research start with UK, Pakistan, Gulf, Philippines | RAMPS.md, LEGAL_QUESTIONS.md |
| Optional privacy (hide balances/membership publicly) | STRK20 private mode (beta, off by default) | app, STRK20_PRIVATE_MODE.md |
| A rail existing circle companies can adopt | Open contracts and interface doc; white-label build settings and partner client | WHITE_LABEL.md, PARTNER_SDK.md |

## 6. "What if the recipient runs away?"

The classic ROSCA risk: a member receives the pot early and then stops paying.

**MVP answer: social trust.** Circles are invite-only groups of people who already know each other, exactly like
offline tandas and susus today. The app makes the risk visible (who paid, who is late) inside the group,
and the organizer chooses who to approve and agrees the order with the group.

**Next version: options that are not debt and not interest** (each needs legal review before building).
The full list with trade-offs is in [docs/reviews/F0-contracts-review.md](reviews/F0-contracts-review.md#if-the-recipient-runs-away-next-version-options-not-debt-not-interest). In short:

- **Refundable commitment deposit** held in the vault (never by us), returned at the end; covers that member's missed contributions. The member's own money, no interest.
- **Payout holdback (self-escrow)**: the vault keeps back the recipient's own future contributions and pays them each round. A group option, close to the locked savings mode.
- **Order by group trust**: newer or unvouched members default to later slots; the group still decides and confirms the order.
- **Vouching without liability**: a visible social signal, never a guarantee (that would be credit).
- **Non-transferable completion record**, shown only with the member's consent; never tradeable or convertible to money.
- **Smaller and shorter circles by default**, and **visible arrears inside the group** (no penalty fees).

Rejected options: credit lines, loans, insurance products, interest, collateral with yield, public credit scores.

## 7. Phases

| Phase | Scope | Exit criteria |
|---|---|---|
| **0. Setup** | Repo rules (AGENTS.md, CLAUDE.md, GEMINI.md), `.gitignore`, `scripts/setup.sh`, `scripts/verify.sh`, GitHub Actions CI (template `scripts/ci/github-ci.yml`, live in `.github/workflows/ci.yml`); docs (PLAN, DECISIONS, STATUS, MORNING); Scarb / Starknet Foundry / starknet-devnet install and `/contracts` skeleton; `docs/CONTRACT_INTERFACE.md`; `/app` PWA skeleton with mock data; RAMPS.md and LEGAL_QUESTIONS.md | `scripts/verify.sh` passes locally and in CI |
| **1. Contracts + review** | `CircleFactory`, `CircleVault`, mock USDC; full snforge test suite; independent review by a different account than the author | Tests cover: late payment, never paying, recipient stops paying after payout, exit, double payment, wrong amount, out-of-order withdrawal, reentrancy, rounding, closing the last round. Review findings resolved |
| **2. App + Starkzap** | Real contract calls; Starkzap email/passkey login; AVNU or Cartridge paymaster behind env vars; local test wallet fallback; country gate middleware | Lint, build and app tests pass; works with fallback wallet without any API key |
| **3. Devnet e2e** | Full circle lifecycle on starknet-devnet: create, invite, join, approve, order + confirm, start, contribute, release, late, settle, exit, complete; optional keeper | Automated e2e script passes in `verify.sh e2e` (a Phase 0 smoke test already runs there) |
| **4. Sepolia + PWA polish** | Deploy to Sepolia with a deployer account (keys only in `~/.altinginibe-secrets`, chmod 600); e2e on Sepolia; PWA install, offline shell, timezone checks, accessibility; Netlify deploy preview | Addresses in STATUS.md; Sepolia e2e passes |
| **5. Grant application** | Starknet Foundation Seed Grant draft: problem, RFP mapping, demo, roadmap (date-locked mode, STRK20 privacy, non-debt recipient protections), budget | Draft ready for the owner to review and submit personally |

Never mainnet in any phase. No real money, no paid services.

## 8. Next version (after MVP)

Already built since this plan was written: date-locked savings mode (`SavingsVault`), STRK20 private
mode (beta), Urdu and Tagalog, white-label build settings and a partner client. Still open:

- Recipient-protection options from section 6.
- More UI languages, reviewed by native speakers.
- A real-phone passkey test and a first public testnet deploy (docs/STATUS.md, open items).

## 9. Brand name proposals

Criteria: short, easy to say in many languages, and not a ROSCA term owned by one culture
(so not tanda, susu, pardner, stokvel, kameti, etc.).

| Name | Idea |
|---|---|
| **Rondo** | A round that comes back; easy to say in most languages |
| **Orbita** | Orbit / circle; works in Latin, Slavic and Romance languages |
| **Kinloop** | Kin + loop: family and friends taking turns |
| **Turnwise** | Everyone gets their turn |
| **Sava** | Short, close to "save"; two open syllables |

**Decision (2026-12-01, owner): Crewturn.** "Your crew, your turn": the group takes turns receiving
the pot. Short and easy to say in English, Spanish, Tagalog, Urdu and Turkish (where *tur* is a round).

Domain check on 2026-12-01 at the registries' RDAP services (Verisign for `.com`/`.net`, Google
Registry for `.app`); 166 `.com` names were tried:

- `crewturn.com`, `crewturn.app` and `crewturn.net` were **unregistered**. The owner registers them;
  agents cannot pay for services.
- All five names above were **taken** as `.com` (`rondo.com`, `orbita.com`, `kinloop.com`,
  `turnwise.com`, `sava.com`), as were `turnpool.com`, `kinpool.com`, `turnpot.com` and `ourturn.com`.
- Other unregistered names, not chosen:
  - `circleturn.com`: "Circle" is the brand of the USDC issuer, a trademark risk for a USDC app.
  - `kinturn.com`: *kin* means "grudge" in Turkish.
  - `palturn.com`: PayPal is known to oppose financial brands built on "pal".
  - `rondapool.com`: less global.

A web search found no company, app or trademark named Crewturn. **Still to do before public use:** a
trademark search (WIPO Global Brand Database, USPTO, EUIPO; ideally with counsel, see
`docs/LEGAL_QUESTIONS.md`).
