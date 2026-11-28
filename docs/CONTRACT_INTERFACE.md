# Savings circle contract interface

This document defines the factory and per-circle vault ABI and intended behavior. In Phase 0 the factory, constructors, read methods and test token work. All nine vault write methods revert with `NOT_IMPLEMENTED` before changing state or calling a token. The lifecycle and payment rules below are the implementation contract for the next phase.

Each vault serves one invite-only circle. Its organizer configures membership before start. There is no admin, owner, upgrade, pause, rescue, or sweep path. **Without an admin, deployed contract bugs are irreversible.** There are no fees in the MVP, percentage charges, bidding, lotteries or yield integrations.

## ABI and storage

Addresses are Starknet `ContractAddress`. Amounts use integer base units of the six-decimal token. The ABI values of `PeriodKind` are Weekly (0) and Monthly (1). `Phase` is Forming (0), Active (1), Completed (2), or Cancelled (3).

| Factory call | Access and preconditions | Result and effects |
|---|---|---|
| `constructor(vault_class: ClassHash)` | Deployment, nonzero hash. Deployer must select the published vault class. | Writes immutable vault class hash. Deployment salts start at zero. |
| `vault_class_hash() -> ClassHash` | Anyone | Reads configured class. |
| `create_circle(token: address, member_count: u16, contribution: u128, period_kind: PeriodKind) -> address` | Any nonzero caller. Vault validates config. | Uses caller as organizer. Increments the factory's u64 salt and deploys the configured class with deploy_syscall, constructor config and factory-bound salt. Returns the new address and emits CircleCreated. Deployment failure rolls back the increment. |

| Vault call | Access and preconditions | Result and effects |
|---|---|---|
| `constructor(config: Config)` | Deployment. Nonzero organizer and token, at least two members, positive contribution. | Writes immutable config and enters Forming. Token compatibility is a client selection requirement. The constructor checks its address only. |
| `config() -> Config` | Anyone | Reads organizer, token, member_count, contribution and period_kind, in constructor order and types as above. |
| `phase() -> Phase` | Anyone | Reads lifecycle state. |
| `current_round() -> u16` | Anyone | Reads 1-based current slot. Zero before start and on completion. |
| `started_at() -> u64` | Anyone | Reads start timestamp in UNIX seconds, zero before start. |
| `recipient(round: u16) -> address` | Anyone | Reads the stored order entry, zero when unset. While Forming, entries can become stale when membership changes. A forfeited slot retains its original address. |
| `paid(round: u16, member: address) -> bool` | Anyone | True after a successful contribution or arrears payment for this pair. Defaults to false. |
| `request_join()` | Forming, caller has neither requested nor been approved. | Records pending request. A request confers no membership or access to funds. |
| `approve_member(member: address)` | Organizer, Forming, pending applicant, capacity available. Organizer checks the invite secret off-chain. | Clears request, adds approved member, increments count, invalidates previous order. Organizer must also request and be approved to participate. |
| `set_payout_order(order: Span<address>)` | Organizer, Forming, full membership. Order must contain every approved address exactly once. | Replaces the full slot-to-address and reverse mapping, marks order valid. |
| `start()` | Organizer, Forming, full membership and valid order. | Freezes order, records block timestamp, sets Active, opens slot 1 with all approved payers. |
| `leave()` | Pending or approved caller in Forming, or eligible Active member as specified below. | Before start removes own request or membership for free. Removing an approved member decrements count and invalidates order. After start records the effective exit round and forfeits the future payout. |
| `cancel()` | Organizer, Forming. | Enters terminal Cancelled. Contributions cannot occur before start. |
| `contribute(round: u16)` | Active, current payable slot, window open, caller owes this round and has not paid. Caller has sufficient allowance and balance. | Pulls exactly the configured contribution from caller, records payment and late flag in event. Last required contribution also pushes the full pot to the fixed recipient in this transaction. |
| `settle_round(round: u16)` | Anyone, Active, current slot. For a payable round, grace must have expired. For a forfeited slot, anyone may skip immediately. | For a payable round, closes with the amount actually collected, including zero. For a forfeited slot, emits RoundSkipped and moves on. Processes one slot per call. |
| `pay_arrears(round: u16)` | Active or Completed. Earlier settled payable round, eligible unpaid caller, sufficient allowance and balance. | Marks paid and transfers exactly one contribution directly from caller to the original recipient, including after the final close. No new pot or orphaned balance. |

The vault stores Config (organizer address, token address, u16 capacity, u128 amount and period enum), phase, started_at and current_round. Pending and approved flags are keyed by member. approved_count tracks roster size. order_valid records whether the full order matches the current roster. recipients maps round to member, and slot maps member to round. exit_effective_round stores the first exempt round as u32 (zero means no exit). paid maps (round, member) to bool. round_total (u256), round_payers and required_payers (u16) describe the current pot. settled marks closed payable rounds. The embedded OpenZeppelin ReentrancyGuard has separate lock storage.

## Lifecycle and accounting

Forming → Active → Completed. Forming → Cancelled is the only cancellation transition. Completion freezes configuration and permits outstanding arrears. No one can pull a payout or change a recipient after start.

