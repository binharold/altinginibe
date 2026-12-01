# R10 independent SavingsVault security review

**Reviewer** Codex, a different account from Claude (Anthropic), author of the contract in `e1136a7`. **Date** 2026-12-01. **Scope** Date-locked savings using MockUSDC on testnet.

| Reviewed object | Value |
| --- | --- |
| `git rev-parse HEAD` | `8d298b6820351b71a4fd8160761b814fcee3ce37`, also returned by `git ls-remote origin refs/heads/main` |
| `git hash-object contracts/src/savings_vault.cairo` | `cd6abb2811f4712c141889135b303f22cfa61a09` |

Compared the savings specification and the separate-class decision with the compiled ABI, contract bodies, shared types/errors, factory, fixtures, tests and deployment paths. Traced state transitions, token calls and error ordering against the source. Compared CircleVault and the F1/F3 findings. Verification used a fresh local build and the existing tests. The author's mutation results were excluded from the evidence.

## Commands and results

| Command | Independent result |
| --- | --- |
| `scripts/verify.sh contracts` | RESULT: OK. Format and build passed. Foundry passed 106/106, including all 30 savings tests. |
| `scripts/verify.sh` | RESULT: OK. Foundry 106/106, Vitest 971/971 across 71 files, lint, typecheck, production build and 22 offline script checks passed. |
| `scripts/verify.sh e2e` | RESULT: OK. Rotating smoke 12/12, savings smoke 11/11, local deployment and demo seed passed. App devnet integration passed 3 tests and skipped the optional HTTP metadata test (`APP_BASE_URL` unset). Chromium passed 1/1. |
| `scarb build` on PR #4's first parent (`e0c5a8b`), then `cmp` against the reviewed build | CircleFactory, CircleVault and MockUSDC Sierra contract-class JSON files were byte-identical. |

## Findings

| ID | Severity | File:line | Concrete failure scenario | Recommendation |
| --- | --- | --- | --- | --- |
| R10-1 | Low | `contracts/src/savings_vault.cairo:384`, `docs/CONTRACT_INTERFACE.md:289` | A client queries `is_eligible(1, member)` before a proposal. It gets `WRONG_ROUND` even though the savings spec lists only two other views that can revert. The existing `forming_defaults_and_bounded_round_views` test explicitly checks this result. | List all three range-checked views in the spec. Query eligibility only for rounds 1 through `round_count()`. |
| R10-2 | Info | `docs/CONTRACT_INTERFACE.md:313`, `contracts/src/savings_vault.cairo:540` | If an issuer pause spans unlock, a missed contribution can never be retried. The stated retry-after-unpause guidance applies to releases, but a contribution requires Active and returns `WRONG_PHASE` at unlock. Previously saved funds remain owed. | Qualify the contribution retry guidance with the unlock cutoff. Keep the confirmed unlock date. |
| R10-3 | Info | `contracts/src/savings_vault.cairo:329` | An unanswered request still reads as pending after start or cancellation. A client using this flag alone can show a request that can never be approved. Membership and funds are unaffected. This carries forward F1-03. | Show actionable requests only while Forming. |

## Contract checks

