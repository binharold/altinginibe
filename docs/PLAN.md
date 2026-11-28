# PLAN: Global savings circles on Starknet

Working name: `altinginibe` (repo name). Final brand name: see [Brand name proposals](#brand-name-proposals).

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
3. **Payout order is fixed by the group up front.** No lottery, no draw, the platform never chooses.
4. **Invite-only.** No public listing, search, discovery, stranger matching or advertising of individual circles.
5. **No bidding** for early payout.
6. **No yield or interest** (no Vesu, Endur or any lending/staking integration). No credits or points convertible to money.
7. **Country blocking infrastructure.** India (IN), Ghana (GH) and South Africa (ZA) blocked by default; the list is configurable.

## 2. Architecture

```mermaid
flowchart LR
  subgraph Device["Member device (mobile-first PWA)"]
    UI["Next.js + Tailwind + i18n (EN)"]
  end

  subgraph Edge["Edge / server (Next.js middleware + API routes)"]
    GEO["Country gate<br/>IP country header vs BLOCKED_COUNTRIES"]
    INV["Invite service<br/>invite codes, display names (off-chain)"]
  end

  subgraph Wallet["Wallet layer"]
    SZ["Starkzap SDK<br/>email / passkey login"]
    PM["Paymaster<br/>AVNU or Cartridge (gasless)"]
    LW["Local test wallet<br/>(fallback when no API key)"]
  end

  subgraph Starknet["Starknet (devnet -> Sepolia; never mainnet)"]
    F["CircleFactory<br/>no owner, no upgrade"]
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
  - `CircleFactory` deploys one `CircleVault` per circle. It has no owner and no upgrade path.
  - `CircleVault` holds the contributions of one circle and runs its rules: membership, payout order, rounds, late flags, payout, exit.
  - No admin, pause, upgrade or sweep. Bugs cannot be patched after deploy, so contracts must be small and heavily tested.
- **App (`/app`)**: Next.js PWA, Tailwind, i18n (EN only for now, structure ready for more locales).
  - Login and gasless transactions via Starkzap SDK with an AVNU or Cartridge paymaster. Keys are read from env vars; with no key the app falls back to a local test wallet (devnet).
  - Times stored on-chain as UTC unix seconds; the app renders them in the user's local timezone.
- **Edge**: Next.js middleware reads the IP country header from the host (e.g. Vercel) and blocks countries listed in `BLOCKED_COUNTRIES` (default `IN,GH,ZA`).
- **Off-chain store**: invite codes and display names only. It never holds money or keys.
- **Networks**: starknet-devnet first (end-to-end), then Sepolia. Never mainnet.
- **On/off-ramps**: out of the app's custody path; members use licensed exchanges / on-ramps. See `docs/RAMPS.md`.

The contract interface (functions, events, errors, exit and late rules in detail) is defined in
**[docs/CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md)**, which is the single source of truth.
This plan only summarizes it.

## 3. User flows

### 3.1 Organizer: create a circle

1. Organizer opens the app, logs in with email or passkey (no seed phrase, no gas).
2. Sets: number of members, USDC per period, and period (weekly = 7 days or monthly = 30 days). Grace is fixed by the contract; there is no start-date or grace parameter.
3. App calls `CircleFactory.create_circle(token, member_count, contribution, period_kind)`; a new `CircleVault` is deployed with the caller as organizer. State: **Forming**. The organizer is not a member unless they also request and get approved.
4. App creates an invite link (off-chain invite code) and opens the share sheet: WhatsApp, Telegram or SMS.

### 3.2 Member: join by invite

1. Member opens the invite link. Country gate runs first; blocked countries see a "not available in your country" page.
2. Member logs in with email or passkey; a Starknet account is created for them behind the scenes.
3. The invite secret is checked off-chain; the app then calls `request_join` on the vault.
4. Organizer sees the request and calls `approve_member`.
5. There is no other way to find or join a circle (no listing, no search).

### 3.3 Start and payout order

1. While **Forming**, the organizer calls `set_payout_order` with the order the group agreed (e.g. in their chat).
2. Organizer calls `start` once the roster is full and the order is valid. The vault becomes **Active**, round 1 opens at that block timestamp, and the order is immutable from now on.
3. Before start the organizer may cancel; the vault becomes **Cancelled**. Nothing has been collected yet.

### 3.4 Each period: contribute and payout

1. Each member approves the token and calls `contribute(round)`; the vault pulls the exact amount via `transferFrom`.
2. Wrong amount or a second payment for the same round is rejected.
3. When the last contribution of the round lands, the pot is **pushed automatically** to that round's recipient.
4. Pot = contribution × number of payers. No division, so no rounding.
5. The home screen shows, for example:
   `Our circle · 10 members · 100 USDC/month · your payout: March`
   plus who has paid this round (visible only inside the group).
6. After the last round's payout the vault becomes **Completed**.

### 3.5 Late payment

1. A payment after the round deadline but within the fixed grace window is accepted and flagged **late** (visible to the group).
2. If the round is not full by deadline + grace, contributions close and **anyone** can call `settle_round`; it pays the recipient what was collected (even zero) and moves to the next round.
3. Arrears for a settled round are paid with `pay_arrears`, which transfers directly to that round's original recipient.
4. The app reminds members before the deadline (in their local timezone).

### 3.6 Exit

- **Before start**: a member can leave freely; nothing has been paid.
- **After start**: a member may leave only while their own payout slot is still in the future; they keep earlier obligations and forfeit their payout slot. Exact rules are in [docs/CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md#lifecycle-and-accounting). The guiding principle: no one can take more than they are owed, and no one, including us, can sweep the vault.

## 4. Data model

| Data | Where | Why |
|---|---|---|
| Circle config: organizer, token, member count, contribution, period kind (immutable); `started_at` set by `start()` | On-chain (vault) | Rules must be enforced by the contract; see [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md#abi-and-storage) |
| Organizer address | On-chain (vault) | Only the organizer controls the vault |
| Members list, join requests, approvals | On-chain (vault) | Needed for contribution and payout checks |
| Payout order | On-chain (vault), immutable after start | Red line 3 |
| Per-round paid flags, settled flag, exit round; late flags in `Contributed` events | On-chain (vault) | Who-paid visibility, payout logic |
| Lifecycle state (Forming / Active / Completed / Cancelled) | On-chain (vault) | |
| Invite codes / secrets | Off-chain store | Kept off-chain so they are not public on-chain |
| Display names, phone/email for login | Off-chain (app store / Starkzap provider) | Personal data stays off-chain |
| Country gate decision | Edge, not stored | Red line 7 |
| Money | Only in each vault and in members' own accounts | Red line 1: never in our accounts |

Privacy note: on-chain data (addresses, amounts, who paid) is public on Starknet in the MVP.
STRK20 privacy is planned for the next version to hide balances and membership from the public.

## 5. RFP to product mapping

| RFP requirement | Product answer | Where |
|---|---|---|
| Account only the organizer controls, holding digital dollars | One `CircleVault` per circle; organizer is the only controller; USDC (mock USDC on testnet) | contracts |
| Rules on-chain: schedule, payout order, late rules, exit rules, automatic payout | `contribute`, `set_payout_order`, `start`, late flag, `settle_round`, exit rules, auto push on full round | contracts, CONTRACT_INTERFACE.md |
| We never hold funds: no admin keys, backup access or sweep | No owner, no upgrade, no sweep in factory or vault | contracts |
| Flat software fee only | MVP free; any future fee is flat, never % of pot | DECISIONS.md |
| Group sets payout order at start; platform never picks | Organizer enters the group's order; immutable after `start`; no random draw anywhere | contracts, app |
| Invite-only, no listing/search/matching/advertising | Invite links via WhatsApp/Telegram/SMS; no discovery UI or API | app |
| No bidding circles | No auction or discount-for-early-payout feature | contracts, app |
| No yield; no money-convertible credits | No DeFi integrations; no points system | contracts, app |
| Block countries that license organizers: IN, GH, ZA (a start, not complete) | Edge country gate with configurable `BLOCKED_COUNTRIES`; list reviewed with lawyers | app (middleware), LEGAL_QUESTIONS.md |
| App hides crypto: email/passkey, no seed phrase, no gas | Starkzap SDK + AVNU or Cartridge paymaster; local test wallet fallback | app |
| Date-locked savings mode | Next version | Phase 5+ backlog |
| Licensed money companies for bank <-> digital dollar and identity checks | Members use licensed ramps; we document which ones per country | RAMPS.md |
| First corridors: UK <-> Pakistan, Gulf <-> Philippines | Ramps and legal research start with UK, Pakistan, Gulf, Philippines | RAMPS.md, LEGAL_QUESTIONS.md |
| Optional privacy (hide balances/membership publicly) | STRK20 privacy in next version | backlog |
| A rail existing circle companies can adopt | Open contracts and interface doc; white-label later | backlog |

## 6. "What if the recipient runs away?"

The classic ROSCA risk: a member receives the pot early and then stops paying.

**MVP answer: social trust.** Circles are invite-only groups of people who already know each other, exactly like
offline tandas and susus today. The app makes the risk visible (who paid, who is late) inside the group,
and the organizer chooses who to approve and agrees the order with the group.

**Next version: options that are not debt and not interest** (to be checked with lawyers before building):

- **Recipient-last ordering for new members**: the group can place members without a history in the group at the end of the order, so they pay in before they receive.
- **Optional refundable deposit held in the vault**: a fixed deposit per member, kept in the vault (never by us), returned at the end; used to cover a missed contribution under the contract rules. No interest is earned on it.
- **Reputation only inside the group**: completed circles and on-time history visible to that group (or groups the member chooses to show it to); not a public score, not tradable, not convertible to money.
- **Organizer vouching**: the organizer explicitly vouches for a member at approval; visible to the group.

Rejected options: credit lines, loans, insurance products, interest, collateral with yield, public credit scores.

## 7. Phases

| Phase | Scope | Exit criteria |
|---|---|---|
| **0. Setup** | Repo rules (AGENTS.md, CLAUDE.md, GEMINI.md), `.gitignore`, `scripts/setup.sh`, `scripts/verify.sh`, GitHub Actions CI (staged at `scripts/ci/github-ci.yml` until the token has `workflow` scope); docs (PLAN, DECISIONS, STATUS, MORNING); Scarb / Starknet Foundry / starknet-devnet install and `/contracts` skeleton; `docs/CONTRACT_INTERFACE.md`; `/app` PWA skeleton with mock data; RAMPS.md and LEGAL_QUESTIONS.md | `scripts/verify.sh` passes locally and in CI |
| **1. Contracts + review** | `CircleFactory`, `CircleVault`, mock USDC; full snforge test suite; independent review by a different account than the author | Tests cover: late payment, never paying, recipient stops paying after payout, exit, double payment, wrong amount, out-of-order withdrawal, reentrancy, rounding, closing the last round. Review findings resolved |
| **2. App + Starkzap** | Real contract calls; Starkzap email/passkey login; AVNU or Cartridge paymaster behind env vars; local test wallet fallback; country gate middleware | Lint, build and app tests pass; works with fallback wallet without any API key |
| **3. Devnet e2e** | Full circle lifecycle on starknet-devnet: create, invite, join, approve, order, start, contribute, late, settle, exit, complete | Automated e2e script passes in `verify.sh` |
| **4. Sepolia + PWA polish** | Deploy to Sepolia with a deployer account (keys only in `~/.altinginibe-secrets`, chmod 600); e2e on Sepolia; PWA install, offline shell, timezone checks, accessibility; Vercel preview | Addresses in STATUS.md; Sepolia e2e passes |
| **5. Grant application** | Starknet Foundation Seed Grant draft: problem, RFP mapping, demo, roadmap (date-locked mode, STRK20 privacy, non-debt recipient protections), budget | Draft ready for the owner to review and submit personally |

Never mainnet in any phase. No real money, no paid services.

## 8. Next version (after MVP)

- Date-locked savings mode (contributions locked until a chosen date: holiday, wedding, Eid).
- STRK20 privacy for balances and membership.
- Recipient-protection options from section 6.
- More UI languages (i18n is ready).
- White-label support for licensed circle companies.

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

**Status: trademark and domain checks are still pending for all five.** None of them is cleared for use.
These checks must be done before any public use (see `docs/MORNING.md`).