* For slot r, opening time is started_at + (r − 1) × period and deadline is started_at + r × period. WEEKLY is 604800 seconds (7 days), MONTHLY is 2592000 seconds (30 days). Fixed periods make deadlines deterministic. Use u64 timestamp arithmetic. Clients show these instants in the viewer's local timezone, including daylight-saving transitions.
* A contribution is on time through the deadline inclusive and late strictly after it. Grace lasts 86400 seconds. At deadline + grace, contributions close and permissionless settlement becomes available. Early completion advances the cursor but the next payable slot still waits for its scheduled opening. A missed settlement can be submitted later. Time passing alone does not submit a transaction.
* Each active payer, including the recipient, owes one contribution. In Active, an approved member may leave once, only while their own slot is strictly in the future. Exit takes effect at current_round + 1. Their current and earlier obligations survive. The original future slot is forfeited, has no payers, and can be skipped without transferring funds. Other slots keep their original dates and recipients. There are no refunds of amounts already paid to others. A recipient who defaults remains liable for arrears under these rules. Recovery relies on social trust and voluntary payment.
* Closing a payable slot records settled, resets the accumulator and payer count, and advances to the next slot with its eligible payer count. Closing or skipping the last slot sets Completed and current_round to zero. Zero collections close without a token call. Arrears never change the current accumulator. The expected pot is contribution × actual payers, computed in u256, with no division or rounding.
* Use an exact-transfer six-decimal ERC-20. No caller-supplied amount exists. All payment paths require the OZ reentrancy lock across external calls and checks-effects-interactions. Record payment, close and advance if needed before invoking the token. Check transferFrom/transfer return values and balance deltas for the entire operation, including recipient receipt. Reverts undo accounting, events and transfers atomically. For arrears owed by the recipient to themselves, still require a successful, sufficiently funded and approved self-transfer with zero net balance change. Ordinary transfers directly to the vault bypass circle accounting and cannot be rescued.

## Events

Factory CircleCreated indexes organizer and vault. Vault events below carry unindexed payload fields in ABI order. The guard component contributes no application events.

| Event | Fields | When emitted |
|---|---|---|
| CircleCreated | organizer: address, vault: address | Factory deploys a vault |
| JoinRequested | member: address | Request recorded |
| MemberApproved | member: address | Organizer approves |
| OrderSet | order: Span&lt;address&gt; | Full permutation stored |
| Started | started_at: u64 | First round opens |
| MemberLeft | member: address, effective_round: u32 | Leave recorded, zero before start |
| Cancelled | — | Organizer cancels |
| Contributed | round: u16, member: address, amount: u128, late: bool | Exact contribution received |
| RoundSettled | round: u16, recipient: address, amount: u256 | Full or partial pot settled, including empty pot |
| ArrearsPaid | round: u16, member: address, recipient: address, amount: u128 | Late transfer completed |
| RoundSkipped | round: u16 | Forfeited slot advanced |
| Completed | — | Final slot closes or is skipped |

## Reverts

| Constant | Condition |
|---|---|
| NOT_IMPLEMENTED | Phase 0 vault write entrypoint |
| INVALID_CONFIG | Zero vault class hash, zero organizer or token, capacity below two, or zero contribution |
| WRONG_PHASE | Lifecycle does not allow the call |
| ORGANIZER_ONLY | Caller lacks organizer authority for this configuration call |
| BAD_MEMBER | Invalid or repeated membership action, or caller owes no contribution in this round |
| FULL | Approving would exceed capacity |
| BAD_ORDER | Roster incomplete, permutation invalid, or order invalidated before start |
| WRONG_ROUND | Wrong slot, forfeited payment, closed contribution window, or arrears attempted for an unsettled slot |
| ALREADY_PAID | Round and member pair already paid |
| TOO_EARLY | Before opening or before permissionless partial settlement time |
| EXIT_LOCKED | Active caller already exited or their slot is current or past |
| BAD_AMOUNT | Token balance change differs from required transfer |
| TOKEN_FAILED | Token returns false |

Token reverts, the OZ guard's reentry rejection, ABI decode errors and native deployment failures propagate. The contract defines no withdrawal selector.

## Verification checklist

Checked items are executable Phase 0 tests. Unchecked items must pass against the implemented lifecycle before accepting funds.

- [x] Factory deploys two separate vaults with fixed class hash and correct caller configuration.
- [x] Constructor getters, zero round, empty recipient and unpaid default.
- [x] Public test mint, six decimals, supply and raw balance.
- [ ] Invitation approval, roster changes, permutation checks, start/cancel authorization and immutable order.
- [ ] Deadline boundaries, grace payment, permissionless partial or empty settlement and post-close arrears.
- [ ] Recipient stops contributing after payout. Check reduced pots, no seizure and eventual arrears.
- [ ] Exit before start, future-slot forfeiture, preserved debts and rejected exit after receiving.
- [ ] Double payment in an open round and repeated arrears after completion.
- [ ] Wrong round, insufficient allowance, incorrect token delta and atomic rollback.
- [ ] Attempted out-of-order withdrawal and early settlement leave state and balances unchanged.
- [ ] Malicious token callback during collection, settlement or arrears cannot reenter or collect twice.
- [ ] One base unit and maximum u128 contribution times u16 payer count yield exact u256 pots.
- [ ] Final settlement or skip enters Completed exactly once. Arrears still reach the original recipient.
