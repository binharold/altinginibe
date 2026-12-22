# Partner & StarkWare Outreach Kit (Drafts Only)

> **Status: DRAFTS ONLY for the owner.** Nobody has been contacted, no accounts have been opened, and no partnerships exist.
> **Honest product state (do not overstate):** Crewturn is an early-stage **testnet MVP** on Starknet (local devnet + Starknet Sepolia with mock USDC, no real money, no mainnet deployment, **no external human security audit yet**, and no live user or volume metrics). Do not invent metrics, user counts, or partner commitments.
> **Related docs:** [RAMPS.md](RAMPS.md) (provider research, checked `2026-12-22`), [WHITE_LABEL.md](WHITE_LABEL.md), [PARTNER_SDK.md](PARTNER_SDK.md), [GRANT_DRAFT.md](GRANT_DRAFT.md), [LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md).

---

## (a) StarkWare "Book a chat" Call — Agenda & Precise Questions

**Target length:** 25–30 minutes.
**Goal:** Align on the RFP's legal/architectural framing, confirm which first corridor has a realistic two-way licensed ramp path, and ask what readiness bar StarkWare wants before making partner introductions.

### 1. Opening Context (3 minutes)
- Crewturn implements the StarkWare RFP (*"Savings circle vaults the organizer holds, not you"*) as a mobile-first PWA on Starknet with one immutable vault contract per circle (`CircleVault` for rotating circles and `SavingsVault` for date-locked savings), no admin/upgrade/sweep keys, Cartridge passkey sign-in, English/Urdu/Tagalog UI, configurable country blocking (`IN`, `GH`, `ZA` by default), white-label brand settings + typed partner client (`app/src/lib/partner`), and a provider-agnostic hosted ramp rail.
- Be explicit up front: **this is a testnet MVP on Sepolia/devnet using mock USDC, with AI cross-reviews only and no external human audit yet, and no live users.**

### 2. Core Questions to Ask StarkWare (20 minutes)

1. **Rules-only vault vs. the RFP's "only the organizer controls" wording (top priority):**
   - In Crewturn (`docs/GRANT_DRAFT.md` §3.1, `docs/LEGAL_QUESTIONS.md` §5.3), the organizer controls set-up (create circle, approve/reject/remove while forming, propose payout order and dates that every member confirms on-chain, start, cancel before money is collected). **Once started, nobody—including the organizer—can redirect or withdraw funds outside the coded rules.**
   - *Question 1a:* Does this stricter rules-only vault match the intent and legal thesis of the RFP, or did the RFP's legal reasoning specifically rely on the organizer retaining discretionary custody/control of the vault?
   - *Question 1b:* Has StarkWare (or counsel you have spoken with) seen jurisdictions where a rules-only vault helps or hurts organizer/software classification compared to an organizer-controlled wallet?
2. **Licensed-partner introductions (ramps & existing circle companies):**
   - Our primary-doc check (`docs/RAMPS.md`, `2026-12-22`) shows a sharp off-ramp gap for **native Starknet USDC**: Ramp Network supports native `STARKNET_USDC` for **buy only** (mainnet only, no `PK`/`SA`/`QA`/`BH`/`OM`), Banxa is **buy only** and excludes `UK`, and Due is the main confirmed two-way (`on` & `off`) Starknet USDC rail in `UK`/`AE`/`PH` (server API key required; `PK` parity unverified).
   - *Question 2a:* Which licensed fiat ↔ native Starknet USDC ramp partners (especially with **off-ramp / cash-out** into local bank or mobile-money rails) can StarkWare introduce us to once we are ready?
   - *Question 2b:* Are there existing licensed single-country savings-circle companies already talking to StarkWare about a non-custodial cross-border white-label rail?
   - *Question 2c:* What minimum proof do you want to see before making introductions (e.g., hosted Sepolia passkey demo, Seed Grant milestone, external Cairo audit, or counsel memo)?
3. **Recommended first corridor:**
   - The RFP names **UK ↔ Pakistan** and **Gulf ↔ Philippines**. Today, Pakistan has no verified two-way retail Starknet USDC ramp and needs PVARA/SBP counsel clearance, while `QA`/`KW`/`SA` carry Gulf virtual-asset restrictions. By contrast, `UK`, `AE` (Dubai VARA / ADGM), and `PH` have clearer licensed-ramp candidates (though UAE CBUAE PTSR and PH SEC CASP still need counsel sign-off).
   - *Question 3:* Between **UK ↔ Pakistan**, **UAE ↔ Philippines**, or starting with a **single-corridor diaspora pilot (e.g., UK ↔ PH or AE ↔ PH)**, which first corridor does StarkWare see as the most realistic path to a licensed two-way pilot?