- **ABI and authority.** All 23 view and 11 mutation signatures match the savings trait in the spec. The compiled class exposes that interface and the Config constructor. The 12 application events match the specified keys, data order and widths. Checked phase, organizer, round and operation-specific errors in order against each calls-table row. R10-1 is the view discrepancy. The factory validates capacity (2–30), contribution and organizer, serializes the shared Config in constructor order and registers only after successful deployment. The constructor validates the token too and records its caller as factory. Foundry checked the registry and `CircleCreated` keys for two organizers.
- **Roster and consent.** Only the organizer admits a pending caller. Rejection, withdrawal and removal allow a fresh request in Forming. Removal requires membership, so the one-based reverse index and count are positive before subtraction. Moving the last entry updates its reverse index, clears the old tail and clears the departing member's consent. Every schedule replacement hashes the Serde-encoded deadlines and unlock date, increments the checked u32 version, and invalidates prior consent. Overflow would revert the entire replacement. Start scans the current roster for exact-version consent, including newly approved or re-approved members.
- **Time and liveness.** Schedule length is 1–60. Deadlines are at most u64::MAX − 86400. Strict increase precedes subtraction, with inclusive weekly [7d − 1h, 7d + 1h] and monthly [28d − 1h, 31d + 1h] spacing. Both unlock tail and first-deadline lead at start use inclusive [1d, maximum spacing]. At a deadline the old round is still on time and the next round opens. Later catch-up lasts through unlock − 1. The last round remains current until unlock. At unlock, phase reads Completed, current round reads zero and only releases remain available. Active exit takes effect at the next opening and returns `EXIT_LOCKED` once the last round opens. It never transfers tokens. Start and roster reads visit at most 30 members. Each schedule loop visits at most 60 rounds. Pending requests are never enumerated. Neither money path loops over peers or outstanding rounds.
- **Conservation and destination.** In Forming and Cancelled the accounted balance stays zero. Direct token transfers can leave untracked funds in any phase. Each successful payment adds one configured u128 widened to u256 to the caller, round and vault totals. One payment per member per round bounds the aggregate by 30 × 60 × (2¹²⁸ − 1), safely below u256 capacity. There is no rounding. Release subtracts the member's entire positive credit from its containing aggregate and clears that credit. The only outgoing transfer pays the credited address, including an exited member. A second release returns `NOTHING_OWED`. For MockUSDC, sum of member credits equals total_saved, and vault balance equals total_saved plus donations.
- **Callbacks and issuer controls.** All 11 mutations acquire the guard before checking or changing state. Accounting and the vault event precede the first external balance read. A failed transfer, false return (`TOKEN_FAILED`) or incorrect source or destination delta (`BAD_AMOUNT`) rolls back the call, including its event. A member contract has the same caller and destination restrictions as an account. A blocklisted recipient can delay only their own release. Blocking the vault freezes transfers for everyone. The factory pins the token address. Exact deltas assume honest balances and stable units between transactions. A token that fabricates balance reads or rebases between calls can invalidate backing. Views can also observe intermediate effects during callbacks. Testnet approval covers the reviewed MockUSDC.
- **Prior fixes and red lines.** The F3 factory fast-fail check remains. Savings has no settlement cascade, arrears netting or pot to settle twice. Its local positive-credit check protects against repeat release. The compiled entry points contain no owner, upgrade, pause, sweep, rescue, redirect, early withdrawal, fee, yield, bidding, lottery or points. Joining requires organizer approval. Country restrictions belong to the app. In `scripts/` and `app/` the only savings factory deployment found was the savings smoke, which starts its own loopback devnet and signs against that RPC. The standard deployment script selects CircleVault. No Sepolia or mainnet transaction was sent during review.

## Required scenario coverage

Names below are passing Foundry tests on the reviewed commit.

| Scenario | Test evidence |
| --- | --- |
| Late payment and exact deadline | `on_time_late_and_catch_up_payments` |
| Non-payment or a member stops paying | `non_payment_and_a_member_who_stops_paying`. The rotating-mode case of receiving a pot and then defaulting is inapplicable because all releases follow the final contribution window. |
| Exit, including an exited member's later release | `exit_rules_and_locked_savings`, `forming_leave_and_cancel` |
| Double payment | `double_payment_and_ineligible_payers_change_nothing` |
| Wrong amount | `wrong_deltas_raise_bad_amount_on_both_paths`, `insufficient_allowance_or_balance_reverts_without_state_change`. The caller supplies only a round. |
| Early or repeated withdrawal | `release_timing_and_destination`. There is one common unlock and no withdrawal order. |
| Release for another member | `release_timing_and_destination` checks the caller gets zero and the member receives their full credit. |
| Reentrancy | `reentry_from_transfer_from_during_contribute_is_blocked`, `reentry_from_transfer_during_release_is_blocked`, `reentry_from_balance_of_snapshot_is_blocked_on_both_paths` |
| Rounding and conservation | `one_base_unit_and_max_u128_contributions`, `direct_transfers_stay_untracked` |
| Final-round close and maximum schedule | `current_round_follows_the_schedule`, `release_timing_and_destination`, `thirty_members_and_sixty_rounds` |

**VERDICT: APPROVED for testnet (devnet/Sepolia) deployment**
