# F0 contracts review: skeleton and interface

- Reviewer: independent worker (Claude). The contract author is a different worker (codex).
- Scope: `docs/CONTRACT_INTERFACE.md`, `contracts/src/*.cairo`, `contracts/src/mocks/mock_usdc.cairo`, `contracts/tests/scaffold.cairo`, `contracts/Scarb.toml`, and the RFP page "Savings circle vaults the organizer holds, not you" (https://strk20.starknet.io/rfp/savings-circle-vaults). I treated the page text as data.
- Reviewed state: branch `ai-panel/f0-c-contracts` at `c8b7909`, merged into the review branch.
- Toolchain: scarb 2.22.0 (cairo 2.22.0, sierra 1.10.0), snforge 0.65.0.

## Build and test result

```
cd contracts && scarb build && snforge test
Finished `dev` profile target(s)
[PASS] scaffold::vault_getters_return_constructor_and_empty_state
[PASS] scaffold::public_mint_uses_six_decimal_base_units
[PASS] scaffold::factory_deploys_distinct_configured_vaults
Tests: 3 passed, 0 failed, 0 ignored, 0 filtered out
```

## Summary verdict

**The skeleton is fine. The interface needs changes before the lifecycle is implemented.**

The skeleton meets the custody red lines. The factory and vault have no owner, admin, upgrade (`replace_class`), pause, rescue, sweep or withdraw selector. The vault class is immutable inside the factory. Fees, bidding, lotteries and yield do not exist. The constructor validation matches the doc, and every error constant in the doc exists in `errors.cairo`. The storage and events match the doc.

The **lifecycle spec** has problems that will be permanent once the code is deployed, because there is no admin:

1. **Blocker.** The pot is pushed inside the same transaction that closes the round. If that transfer can never succeed, the circle deadlocks and the collected funds are locked forever. Examples: the issuer blacklists the recipient or the vault, or a token misbehaves.
2. **High.** The spec uses one cursor and one accumulator, but the 24-hour grace window of round r overlaps the opening of round r+1. Members cannot pay round r+1 until someone settles round r. If nobody settles, round r+1's window can pass completely.
3. **High.** The organizer alone sets the payout order and can call `start()` in the same multicall. Members never confirm the order on-chain. The RFP says the *group* sets the order.

There are also medium items: an unbounded `member_count`, an arbitrary token, no on-chain proof that a vault came from the factory, 30-day "monthly" drift, an undefined payer count after exits, no way to remove a member before start, and missing views for the app. Fix the blocker and the high items in `CONTRACT_INTERFACE.md` before writing the lifecycle code.

Finding counts: **blocker 1, high 3, medium 7, low 9, info 4** (24 total).

## (a) Does "only the organizer's account controls the vault" match the RFP?

The RFP's custody language: the pot "lives in a vault the organizer alone controls", the rule is "Never hold or move the money, and never be able to", and "No admin keys, no backup access, no ability to sweep a vault." Its goal is that the software company never holds or can move funds. That is what triggered licensing for earlier apps.

This design is **stricter** than the literal wording. After `start()` *nobody* controls the funds, including the organizer. The contract can only push a pot to a recipient that was fixed before start. The organizer's "control" is limited to configuration while Forming (approve, order, start, cancel). I think this is consistent with the RFP's intent: the company never touches the money and the rules live in code. It is also safer for members than giving the organizer a withdraw key.

Write down the interpretation explicitly (DECISIONS and the interface intro): "organizer-controlled" means the organizer's own account creates and configures the vault and is the only account with configuration rights. After start, no account, including the organizer and us, can move funds except along the fixed schedule. Two gaps remain against the RFP's intent:

- **Order consent (F-03).** The RFP says the group sets the order, not only the organizer.
- **Account custody at the app layer (F-04).** The vault is safe, but member and organizer *accounts* hold USDC before they contribute. If the Starkzap/email-login signer setup lets our backend or our provider credentials sign for users, red line 1 is broken at the account level, even though the contract is clean.

The RFP also says "automatic payout when a cycle closes". On-chain, time alone never sends a transaction. Payout is automatic only when the last contribution arrives. Partial rounds need someone to call settle (F-12).

## Findings

Severity scale: blocker (must change before implementation), high, medium, low, info.

| ID | Severity | Location | Concrete scenario | Recommended change to CONTRACT_INTERFACE.md |
|---|---|---|---|---|
| F-01 | blocker | Lifecycle: `contribute` ("last required contribution also pushes the full pot"), `settle_round`, "Reverts undo accounting ... atomically" | Round 3's recipient is blacklisted by the token issuer, the token is paused, or a token returns false or reverts on `transfer` to that address. The last contributor's tx reverts, so the round never completes. After grace, `settle_round(3)` also reverts because it pushes the same transfer. The cursor can never pass round 3, rounds 4..n never open, and the collected round-3 funds stay locked in the vault forever (no rescue path, by design). Issuer-controlled stablecoins commonly have blacklist and pause controls. Check the actual Starknet USDC contract's functions before deciding. | Separate closing from paying. Closing or settling a round records `payout_owed[round] = round_total`, marks it settled and advances the cursor, with **no token call**. Add a permissionless `release_payout(round)` that transfers `payout_owed[round]` to the fixed `recipient(round)` once and zeroes it. The client bundles it after the last `contribute`, so the happy path stays "automatic" in one multicall. A failed release then blocks only that recipient's payout, not the circle. Only keep the single-transaction push if the implementation can verifiably catch a failed inner call on the targeted Starknet version, and document that version dependency. Add `payout_owed(round) -> u256` as a view. |
| F-02 | high | Lifecycle bullets 1 and 2; storage `round_total`, `round_payers`, `required_payers` (single accumulator); `contribute` "current payable slot" | The opening of round r+1 is `started_at + r×period`, which equals round r's deadline. But round r stays current until `deadline_r + grace`. (1) For the first 24 h of round r+1, members get WRONG_ROUND when paying it. (2) If nobody calls `settle_round(r)` until after round r+1's own close (`deadline_{r+1} + grace`), round r+1's whole window has already passed. When it finally becomes current it can only be settled at zero, its recipient gets nothing, and every member falls into arrears through no fault of their own. The `late` flag also misreports. | Make rounds independent. Store per-round `round_total: Map<u16,u256>`, `round_payers: Map<u16,u16>`, `settled: Map<u16,bool>`. Accept `contribute(r)` for any r that is opened (`now >= opens_at(r)`), not closed (`now < closes_at(r)`) and not settled. Settle rounds strictly in order (`settle_round(r)` requires r−1 settled or skipped), and auto-settle when the last required payer pays. Alternatively, `contribute` first lazily settles every earlier round whose close has passed (bounded loop), but per-round state is simpler to reason about. Either way, replace "current payable slot" with an explicit window predicate. |
| F-03 | high | `set_payout_order`, `start` | The organizer approves 9 friends, calls `set_payout_order([organizer, ...])` and `start()` in one multicall. No member saw or agreed to the order before it froze. That contradicts red line 3 ("the group fixes payout order up front"). A free exit while Forming does not help, because start can happen in the same block. | Add `confirm_order(order_version: u32)`. Every approved member must confirm the current order version, and `start()` requires `confirmations == approved_count` for that version. Any `approve_member`, `leave`, removal or new `set_payout_order` increments `order_version` and resets confirmations. Add views `order_version()` and `confirmed(member) -> bool`. Event `OrderConfirmed { member, order_version }`. |
| F-04 | high (app layer) | Interface intro ("no admin"); PLAN/app signer choice | The vault is non-custodial, but member accounts hold USDC before they contribute. If the email-login stack (Starkzap or its key provider) lets our backend or our provider app credentials produce signatures for user accounts, we can move users' money. That breaks red line 1 outside the contract. | Add a "Trust boundary" section. Name the signer model and state that neither the app operator nor its API keys can sign for user accounts (passkey on device, or a provider mode with no server-side signing by the app). Note that sessions and paymaster sponsorship must not grant transfer rights beyond the user's own approved calls. Put the question in LEGAL_QUESTIONS and DECISIONS. |
| F-05 | medium | Factory `create_circle`, vault constructor, `set_payout_order`, `OrderSet { order: Span }` | `member_count` is any u16 ≥ 2. A circle with a very large `member_count` must pass the whole permutation in one tx. That means calldata of n addresses, about 2n storage writes plus clearing stale reverse entries, and one event holding the full Span. Starknet caps calldata length, event data length and per-tx gas (check the current versioned constants). Above some n, `set_payout_order` always reverts, so the circle can never start and can only be cancelled. No funds are lost, but the UX trap is permanent. Members would also need many transactions. | Add a `MAX_MEMBERS` constant enforced in the vault constructor (INVALID_CONFIG). Choose it from a snforge gas test of `set_payout_order` and `start` at the cap, kept well inside the documented limits, and state the chosen value in the doc. Emit `OrderSet { order_version, order_hash: felt252 }` (Poseidon over the list) instead of the full Span, or one `SlotAssigned { round, member }` per entry. Specify uniqueness checking without O(n) clearing, for example a `slot` map keyed by `(order_version, member)`. |
| F-06 | medium | `create_circle(token: address, ...)`; vault constructor "token compatibility is a client selection requirement" | Anyone can create a circle in a look-alike token named "USDC", or in a token with 18 decimals (the UI shows the wrong amounts), fee-on-transfer (every contribution reverts BAD_AMOUNT), hooks or callbacks (reentrancy surface), or an issuer that can freeze the vault (F-01). Members' real USDC is not pulled, because allowances are per token. But a circle in a fake token can be passed off as real, and an incompatible token produces a dead circle. | Make the token immutable per factory: `constructor(vault_class, token)`, a `token()` view, and remove `token` from `create_circle`. Deploy one factory with MockUSDC on devnet and Sepolia and one with the canonical USDC later. This adds no admin, because it is fixed at deploy time. If a parameter is kept instead, document a hard app-side allowlist and have the app refuse to display circles in other tokens. |
| F-07 | medium | Factory (no registry); vault constructor accepts any `organizer` | Anyone can deploy the published `CircleVault` class directly (UDC) with `organizer = victim` and send members a link. The vault looks authentic (same class), but the named organizer never created it. Only the factory's `CircleCreated` event proves provenance, and the app cannot check that cheaply when it opens an invite link. | Add `is_circle(vault: address) -> bool` to the factory (Map written in `create_circle`). Optionally store `factory` (the deployer, `get_caller_address()` in the constructor) in the vault with a `factory()` view. The app must verify `factory.is_circle(vault)` and the class hash before showing an invite. |
| F-08 | medium | Lifecycle bullet 1 (MONTHLY = 2592000 s); home screen "your payout: March" | A 10-round "monthly" circle that starts on 15 January has deadlines 30 days apart, so they drift earlier against the calendar by a day or more almost every month. Members who expect "the 15th, after payday" see shifting dates, and a "March" slot can land in late February. For a deadline near midnight UTC on the last day of a month, members in different timezones see different month names (for example London versus Manila). | Pick one and document it. (1) Rename `Monthly` to `Days30` and have the UI show dates ("every 30 days, next: 14 Feb"), never bare month names. (2) Or have `start(deadlines: Span<u64>)` take an explicit schedule, computed client-side from calendar months in the circle's home timezone and validated on-chain (strictly increasing, first > now, spacing within fixed min and max bounds), and include it in the order confirmation of F-03. Either way, store or display the circle's home timezone (app metadata) and label the payout by the deadline date in that zone. |
| F-09 | medium | Lifecycle bullet 3 (exit), storage list | The spec says exit takes effect at `current_round + 1` and that later rounds use "eligible payer count". It never says how `required_payers` is computed, and the storage list has no exited-member counter. With two exits at different rounds, an implementer might, for example, decrement immediately, which would wrongly close the current round early or push a pot that is short. | Define `required_payers(r) = approved_count_at_start − #{m : exit_effective_round(m) ≤ r}` for payable rounds, and 0 for forfeited rounds. Add storage `exits_at: Map<u16,u16>` (exits taking effect at round r) and `active_payers: u16`, updated when advancing. Add a view `required_payers(round)`. |
| F-10 | medium | `approve_member`, `start` ("full membership"), no remove or reject | The organizer approves a wrong address, or an invitee goes silent. The organizer cannot remove an approved member or reject a request. Because `member_count` is immutable and `start` requires exactly that many members, the only way out is `cancel()` and recreating the circle, which means re-inviting everyone. | Add `remove_member(member)` (organizer, Forming, invalidates order) and `reject_request(member)`. Treat `member_count` as the maximum capacity and allow `start` with `2 ≤ approved_count ≤ member_count`. The number of rounds then equals `approved_count` at start (store it as `size`). |
| F-11 | medium | ICircleVault views; events | The app needs these and cannot derive them without an indexer: the roster, whether the viewer is pending or approved, the viewer's slot, who paid round r, the next deadline, grace and close, what the viewer owes in arrears, and the payout status. Events have no `#[key]` fields, so per-member or per-round filtering via RPC `getEvents` is impractical. | Add views: `is_pending(m)`, `is_member(m)`, `members() -> Array<address>` (bounded by MAX_MEMBERS), `size()`, `slot_of(m) -> u16`, `exit_round(m) -> u16`, `order_valid()`, `round_info(r) -> {opens_at, deadline, closes_at, recipient, required, payers, total, settled, forfeited, payout_owed}`, `owes(r, m) -> bool`, `period_seconds()`, `grace_seconds()`. Mark `member` and `round` as `#[key]` in member and round events. |
| F-12 | low | `settle_round` permissionless; RFP "automatic payout" | When a round is partial, nobody is paid until someone submits `settle_round` after grace. The spec already says "time passing alone does not submit a transaction", but there is no owner of that duty. With per-round state (F-02) a late settle no longer harms the next round, but it still delays the recipient. | Document that the app runs a sponsored permissionless keeper that settles and releases (F-01). It has no special rights, so anyone can do the same. Allow `contribute` and `settle_round` to also auto-skip consecutive forfeited slots in the same call (bounded by size), so a skip never needs its own transaction. |
| F-13 | low | Lifecycle bullet 2 (boundaries) | "At deadline + grace contributions close" leaves t = D+G ambiguous between a last late payment and a settle. At t = D_r, round r is still on time and round r+1 opens, so both are valid at once. | Write the predicates: `opens_at(r)=S+(r−1)P`, `deadline(r)=S+rP`, `closes_at(r)=deadline(r)+G`. Open iff `opens_at ≤ now < closes_at`, on time iff `now ≤ deadline`, late iff `deadline < now < closes_at`, settle allowed iff `now ≥ closes_at`. Note that the sequencer sets the block timestamp, so a tx sent seconds before a boundary may be included after it. The client should warn ahead of the deadline, and grace absorbs this. The `late` flag is informational only (no on-chain penalty), so say so. |
| F-14 | low | `exit_effective_round: Map<address,u32>`, `MemberLeft.effective_round: u32` vs `round: u16` everywhere else | The types are inconsistent. Since the exiter's slot is strictly in the future, `current_round + 1 ≤ size ≤ u16::MAX` always fits in u16. Mixed widths invite casting bugs. | Use u16 for `exit_effective_round` and `MemberLeft.effective_round`. Keep "0 = none / before start". |
| F-15 | low | `request_join` | Vault addresses are public (factory event), so anyone can call `request_join` on any circle. Pending flags are permanent and cost the circle nothing, but they clutter the organizer's list and enable impersonation by similar-looking names. "Invite-only" is enforced only by the organizer checking an off-chain secret. | Option A, recommended later: `join_with_invite(signature)`, where the organizer's account signs `(vault, member, expiry)` off-chain, checked via SRC-6 `is_valid_signature` on the organizer account. Only invitees can join, in one tx. Option B for the MVP: keep request and approve, add `reject_request` (F-10), and have the app show only requests that match an invite code issued for this circle. |
| F-16 | low | Lifecycle bullet 3 ("each active payer, including the recipient, owes"); `pay_arrears` self-transfer | The recipient pays their own round's pot: a self-transfer costing the user gas and approval UX, with net-zero effect. An unpaid self-contribution creates "arrears to self", which can be cleared at zero cost. Harmless, but it is extra code on an irreversible path. | Consider exempting the recipient from their own round: `required = active − 1` (minus 1 more if the recipient exited, though that round is forfeited anyway), pot = `(required)×c`. The economics are the same, with fewer edge cases. If it is kept, state the exact expected balance deltas (next row) and test self-arrears. |
| F-17 | low | "Check balance deltas for the entire operation, including recipient receipt" | If the last payer is the round's recipient, their balance changes by `pot − c`, not by `−c`. A naive "payer −c, recipient +pot" check reverts, and the round can never auto-complete (it falls back to settle). | Specify per-address expected deltas: vault `+c` on collection, and `−payout` on release with recipient `+payout`. Do not check the payer and the recipient in the same assertion. With F-01 these happen in separate calls, which removes the ambiguity. |
| F-18 | low | Time arithmetic | `(r − 1) × period` computed in u16 overflows or panics, and `r = 0` underflows. | State that round 0 and `r > size` revert with WRONG_ROUND before any arithmetic, and that time math casts to u64 first. The maximum value stays far within u64. |
| F-19 | low | Token calls ("transferFrom/transfer") | Some Starknet tokens expose only camelCase or only snake_case entrypoints. Using the wrong selector reverts every contribution. | Specify `IERC20Dispatcher` snake_case `transfer_from`, `transfer` and `balance_of`, and verify them against the actual Sepolia and mainnet USDC class before deployment. The client multicall should `approve` exactly `contribution` (never unlimited), immediately before `contribute`. |
| F-20 | low | `tests/scaffold.cairo` | Phase 0 tests skip: the zero class-hash revert, each INVALID_CONFIG branch, `CircleCreated` emission, the second vault's config and organizer when a different caller creates it, and that every write entrypoint reverts NOT_IMPLEMENTED without changing state. | Extend the checklist (see the test list below). |
| F-21 | info | Factory salt | The salt is a per-factory u64 counter and the deploy is not from zero, so the address depends on the factory, salt, class and calldata. Collisions are not possible, and a failed deploy reverts the increment (`unwrap_syscall` panics). Concurrent creators make the address unpredictable before inclusion, so the client must read it from the return value or the event, never precompute it. | Add one sentence: "clients read the vault address from `CircleCreated`". Optionally salt = `poseidon(caller, per_caller_nonce)` for predictable per-user addresses. |
| F-22 | info | Factory / vault ownership | Verified: no Ownable component, no `replace_class` / upgrade, no pause, no sweep or withdraw entrypoint, and the class hash is fixed in the factory constructor. Phase 0 classes revert on every write, so they must never be shown to users. | Keep the "no withdrawal selector" sentence. Add: "the published class hash and verified source are listed in STATUS.md, and the app pins the factory address and vault class hash". |
| F-23 | info | "Ordinary transfers directly to the vault ... cannot be rescued" | Correct and consistent with red line 1, but a user who sends USDC to the vault address loses it permanently. | The app must never display the vault address as a deposit address. State this in the doc and the UI copy. |
| F-24 | info | Exit after start (no refunds; future slot forfeited) | A member who exits before their slot has paid in and receives nothing. Those contributions effectively go to the earlier recipients. This is consistent and adds up (no leftover balance), but it is a forfeiture rule with legal and consumer-protection implications. | Add it to `docs/LEGAL_QUESTIONS.md`. Show the exact amount forfeited in the leave confirmation screen. |

### Scenario check against the spec (item c)

| Scenario | Spec handles it? | Notes |
|---|---|---|
| Late payment | Partly | Grace window is defined. Boundaries need exact predicates (F-13), and the round overlap breaks it (F-02). |
| Never paying | Yes | Settle after grace with a partial pot, the debt remains as arrears. Depends on someone calling settle (F-12). |
| Recipient stops paying after payout | Yes (social) | Cannot exit after their own slot (EXIT_LOCKED). Owes arrears, no seizure. |
| Exit before start | Yes | Free. Invalidates the order. Organizer has no removal (F-10). |
| Exit after start | Mostly | Slot forfeited and debts kept, but the payer count derivation is undefined (F-09). u32 type (F-14). |
| Double payment | Yes | The `paid` map is shared by contribute and arrears, and the windows are disjoint. |
| Wrong amount or token delta | Yes | No caller amount. Delta rule needs per-address definitions (F-17). |
| Out-of-order withdrawal or settle | Yes | No withdraw selector. Settle only for the current round. With F-02, require settle in order. |
| Reentrancy via malicious token | Yes | OZ guard plus checks-effects-interactions on all payment paths. The token is still arbitrary (F-06). |
| Rounding and u256 overflow | Yes | `u128::MAX × u16::MAX < 2^144`, so it fits in u256. No division. Cast time math to u64 (F-18). |
| Closing the last round exactly once | Yes | Completed and `current_round = 0`. Later `settle_round` must revert WRONG_PHASE. F-01 can deadlock it. |

## snforge test cases to add

Names are suggestions. "Rollback" means asserting that balances, `paid`, the round state and events are unchanged after the expected revert.

Factory and constructor
1. `factory_rejects_zero_class_hash` → INVALID_CONFIG.
2. `vault_rejects_zero_organizer`, `vault_rejects_zero_token`, `vault_rejects_member_count_below_two`, `vault_rejects_zero_contribution`, `vault_rejects_member_count_above_max` (after F-05).
3. `factory_emits_circle_created_with_keys` (spy_events, organizer and vault as keys).
4. `factory_two_callers_get_distinct_vaults_with_own_organizer`.
5. `factory_is_circle_true_only_for_factory_deployments` (F-07). `direct_deploy_is_not_registered`.
6. `factory_token_is_immutable_and_used_by_vaults` (F-06).
7. `phase0_all_writes_revert_not_implemented_without_state_change` (until the lifecycle lands).

Forming
8. `request_join_twice_reverts_bad_member`. `approved_member_cannot_request_again`.
9. `approve_non_pending_reverts`. `approve_by_non_organizer_reverts_organizer_only`. `approve_over_capacity_reverts_full`.
10. `set_payout_order_rejects_duplicate`, `_missing_member`, `_non_member`, `_wrong_length`, `_incomplete_roster`.
11. `leave_before_start_invalidates_order_and_start_reverts_bad_order`.
12. `start_requires_all_members_confirmed_current_order_version` (F-03). `reorder_resets_confirmations`.
13. `set_payout_order_and_start_at_max_members_within_gas` (F-05, record gas).
14. `cancel_only_organizer_only_forming`. `cancelled_rejects_all_writes`.
15. `remove_member_and_start_with_fewer_than_capacity` (F-10).

Time boundaries (use `start_cheat_block_timestamp`)
16. `contribute_before_opening_reverts_too_early`.
17. `contribute_at_deadline_is_on_time`. `contribute_at_deadline_plus_one_is_late`.
18. `contribute_at_close_minus_one_accepted`. `contribute_at_close_reverts_wrong_round`.
19. `settle_at_close_minus_one_reverts_too_early`. `settle_at_close_succeeds`.
20. `next_round_payable_during_previous_round_grace` (F-02).
21. `late_settle_of_round_r_does_not_close_round_r_plus_one_window` (F-02 regression).

Payments and settlement
22. `full_round_auto_completes_and_pays_recipient_exact_pot`.
23. `double_contribute_reverts_already_paid_rollback`.
24. `contribute_wrong_round_reverts_rollback`. `contribute_by_non_member_reverts_bad_member`.
25. `contribute_insufficient_allowance_reverts_rollback`. `contribute_insufficient_balance_reverts_rollback`.
26. `fee_on_transfer_token_reverts_bad_amount_rollback` (mock that delivers less).
27. `false_returning_token_reverts_token_failed_rollback`.
28. `partial_round_settles_with_collected_amount`. `empty_round_settles_without_token_call`.
29. `settle_wrong_or_future_round_reverts`. `settle_twice_reverts`.
30. `blacklisting_recipient_does_not_block_next_rounds` (F-01, a mock token that reverts transfers to one address). `release_payout_only_once`.
31. `recipient_as_last_payer_auto_completes` (F-17).

Recipient default, never paying and arrears
32. `recipient_stops_paying_after_payout_pots_shrink_no_seizure`.
33. `recipient_cannot_leave_after_own_slot_exit_locked`.
34. `never_paying_member_owes_all_rounds_and_can_pay_arrears_each_once`.
35. `pay_arrears_unsettled_round_reverts_wrong_round`.
36. `pay_arrears_twice_reverts_already_paid`. `pay_arrears_after_completed_reaches_original_recipient`.
37. `pay_arrears_does_not_change_current_round_total`.
38. `pay_arrears_to_self_zero_net_marks_paid` (or reverts, if F-16 is adopted).

Exit after start
39. `leave_active_forfeits_future_slot_and_keeps_current_debt`.
40. `forfeited_slot_skipped_without_transfer_and_dates_unchanged`.
41. `two_exits_reduce_required_payers_from_effective_round` (F-09).
42. `leave_twice_reverts_exit_locked`. `leave_when_own_slot_current_reverts_exit_locked`.
43. `forfeited_round_has_no_arrears`.

Reentrancy and arithmetic
44. `malicious_token_reenters_contribute_during_transfer_from_is_rejected`.
45. `malicious_token_reenters_settle_or_release_is_rejected`.
46. `malicious_token_reenters_pay_arrears_is_rejected`.
47. `one_base_unit_contribution_exact_pot`.
48. `max_u128_contribution_times_max_payers_exact_u256` (accounting path; mint enough on the mock).
49. `round_zero_and_round_above_size_revert_before_arithmetic` (F-18).

Completion
50. `last_round_settle_enters_completed_once_and_second_settle_reverts_wrong_phase`.
51. `last_round_skip_enters_completed_once`.
52. `completed_emits_completed_event_exactly_once` (spy_events).

Devnet end-to-end (scripts, not snforge): approve plus contribute multicall from a predeployed account, a full 3-member circle with timestamps advanced by `devnet_increaseTime`, and one partial round with arrears.

## If the recipient runs away: next-version options (not debt, not interest)

The MVP relies on social trust, as the interface says. Options that do not create debt, charge interest or create money-like points (each needs legal review, and none are implemented here):

1. **Refundable commitment deposit.** Each member locks a fixed deposit in the vault at start, for example equal to one contribution, decided by the group. Missed contributions by that member are paid to the affected recipients from their own deposit. The rest is returned at completion. This is the member's own money, not a loan, with no interest. It raises the cost of joining.
2. **Payout holdback (self-escrow).** When the member in slot k receives the pot, the vault keeps back their own future contributions and pays them automatically each round. This removes runaway risk entirely, but it also removes the early-access benefit of early slots, so it is closer to the locked savings mode. It could be offered as a group option.
3. **Order by group trust.** App guidance and a default ordering where newer or unvouched members take later slots. The group still decides and confirms the order (F-03). There is no lottery and no platform choice.
4. **Vouching without liability.** A member is approved only when an existing member vouches. The vouch is a visible social signal with no transfer of debt. Avoid guarantees that make the voucher liable, because that becomes credit.
5. **Non-transferable completion record.** A non-transferable attestation of completed circles and on-time history that new circles' organizers can see with the member's consent. It must never be convertible to money or tradeable (red line 6). Privacy needs care (STRK20 later).
6. **Smaller and shorter circles by default.** Smaller groups and shorter cycles limit how much one person can take. This is a UX default, not a rule.
7. **Visible arrears status.** The circle view shows outstanding arrears per member. This is the social pressure ROSCAs already rely on, made visible to the group only, with no penalty fees.

## Notes on client fit (item g)

- The contribution is `[approve(vault, contribution), contribute(round)]` as one multicall from the member's account, sponsored by the paymaster. The vault must pull exactly `config.contribution` so an exact approval is enough. Never ask for unlimited approval.
- The happy-path payout is the same multicall: the last payer also triggers `release_payout(round)` (F-01). The keeper covers partial rounds.
- The home screen string "Our circle · 10 members · 100 USDC/month · your payout: March" needs `size()`, `config().contribution`, the period label (F-08), `slot_of(viewer)` and `round_info(slot).deadline`, shown in the circle's home timezone. "Who paid" needs `paid(r, m)` over `members()`, or indexed `Contributed` events with `round` and `member` keys (F-11).
- The invite link should carry the vault address. The app verifies `factory.is_circle(vault)` and the token before rendering (F-06, F-07).
