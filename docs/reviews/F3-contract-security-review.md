# Phase 3 Independent Contract Security Review — CircleVault & CircleFactory

- **Reviewer:** Independent account (Gemini agent; authored neither the Codex factory/scaffold nor the Claude vault lifecycle)
- **Commit reviewed:** `86f29aa` (`main` baseline)
- **Scope:** `contracts/src/circle_vault.cairo`, `contracts/src/circle_factory.cairo`, `contracts/src/interfaces.cairo`, `contracts/src/errors.cairo`, `contracts/src/lib.cairo`, `contracts/src/mocks/mock_usdc.cairo`, `contracts/src/mocks/test_token.cairo`, and `contracts/tests/**`
- **Single source of truth:** `docs/CONTRACT_INTERFACE.md` and the product red lines in `AGENTS.md`
- **Prior reviews consulted:** `docs/reviews/F0-contract-review-r3.md`, `docs/reviews/F1-vault-review.md`, `docs/reviews/F1-tests-review.md`

## Verdict

**PASS WITH MINOR HARDENING APPLIED** — **0 High, 0 Medium, 3 Low, 2 Info** (all 3 Low items fixed locally with zero ABI changes; 2 Info items documented as open client/deployment items).

No custody violations, token-accounting discrepancies, reentrancy gaps, access-control flaws, timestamp-boundary off-by-one bugs, or arithmetic overflow/underflow paths were found. Every function, view, event, and error matches `docs/CONTRACT_INTERFACE.md` verbatim. All 10 required security scenarios in `AGENTS.md` are covered by passing tests.

---

## Findings

| ID | Severity | Location | Concrete Scenario | Fix & State |
|---|---|---|---|---|
| **F3C-01** | **Low** | `contracts/src/circle_vault.cairo:702-716` | `settle_round` relied solely on the global `drain()` invariant that `current_round` is never settled or forfeited, without a local `assert(!self.settled.read(round) && !self.forfeited.read(round), WRONG_ROUND)` check (open item F1-04). Any future refactor that leaves `current_round` pointing at a settled/forfeited round would allow double-settlement or settling a forfeited slot. | **Fixed.** Added local `!self.settled.read(round) && !self.forfeited.read(round)` guard in `settle_round`. Zero ABI change. |
| **F3C-02** | **Low** | `contracts/src/circle_vault.cairo:298,314` | Inside `close_round`'s C-01 arrears-netting loop (`for j in 1..round`), line 314 re-read the 5-field `self.config.read().contribution` struct from storage on every netted debt (up to 225 redundant reads in the 15×15 cascade), even though `contribution` was already read on line 298 (open item F1-02). | **Fixed.** Cached `let contribution = self.config.read().contribution;` once before the loop and reused it for `c` and `ArrearsPaid.amount`. Reduced worst-case 15×15 cascade Sierra gas from 166,658,920 to 137,425,530 (-17.5%) and 29-debt netting from 20,974,430 to 17,205,980 (-18.0%). Zero ABI change. |
| **F3C-03** | **Low** | `contracts/src/circle_factory.cairo:48-69`; `contracts/tests/scaffold.cairo`, `contracts/tests/tokens.cairo`, `contracts/tests/schedule.cairo` | `CircleFactory::create_circle` delegated config validation (`organizer != 0`, `2 <= member_capacity <= MAX_MEMBERS`, `contribution > 0`) solely to `CircleVault::constructor` inside `deploy_syscall`, wasting deployment syscall overhead on invalid inputs and preventing `SafeDispatcher` testing of invalid `create_circle` calls in `snforge`. Additionally, two `schedule.cairo` helpers emitted `warn[E2065]` for missing `#[feature("safe_dispatcher")]`, and `tokens.cairo` did not explicitly test C-01 netting when a later recipient is blocklisted on the ERC-20. | **Fixed.** Added fast-fail `INVALID_CONFIG` validation in `CircleFactory::create_circle` (preserving `CircleVault::constructor` checks for direct deployments, zero ABI change), added `scaffold::factory_create_circle_rejects_invalid_config_without_side_effects` and `tokens::blocked_later_recipient_still_nets_earlier_debts`, and added `#[feature("safe_dispatcher")]` to `schedule.cairo` helpers (zero compiler warnings). |
| **F3C-04** | **Info** | `contracts/src/circle_vault.cairo:449-451`; `docs/CONTRACT_INTERFACE.md` | Open client/product items carried forward (no contract change required): (1) `is_pending(member)` remains `true` after `start()`/`cancel()` for unhandled `Forming` requests (F1-03; grants no on-chain rights, UI must gate on `phase() == Phase::Forming`); (2) `request_join` is permissionless on-chain and invite-only is enforced via organizer approval + off-chain invite filter (C-05, C-09); (3) client must warn organizers before the `start()` first-deadline window expires (C-10); (4) UI must disclose shrinking expected pots after Active exits (C-12); (5) `CircleCreated` events are public on-chain, so no circle metadata may be stored on-chain (C-13). | **Documented (Open — client/process).** No contract or ABI change. |
| **F3C-05** | **Info** | `docs/CONTRACT_INTERFACE.md:157-164,209` | Real Starknet USDC contract class hash, snake_case `IERC20` selectors (`balance_of`, `transfer`, `transfer_from`), pause/blocklist revert behavior, and target-network per-transaction event count limits (242 events in the F1-01 15×15 cascade) are not verifiable against mock tokens alone. | **Documented (`TO VERIFY`).** Must be verified on target network before any real-USDC deployment. |

