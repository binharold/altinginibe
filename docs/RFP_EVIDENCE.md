# RFP evidence table

What the StarkWare RFP ["Savings circle vaults the organizer holds, not you"](https://strk20.starknet.io/rfp/savings-circle-vaults)
asks for, where Crewturn implements it, and which automated test proves it. Checked 2026-12-20 against `main`
plus the browser tests added in the pull request that introduced this file.

Test layers:

- **snforge**: contract tests in `contracts/tests/` (`scripts/verify.sh contracts`; also in CI).
- **unit**: app tests in `app/src/lib/__tests__/*.test.ts` (`scripts/verify.sh app`; also in CI).
- **devnet**: app service tests against a local starknet-devnet, `app/src/lib/__tests__/*.devnet.test.ts`,
  and `scripts/devnet-smoke*.sh` (`scripts/verify.sh e2e`, opt-in, not in CI).
- **browser**: Playwright Chromium on a fresh local devnet, `app/e2e/*.spec.ts` (`scripts/verify.sh browser`
  and `e2e`, opt-in, not in CI).
- **manual**: needs a real phone, a real wallet, a partner or a lawyer; not automated.

## What you build

| RFP requirement | Implemented in | Proof | Gap |
|---|---|---|---|
| A vault only the organizer controls, holding digital dollars | `contracts/src/circle_factory.cairo`, `contracts/src/circle_vault.cairo` (one vault per circle, organizer-only Forming calls) | snforge `scaffold.cairo` (`forming_writes_reject_unauthorized_callers_without_state_change`), `forming.cairo`; browser `circle.spec.ts` (organizer approves, members cannot) | none known |
| Never hold or move the money: no admin key, no backup access, no sweep (red line 1) | No owner, admin, upgrade, pause, rescue or sweep in any class; payouts go only to the fixed recipient | browser `deployedClasses.spec.ts` (the deployed factory and the CircleVault, SavingsVault and CircleVaultV2 classes expose exactly the documented state-changing calls, no entrypoint outside the ABI, no L1 handler); snforge `rounds.cairo` (`release_goes_to_the_fixed_recipient_and_cannot_repeat`), `savings_rounds.cairo`; browser `circle.spec.ts`, `savings.spec.ts` (vault balance 0 at the end) | no external human audit yet |
| Contribution schedule on-chain | `set_payout_order` / `set_schedule` with explicit deadlines (`docs/CONTRACT_INTERFACE.md`, "Schedule, payment and exit predicates") | snforge `schedule.cairo`, `rounds.cairo` (`contribution_window_boundaries_and_late_flag`); unit `schedule.test.ts`; browser `circle.spec.ts` (increasing deadlines read from the vault) | none known |
| Payout order the group agreed at the start; the platform never picks it (red line 3) | Organizer proposes, every approved member `confirm_order`s on-chain, `start` requires all confirmations; no randomness | snforge `forming.cairo`, `schedule.cairo`; devnet `circleFlow.devnet.test.ts`; browser `circle.spec.ts` (Start disabled until every member confirmed; on-chain order checked), `rotatingRules.spec.ts` (order proposed after a member left in Forming, confirmed by every remaining member and read back from the vault) | none known |
| Late-payment rules | `contribute` late flag inside the 24 h grace, `settle_round` after grace, `pay_arrears`, C-01 netting | snforge `rounds.cairo` (`late_payment_on_deadline_plus_one_is_accepted`, `non_payment_then_arrears_go_directly_to_the_recipient`, `c01_*`); devnet `circleFlow.devnet.test.ts`, `keeper.devnet.test.ts`; browser `rotatingRules.spec.ts` (missed round closed after grace with what was collected, arrears shown and paid to that round's recipient, a payment after the deadline marked "Paid late") | none known |
| Exit rules | `leave` (free in Forming; in Active only while the own payout slot is in the future, no refund) | snforge `exits.cairo`; unit `r8LeaveRules.test.ts`; devnet `circleFlow.devnet.test.ts` (leave and cancel while Forming); browser `rotatingRules.spec.ts` (leave in Forming costs $0; after the slot opened the app shows why leaving is closed and the contract refuses with `EXIT_LOCKED`) | browser test does not click an Active-phase leave (contract and unit tests cover the forfeit amounts) |
| Automatic payout when a cycle closes | The last contribution's multicall appends `release_payout`; a permissionless keeper settles rounds nobody finished (`scripts/keeper.sh`) | browser `circle.spec.ts` (release in the same transaction as the last payment, checked from events), `rotatingRules.spec.ts` (same for a late last payment); devnet `keeper.devnet.test.ts` | the keeper must be run by someone; time alone sends no transaction (documented) |
| A second mode that locks savings until a chosen date | `contracts/src/savings_vault.cairo`; app `app/src/components/savings/`, `app/src/lib/savings/` | snforge `savings_forming.cairo`, `savings_rounds.cairo`, `savings_tokens.cairo`; devnet `savingsFlow.devnet.test.ts`, `scripts/devnet-smoke-savings.sh`; browser `savings.spec.ts` (create, invite, join, approve, agree, start, pay, no release screen and `TOO_EARLY` from the contract before the date, then each member gets back exactly their own total and the vault ends at 0) | Sepolia release step: see `docs/STATUS.md` |
| Sign in with email or a passkey, never a seed phrase | Cartridge Controller passkey (`app/src/lib/wallets/starkzapWallet.ts`, `session.ts`) | unit `r7Session.test.ts`, `r8StartAndSession.test.ts`, `redteamSessionHardening.test.ts` | **manual**: real phone passkey test on Sepolia still open; **email sign-in is not available** (no non-custodial email option, `docs/DECISIONS.md`); browser tests use the local devnet test wallet |
| Never a gas fee | Passive paymaster proxy (`app/src/lib/paymasterHandler.ts`, `paymasterPolicy.ts`), Cartridge sponsorship | unit `paymaster*.test.ts`, `auditG3PaymasterBudget.test.ts` | **manual**: live sponsored transactions on a phone; `PAYMASTER_API_KEY` not set |
| Nothing that looks like crypto; "our circle, 10 members, $100 a month, my payout comes in March" | Amounts in dollars (`app/src/lib/dates.ts` `formatMoney`), home summary line (`app/src/components/HomeDashboard.tsx`) | unit `moneyDisplay.test.ts`, `dates.test.ts`; browser `circle.spec.ts` (summary and "$2" amounts), `rotatingRules.spec.ts` (each member's line names the month of their own payout slot in their own time zone: Asia/Karachi, Europe/London, America/Los_Angeles) | addresses are still visible in some organizer screens (approval identity checks) |
| Licensed money companies at both ends (bank ↔ digital dollar, identity checks) | Provider-agnostic ramp hand-off, off by default (`app/src/lib/ramps/`, `docs/RAMPS.md`) | unit `ramps.test.ts`; browser `ramps.spec.ts` (testnet demo adds test dollars to the member's own wallet; cash out explains the partner) | **no live licensed partner connected**; identity checks are the partner's job |
| First corridors UK ↔ Pakistan, Gulf ↔ Philippines | English, Urdu (RTL) and Tagalog UI | unit `i18n.test.ts`, `i18nLocales.test.ts` | **manual**: native-speaker review; ramp partners for these corridors |
| White-label rail for existing circle companies | `app/src/lib/brand.ts`, `app/src/lib/partner/`, `docs/WHITE_LABEL.md` | unit `brand.test.ts`, `partner.test.ts` | no partner integration yet |
| Optional privacy (balances and membership hidden from the public) | STRK20 private mode, beta, off by default (`docs/STRK20_PRIVATE_MODE.md`) | unit `strk20*.test.ts`; browser private suite `app/e2e/private/` | **manual**: real Ready/Xverse wallet test; regulated selective disclosure not built |

## The rules that keep it legal

| Red line | Implemented in | Proof | Gap |
|---|---|---|---|
| Flat software fee, never a % of the pot (2) | No fee logic anywhere; MVP free | snforge `rounds.cairo` (`rounding_*`, totals conserved); browser `circle.spec.ts` (recipient gains exactly contribution × payers), `savings.spec.ts` (each member gets back exactly what they saved) | none known |
| Group sets the payout order (3) | see "Payout order" above | see above | none known |
| Invite-only: no public list, search or matching (4) | Invite link with the code in the URL fragment; metadata API has no list or search route and needs the code to read | unit `metadataApi.test.ts`, `share.test.ts`; browser `circle.spec.ts` (invite link carries the code only in the fragment) | factory events are public on-chain (documented in `docs/GRANT_DRAFT.md` section 3) |
| No bidding circles (5) | No auction or discount call exists | browser `deployedClasses.spec.ts` (the state-changing calls are exactly the documented lifecycle calls) | none known |
| No yield, no sellable credits or play money (6) | No DeFi, lending, staking or points code; money sits idle in the vault | browser `deployedClasses.spec.ts` (no call that could move pooled money elsewhere) | absence of yield code in the app is checked by review only |
| Block IN, GH, ZA by default, configurable (7) | `app/src/proxy.ts`, `app/src/lib/countryGate.ts`, `app/src/lib/countryBlock.ts`, Netlify edge function `app/netlify/edge-functions/country-gate.ts` | unit `countryBlock.test.ts`, `netlifyHosting.test.ts` (page redirect to `/blocked`, HTTP 451 on `/api`, fail closed without geo in production, `BLOCKED_COUNTRIES`) | not in the browser suite: off Netlify the app trusts no country header by design, so a local browser cannot present a country; **manual**: check on the Netlify preview from a blocked country (VPN) |

## Correct time zones

Deadlines are computed in the circle's home time zone and shown in each viewer's local zone (`app/src/lib/schedule.ts`,
`app/src/lib/dates.ts`). Proof: unit `schedule.test.ts`, `dates.test.ts`; browser `rotatingRules.spec.ts` and
`savings.spec.ts` run members in different time zones.