4. **Seed Grant & external audit scoping (if time permits):**
   - *Question 4:* For a Seed Grant application, should our first external human Cairo audit cover `CircleVault` + `CircleFactory` first, or bundle `SavingsVault` and `CircleVaultV2` (organizer-signed invite tickets)? Does StarkWare maintain a shortlist of Cairo auditors suited to small immutable vaults?

### 3. Next Steps (2 minutes)
- Share repository/demo link if requested; note any counsel or partner contacts StarkWare suggests; agree on one follow-up date after the owner completes the phone passkey test on Sepolia.

---

## (b) Draft Message to a Licensed Ramp Company

> Use for a two-way Starknet USDC partner (e.g., Due, or a regional licensed VASP/payment partner) or an on-ramp partner (e.g., Ramp Network) after the owner decides which corridor comes first. Fill in `[OWNER: ...]`.

**Subject:** Non-custodial Starknet savings-circle app (testnet MVP) — native USDC on/off-ramp inquiry

Hi `[OWNER: Name / Partnerships team]`,

I am building **Crewturn**, a non-custodial, invite-only rotating savings-circle (ROSCA) PWA on Starknet for diaspora corridors (starting with UK ↔ Pakistan or Gulf ↔ Philippines, depending on licensed partner and legal clearance).

To be upfront about our stage: Crewturn is currently a **testnet MVP** running on Starknet Sepolia and local devnet with mock USDC. We have not launched on mainnet, have no live users yet, and have not yet completed an external human security audit—we are doing partner and legal due diligence before any mainnet deployment.

Our architecture is strictly non-custodial:
- Each savings circle runs on its own immutable Starknet vault with no admin key, no custody, no yield, no bidding, and no percentage fee on the pot.
- Crewturn never touches fiat, card/bank details, or pooled money, and never signs transactions for users.
- We want a **licensed partner** to own the entire fiat ↔ **native Circle USDC on Starknet** (`0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb`) conversion and KYC/AML/geo compliance on your hosted flow, settling directly to or from the member's own Starknet address.

Before we scope an integration, could you confirm five specifics for `[OWNER: target corridor, e.g., UK ↔ Philippines / UAE ↔ Philippines / UK ↔ Pakistan]`?

1. **Asset:** Do your Starknet flows settle **native Circle USDC** (not legacy bridged `USDC.e`)?
2. **Two-way coverage:** In which of `[OWNER: e.g., GB, AE, BH, PH, PK]` are **both** fiat-to-USDC on-ramp and USDC-to-local-bank/wallet off-ramp live today for retail users?
3. **Licensing & restrictions:** Which regulated entity provides the service in each of those countries, and which countries are restricted?
4. **Integration model & sandbox:** Does your Starknet flow use a hosted redirect with a public key or server-side signed sessions/orders, and do you offer a **Starknet Sepolia** sandbox for integration testing?
5. **Commercials:** What are your typical end-user fees/spreads, minimums, and partner onboarding requirements (we do not take a percentage of circle pots)?

If this fits your Starknet roadmap, I would welcome a 20-minute call to walk through the testnet MVP and integration requirements.

Best regards,
`[OWNER: Your Name]`
`[OWNER: Contact / Link]`

---

## (c) Draft Message to an Existing Savings-Circle Company (White-Label Partner)

> Matches the RFP's *"white-label rail for the companies that survived"* model (`docs/WHITE_LABEL.md`, `docs/PARTNER_SDK.md`). Fill in `[OWNER: ...]`.

**Subject:** Non-custodial cross-border savings-circle rail on Starknet (testnet MVP — exploratory)

Hi `[OWNER: Name / Team]`,

I have been following `[OWNER: Company Name]`'s work running regulated savings circles in `[OWNER: home country]`. I am reaching out with an exploratory question—not a sales pitch.

I am building **Crewturn**, an open, non-custodial savings-circle rail on Starknet designed specifically so a licensed single-country circle operator can support cross-border diaspora circles **without taking custody of pooled international funds**.

To be completely clear about where we are: Crewturn is currently a **testnet MVP** (Starknet Sepolia / local devnet with mock USDC, no live users, and no external human audit yet). Mainnet is strictly gated on an external Cairo audit and corridor legal review.