---

## Checklist Verification (Checked and Found Sound)

1. **Custody red line:** Neither `CircleFactory` nor `CircleVault` exposes an owner, admin, backup signer, `replace_class_syscall`, pause, sweep, rescue, or payout redirect. `organizer` has `Forming`-only powers (no funds held) and zero privileges once `Active`. Only `ReentrancyGuardComponent::InternalImpl` is embedded (no external component entrypoints). Funds leave only via `release_payout` to the frozen `recipients(round)` or `pay_arrears` directly from member to `recipients(round)`.
2. **Token accounting invariant:** `vault_balance == Σ_{r=1..size} (settled(r) ? payout_owed(r) : total(r))` (plus any untracked direct transfers) holds across every transition:
   - `contribute`: increases `total(round)` and vault balance by `c`; if `drain()` closes `round`, `total(round)` is partitioned identically across `payout_owed(j)` (for netted `j < round`) and `payout_owed(round)`.
   - `leave` (Active): requires `slot > k` (`opens_at(slot) > now`), so `total(slot) == 0` when `forfeited(slot)` is set and later skipped with `payout_owed = 0`.
   - `close_round` (C-01 netting): strictly zero-sum transfer from `total(round)` to `payout_owed(j)` (always settled and non-forfeited) and `payout_owed(round)`, with `owed < c` break preventing underflow and zero token calls.
   - `release_payout`: zeroes `payout_owed(round)` and transfers the exact same `amount` from vault to `recipients(round)`. Re-releasing after C-01 netting grows an earlier round's `payout_owed` works in both `Active` and `Completed`.
   - `pay_arrears`: direct `transfer_from(member, recipient, c)`; vault balance, `total`, `payers`, and `payout_owed` are unchanged.
   - `cancel`: terminal in `Forming` where no contributions exist.
