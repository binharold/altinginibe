# RFP evidence table

What the StarkWare RFP ["Savings circle vaults the organizer holds, not you"](https://strk20.starknet.io/rfp/savings-circle-vaults)
asks for, where Crewturn implements it, and which automated test proves it. Checked 2026-12-20 against `main`
plus the browser tests added in the pull request that introduced this file.

**Re-verified 2026-12-20, item by item** (branch `fix/strk20-rfp-verification`): the RFP page was fetched again
(text unchanged), every test named below was opened to confirm it asserts what the row says, and every layer
was run (results in [Re-verification run](#re-verification-run-2026-12-20)). Rows whose wording claimed more
than the test checks were corrected; two review-only red lines got a static unit test
(`rfpRedLineGuards.test.ts`).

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
| A vault only the organizer controls, holding digital dollars | `contracts/src/circle_factory.cairo`, `contracts/src/circle_vault.cairo` (one vault per circle, organizer-only Forming calls) | snforge `scaffold.cairo` (`forming_writes_reject_unauthorized_callers_without_state_change`: a member or outsider cannot approve, order or start), `forming.cairo`; browser `circle.spec.ts` (the organizer approves each join request from the dashboard) | deliberate difference: after the start nobody, the organizer included, can move the money outside the rules (`docs/GRANT_DRAFT.md` section 3.1); a question for counsel and StarkWare |
| Never hold or move the money: no admin key, no backup access, no sweep (red line 1) | No owner, admin, upgrade, pause, rescue or sweep in any class; payouts go only to the fixed recipient | browser `deployedClasses.spec.ts` (the deployed factory and the CircleVault, SavingsVault and CircleVaultV2 classes expose exactly the documented state-changing calls, no entrypoint outside the ABI, no L1 handler); snforge `rounds.cairo` (`release_goes_to_the_fixed_recipient_and_cannot_repeat`), `savings_rounds.cairo`; browser `circle.spec.ts`, `savings.spec.ts` (vault balance 0 at the end) | no external human audit yet |
| Contribution schedule on-chain | `set_payout_order` / `set_schedule` with explicit deadlines (`docs/CONTRACT_INTERFACE.md`, "Schedule, payment and exit predicates") | snforge `schedule.cairo`, `rounds.cairo` (`contribution_window_boundaries_and_late_flag`); unit `schedule.test.ts`; browser `circle.spec.ts` (increasing deadlines read from the vault) | none known |
| Payout order the group agreed at the start; the platform never picks it (red line 3) | Organizer proposes, every approved member `confirm_order`s on-chain, `start` requires all confirmations; no randomness | snforge `forming.cairo`, `schedule.cairo`; devnet `circleFlow.devnet.test.ts`; unit `formingPanel.test.ts` (the draft order starts from the member list or the stored proposal and moves only by the organizer's up/down taps), `rfpRedLineGuards.test.ts` (randomness only in an allow-list of secrets and retry jitter, no shuffle anywhere); browser `circle.spec.ts` (Start disabled before the confirmations, each member's `confirm_order` read back with `is_confirmed`, on-chain order equals the proposal), `rotatingRules.spec.ts` (order proposed after a member left in Forming, confirmed by every remaining member and read back from the vault) | none known |
| Late-payment rules | `contribute` late flag inside the 24 h grace, `settle_round` after grace, `pay_arrears`, C-01 netting | snforge `rounds.cairo` (`late_payment_on_deadline_plus_one_is_accepted`, `non_payment_then_arrears_go_directly_to_the_recipient`, `c01_*`); devnet `circleFlow.devnet.test.ts`, `keeper.devnet.test.ts`; browser `rotatingRules.spec.ts` (missed round closed after grace with what was collected, arrears shown and paid to that round's recipient, a payment after the deadline marked "Paid late") | none known |
| Exit rules | `leave` (free in Forming; in Active only while the own payout slot is in the future, no refund) | snforge `exits.cairo`; unit `r8LeaveRules.test.ts`; devnet `circleFlow.devnet.test.ts` (leave and cancel while Forming); browser `rotatingRules.spec.ts` (leave in Forming costs $0; after the slot opened the app shows why leaving is closed and the contract refuses with `EXIT_LOCKED`) | the public browser suite checks the Active-phase refusal (`EXIT_LOCKED`) but does not click an Active-phase leave; the private browser suite does (`app/e2e/private/offPath.private.ts`: leave after start, forfeited slot, unpaid round still payable); contract and unit tests cover the forfeit amounts |
| Automatic payout when a cycle closes | The last contribution's multicall appends `release_payout`; a permissionless keeper settles rounds nobody finished (`scripts/keeper.sh`); a member's next payment also settles and pays out rounds past their grace, and any member can close one with a single tap (`app/src/lib/contract/roundClosing.ts`) | browser `circle.spec.ts` (release in the same transaction as the last payment, checked from events), `rotatingRules.spec.ts` (a late last payment pays the recipient with no separate release step; checked by balances and `round_info`, not by events); devnet `keeper.devnet.test.ts`; unit `overdueRounds.test.ts`; devnet `overdueRounds.devnet.test.ts` | if no member acts and no keeper runs, an overdue round stays open: time alone sends no transaction (documented) |
| A second mode that locks savings until a chosen date | `contracts/src/savings_vault.cairo`; app `app/src/components/savings/`, `app/src/lib/savings/` | snforge `savings_forming.cairo`, `savings_rounds.cairo`, `savings_tokens.cairo`; devnet `savingsFlow.devnet.test.ts`, `scripts/devnet-smoke-savings.sh`; browser `savings.spec.ts` (create, invite, join, approve, agree, start, pay, no release screen and `TOO_EARLY` from the contract before the date, then each member gets back exactly their own total and the vault ends at 0) | none known (released on Sepolia 2026-12-22, `docs/STATUS.md`) |
| Sign in with email or a passkey, never a seed phrase | Cartridge Controller passkey (`app/src/lib/wallets/starkzapWallet.ts`, `session.ts`) | unit `r7Session.test.ts` (Cartridge Controller connection and session policies), `redteamSessionHardening.test.ts` (sign-in races), `securityBoundaries.test.ts` Test 8 (no private-key signer or seed phrase in app code outside the devnet test wallet) | **manual**: real phone passkey test on Sepolia still open; **email sign-in is not available** (no non-custodial email option, `docs/DECISIONS.md`); browser tests use the local devnet test wallet |
| Starknet account features: session keys | Cartridge Controller session policies limited to the circle calls (`app/src/lib/wallets/starkzapWallet.ts` `buildSessionPolicies`) | unit `r7Session.test.ts` ("buildSessionPolicies contains ONLY factory.create_circle, Sepolia MockUSDC mint, and 12 vault writes"; session refresh for a new vault) | **manual**: real Cartridge session on a phone (same open item as passkey sign-in) |
| Never a gas fee | Passive paymaster proxy (`app/src/lib/paymasterHandler.ts`, `paymasterPolicy.ts`), Cartridge sponsorship | unit `paymaster.test.ts`, `paymasterSnip29.test.ts`, `paymasterRateLimit.test.ts`, `paymasterAccountQuota.test.ts`, `paymasterXreview.test.ts`, `auditG3PaymasterBudget.test.ts`, `paymentFeeHint.test.ts` | **manual**: live sponsored transactions on a phone; `PAYMASTER_API_KEY` not set |
| Nothing that looks like crypto; "our circle, 10 members, $100 a month, my payout comes in March" | Amounts in dollars (`app/src/lib/dates.ts` `formatMoney`), home summary line (`app/src/components/HomeDashboard.tsx`) | unit `moneyDisplay.test.ts`, `dates.test.ts`; browser `circle.spec.ts` (summary and "$2" amounts), `rotatingRules.spec.ts` (each member's line names the month of their own payout slot in their own time zone: Asia/Karachi, Europe/London, America/Los_Angeles) | addresses are behind "Details"; the approval screens show a check code; private mode names the privacy wallet on purpose |
| Licensed money companies at both ends (bank ↔ digital dollar, identity checks) | Provider-agnostic ramp hand-off, off by default (`app/src/lib/ramps/`, `docs/RAMPS.md`); Ramp Network adapter (buy only, mainnet only) | unit `ramps.test.ts`; browser `ramps.spec.ts` (testnet demo adds test dollars to the member's own wallet; cash out explains the partner) | **no live licensed partner connected**; cash-out needs another partner; identity checks are the partner's job; contact drafts in `docs/PARTNER_OUTREACH.md` |
| First corridors UK ↔ Pakistan, Gulf ↔ Philippines | English, Urdu (RTL) and Tagalog UI | unit `i18n.test.ts`, `i18nLocales.test.ts` | **manual**: native-speaker review; ramp partners for these corridors |
| White-label rail for existing circle companies | `app/src/lib/brand.ts`, `app/src/lib/partner/`, `docs/WHITE_LABEL.md` | unit `brand.test.ts`, `partner.test.ts` | no partner integration yet |
| Optional privacy (balances and membership hidden from the public) | STRK20 private mode, beta, off by default (`docs/STRK20_PRIVATE_MODE.md`) | unit `strk20Config.test.ts` (off by default, Sepolia only, every infrastructure pin literal), `strk20ShadowIdentity.test.ts` (nonce, live-pinned address formula), `strk20Session.test.ts` (only the full commitment is requested, one identity per circle), `strk20Actions.test.ts` (least-privilege call guard), `strk20WalletCompat.test.ts` (Wallet API error codes, short balance-read window), `strk20PrivateClaim.test.ts`; browser `journey.private.ts`, `offPath.private.ts`, `walletCompat.private.ts`, `mobileInvite.private.ts` (local test wallet: main wallet in no vault event, shadow call or server record; no fallback to the normal wallet); unit `memberRecord.test.ts` (member-made record, partner check) | **manual**: real Ready/Xverse wallet test (`docs/STRK20_PRIVATE_MODE.md` section 7); amounts stay public; disclosure is the member's own record, not a regulator key (the STRK20 pool's auditor key is StarkWare's/FPI's, not ours) |

## The rules that keep it legal

| Red line | Implemented in | Proof | Gap |
|---|---|---|---|
| Flat software fee, never a % of the pot (2) | No fee logic anywhere; MVP free | snforge `rounds.cairo` (`rounding_*`, totals conserved); unit `callBuilder.test.ts` (a payment is exactly `[approve(vault, contribution), contribute]`, plus `release_payout` for the last payer: no extra transfer), `securityBoundaries.test.ts` Test 22 (no `%` in the UI text except "never a percentage of the pot"); browser `circle.spec.ts` (recipient gains exactly contribution × payers), `savings.spec.ts` (each member gets back exactly what they saved) | none known |
| Group sets the payout order (3) | see "Payout order" above | see above | none known |
| Invite-only: no public list, search or matching (4) | Invite link with the code in the URL fragment; metadata API has no list or search route and needs the code to read | unit `metadataApi.test.ts` (no listing or search route; every read needs the code), `mockService.test.ts` (invite token only in the `#t=` fragment), `securityBoundaries.test.ts` Test 17 (the join page shows no order, names or vault address before sign-in), `stats.test.ts` (public stats are aggregate counts only, no address); browser `circle.spec.ts` (invite link carries the code only in the fragment, no query string) | factory events are public on-chain (documented in `docs/GRANT_DRAFT.md` section 3); invite and join pages send `noindex` |
| No bidding circles (5) | No auction or discount call exists | browser `deployedClasses.spec.ts` (the state-changing calls are exactly the documented lifecycle calls); unit `callBuilder.test.ts` (the contribution is always the exact fixed amount), `securityBoundaries.test.ts` Test 22 (no bid or auction wording) | none known |
| No yield, no sellable credits or play money (6) | No DeFi, lending, staking or points code; money sits idle in the vault | browser `deployedClasses.spec.ts` (no call that could move pooled money elsewhere); unit `rfpRedLineGuards.test.ts` (no DeFi, lending, staking or swap package among the app's dependencies or imports, no stake/lend/borrow/swap call), `securityBoundaries.test.ts` Test 22 (no yield, interest, APY or APR wording) | the static test checks names, not intent: a new integration under another name still needs review |
| Block IN, GH, ZA by default, configurable (7) | `app/src/proxy.ts`, `app/src/lib/countryGate.ts`, `app/src/lib/countryBlock.ts`, Netlify edge function `app/netlify/edge-functions/country-gate.ts`, Cloudflare Worker entry `app/cloudflare/worker.ts` | unit `countryBlock.test.ts`, `netlifyHosting.test.ts` (page redirect to `/blocked`, HTTP 451 on `/api`, fail closed without geo in production, `BLOCKED_COUNTRIES`); unit `cloudflareHosting.test.ts` | **manual**: check on the deployed site from a blocked country (VPN) |

## Correct time zones

Deadlines are computed in the circle's home time zone and shown in each viewer's local zone (`app/src/lib/schedule.ts`,
`app/src/lib/dates.ts`). Proof: unit `schedule.test.ts`, `dates.test.ts`; browser `rotatingRules.spec.ts` and
`savings.spec.ts` run members in different time zones.

## Contract cases required by AGENTS.md

| Case | snforge test |
|---|---|
| Late payment | `rounds.cairo` `late_payment_on_deadline_plus_one_is_accepted`, `contribution_window_boundaries_and_late_flag` |
| Non-payment | `rounds.cairo` `non_payment_then_arrears_go_directly_to_the_recipient`; `savings_rounds.cairo` `non_payment_and_a_member_who_stops_paying` |
| Recipient stops paying after payout | `rounds.cairo` `recipient_stops_paying_after_payout` |
| Exit | `exits.cairo` (`exit_forfeits_future_slot_without_refund`, `exit_is_locked_for_current_and_past_slots` and five more) |
| Double payment | `rounds.cairo` `double_payment_and_ineligible_payers`; `savings_rounds.cairo` `double_payment_and_ineligible_payers_change_nothing` |
| Wrong amount | `rounds.cairo` `wrong_amount_is_impossible_and_shortfalls_revert_atomically` |
| Out-of-order withdrawal | `rounds.cairo` `settle_rules_empty_partial_and_out_of_order`, `release_goes_to_the_fixed_recipient_and_cannot_repeat` |
| Reentrancy | `tokens.cairo` `reentry_*` (4 tests); `savings_tokens.cairo` `reentry_*` (3 tests) |
| Rounding | `rounds.cairo` `rounding_one_base_unit`, `rounding_max_u128_contribution`; `gas.cairo` `rounding_max_u128_times_29_payers` |
| Final-round close | `rounds.cairo` `final_round_close_and_post_completion_calls` |

## Re-verification run (2026-12-20)

Run on branch `fix/strk20-rfp-verification` (base `main` at `ca341b2`) on a local machine; numbers are from that run.

| Layer | Command | Result |
|---|---|---|
| snforge | `scripts/verify.sh` (contracts) | `scarb fmt --check`, `scarb build` PASS; 114 passed, 0 failed |
| unit | `scripts/verify.sh` (app) | lint, typecheck, build PASS; 112 files, 1518 tests passed |
| browser (public) | `scripts/verify.sh browser` | 11 passed: `circle`, `deployedClasses`, `homeSignIn`, `mobileJoin` (2), `pagePolicy` (3), `ramps`, `rotatingRules`, `savings` |
| browser (private, STRK20 test front) | `scripts/verify.sh browser` | 5 passed: `journey`, `mobileInvite`, `offPath` (2), `walletCompat` |
| devnet | `scripts/verify.sh e2e` | **not run** in this re-verification (opt-in, not in CI); the devnet rows above rest on earlier runs |
| manual | — | not automated: real phone passkey, live paymaster, real Ready/Xverse wallet, partners, VPN country check |