How the white-label rail is designed to work (`docs/WHITE_LABEL.md`, `docs/PARTNER_SDK.md`):
- **You keep your brand, users, home license, and local rails:** brand name and colour are configurable (`NEXT_PUBLIC_BRAND_NAME`, `NEXT_PUBLIC_BRAND_COLOR`), or your own app can call our typed partner client (`app/src/lib/partner`, API v2): reads pinned to our contracts, a check of the activity record a member chooses to give you, and unsigned transactions that only the member's own wallet can sign.
- **Neither you nor we hold the pot:** each circle deploys an immutable Starknet vault with fixed group-confirmed payout order and dates, zero yield/interest, zero bidding, invite-only access, configurable country blocking (`IN`, `GH`, `ZA` blocked by default), and no admin or sweep key.
- **No percentage take-rate on the pot:** designed around a flat software fee model (free in the MVP).
- **Both modes built on testnet:** rotating payout circles (`CircleVault`) and date-locked personal savings groups (`SavingsVault`).

If diaspora or cross-border circles are on your roadmap, would you be open to a 20-minute call so I can show the testnet demo and hear what would make a non-custodial rail actually useful—or unusable—for your compliance and operations team?

Best regards,
`[OWNER: Your Name]`
`[OWNER: Contact / Link]`

---

## (d) Partner Due-Diligence Checklist (Before Any Contract or Mainnet Key)

Do not enable any live partner on mainnet until every applicable item is verified in writing and checked with legal counsel (`docs/LEGAL_QUESTIONS.md`):

### 1. Licensing & Regulatory Perimeter
- [ ] Named legal entity and verifiable public regulator register entry for **each** corridor country served (not an offshore umbrella license).
- [ ] Partner contractually owns fiat custody, KYC/KYB, AML/sanctions screening, Travel Rule compliance, and local consumer disclosures.
- [ ] Confirmed alignment with our product geo-blocklist (`IN`, `GH`, `ZA` by default) and counsel's guidance on restricted/caution jurisdictions (`QA`, `KW`, `SA`, `PK`).
- [ ] Confirmed with counsel whether linking to the partner's hosted page creates introducer or financial-promotion duties in the UK (FSMA s.21) or other corridors.

### 2. Native Starknet USDC & Two-Way Corridor Parity
- [ ] Confirmed in writing and via live sandbox/small-value test that settlement uses **Circle native USDC on Starknet** (`0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb`, 6 decimals)—never legacy bridged `USDC.e`.
- [ ] Verified **both** on-ramp (fiat → Starknet USDC) and off-ramp (Starknet USDC → local bank/mobile money) in both ends of the target corridor—or, if buy-only (like Ramp Network today), paired with a documented off-ramp plan and honest UI copy.
- [ ] Verified local payment rails actually live in production (e.g., GBP Faster Payments, PHP bank/QRPH, AED local rail, PKR rail) plus min/max limits, settlement times, and failure/refund handling.
- [ ] Testnet/sandbox availability confirmed (and verified that production adapters strictly refuse `devnet`/`sepolia` so testnet users are never routed to real-money pages).

### 3. Non-Custodial & Security Boundary
- [ ] Zero custody and zero transaction signing by Crewturn (or by a white-label partner's backend).
- [ ] Plain hosted redirect uses only a public publishable identifier (never a secret in `NEXT_PUBLIC_*`); if the partner requires server-side signed URLs or API sessions (Due, Banxa, MoonPay, Transak, Alchemy Pay, Onramper), credentials stay server-only with short-lived single-use URLs and independent security review.
- [ ] Partner hosted page opens in a separate tab (`noopener,noreferrer`) on an exact `https://` allow-listed host, keeping Crewturn's CSP unchanged and free of third-party scripts/iframes.
- [ ] No user country or unnecessary PII is transmitted by Crewturn to the partner URL; the partner performs its own geo and identity checks.
- [ ] Clear incident response, chargeback/dispute responsibility (solely on the partner), and status/outage handling.

### 4. Product Red-Line & Commercial Fit
- [ ] Zero percentage-of-pot revenue share to Crewturn (compatible with flat software fee / MVP free model).
- [ ] Transparent end-user FX spread and fee disclosure before the user confirms payment.
- [ ] No yield, lending, credit, bidding, or lottery upsells injected into the circle flow.
- [ ] Tested end to end on real iOS and Android mobile browsers alongside passkey sign-in before any public launch.