3. **Reentrancy, CEI, and balance-delta checks:** All 13 lifecycle writes wrap execution in `self.guard.start()` / `self.guard.end()`, held across `balance_of` snapshots and `transfer`/`transfer_from`. All state mutations and vault events precede `move_tokens`. `move_tokens` checks `ok` (`TOKEN_FAILED`) and exact deltas on both `from` and `to` with underflow guards (`BAD_AMOUNT`). Source and destination are always distinct (the vault cannot call `request_join`, and `is_eligible` excludes `recipients(round)`).
4. **Access control & check order:** Every write matches `docs/CONTRACT_INTERFACE.md` access rules and check ordering (`guard -> phase -> organizer -> round range -> preconditions`).
5. **Phase machine:** Only valid transitions exist (`constructor -> Forming`, `cancel -> Cancelled` terminal, `start -> Active`, `drain -> Completed` terminal for contributions/exits while allowing `release_payout` and `pay_arrears`). `Completed` is emitted once.
6. **Timestamp boundaries:** Exact match with spec:
   - `validate_schedule`: `d <= u64::MAX - 86400`, strictly increasing, inclusive `[7d - 1h, 7d + 1h]` (weekly) and `[28d - 1h, 31d + 1h]` (monthly).
   - `start`: `first >= now && first - now in [86400, max_gap]` (C-10).
   - `contribute`: `opens_at(r) <= now < closes_at(r)`, `late = now > deadline(r)`. At `now == deadline(r)`, both `r` and `r + 1` accept contributions.
   - `settle_round`: `now >= opens_at(r)`; partial head requires `now >= closes_at(r)`.
   - `leave` (Active): `k` is the exact greatest round with `opens_at(k) <= now`; `slot > k && !settled(slot)` prevents forfeiting an open or settled round.
7. **Overflow, underflow, rounding, zero values:** All `u16`/`u32`/`u64`/`u128`/`u256` arithmetic is bounded (`MAX_MEMBERS = 30`, `MAX_DEADLINE = u64::MAX - 86400`, `29 * u128::MAX << u256::MAX`). `order_version` increments without wraparound. In `leave()`, slot 1 can never exit (`k >= 1`), so non-forfeited rounds always retain `required_payers >= 1` and decrementing `required_payers` cannot underflow. No division or rounding occurs.
8. **Payout order:** `set_payout_order` enforces a bijection over the approved roster (`n >= 2`), stores `order_hash = poseidon_hash_span` over the concatenated Serde encodings of order and deadlines (length prefix, addresses, length prefix, timestamps; see `docs/CONTRACT_INTERFACE.md` line 149), exposes `proposed_schedule()` and `order_hash()`, and bumps `order_version`. Every roster change clears the order and bumps `order_version`. `confirm_order(order_version)` binds consent to that exact version; `start()` verifies every member confirmed. No randomness.
9. **Factory provenance:** Immutable `vault_class` and `token` (both non-zero), monotonic `u64` `next_salt` with `deploy_from_zero = false` (no salt collisions), `is_circle` set only on successful factory deployment (direct deployments excluded).
10. **DoS / gas:** `MAX_MEMBERS = 30` bounds all loops. Worst-case 15×15 cascade (`gas_30_cascade_15x15_nettings`) now measures **137,425,530 Sierra gas** (27.5% of 500M budget, 13.7% of 1B `execute_max_sierra_gas`). Pending `request_join` spam does not touch any roster array, `order_version`, or confirmations.
11. **Events:** All 17 events (`CircleCreated` + 16 vault events) match `docs/CONTRACT_INTERFACE.md` keys and data fields, including `RequestWithdrawn` (C-07 part 1).
12. **Issuer controls (C-04):** Pause delays without corrupting state; settlement makes zero token calls; blocklisted recipients retain locked `payout_owed` with no redirect while other rounds progress and C-01 netting still credits unblocked earlier recipients; blocklisted vault freezes funds with no rescue path (red line 1).
13. **Open items:** F1-02 (`F3C-02`) and F1-04 (`F3C-01`) fixed; F1-03, C-05, C-09, C-10, C-12, C-13 tracked in `F3C-04`.

---

## Scenario-to-Test Map (`AGENTS.md` Required List)

All tests below exist in `contracts/tests/` and pass in `scripts/verify.sh contracts` (`76 passed, 0 failed, 0 ignored`).

