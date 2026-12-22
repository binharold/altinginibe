# Starknet Foundation Seed Grant: application draft

> **Status: DRAFT for the owner to review and edit. The owner submits it personally; agents never do.**
> Product name: **Crewturn** (chosen 2026-12-01; the repository keeps the working name `altinginibe`). See `docs/PLAN.md` section 9.
> Facts are as of 2026-11-30, plus the "Added on 2026-12-01" and "Added on 2026-12-02" blocks in section 4 (measured those days) and come from the status log on `main`, now archived as [docs/archive/STATUS-history.md](archive/STATUS-history.md) (latest checks: "Finish step" and "Round 4 merge" sections). Sources and a full number audit are in [docs/archive/notes/f3-grant.md](archive/notes/f3-grant.md).
> Placeholders: `[OWNER: ...]` must be filled in by the owner before submission.

## About the program (what this draft is written for)

From the official Seed Grants page (https://www.starknet.io/grants/seed-grants/, accessed 2026-11-29):

- Grants of up to **$25,000, paid in STRK**. A minimum is not stated. Larger requests go to Growth Grants.
- Eligibility: early-stage teams with a clear plan and **an MVP or proof of concept**. Criteria listed: community involvement (for example a hackathon or builder program), use of Starknet tools and the ecosystem, and a compelling new application. Mature projects already live on Starknet with a core group of users are not eligible. **KYC/KYB is required.**
- Teams must present **a clear plan for how the grant will be used in the next three months**. The Foundation checks in after three months; grantees share regular updates (blog posts, videos, AMAs).
- Evaluation: potential impact, innovation, milestones, community engagement and track record, and embeddedness in the Starknet ecosystem.
- Funds arrive after KYC and a signed grant agreement. **UNVERIFIED:** the milestone or tranche payment structure (not on the public page) and the exact form questions (the form is behind a link shortener we did not open). This draft follows the topics in the page's FAQ: overview and objectives, impact, ecosystem fit, unique value, team, and use of funds.

The project answers a StarkWare idea page: "Savings circle vaults the organizer holds, not you" (https://strk20.starknet.io/rfp/savings-circle-vaults, published 2026-07-08, accessed 2026-11-29). That page is a community idea, not a Foundation funding commitment.

---

## 1. Summary

We are building a non-custodial app for rotating savings circles (ROSCAs: tanda, susu, pardner, stokvel, kameti, paluwagan, ayuuto and others) on Starknet. Each circle gets its own vault contract, deployed by a factory that has no owner, no admin key, no upgrade path and no sweep function. The organizer's account controls the circle; the contract enforces the rules: a fixed contribution, a payout order and dates that every member confirms on-chain before the start, late and exit rules, and a fixed payout recipient. The app can release the pot in the last contribution bundle. Partial rounds close after the grace period with the next member's payment, one tap by any member, or the optional keeper. Cartridge passkey sign-in and sponsorship are implemented and await a live mobile Sepolia test. Organizers share app invite links through WhatsApp, Telegram or SMS and approve membership on-chain. There is no bidding, no lottery, no yield, and the software is free in the MVP (any later fee is flat, never a share of the pot). A working testnet MVP already runs end to end on a local Starknet devnet, and one full 2-member circle has completed end to end on Starknet Sepolia (2 rounds, vault balance 0 at the end, 2026-11-30). Since then the app also speaks Urdu and Tagalog for the two corridors the RFP names, partner companies can run it under their own name and colour (white-label settings), members can optionally join and pay through a STRK20 private identity (beta, off by default), and the RFP's second mode, a vault that locks savings until a date the group chose (`SavingsVault`), has passed independent review (R10), has full app UI and browser tests, and is deployed on Sepolia (phase 1 funded; release step pending). The grant would fund three months to complete the Sepolia pilot, harden the MVP, and run it with real groups on testnet.

## 2. Problem and who it serves

Savings circles are an old, global way for people who trust each other to save together: each member pays a fixed amount every period and one member takes the whole pot each time, in an agreed order. They run on cash, notebooks and group chats.

The RFP describes why earlier digital versions failed: once the company held the pooled money, it was treated like a bank or money transmitter. It also notes that circles often cross borders (diaspora members and relatives at home), which today means cash and informal transfers.

Who it serves:

- Existing circle organizers who want the rules (amounts, dates, order, who paid) kept by software instead of a notebook, without handing the money to a company.
- Members who want to see who has paid and when their payout comes, in their own time zone.
- First corridors, as the RFP suggests and `docs/RAMPS.md` researches: **UK ↔ Pakistan** and **Gulf ↔ Philippines** (UK, PK, AE/SA/QA/KW/BH/OM, PH).

We do not cite market-size or user numbers; we have no reputable source with a URL for them yet. `[OWNER: add a cited source only if you have one; otherwise leave this out.]`

## 3. Solution and RFP fit

Requirement-by-requirement test evidence (contract, unit, devnet and browser tests, with the gaps that are still manual): [docs/RFP_EVIDENCE.md](RFP_EVIDENCE.md).

| RFP requirement / red line (AGENTS.md) | How it is enforced or upheld | Where |
|---|---|---|
| Never hold or move the money, and never be able to (red line 1) | One vault per circle. Factory and vault have no owner, admin, backup signer, upgrade, pause, withdrawal, rescue or sweep. Payouts go only to the scheduled recipient. | `contracts/src/circle_factory.cairo`, `contracts/src/circle_vault.cairo`, `docs/CONTRACT_INTERFACE.md` (Trust boundary) |
| Operator, backend and API keys never sign for users | Paymaster key is a server-only env var (`PAYMASTER_API_KEY`, `PAYMASTER_URL`); the paymaster only sponsors calls the user signed, against a chain-backed allowlist. | `app/src/lib/paymasterHandler.ts`, `app/src/lib/paymasterPolicy.ts`, `docs/DECISIONS.md` (D11) |
| Flat software fee, never a % of the pot (red line 2) | MVP is free. The contracts contain no fee logic at all; round total = contribution × payers (0% fee; total funds conserved across payouts and C-01 netted arrears). | `docs/DECISIONS.md` (fees), `contracts/src/circle_vault.cairo` |
| Group fixes payout order up front; platform never picks (red line 3) | Organizer proposes order and dates (`set_payout_order`); every approved member calls `confirm_order`; `start` requires all confirmations; order and dates are immutable after start. No randomness anywhere. | `contracts/src/circle_vault.cairo`, `contracts/tests/forming.cairo`, `contracts/tests/schedule.cairo` |
| Invite-only; no listing, search, matching or advertising (red line 4) | Invite links shared via WhatsApp/Telegram/SMS. The metadata API has no list or search route and requires the invite code for reads. Circle, invite, and join pages (`/`, `/invite/*`, `/join/*`) send `X-Robots-Tag: noindex, nofollow`. Factory events are public, and the V1 vault accepts pending requests without checking the app invite (V2 adds organizer-signed tickets behind `NEXT_PUBLIC_INVITE_TICKETS=1`). Only the organizer can approve an account. | `app/src/lib/share.ts`, `app/src/app/api/circles/`, `app/src/lib/securityHeaders.ts`, `contracts/src/circle_factory.cairo` |
| No bidding circles (red line 5) | No auction or discount-for-early-payout function exists in the contract or app. | `contracts/src/interfaces.cairo` |
| No yield; no sellable credits or play money (red line 6) | No DeFi, lending or staking integration; no points system. Money sits idle in the vault until payout. | `contracts/`, `app/` (no such code) |
| Block countries that license the organizer: IN, GH, ZA, configurable (red line 7) | App/edge-level only (contracts are permissionless on-chain). Edge country gate reads the host's IP-country header; `BLOCKED_COUNTRIES` env var, default `IN,GH,ZA`; fails closed in production when the header is missing (unless `GEO_MISSING_POLICY=allow`). | `app/src/proxy.ts`, `app/src/lib/countryGate.ts`, `app/src/lib/countryBlock.ts` |
| Rules on-chain: schedule, order, late payment, exit, automatic payout | `contribute` (late flag within 24 h grace), `settle_round`, `release_payout` (optimistically bundled by the app in the last payer's multicall, with a separate permissionless retry), `pay_arrears`, `leave` with exit rules. | `contracts/src/circle_vault.cairo`, `docs/CONTRACT_INTERFACE.md` |
| Email or passkey, never a seed phrase or gas fee | Cartridge Controller passkey and its own sponsorship path are implemented. Live mobile Sepolia verification is pending. Devnet uses a local test wallet. **Email sign-in is still disabled** pending a non-custodial option (see Risks). | `app/src/lib/wallets/`, `docs/DECISIONS.md` (signer) |
| Licensed companies handle bank ↔ digital dollar and identity checks | Ramps stay external and non-custodial; per-country research. | `docs/RAMPS.md` |
| First corridors UK ↔ Pakistan and Gulf ↔ Philippines | UI in English, Urdu (right-to-left) and Tagalog with a language switcher; the browser language is picked up automatically. Translations are machine-drafted and get a native-speaker review before launch. The money side depends on licensed partners (row above). | `app/messages/`, `app/src/i18n/` |
| White-label rail for licensed circle companies | A partner deployment sets its own product name and colour (build-time settings, validated); contracts, red lines and country blocking stay the same, and the partner never holds the pooled money. | `docs/WHITE_LABEL.md`, `app/src/lib/brand.ts` |
| Second mode: lock savings until a chosen date | **Contract reviewed, app UI built, and on Sepolia (phase 1):** `SavingsVault` keeps every member's own contributions locked until one unlock date that every member confirmed on-chain, then returns each member exactly their own total (late payment allowed until unlock, exit stops future payments, no early withdrawal, no admin). Deployed through the unchanged factory. 30 snforge tests, full app UI (create, join, schedule consent, pay, leave, release in EN/UR/TL), local devnet and browser end-to-end tests; independent review R10 approved it for testnet; on Sepolia two members have each saved 10 test USDC and the release script runs after the unlock date. | `contracts/src/savings_vault.cairo`, `app/src/components/savings/`, `docs/CONTRACT_INTERFACE.md` |
| Privacy optional | Optional STRK20 private mode (beta, off by default, Sepolia, members only): a member joins, pays and receives the pot through a per-circle shadow address from Ready or Xverse, so the main wallet is not linked to the circle on-chain. Addresses in each vault, membership activity and amounts stay public. Real-wallet verification and regulated selective disclosure remain open. | `docs/STRK20_PRIVATE_MODE.md` |

### 3.1 Rules-governed vault (a deliberate difference from the RFP's framing)

The RFP says "A vault only the organizer controls means no company holds the pot, so no company needs a license for the pot", and asks for "An account that **only the organizer controls**, holding digital dollars". It also sets the rule "**Never hold or move the money, and never be able to.**" (https://strk20.starknet.io/rfp/savings-circle-vaults, accessed 2026-11-29).

We keep the second part exactly, and we read "the organizer holds" more strictly. **Nobody, the organizer included, can move the money outside the circle's rules.** The organizer's account controls the circle's set-up on-chain (`docs/CONTRACT_INTERFACE.md`):

- creates the circle through the factory (capacity, contribution, weekly or monthly period);
- approves or rejects join requests, and removes members, while the circle is forming;
- proposes the payout order and dates (`set_payout_order`). Every member must confirm the current version (`confirm_order`), and any change resets all confirmations;
- starts the circle once everyone has confirmed (`start`);
- cancels the circle while it is still forming (`cancel`), before any money is collected.

After the start, the contract alone decides where money goes. Each pot goes only to the recipient fixed for that round, and arrears go only to the earlier recipients they are owed to. Settling a partial round and releasing a pot are permissionless calls that move money only along those fixed paths. There is no organizer withdrawal, no admin key, no upgrade and no sweep.

**Why:** members are protected from the organizer as well as from us. A classic circle fraud, the organizer leaving with the pot, cannot happen through the vault. No company and no individual holds the pooled money, which is the RFP's stated aim.

**Open question for counsel:** the RFP's legal reasoning rests on "the organizer holds the pot". Whether a rules-only vault fits that reasoning as well or better, in each corridor, is not known (`docs/LEGAL_QUESTIONS.md` section 5).

## 4. What is already built

All facts below are from the status log (now `docs/archive/STATUS-history.md`; current state in `docs/STATUS.md`), measured 2026-11-29 unless a later date or pull request is named. The test counts were measured on the final R7 round-5 tree (see the comment below).

<!-- Numbers measured 2026-11-29 on the final R7 round-5 tree (branch ai-panel/e95d89ce-5-1, base main 901ef0c).
Commands: `scripts/verify.sh` (snforge: "Tests: 76 passed, 0 failed"; vitest: "Test Files 53 passed (53)", "Tests 702 passed (702)"; scripts: enable-ci tests 22 PASS / 0 FAIL; RESULT: OK).
Browser test count: `grep -n '^test(' app/e2e/circle.spec.ts` (1 golden-path test).
Not re-measured here (copied from docs/archive/STATUS-history.md): the first 35 Sepolia transactions.
Sepolia total is 36 = those 35 + the round-2 transaction pay_round2 (one multicall: approve + contribute(2) + release_payout(2), sent by `scripts/sepolia-e2e.sh --resume` on 2026-11-30). Its receipt (SUCCEEDED, block 18927931), the vault MockUSDC balance 0 and phase Completed were re-read via ZAN JSON-RPC on 2026-11-30. -->

- **Repository:** https://github.com/binharold/altinginibe (private today; see the visibility item in section 13).

- **Contracts:** `CircleFactory` plus one `CircleVault` per circle, Cairo (Scarb 2.22.0, OpenZeppelin Cairo 4.0.1). All lifecycle functions are implemented: join requests and approval, order proposal and confirmation, start, contribute, settle, release payout, arrears, exit, cancel. No admin, upgrade, pause or sweep.
- **Contract tests:** **114 snforge tests, all passing** (76 for the rotating V1 circle, 30 for the date-locked `SavingsVault`, and 8 for `CircleVaultV2` invite tickets), covering the required scenarios: late payment, non-payment, recipient stops paying after payout, exit, double payment, wrong amount, out-of-order withdrawal/settlement, reentrancy, rounding, final-round close, plus USDC pause/blocklist behaviour and gas at the 30-member maximum.
- **App:** Next.js mobile-first PWA with Tailwind and i18n (English, Urdu and Tagalog with a language switcher). Wired to the contracts; passkey wallet (Starkzap SDK + Cartridge Controller; wired and unit-tested, pending live Sepolia test) and a local devnet wallet; paymaster route; invite links; country gate; time zones shown in each viewer's local zone. **1017 app unit tests across 80 files passing** (`scripts/verify.sh` on `main` `0db8ebf` plus the 2026-12-01 audit fixes, 2026-12-01); the offline `scripts/enable-ci` checks also pass. A cross-review by a different AI agent account (no external human audit yet) of the home-screen gating and the Redis metadata store (`docs/reviews/R4-app-review.md`) led to fixes with tests; iPhone safe-area layout is checked in the browser test (Chromium emulation, not a real iPhone).
- **Devnet end-to-end:** `scripts/verify.sh e2e` runs a full lifecycle smoke test on a local starknet-devnet (12/12 steps), deploys the factory, seeds demo circles (forming, active, completed) with mock USDC, runs the app's devnet integration tests and the browser test. All PASS in the latest full run (2026-11-30, `main` plus two test-harness fixes in pull request #7).
- **Browser end-to-end (Playwright, Chromium):** automated browser suites on a fresh local devnet covering the rotating circle golden path, late/arrears/exit/timezone rules, date-locked savings mode, mobile join & keyboard/touch guards, page policies, ramp demo, STRK20 private mode (5 tests), and V2 invite tickets (1 test). Latest combined test counts are recorded in `docs/STATUS.md`.
- **One-command local demo & demo-video scripts:** `scripts/demo.sh` starts a local devnet with three demo circles and the app. `scripts/record-demo.sh` records a silent mobile walkthrough on local devnet (approximately 70 seconds), and `scripts/make-demo-video.sh` builds a captioned, locally narrated MP4 into git-ignored `demo-output/` from `docs/DEMO_SCRIPT.md` (with optional owner narration via `DEMO_VOICE_DIR`; see `docs/notes/demo-recording.md`).
- **Cross-reviews by different AI agent accounts; no external human audit yet.** Each review was done by a different account than the author: F0 (contract skeleton and interface; app), F1 (vault and tests: 0 high, 0 medium), F2 (app, with all important findings fixed and cross-checked), F3 (contract security review: 0 high, 0 medium, 3 low fixed with no interface change, 2 informational items open). Reports in `docs/reviews/`.
- **Sepolia: deployed 2026-11-29 (testnet only, mock USDC).** CircleFactory [`0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83`](https://sepolia.voyager.online/contract/0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83), MockUSDC [`0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0`](https://sepolia.voyager.online/contract/0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0), CircleVault class [`0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f`](https://sepolia.voyager.online/class/0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f). End-to-end vault: [`0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55`](https://sepolia.voyager.online/contract/0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55); round-1 payout transaction: [`0x06a47912b6490f8feec10dfb2f8965354819449a957bb6b18461412ef6dc512a`](https://sepolia.voyager.online/tx/0x06a47912b6490f8feec10dfb2f8965354819449a957bb6b18461412ef6dc512a); round-2 payout transaction: [`0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65`](https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65). 36 Sepolia transactions in total, all `SUCCEEDED`. Two demo circles were seeded: one forming, one started. A scripted on-chain run (`scripts/sepolia-e2e.sh`) took a fresh 2-member weekly circle through join, approval, order proposal, confirmation by both members and start. In round 1 the last contribution released the pot in the same transaction: the recipient gained exactly one contribution (10 mock USDC from the single eligible payer) and the vault was left holding 0. On 2026-11-30 the same script (`scripts/sepolia-e2e.sh --resume`) ran round 2: the last contribution again released the pot in the same transaction to the second member, and the circle reached phase Completed with a vault balance of 0. **One full 2-member circle has completed end to end on Starknet Sepolia (2 rounds, vault balance 0 at the end).** The app's read path showed the on-chain state of these circles on Sepolia, captured in the read-only browser screenshots in `docs/assets/sepolia/` (`home-forming-istanbul.png`, `home-active-istanbul.png`, `home-e2e-mexico-city.png`; notes in `docs/archive/notes/sepolia-passkey-and-ui.md`). Every address and transaction hash, with Sepolia block-explorer links, is in `docs/STATUS.md`. Passkey sign-in on Sepolia still needs a human test.
- **Phase 3 fix cross-check** (`docs/reviews/F3-fix-crosscheck.md`, different account than the fix author): **MERGE OK**, no important findings; all nine published gas measurements reproduced. XC-01 (interface wording) fixed, XC-02 (stronger factory salt-0 test) reviewed and closed, XC-03/04 doc nits fixed.
- **Demo video:** a 2 min 14 s captioned walkthrough on local devnet exists as a local file (`demo-output/demo-final.mp4`, not in git). Link: `[OWNER: upload the video and paste the link, or leave this line out]`.
- **R7 hardening after the owner's audit** (`docs/reviews/R7-owner-audit-response.md`; app and docs only, contracts unchanged; unit-tested, not yet tested on a phone):
  - **Strict paymaster proxy:** the server rebuilds every SNIP-29 request from validated fields and never forwards the client's JSON. The calls inside a signed OutsideExecution go through the same allowlist as build calls, and unknown fields are rejected.
  - **Shared rate limits:** per IP and per circle, stored in Redis with an in-memory fallback, on the metadata API and the paymaster. Signature checks fail closed on RPC errors. Unverified name claims have their own small cap and expire.
  - **Names you can check:** a display name is unique within a circle. Approval and unverified rows show a short check code and a verified/unverified badge (with the full account address one tap away inside a "Details" disclosure), a "Do you know this person?" warning, and a warning when an unverified member is first in line.
  - **Browser security headers:** frame-ancestors, X-Frame-Options, Referrer-Policy, nosniff, HSTS, Permissions-Policy, and `X-Robots-Tag: noindex, nofollow` on circle, invite, and join pages; the nonce-based page script CSP is enforced by default (with `CSP_SCRIPT_POLICY=report` available as a rollback). The country-gate exemption is narrowed to static assets.
  - **Passkey session covers the device's circles:** the session is opened with the vaults the device knows (up to 4) and refreshed when a circle is created or joined.
  - **Sepolia "Get test dollars" button** (mock USDC mint), never shown on mainnet.
  - **Order and date editor and cancel button** for the organizer while the circle is forming.
  - **Payment reminders:** calendar file (.ics) and a WhatsApp reminder link.
  - **Public `/stats` page:** shows aggregate totals read live from the chain (circles, payments broken down into regular contributions and arrears, pots paid out, USDC released from vaults), with no circle or member list. Direct member-to-member arrears transfers are counted in the arrears payment total but not included in the USDC released-from-vaults total. Includes test circles created by the team and by anyone on testnet; these are activity counts, not user counts.

- **Added on 2026-11-30** (all with tests; contracts on `main` unchanged):
  - **Audit follow-up (pull request #2, different AI account):** guarded private-wallet writes, bounded body sizes, paymaster upstream timeout and `no-store`, shared Redis cache for the public stats.
  - **STRK20 private mode (beta, pull request #1):** see the privacy row in section 3. Off unless `NEXT_PUBLIC_PRIVATE_MODE=1`; not yet tried with a real Ready or Xverse wallet.
  - **Corridor languages (pull request #3)** and **white-label settings (pull request #5)**: see section 3.
  - **Date-locked savings vault (pull request #4, merged into `main`):** see section 3; independently reviewed (R10) and deployed on Sepolia with mock USDC (phase 1).
  - **Authenticated per-account sponsorship quota (pull request #6):** 100 sponsored transactions per account per day, counted only after the account confirms the signature on-chain. It closes the last code precondition before a paymaster key may ever be set.
- **Added on 2026-12-01** (all with tests; `contracts/` unchanged): fixes from a Codex review (pull request #10) and from the owner's three audit reports, listed in `docs/reviews/audit-2026-12-01-response.md`:
  - a rejected applicant can apply again;
  - names of rejected applicants are released;
  - a wallet race is closed;
  - a shared daily sponsorship budget;
  - a one-tap "Verify my name" button;
  - one signature-length limit;
  - names cannot carry text-direction tricks, and the Urdu layout keeps names and addresses readable;
  - dates follow the chosen language;
  - an idempotent organizer join;
  - a single source for the content security policy;
  - a root `SECURITY.md`.

- **Added on 2026-12-02** (all with tests; the V1 `CircleVault` and `SavingsVault` are unchanged). Measured on `main` after pull request #27: `scripts/verify.sh` gave 106 snforge tests, 95 test files and 1154 app unit tests, lint, typecheck and build, all passing, plus 5 browser tests. `scripts/verify.sh e2e` passed for the keeper change (pull request #23). The added items are:
  - **Savings mode in the app** (pull request #22): create, join, agree on dates, pay, leave and release after the unlock date, in English, Urdu and Tagalog. It is tested on a local devnet with on-time, late and missing payments and exact balances.
  - **Round keeper** (pull request #23): a round nobody finished is settled and its collected pot is paid to the fixed recipient without anyone pressing a button (`scripts/keeper.sh`, its own testnet account, no user or server key).
  - **Page script policy with a per-request nonce** (pull request #25; subsequently switched to enforced by default unless `CSP_SCRIPT_POLICY=report` is set as a rollback). A production build with the policy enforced loaded every page with no violation.
  - **Each signed sponsored transaction is counted exactly once** until it expires (R13-1 residual, pull request #25).
  - **Amounts in dollars** (pull request #26): "$25" instead of "25 USDC", with one note that USDC is a digital dollar and that the test version uses test dollars.
  - **Licensed ramp rail and partner client** (pull request #27): a provider-agnostic on/off-ramp hand-off, off by default, with a testnet demo; and a typed client for white-label partners. Neither holds keys or funds. No live ramp partner is connected yet.
  - **Email sign-in re-checked** (pull request #27): the installed Cartridge Controller offers Google, SMS, password and passkey sign-in, but no email option. Email products that sign on our server stay out.
  - **V2 invite tickets (`CircleVaultV2`):** a separate `CircleVaultV2` class with organizer-signed, expiring and revocable invite tickets and a rejected list (8 new contract tests, reviewed and merged in pull request #28; organizer ticket-management UI and browser test merged in pull request #66; behind `NEXT_PUBLIC_INVITE_TICKETS=1` and not deployed on Sepolia yet pending a real passkey test).

- **Added on 2026-12-20** (merged into `main`; on `main` `3d0eb85`: `scripts/verify.sh` 114 snforge tests and 1495 app unit tests in 110 files, all passing, and `scripts/verify.sh browser` 10 public and 5 private-mode browser tests, all passing; `contracts/` unchanged; local devnet and mocked wallets only, no real wallet and no Sepolia transaction):
  - **STRK20 private mode, end to end in the browser:** a private member joins, receives the first pot into the private balance and pays the next round; late payment, a refused arrears payment, a keeper-settled pot, arrears paid to the private member and exit in Forming and after start are covered too. Wallet API 0.10.4 errors from Ready and Xverse get their own messages, private balance reads ask for a 10-minute window, and the viewing-key backup guidance stays on screen (pull requests #53, #54 and #57).
  - **RFP evidence in the browser:** the date-locked savings mode end to end, late payment, arrears, the exit rules, each member's payout month in their own time zone, and a check that the deployed classes expose no admin, upgrade or sweep call. A table maps every RFP requirement to its code and test (`docs/RFP_EVIDENCE.md`, pull request #56).
  - **Reliability:** a lost receipt no longer lets a second Create deploy a second vault, a late payment whose receipt was lost is read back from the chain, and a typo in the blocked-country list keeps IN, GH and ZA blocked (pull request #55).
  - **Mobile:** fixes for phone dead ends in the invite, join and passkey sign-in flows (pull request #51).
  - Still manual: a real Ready or Xverse wallet on Sepolia, the passkey and gas-sponsorship test on a phone, and the country gate on the hosted site.

## 5. Architecture

```
Member phone (PWA: Next.js + Tailwind + i18n)
   │  passkey sign-in (Starkzap SDK + Cartridge Controller), no seed phrase
   │  user-signed calls ──► paymaster (AVNU or Cartridge, gasless; key server-only)
   ▼
Edge: country gate (BLOCKED_COUNTRIES, default IN,GH,ZA)
Off-chain metadata API: circle name, home time zone, invite-code hash, display names
   (no money, no keys; writes are SNIP-12 signed by the account)
   ▼
Starknet (devnet → Sepolia; never mainnet in this plan)
   CircleFactory (no owner, no upgrade, token fixed at deploy)
      └─ deploys CircleVault per circle ◄──► USDC (mock USDC on testnets)
```

- Times are stored on-chain as UTC seconds; the app computes deadlines in the circle's home time zone and shows them in each viewer's local time.
- The app can include `release_payout` in the last contributor’s bundle. If release fails, a separate transaction can retry it. Partial rounds need a permissionless settlement call after the grace period.
- Full interface: `docs/CONTRACT_INTERFACE.md`. Diagram: `docs/PLAN.md` section 2.

## 6. Security model

- **No admin key.** Nobody, including us, can pause, upgrade, redirect or sweep a vault. The other side of this is that contract bugs cannot be patched after deployment. So the contracts are kept small, tested heavily, and every contract change is reviewed by a different account than its author.
- **Reviews so far:** F0, F1, F2 and the Phase 3 contract security review (`docs/reviews/F3-contract-security-review.md`: 0 high, 0 medium; 3 low fixed; 2 informational items open: client-side checks and verifying real USDC behaviour on the target network). Cross-check of the Phase 3 fixes (`docs/reviews/F3-fix-crosscheck.md`): MERGE OK, no important findings; XC-01 fixed, XC-02 test added and reviewed (`docs/reviews/F3-xc02-review.md`: MERGE OK), XC-03/04 doc nits fixed. Later app reviews: R2 (Sepolia deployment branch) and R4 (home-screen gating and metadata store), with findings fixed. R7: a read-only audit report supplied by the owner (`docs/reviews/R7-owner-audit.tr.md`; it states it is not a formal security audit), with fixes cross-reviewed by different AI agent accounts; status per finding in `docs/reviews/R7-owner-audit-response.md`. All of these are cross-reviews by different AI agent accounts; no external human audit yet.
- **Token safety:** reentrancy lock on every path, exact balance-delta checks, exact single-contribution approvals (never unlimited), atomic rollback on any token failure.
- **USDC issuer controls (C-04):** real USDC can pause and blocklist. A pause only delays. A blocklisted recipient's pot stays in the vault with no redirect, by design; other rounds keep going. A blocklisted vault freezes everything in it. The app discloses this before a member joins.
- **"What if the recipient runs?"** In the MVP this is handled by **social trust**: circles are invite-only groups of people who already know each other, and the app shows the group who has paid and who is late. For later versions we will evaluate options that are **neither debt nor interest** (each needs legal review; from `docs/reviews/F0-contracts-review.md`): a refundable commitment deposit held in the vault, a payout holdback (self-escrow), group-decided order by trust, vouching without liability, a non-transferable completion record shown only with consent, smaller/shorter circles by default, and arrears visible inside the group. Rejected: credit lines, loans, insurance, interest, collateral with yield, public credit scores.

## 7. Three-month plan

Mainnet is out of scope for this grant period. Mainnet needs an external audit and legal counsel answers first, and real money is not used.

### Milestone 1 (month 1): Public testnet deployment and hardened MVP

Deliverables:
- An external audit request prepared from the existing review reports (`[OWNER: decide whether and with whom]`); the two open informational items (F3C-04/05) closed or documented on Sepolia.
- Factory and mock USDC deployed on Starknet Sepolia; one full demo circle run on Sepolia (create → join → confirm order → start → contribute → payout → complete). *Already done (2026-11-30): see section 4.*
- CI running all checks on every push.

Acceptance criteria (reviewer can verify):
- Public repository link `[OWNER: make the repo public or grant reviewer access]` with `scripts/verify.sh` passing in CI.
- Sepolia contract addresses and transaction hashes for each lifecycle step, listed in `docs/STATUS.md` (key steps) and `docs/archive/STATUS-history.md` (the first 35 of 36; the round-2 transaction is in `docs/STATUS.md`) and viewable on a Sepolia block explorer.
- Updated security review report in `docs/reviews/` with each finding's status.
- Playwright browser test (already passing locally) running in CI, with its report.

Measured by: explorer links resolve to the listed contracts and transactions; CI status green; review report lists zero open high/medium findings.

### Milestone 2 (month 2): Real-device readiness

Deliverables:
- Passkey sign-in and gasless transactions tested on real phones on Sepolia (iOS and Android browsers).
- Hosted preview of the PWA on Sepolia with a persistent metadata store; installable PWA, offline shell, time-zone and accessibility checks.
- A non-custodial email sign-in option, only if one is confirmed operator-proof; otherwise a written decision explaining why it stays disabled.
- Written answers from counsel for `[OWNER: set target]` first-corridor question set(s) from `docs/LEGAL_QUESTIONS.md`, or a documented status if not yet received.

Acceptance criteria:
- Public preview URL; short screen recording of a passkey sign-in and gasless contribution on a phone, with the Sepolia transaction hash.
- Accessibility and time-zone test results committed to the repo.
- Decision record in `docs/DECISIONS.md` for the email sign-in question.

Measured by: preview URL reachable; recorded transactions visible on the explorer; test reports in the repo.

### Milestone 3 (month 3): Testnet pilot with real groups and published docs

Deliverables:
- Testnet pilot with existing savings groups on Sepolia using mock USDC only (no real money): `[OWNER: set target]` circles with `[OWNER: set target]` members in total.
- Demo video (2–3 minutes) of the full flow.
- Published docs: user guide, organizer guide, and an integration guide so existing circle companies can use the contracts as a rail.
- Date-locked savings mode included in the testnet pilot (already reviewed in R10, built in the app, and deployed on Sepolia phase 1; complete the Sepolia unlock/release step).
- Pilot feedback report and a design note for the next version (recipient-protection options, fuller STRK20 privacy).

Acceptance criteria:
- Pilot circles are verifiable on-chain: `CircleCreated` events from the published Sepolia factory, `PayoutReleased` events for completed rounds. The repo lists the vault addresses that pilot organizers agreed to share.
- Demo video link; docs published in the repo (and on a site `[OWNER: optional]`).
- Feedback report with the questions asked and the raw answer counts (no invented figures).

Measured by: event counts read from the Sepolia factory and vaults; links to video and docs.

## 8. Budget

Total requested: `[OWNER: amount, max $25,000 in STRK]`.

| Category | Amount |
|---|---|
| Engineering (contracts hardening, app, E2E tests, Sepolia deployment) | `[OWNER: amount]` |
| Security (external review/audit scoping for later mainnet) | `[OWNER: amount]` |
| Legal counsel questions for first corridors (`docs/LEGAL_QUESTIONS.md`) | `[OWNER: amount]` |
| Infrastructure (hosting, persistent metadata store, test devices) | `[OWNER: amount]` |
| Pilot support, design and translation | `[OWNER: amount]` |

Gas sponsorship on testnet costs only test STRK. No part of the budget is pooled money or touches user funds.

## 9. Risks and mitigations

| Risk | Mitigation |
|---|---|
| **Legal classification** (money transmission, consumer credit, organizer licensing, forfeiture on exit, keeper, cross-border circles, arrears netting) | Product built around the RFP's red lines; open questions written for counsel per corridor in `docs/LEGAL_QUESTIONS.md`; no mainnet or real money until answered. |
| **Email-login key custody**: some email-login providers can hold or recover user keys, which may create account-level custody | Passkey (key on the device) is the primary signer; server-managed wallets are forbidden; email sign-in stays disabled until a provider is confirmed operator-proof (`docs/DECISIONS.md`, signer lines). |
| **USDC issuer controls (C-04)**: pause and blocklist can delay or freeze pots | Pull-style payout so one blocked recipient does not stop the circle; behaviour tested (`contracts/tests/tokens.cairo`); disclosure before joining; legal question 11 in `docs/LEGAL_QUESTIONS.md`. |
| **Metadata persistence**: circle names, time zones and invite-code hashes live off-chain; the local JSON file store is single-process and not durable on serverless hosting (F2R-12) | A free Upstash Redis REST persistent store is already implemented and tested (`app/src/lib/metadata/redisStore.ts`) and activates on hosted deploys once `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` are set. Money and rules never depend on metadata; the contract state is the source of truth. |
| **Irreversible contract bugs** (no admin key) | Small contracts, heavy testing, cross-reviews by different AI agent accounts (no external human audit yet), no mainnet before an external human audit. |
| **Recipient stops paying after payout** (T-3) | Social trust in the MVP, as the RFP allows; visible arrears; C-01 netting only catches members whose turn has not come yet. Later options must be neither debt- nor interest-like, for example a refundable security deposit that every member gets back in the final round, subject to counsel (section 6). |
| **Exit forfeits what was paid** (T-1): a member who leaves after the start loses their slot and gets no refund of contributions already paid | The app shows the amount at stake before the member confirms the exit. Question for counsel per corridor (`docs/LEGAL_QUESTIONS.md` section 5). Later alternatives for review: exit by moving to the last slot, or an organizer-approved substitute member; both need a reviewed contract change. |
| **Funds stuck forever** (T-4): if the USDC issuer blocklists a recipient or the vault, the money stays in the vault (no rescue path, by design); if a member loses their device and passkey, payouts go to an account they cannot reach, and recovery depends on Cartridge | Disclose both before joining; document Cartridge's recovery steps for users; legal questions 11 and section 5 in `docs/LEGAL_QUESTIONS.md`. No admin rescue will be added (red line 1). |
| **No on-chain privacy** (T-6): membership, amounts, who paid, and every circle (factory `CircleCreated` events) are public on-chain; "no public listing" holds only in the app | Tell users plainly before they join; the app never lists or searches circles. The optional STRK20 private mode (beta) hides the link between a member's main wallet and the circle; amounts and vault activity stay public (section 12). |

## 10. Compliance

- Country blocking: India (IN), Ghana (GH) and South Africa (ZA) blocked by default; the list is configurable via `BLOCKED_COUNTRIES`. The RFP calls this "a start, not a complete map"; the list will be reviewed with counsel.
- No yield or interest; no points or credit convertible to money.
- No bidding or auction for early payout.
- No lottery or random draw; the group fixes the order before start.
- Flat software fee only, never a percentage of the pot; the MVP is free.
- Invite-only; no public listing, search or matching.
- Testnet only, with mock USDC. No mainnet, no real money.

## 11. Team

- `[OWNER: team member role, relevant experience, public profile link]`
- `[OWNER: Starknet community involvement, e.g. hackathon or builder program, if any]`
- `[OWNER: contact channel for the Foundation]`

## 12. Later (after the grant period)

- **Date-locked savings mode on mainnet**, after an external audit (the contract exists; see section 3).
- **Fuller STRK20 privacy**: hide amounts and membership from the public while the group still sees who has paid, with disclosure to licensed partners where the law requires it.
- Recipient-protection options from section 6, after legal review.
- More corridor languages (English, Urdu and Tagalog exist).

## 13. Before submitting (owner)

- [ ] Re-read the Seed Grant page and the form; map these sections to the actual form questions (not public, UNVERIFIED).
- [x] Section 4 updated with Phase 3 results (browser E2E, security review) and the Sepolia addresses (2026-11-29). F3 fix cross-check added.
- [x] Sepolia round 2 done (2026-11-30, `scripts/sepolia-e2e.sh --resume`): completed-circle result (2 rounds, vault balance 0) added to section 4.
- [ ] **Blockers from the R7 audit (H-3):** a live demo link (hosted Sepolia preview), a decision on public repo visibility (the repo is private today; do not change it without deciding; old commits carry author name and email metadata), and the demo video link.
- [x] Open-source license: `LICENSE` (MIT) is in the repository root.
- [ ] Fill every `[OWNER: ...]` placeholder: amounts, targets, team, contact.
- [x] Pick the brand name: **Crewturn** (2026-12-01; `.com`, `.app` and `.net` were unregistered that day, `docs/PLAN.md` section 9).
- [ ] Register `crewturn.com`, `crewturn.app` and `crewturn.net`, and run a trademark search (WIPO Global Brand Database, USPTO, EUIPO) before public use.
- [ ] Generate or record the demo video with `scripts/make-demo-video.sh` (using `docs/DEMO_SCRIPT.md`, or manually with `scripts/demo.sh`), and add the link.
- [ ] Be ready for KYC/KYB.
- [ ] Check that every number still matches `docs/STATUS.md` (audit list: `docs/archive/notes/f3-grant.md`).
- [x] Before describing the savings mode as finished: independent review of pull request #4 by a different account (done: R10, 2026-12-01) and app screens (pull request #22, 2026-12-02). Still open: the Sepolia release step (`scripts/sepolia-savings-e2e.sh --resume` after 2026-12-03 12:53 UTC).
- [ ] Native-speaker review of the Urdu and Tagalog texts before a public launch.
- [x] V2 invites contract reviewed and merged (pull request #28) and organizer ticket UI merged (pull request #66). Still open before enabling on Sepolia: real Cartridge passkey check and Sepolia deploy.