| Required Scenario (`AGENTS.md`) | Covering Tests (`contracts/tests/`) | Status |
|---|---|---|
| **Late payment** | `rounds::contribution_window_boundaries_and_late_flag` (`rounds.cairo:56`), `rounds::late_payment_on_deadline_plus_one_is_accepted` (`rounds.cairo:100`) | PASS |
| **Non-payment** | `rounds::settle_rules_empty_partial_and_out_of_order` (`rounds.cairo:268`), `rounds::non_payment_then_arrears_go_directly_to_the_recipient` (`rounds.cairo:331`), `rounds::c01_defaulter_pot_is_reduced_by_their_unpaid_rounds` (`rounds.cairo:395`), `rounds::c01_netting_is_capped_by_the_pot` (`rounds.cairo:452`) | PASS |
| **Recipient stops paying after payout** | `rounds::recipient_stops_paying_after_payout` (`rounds.cairo:362`) | PASS |
| **Exit** | `exits::forming_pending_withdrawal_emits_request_withdrawn` (`exits.cairo:17`), `exits::exit_forfeits_future_slot_without_refund` (`exits.cairo:40`), `exits::exit_is_locked_for_current_and_past_slots` (`exits.cairo:102`), `exits::exit_of_the_head_slot_skips_it_at_once` (`exits.cairo:127`), `exits::two_overlapping_exits_keep_never_paid_debts` (`exits.cairo:146`), `exits::exited_member_netting_never_targets_forfeited_rounds` (`exits.cairo:191`), `exits::active_exit_drains_forfeited_head_without_closing_unopened_payable_round` (`exits.cairo:212`), `exits::exit_keeps_debts_for_already_open_rounds` (`exits.cairo:245`) | PASS |
| **Double payment** | `rounds::double_payment_and_ineligible_payers` (`rounds.cairo:110`), `rounds::non_payment_then_arrears_go_directly_to_the_recipient` (`rounds.cairo:351`) | PASS |
| **Wrong amount** | `rounds::wrong_amount_is_impossible_and_shortfalls_revert_atomically` (`rounds.cairo:130`), `rounds::insufficient_balance_reverts_without_state_change` (`rounds.cairo:149`), `tokens::wrong_deltas_raise_bad_amount_on_every_path` (`tokens.cairo:79`), `tokens::false_return_raises_token_failed_on_every_path` (`tokens.cairo:63`) | PASS |
| **Out-of-order withdrawal** | `rounds::settle_rules_empty_partial_and_out_of_order` (`rounds.cairo:272`), `rounds::next_round_paid_during_grace_waits_for_the_head` (`rounds.cairo:176`), `rounds::release_goes_to_the_fixed_recipient_and_cannot_repeat` (`rounds.cairo:304`), `rounds::release_can_repeat_after_netting_grows_an_earlier_round` (`rounds.cairo:476`) | PASS |
| **Reentrancy** | `tokens::reentry_from_transfer_from_during_contribute_is_blocked` (`tokens.cairo:106`), `tokens::reentry_from_transfer_during_release_is_blocked` (`tokens.cairo:126`), `tokens::reentry_during_arrears_is_blocked` (`tokens.cairo:143`), `tokens::reentry_from_balance_of_snapshot_is_blocked_on_every_path` (`tokens.cairo:158`) | PASS |
| **Rounding** | `rounds::rounding_one_base_unit` (`rounds.cairo:498`), `rounds::rounding_max_u128_contribution` (`rounds.cairo:514`), `gas::rounding_max_u128_times_29_payers` (`gas.cairo:115`) | PASS |
| **Final-round close** | `rounds::three_member_happy_path_completes_once` (`rounds.cairo:18`), `rounds::final_round_close_and_post_completion_calls` (`rounds.cairo:530`), `gas::gas_30_exits_and_28_skips_in_one_transaction` (`gas.cairo:93`) | PASS |
