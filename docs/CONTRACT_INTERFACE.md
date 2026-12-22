# Savings circle contract interface

The factory deploys and registers individual vaults. Since Phase 1 every constructor, view and all 13 lifecycle writes are executable as specified below; the six-decimal MockUSDC is the testnet token. `NOT_IMPLEMENTED` is no longer raised. The Phase 1 changes from the accepted round-3 review (C-01, C-03, C-04, C-06, C-07 part 1, C-11) are folded into this document and marked with their finding ID.

## Trust boundary

The organizer's account creates the circle and alone configures it during Forming. Each approved member signs consent to the same order and deadlines. Once started, the schedule determines every payee. The factory and vault expose no owner, admin, backup signer, upgrade, pause, withdrawal, rescue or sweep. Deployed bugs can be irreversible. The operator, backend and API credentials must never sign for a user's account. A paymaster only sponsors user-signed calls. Signer mode is **TO VERIFY** in account-provider research.

The MVP is free. Any future software fee is fixed. Membership is by invitation, with no public directory, matching, bidding, lottery, interest, yield or redeemable points. On-chain events and state are public. The invite secret stays off-chain. The organizer checks the requester's address against the private invite before approval. The client only surfaces requests matched to an issued invite. SRC-6 organizer-signed invites binding vault, member and expiry are a later option.

Clients read the vault address from the factory's `CircleCreated` receipt event. The app pins the network, factory address and published vault class hash, checks the deployed vault class, factory registry and configured token before accepting an invite. Publish deployment addresses, class hashes and verified source in STATUS at release. Never show the vault as a deposit address. Direct transfers bypass accounting and cannot be recovered. The Phase 0 classes are for development only.

## Cairo ABI

Both constructors execute once during deployment. Factory storage holds immutable vault class and token, a u64 salt counter starting at zero and a vault-address-to-bool registry. Any caller can use the three factory views without a phase or application error. There is no enumeration function.

```cairo
// CircleFactory
fn constructor(ref self: ContractState, vault_class_hash: ClassHash, token: ContractAddress);
// CircleVault
fn constructor(ref self: ContractState, config: Config);
```

The factory constructor rejects zero class hash or token with `INVALID_CONFIG`. Any account can call `create_circle`. Before deploying, it rejects a zero organizer, a capacity outside 2–30 and a zero contribution with `INVALID_CONFIG`; it then serializes the caller as organizer and the factory's token into Config, deploys with a factory-bound salt and registers the address only upon success. Before consuming a salt or attempting deployment, the factory rejects a zero organizer, a member capacity outside 2–30 inclusive, or a zero contribution with `INVALID_CONFIG`, while any subsequent native deployment error propagates and reverts the salt increment, leaving the registry unchanged. The vault constructor stores its immediate deployer as factory, checks nonzero organizer and token, inclusive capacity 2–30 and positive contribution (`INVALID_CONFIG`), and enters Forming with an empty roster; it keeps these checks for direct deployments. A direct deployment is absent from the registry. The test token exposes public test minting in integer base units.


```cairo
use starknet::{ClassHash, ContractAddress};

pub enum PeriodKind {
    #[default]
    Weekly,
    Monthly,
}

pub enum Phase {
    #[default]
    Forming,
    Active,
    Completed,
    Cancelled,
}

pub struct Config {
    pub organizer: ContractAddress,
    pub token: ContractAddress,
    pub member_capacity: u16,
    pub contribution: u128,
    pub period_kind: PeriodKind,
}

pub const MAX_MEMBERS: u16 = 30;
pub const GRACE_SECONDS: u64 = 86400;

pub struct RoundInfo {
    pub opens_at: u64,
    pub deadline: u64,
    pub closes_at: u64,
    pub recipient: ContractAddress,
    pub required_payers: u16,
    pub payers: u16,
    pub total: u256,
    pub settled: bool,
    pub forfeited: bool,
    pub payout_owed: u256,
}

pub trait ICircleFactory<T> {
    fn vault_class_hash(self: @T) -> ClassHash;
    fn token(self: @T) -> ContractAddress;
    fn is_circle(self: @T, vault: ContractAddress) -> bool;
    fn create_circle(
        ref self: T, member_capacity: u16, contribution: u128, period_kind: PeriodKind,
    ) -> ContractAddress;
}

pub trait ICircleVault<T> {
    fn config(self: @T) -> Config;
    fn organizer(self: @T) -> ContractAddress;
    fn factory(self: @T) -> ContractAddress;
    fn token(self: @T) -> ContractAddress;
    fn phase(self: @T) -> Phase;
    fn size(self: @T) -> u16;
    fn approved_count(self: @T) -> u16;
    fn current_round(self: @T) -> u16;
    fn started_at(self: @T) -> u64;
    fn grace_seconds(self: @T) -> u64;
    fn members(self: @T) -> Array<ContractAddress>;
    fn order_version(self: @T) -> u32;
    fn order_hash(self: @T) -> felt252;
    fn proposed_schedule(self: @T) -> (Array<ContractAddress>, Array<u64>);
    fn is_pending(self: @T, member: ContractAddress) -> bool;
    fn is_member(self: @T, member: ContractAddress) -> bool;
    fn is_confirmed(self: @T, member: ContractAddress) -> bool;
    fn slot_of(self: @T, member: ContractAddress) -> u16;
    fn exit_round(self: @T, member: ContractAddress) -> u16;
    fn required_payers(self: @T, round: u16) -> u16;
    fn payout_owed(self: @T, round: u16) -> u256;
    fn round_info(self: @T, round: u16) -> RoundInfo;
    fn has_paid(self: @T, round: u16, member: ContractAddress) -> bool;
    fn owes(self: @T, round: u16, member: ContractAddress) -> bool;
    fn request_join(ref self: T);
    fn approve_member(ref self: T, member: ContractAddress);
    fn reject_request(ref self: T, member: ContractAddress);
    fn remove_member(ref self: T, member: ContractAddress);
    fn set_payout_order(ref self: T, order: Span<ContractAddress>, deadlines: Span<u64>);
    fn confirm_order(ref self: T, order_version: u32);
    fn start(ref self: T);
    fn leave(ref self: T);
    fn cancel(ref self: T);
    fn contribute(ref self: T, round: u16);
    fn settle_round(ref self: T, round: u16);
    fn release_payout(ref self: T, round: u16);
    fn pay_arrears(ref self: T, round: u16);
}
```

Amounts are six-decimal base units. Enum tags follow declaration order from zero. Dates are UNIX seconds. All vault views allow any caller in any phase. Views taking a round reject `round == 0 || round > size()` with `WRONG_ROUND` before indexing or arithmetic. Other views have no application errors.

## State and views

* Config, deployer and grace never change. `approved_count` counts the approved roster. The address array from `members` is bounded by capacity. The roster keeps a member-to-index map; a Forming removal or departure swaps the last entry into the freed index (approve A, B, C then remove A gives `[C, B]`). `approved_count` and the roster never change after start (C-06). Pending requests give no rights. The organizer follows the same request and approval process to participate.
* Before start, size, start time, cursor and exit rounds are zero. Member flags default false. Approvals/removals maintain the roster, address flags and count. After start the roster and size freeze, so `is_member` continues to include exited members. `exit_round(m)` is the first exempt round, or zero.
* Store a u32 order version, each member's confirmed version, round-to-recipient, member-to-slot and round-to-deadline. Zero is an unset slot or version. A roster invalidation clears the proposed slots/deadlines and reverse lookup (bounded by 30). A subsequent valid proposal sets all three. A version bump logically clears confirmations. `is_confirmed` means a nonzero current version matching the member's recorded version. Clients can verify the displayed proposal against its on-chain OrderSet hash before signing. `order_hash()` returns the stored hash of the current proposal (zero when none) and `proposed_schedule()` returns `(order, deadlines)` in slot order (both empty when none). Both remain readable, frozen, after start (C-03). Since every proposal bumps the version without wraparound, `confirm_order(order_version)` binds consent to exactly that content.
* Store per-round required count, number of collected contributions, collected total, settled flag, forfeited flag and outstanding payout. Store paid flags by (round, member). `round_info` combines these values with the fixed recipient and schedule. `current_round` is the first unsettled round or zero before start/after completion. It never restricts which open rounds can accept contributions. The embedded OZ guard has independent lock storage.

## Lifecycle calls and reverts

These are the Phase 1 access rules. A phase mismatch raises `WRONG_PHASE`; each organizer-only call also checks `ORGANIZER_ONLY`. All round arguments first receive the range check above. ABI decoding failures, native token reverts and OZ guard reentry errors propagate. Money-moving calls can additionally raise `TOKEN_FAILED` or `BAD_AMOUNT` as defined below. Checks run in this order: reentrancy guard, phase, organizer, round range, then each row's preconditions in the order listed. In Forming every round argument fails the phase check first.

| Call | Phase and caller | Preconditions, changes and other errors |
|---|---|---|
| request_join | Forming, applicant | Require nonzero address with neither pending request nor membership (`BAD_MEMBER`). Mark pending. Never changes the version or any consent. |
| approve_member | Forming, organizer | Require pending applicant (`BAD_MEMBER`) and space (`FULL`). Clear request, add to roster, bump version and invalidate order. |
| reject_request | Forming, organizer | Clear a pending request or revert `BAD_MEMBER`. Roster and consent stay valid. |
| remove_member | Forming, organizer | Remove approved member or revert `BAD_MEMBER`. Bump version and invalidate order. |
| set_payout_order | Forming, organizer | Require one permutation of the approved roster of at least two (`BAD_ORDER`), validate deadlines (`BAD_SCHEDULE`), bump version, replace schedule and emit its hash. |
| confirm_order | Forming, approved caller | Require membership (`BAD_MEMBER`), valid proposed order (`BAD_ORDER`) and matching version (`STALE_VERSION`). Record consent. Reconfirming the same version is idempotent. |
| start | Forming, organizer | Require a valid permutation with 2 ≤ approved_count ≤ capacity (`BAD_ORDER`), every member confirmed (`UNCONFIRMED`) and valid first deadline relative to inclusion time (`BAD_SCHEDULE`). Freeze size = approved_count, order and dates. Record start time, initialize each required count, enter Active with cursor 1. |
| leave | Forming or Active, caller | In Forming clear caller's pending request (emit `RequestWithdrawn`, C-07) or approved membership (emit `MemberLeft` with zero) (`BAD_MEMBER` if neither). Only an approved departure bumps the version and invalidates order. In Active require a member who has not exited (`BAD_MEMBER`) and eligible future slot (`EXIT_LOCKED` below). Record exit, update future counts and forfeit own slot. |
| cancel | Forming, organizer | Enter terminal Cancelled. |
| contribute | Active, eligible caller | Require opened (`TOO_EARLY` before opening), unsettled, payable round before close (`WRONG_ROUND` otherwise), eligible payer (`BAD_MEMBER`), unpaid (`ALREADY_PAID`). Collect exactly one contribution, mark paid, increase round payers and total, then close ready rounds in order. |
| settle_round | Active, anyone | Require cursor round (`WRONG_ROUND`) and now ≥ closes_at for a partial payable round (`TOO_EARLY`). Close with actual collections, including zero. Advance as below. |
| release_payout | Active or Completed, anyone | Require settled payable round (`WRONG_ROUND`) and outstanding positive amount (`NOTHING_OWED`). Zero it and transfer that amount to its fixed recipient. A failed call rolls back and can be retried. A round whose owed amount grew after an earlier release (C-01 netting) can be released again. |
| pay_arrears | Active or Completed, eligible caller | Require settled payable round (`WRONG_ROUND`), historical eligibility (`BAD_MEMBER`) and unpaid (`ALREADY_PAID`). Mark paid and transfer exactly one contribution directly to its original recipient. Keep round total, collected payer count and payout_owed unchanged. |

## Schedule, payment and exit predicates

1. The client computes explicit calendar deadlines in the circle's home IANA timezone and displays the date with that zone. Both arrays have length approved_count. Deadlines strictly increase. Weekly spacing is in [7 days − 1 hour, 7 days + 1 hour], monthly in [28 days − 1 hour, 31 days + 1 hour], inclusive. At start require the first deadline ≥ now and its difference from now in [86400, maximum spacing for the kind]. Use checked u64 time math, reject any deadline above u64::MAX − 86400 with `BAD_SCHEDULE`. OrderSet commits to Cairo `poseidon_hash_span` of the concatenated Serde encodings of order and deadlines (length, addresses, length, timestamps). Every approval, removal, approved Forming departure or new order increments the version without wraparound.
2. For valid r, opens_at(1) = started_at, opens_at(r > 1) = deadline(r − 1), closes_at(r) = deadline(r) + 86400. Contribute iff Active, opens_at(r) ≤ now < closes_at(r), unsettled and owes(r,caller). On time iff now ≤ deadline(r); late iff deadline(r) < now < closes_at(r). The late flag is informational. Inclusion timestamp determines the result. At the deadline both neighboring rounds can accept contributions. At close the old round accepts settlement only until settled, then arrears.
3. For an exit, let k be the greatest round whose scheduled opening is ≤ now. In Active, require no previous exit and own slot strictly greater than k and still unsettled. Exit is effective at k + 1. Using the latest scheduled opening prevents a lagging cursor from retroactively forfeiting a round already collecting funds. Preserve debts and collections for rounds ≤ k. Mark the member's slot forfeited, keep its original date/recipient and accept no contributions or arrears for it. There are no refunds. Before confirmation the client shows the exact amount already paid that will not be refunded and the lost payout slot. A member who already received their pot cannot leave. Default relies on social trust and voluntary arrears.
4. Let active(r) be the frozen roster filtered by exit_round(m) == 0 or r < exit_round(m). For forfeited r, eligible(r) is empty. Otherwise eligible(r) = active(r) excluding recipient(r). required_payers(r) is its cardinality including members who have already paid. owes(r,m) iff m is eligible(r) and has_paid(r,m) is false, independent of the current time or settlement status. Recompute affected future counts on exit. A member never owes arrears to themselves.
5. Close strictly in sequence. When a successful contribution fills the head round, record settled and payout_owed = total. Settlement itself makes **zero token calls**. A later round filled during an earlier round's grace waits fully funded until it reaches the head. Whenever the head advances, close consecutive fully funded opened rounds and skip consecutive forfeited rounds in the same transaction, bounded by size. A skip records settled and zero owed and emits RoundSkipped, with no transfer. Also drain ready heads on an Active exit; never close an unopened payable round early. Anyone may settle an opened, fully funded head, including a round with zero required payers. A partial head needs now ≥ closes_at. Last close/skip enters Completed, clears cursor and emits Completed once.
   **Arrears netting (C-01).** When payable round r closes (filled or partial), set owed = total(r). Then for j = 1 … r − 1 in increasing order, while owed ≥ c: if owes(j, recipient(r)), move c from owed to payout_owed(j), set paid(j, recipient(r)) and emit `ArrearsPaid { round: j, member: recipient(r), recipient: recipient(j), amount: c }`. Store payout_owed(r) = owed and emit `RoundSettled` with that net amount. Round totals and payer counts of j stay unchanged, exactly as for `pay_arrears`. This makes no token call, is bounded by 29 iterations, and keeps the invariant vault balance = Σ payout_owed (ignoring untracked direct transfers). Debts that do not fit in owed stay voluntary arrears. A member therefore never collects a pot while owing earlier rounds that the pot can cover.
6. A permissionless app keeper may submit separate settle_round and release_payout transactions, including release retries after completion. Time alone cannot submit a transaction. The final contributor's multicall MAY optimistically append `release_payout` (and `settle_round` if needed) after `contribute` so the pot releases in the same bundle in the common case; however, if that bundle reverts, the client MUST resubmit without `release_payout` (`contribute` / `settle_round` only), and `release_payout` is retried as an independent permissionless transaction. A reverting or blocked recipient must never undo or block the last contributor or round settlement. A blocked recipient can delay their own payout indefinitely. There is no redirection.
   When the head round is past `closes_at`, a member's `contribute` (for a later open round) or `pay_arrears` multicall MAY likewise append, **after** the payment, `settle_round` for each overdue head round in cursor order and then `release_payout` for the rounds those settlements credit. The approve stays exactly one contribution. If that bundle reverts (for example because someone else settled first), the client MUST check `has_paid`, read the state again before rebuilding, and finally submit the payment alone. A STRK20 private identity never bundles these calls.

### Issuer controls (C-04)

Real USDC can pause transfers and blocklist addresses. The vault never catches a token revert; every failing token call rolls back the whole transaction.

1. **Pause** only delays. While paused, `contribute`, `release_payout` and `pay_arrears` revert and leave no state change. Rounds whose window passes while paused settle partially after close; members then owe arrears through no fault of their own and the UI shows "token paused", not "late". After unpause every release and arrears call can be retried.
2. **Blocklisted recipient**: their unreleased `payout_owed` stays in the vault forever, with no redirect, by design (a redirect could evade a sanction). Arrears to them revert. Other rounds keep progressing. See LEGAL_QUESTIONS.
3. **Blocklisted vault**: every unreleased pot and every future contribution is frozen. There is no rescue path (red line 1). The app discloses this before joining.

## Token accounting

Use OZ snake_case IERC20Dispatcher selectors. Clients approve exactly one contribution immediately before contribute or pay_arrears in the member's multicall. For each call, hold the reentrancy lock across all external reads and writes, including the initial balance snapshots. Protect all lifecycle mutations against callbacks. Apply accounting effects before external transfers and roll back effects, events and funds together on failure. Read both balances with balance_of before and after the transfer and require the following deltas separately for each address.

| Operation | Token call | Source delta | Destination delta |
|---|---|---|---|
| Collection | transfer_from(member, vault, c) | member −c | vault +c |
| Release | transfer(recipient, p) | vault −p | recipient +p |
| Arrears | transfer_from(member, recipient, c) | member −c | recipient +c |

A false return raises TOKEN_FAILED. A different delta raises BAD_AMOUNT. c is the configured u128 widened to u256, p is the stored payout_owed. Source and destination are distinct. No division or rounding occurs. A settled total is the sum actually collected before settlement. Untracked transfers cannot increase it.

## Events

The first key is the event selector. Additional keys and data follow the order shown. Address fields use ContractAddress. All rounds and effective_round use u16.

| Event | Additional keys | Data |
|---|---|---|
| CircleCreated (factory) | organizer, vault | — |
| JoinRequested / RequestRejected / RequestWithdrawn / MemberApproved / MemberRemoved | member | — |
| OrderSet | — | order_version: u32, order_hash: felt252 |
| OrderConfirmed | member | order_version: u32 |
| Started | — | started_at: u64 |
| MemberLeft | member | effective_round: u16 (zero in Forming) |
| Cancelled / Completed | — | — |
| Contributed | round, member | amount: u128, late: bool |
| RoundSettled / PayoutReleased | round | recipient: ContractAddress, amount: u256 (RoundSettled: net payout_owed after C-01 netting) |
| ArrearsPaid | round, member | recipient: ContractAddress, amount: u128 |
| RoundSkipped | round | — |

## Verification checklist

Phase 1 test files are in `contracts/tests/` (`forming`, `schedule`, `rounds`, `exits`, `tokens`, `gas`, `scaffold`); `contracts/src/mocks/test_token.cairo` is the test-only pausable, blocklisting and misbehaving ERC-20.

- [x] Invalid constructor branches, capacities 2 and 30, immutable factory configuration, two distinct organizers, indexed CircleCreated receipt and registry excluding direct deployments.
- [x] Forming defaults, bounded round views, unauthorized Forming writes reject without visible state changes or events. Mock mint, balance, supply and six decimals.
- [x] Local devnet deployment, registry lookup, configuration, mint.
- [x] Test organizer authority, pending rejection/removal, invitations, duplicates, full roster, partial-capacity start, every version invalidation, stale/missing consent and cancellation (`forming`).
- [x] Exercise invalid dates, DST, month length, each inclusive spacing limit, start boundaries and overflow. Measure order/start gas at capacity 30 (`schedule`, `gas`).
- [x] Test each opening, deadline, deadline+1, close−1 and close. Pay the next round during grace, including when it fills first. Delay settlement across several openings (`rounds`).
- [x] Test empty, partial and full collections, blocked release with later rounds progressing, retry, repeated release, early or out-of-order settlement and fixed recipient (`rounds`, `tokens`).
- [x] Test two exits over overlapping windows, never-paid member, default after receiving, retained debts, forbidden post-slot exit, consecutive forfeitures, no refunds, self-exemption and post-completion arrears (`exits`, `rounds`).
- [x] Test duplicate payments, insufficient funds/allowance, false returns, wrong deltas and reentry on every token path. Assert atomic rollback of balances and state (`tokens`; snforge's spy also lists events of reverted calls, so event rollback is not asserted in snforge).
- [x] Exercise one base unit, max u128 × max eligible payers, final close/skip and a single completion event. On devnet run a full three-member schedule and partial settlement with arrears netting (`rounds`, `gas`, `scripts/devnet-smoke.sh`).
- [ ] Independent review of executable lifecycle by a different account before any public deployment. **TO VERIFY** for real USDC: deployed class, selectors, blacklist/pause and actual transfer behavior. **TO VERIFY** for the target protocol: calldata/event limits and ability to catch failed inner calls. Correct settlement does not depend on catching one.

## Accepted review findings (Phase 1)

From the independent round-3 review [reviews/F0-contract-review-r3.md](reviews/F0-contract-review-r3.md). Applied in Phase 1 to this document and the code; the code still needs an independent reviewer.

- **C-01 (high)** applied: arrears netting at settlement, see predicate 5. Tests: `rounds::c01_*`, `rounds::release_can_repeat_after_netting_grows_an_earlier_round`, `gas::gas_30_netting_of_29_debts_in_one_settlement`, devnet smoke round 3.
- **C-03 (medium)** applied: `order_hash()` and `proposed_schedule()` views; consent is bound to the version, which identifies exactly one proposal.
- **C-04 (medium)** applied: "Issuer controls" subsection and `tests/tokens.cairo`.
- **C-06 (low)** applied: roster index with swap-and-pop; roster and `approved_count` frozen after start.
- **C-07 (low)** partly applied: `RequestWithdrawn` distinguishes a pending withdrawal from an approved departure. Version and size data in events are not added (views give them).
- **C-08 (low)** applied: per-call gas at 30 members in `tests/gas.cairo` (numbers in `docs/archive/STATUS-history.md`).
- **C-11 (medium)** applied as real tests instead of ignored placeholders, plus the reentrant mock token.
- C-05, C-09 (invite-only on-chain, request spam), C-10 (client start window), C-12..C-14 stay open as client or process items.

## Proposed V2: organizer-signed invites and a rejected list (CircleVaultV2, merged, not deployed)

Status: merged into `main` on 2026-12-04 ([PR #28](https://github.com/binharold/altinginibe/pull/28)). **Not deployed on Sepolia.** The app supports it behind `NEXT_PUBLIC_INVITE_TICKETS`.

- `CircleVaultV2` (`contracts/src/circle_vault_v2.cairo`) is a separate class. It is `CircleVault` with only the join path changed, so `diff src/circle_vault.cairo src/circle_vault_v2.cairo` shows the whole change.
- `CircleVault` (V1) is byte-for-byte unchanged, and so are its deployed vaults and the app's V1 flows.
- The unchanged `CircleFactory` deploys V2 when it is constructed with the V2 class hash; the app would then pin that class.
- `SavingsVault` is unchanged in this proposal.

**Why:**
- C-09 and XR4-1: anyone who knows a vault address can flood it with join requests.
- G4: an invite link can be neither revoked nor expired.
- Audit Bulgu 9: a rejected applicant can apply again.

V2 keeps the circle invite-only on-chain (red line 4). A join request needs a ticket that the organizer signed for the calling account. The ticket and signature become public when used. Only that account can use them. The organizer can cancel every ticket at once, a ticket has an expiry time, and a rejected address stays rejected.

```cairo
pub struct InviteTicket {
    pub vault: ContractAddress,
    pub applicant: ContractAddress,
    pub epoch: u32,
    pub expires_at: u64,
}
pub const MAX_INVITE_SIGNATURE_LEN: u32 = 128;

// CircleVaultV2 embeds the unchanged ICircleVault ABI (request_join() is limited to the
// organizer) and IInvites:
pub trait IInvites<T> {
    fn invite_epoch(self: @T) -> u32;
    fn is_rejected(self: @T, member: ContractAddress) -> bool;
    fn invite_hash(self: @T, ticket: InviteTicket) -> felt252;
    fn request_join_with_ticket(ref self: T, ticket: InviteTicket, signature: Span<felt252>);
    fn revoke_invites(ref self: T);
}
```

**Ticket hash (SNIP-12 revision 1).** The organizer's own account signs the ticket as typed data:

| Part | Value |
|---|---|
| Domain | `name: 'Circle Invite'`, `version: 'v1'` (not '1': some SNIP-12 libraries read a numeric-looking shortstring as a number), `chainId` = the transaction's chain ID, `revision: 1` |
| Type | `"InviteTicket"("vault":"ContractAddress","applicant":"ContractAddress","epoch":"u128","expires_at":"timestamp")` |
| Struct hash | Poseidon(type hash, vault, applicant, epoch, expires_at) |
| Message hash | Poseidon('StarkNet Message', domain struct hash, organizer, struct hash) |

`invite_hash` returns that message hash, so a client can check its own computation. A wallet's `signTypedData` produces the signature. The vault asks the organizer's account to check it with SRC-6 `is_valid_signature(hash, signature)` and accepts only `'VALID'`. That is an external view call into the organizer's own account, made inside the reentrancy guard. The domain name is an identifier like a storage key: it never changes after deployment.

| Call | Phase and caller | Preconditions, changes and other errors |
|---|---|---|
| request_join_with_ticket | Forming, applicant | The V1 checks apply: a nonzero caller with no pending request and no membership (`BAD_MEMBER`). Then the caller must not be rejected (`REJECTED`). A caller other than the organizer needs a ticket with `vault` = this vault, `applicant` = caller, `epoch` = `invite_epoch()` and `now ≤ expires_at`, and a signature of 1 to 128 felts that the organizer's account accepts; anything else reverts `BAD_TICKET`. The organizer needs no ticket (they sign the tickets). Marks the request pending and emits `JoinRequested`. |
| request_join | Forming, organizer only | The organizer's own request, as in V1 (the app's create flow keeps working). Anyone else reverts `BAD_TICKET`. |
| reject_request | Forming, organizer | As in V1, and also marks the address rejected for this vault for good. A rejected address can never request again. |
| revoke_invites | Forming, organizer | Increments `invite_epoch`, so every outstanding ticket stops working. Pending requests and members are unchanged. Emits `InvitesRevoked`. |

Unchanged from V1:
- `leave` in Forming withdraws one's own pending request; that address may request again with a valid ticket.
- `remove_member` does not reject: the organizer may approve the same address again after a new request.
- Money paths, rounds, schedule and exits are unchanged.

| Event | Additional keys | Data |
|---|---|---|
| InvitesRevoked | — | epoch: u32 (the new epoch) |

New errors: `BAD_TICKET`, `REJECTED`.

**V2 verification checklist (`contracts/tests/invites.cairo`):**
- the organizer joins without a ticket, and `request_join()` refuses everyone else;
- a member joins with a valid ticket;
- an expired ticket, another vault's ticket, an old epoch after `revoke_invites`, a bad signature, an empty or oversized signature and a missing ticket all revert `BAD_TICKET`;
- a rejected address reverts `REJECTED`, also with a fresh ticket;
- a withdrawn request can come back;
- only the organizer can revoke, and only while Forming;
- the ticket hash equals starknet.js `typedData.getMessageHash` for a fixed vector, checked on both sides (`app/src/lib/__tests__/inviteTicket.test.ts`);
- a V2 circle then starts like V1, and the 106 V1 tests still pass on the unchanged V1 class.

## Date-locked savings vault (second mode, draft)

The RFP's second mode: "a second mode locks savings until a chosen date". Every member saves the same fixed amount on a fixed schedule, nobody receives anyone else's money, and all contributions stay locked in the vault until one unlock date that every member confirmed on-chain. From that date each member's own total goes back to that member only. **Status: the independent review R10 by a different account ([reviews/R10-savings-vault-review.md](reviews/R10-savings-vault-review.md)) approved this class for devnet and Sepolia with MockUSDC. Deployment status is tracked in [STATUS.md](STATUS.md). The app supports the whole mode (create, join, agree, pay, leave, release): `app/src/lib/savings/`, `app/src/components/savings/`, end to end on devnet in `app/src/lib/__tests__/savingsFlow.devnet.test.ts`. Never for mainnet.**

* **Separate class, unchanged rotating contracts.** `SavingsVault` is a new contract class. `CircleVault` and `CircleFactory` are not modified (their compiled classes stay byte-identical). A savings factory is a second deployment of the **unchanged `CircleFactory`** constructed with the `SavingsVault` class hash: `create_circle(member_capacity, contribution, period_kind)` then deploys a `SavingsVault` with the same `Config`, registers it in that factory and emits the same `CircleCreated`. Clients tell the two modes apart by factory address and vault class hash.
* **Same trust boundary and red lines.** No owner, admin, upgrade, pause, sweep, rescue, early withdrawal or redirect. Tokens leave the vault only through `release_savings(member)`: only to that member, only their own unreleased total, only from `unlock_at` on. No payout order, interest, yield, bidding, lottery or points.
* **Same Forming flow.** Requests, organizer approval, rejection, removal, departure and cancellation behave as in the rotating vault. Instead of a payout order the organizer proposes the contribution deadlines and the unlock date, and every approved member confirms that exact version before start.
* **Errors.** The vault reuses the existing error constants; it adds none.

```cairo
pub const MAX_SAVINGS_ROUNDS: u16 = 60;

pub struct SavingsRoundInfo {
    pub opens_at: u64,
    pub deadline: u64,
    pub payers: u16,
    pub total: u256,
}

pub trait ISavingsVault<T> {
    fn config(self: @T) -> Config;
    fn organizer(self: @T) -> ContractAddress;
    fn factory(self: @T) -> ContractAddress;
    fn token(self: @T) -> ContractAddress;
    fn phase(self: @T) -> Phase;
    fn approved_count(self: @T) -> u16;
    fn members(self: @T) -> Array<ContractAddress>;
    fn is_pending(self: @T, member: ContractAddress) -> bool;
    fn is_member(self: @T, member: ContractAddress) -> bool;
    fn schedule_version(self: @T) -> u32;
    fn schedule_hash(self: @T) -> felt252;
    fn proposed_schedule(self: @T) -> (Array<u64>, u64);
    fn is_confirmed(self: @T, member: ContractAddress) -> bool;
    fn round_count(self: @T) -> u16;
    fn unlock_at(self: @T) -> u64;
    fn started_at(self: @T) -> u64;
    fn current_round(self: @T) -> u16;
    fn exit_round(self: @T, member: ContractAddress) -> u16;
    fn round_info(self: @T, round: u16) -> SavingsRoundInfo;
    fn has_paid(self: @T, round: u16, member: ContractAddress) -> bool;
    fn is_eligible(self: @T, round: u16, member: ContractAddress) -> bool;
    fn saved_of(self: @T, member: ContractAddress) -> u256;
    fn total_saved(self: @T) -> u256;
    fn request_join(ref self: T);
    fn approve_member(ref self: T, member: ContractAddress);
    fn reject_request(ref self: T, member: ContractAddress);
    fn remove_member(ref self: T, member: ContractAddress);
    fn set_schedule(ref self: T, deadlines: Span<u64>, unlock_at: u64);
    fn confirm_schedule(ref self: T, schedule_version: u32);
    fn start(ref self: T);
    fn leave(ref self: T);
    fn cancel(ref self: T);
    fn contribute(ref self: T, round: u16);
    fn release_savings(ref self: T, member: ContractAddress);
}
```

The constructor takes the same `Config` with the same checks as `CircleVault` (`INVALID_CONFIG`), stores its deployer as factory and enters Forming.

### Savings state and views

* `phase()` is derived: a stored Active vault reads as **Completed** once `now ≥ unlock_at`. No transaction is needed for this and there is no Completed event. Every phase check below uses the derived phase.
* `round_count()`, `unlock_at()`, `proposed_schedule()` (`(deadlines, unlock_at)`) and `schedule_hash()` describe the current proposal in Forming (zero or empty when there is none) and are frozen at start. `schedule_version()` increases by one on every `set_schedule`, never wraps, and nothing else changes it. Roster changes do **not** clear the schedule or anyone's consent, because the schedule does not depend on who is in the group. A member who is removed or leaves in Forming loses their recorded confirmation, so a re-approved member must confirm again. `is_confirmed(m)` means a nonzero version equal to m's recorded version.
* `started_at()` is zero before start. `current_round()` is zero unless the derived phase is Active; then it is the greatest round r ≤ round_count with opens_at(r) ≤ now. opens_at(1) = started_at and opens_at(r > 1) = deadline(r − 1).
* `exit_round(m)` is zero or the first round m no longer pays after leaving in Active. For 1 ≤ r ≤ round_count(), `is_eligible(r, m)` is true iff m is approved and (exit_round(m) = 0 or r < exit_round(m)), independent of time and payment. `is_member` keeps exited members after start.
* `has_paid(r, m)`, `round_info(r)` (opens_at, deadline, collected payers and total) and `is_eligible(r, m)` reject `round == 0 || round > round_count()` with `WRONG_ROUND`. Before any proposal round_count() is zero, so all three revert for every round. Other views have no application errors.
* `saved_of(m)` is m's collected and not yet released total; `total_saved()` is the sum over all members. Invariant: vault token balance = total_saved + untracked direct transfers. Direct transfers are never credited and stay in the vault forever (no sweep).

### Savings schedule

1. `set_schedule` takes 1 to 60 deadlines (`BAD_SCHEDULE` otherwise). Each is at most u64::MAX − 86400. They strictly increase with the rotating vault's spacing: weekly [7 days − 1 hour, 7 days + 1 hour], monthly [28 days − 1 hour, 31 days + 1 hour], inclusive.
2. `unlock_at − last deadline` must be in [86400, maximum spacing for the kind], inclusive (`BAD_SCHEDULE`). The last round therefore keeps at least one day for late payment, and a typing mistake cannot lock savings far beyond the schedule.
3. At start the first deadline must be ≥ now and its distance from now in [86400, maximum spacing for the kind] (`BAD_SCHEDULE`), as in the rotating vault.
4. `ScheduleSet` commits to Cairo `poseidon_hash_span` of the Serde encoding of the deadlines (length, timestamps) followed by unlock_at.

### Savings calls and reverts

Checks run in this order: reentrancy guard, phase, organizer, round range, then each row's preconditions in the order listed.

| Call | Phase and caller | Preconditions, changes and other errors |
|---|---|---|
| request_join, approve_member, reject_request, remove_member, cancel | As in the rotating vault | Same checks and events, except that approving or removing a member never changes the schedule or its version. |
| leave | Forming or Active, caller | Forming: as in the rotating vault (a pending request is withdrawn with `RequestWithdrawn`; an approved member leaves with `MemberLeft` and zero; `BAD_MEMBER` if neither); the schedule stays. Active: require an approved member who has not exited (`BAD_MEMBER`). Let k be the greatest round with opens_at(k) ≤ now; require k < round_count (`EXIT_LOCKED`). Set exit_round = k + 1 and emit `MemberLeft`. Nothing is refunded early: money already saved stays locked until unlock_at and is then released like everyone else's. |
| set_schedule | Forming, organizer | Validate (`BAD_SCHEDULE`), replace the proposal, bump the version and emit `ScheduleSet`. |
| confirm_schedule | Forming, approved caller | Require membership (`BAD_MEMBER`), a proposal (`BAD_SCHEDULE`) and the current version (`STALE_VERSION`). Record consent. Reconfirming the same version is idempotent. |
| start | Forming, organizer | Require at least two approved members (`BAD_MEMBER`), a proposal (`BAD_SCHEDULE`), every approved member confirmed on the current version (`UNCONFIRMED`) and valid first-deadline timing (`BAD_SCHEDULE`). Record the start time, freeze roster and schedule, enter Active. |
| contribute | Active (now < unlock_at), eligible caller | Require an opened round (`TOO_EARLY`), an eligible caller (`BAD_MEMBER`) and no earlier payment for that round (`ALREADY_PAID`). Collect exactly one contribution; mark paid; add it to the round's payers and total, to saved_of(caller) and to total_saved. Late payment (deadline < now) is accepted until unlock_at and flagged in the event. Nobody can pay a round before it opens. |
| release_savings | Active or Completed, anyone | Require now ≥ unlock_at (`TOO_EARLY`) and saved_of(member) > 0 (`NOTHING_OWED`). Set it to zero, reduce total_saved and transfer exactly that amount to `member`. The funds can go nowhere else. A failed call rolls back and can be retried. |

Late payment, non-payment and exit only change what a member has saved; nobody else's balance depends on them. Issuer controls work as in the rotating vault, with one difference for contributions: a contribution that fails during an issuer pause can be retried after unpause only while now < unlock_at. If the pause spans unlock_at, that contribution can never be made, because from unlock_at the derived phase is Completed and `contribute` reverts with `WRONG_PHASE` (checked before the round range). The unlock date stays as confirmed; there is no extension. Funds already saved stay owed to their member and can be released with `release_savings` after unpause. A blocklisted member's savings stay in the vault with no redirect; a blocklisted vault freezes everything with no rescue.

### Savings token accounting and events

Same rules as [Token accounting](#token-accounting): exact `balance_of` deltas on both sides (`BAD_AMOUNT`), `TOKEN_FAILED` on a false return, the reentrancy lock held across all reads and writes, effects before transfers.

| Operation | Token call | Source delta | Destination delta |
|---|---|---|---|
| Collection | transfer_from(member, vault, c) | member −c | vault +c |
| Release | transfer(member, s) | vault −s | member +s |

s is saved_of(member) at release time.

| Event | Additional keys | Data |
|---|---|---|
| JoinRequested / RequestRejected / RequestWithdrawn / MemberApproved / MemberRemoved | member | — |
| ScheduleSet | — | schedule_version: u32, schedule_hash: felt252 |
| ScheduleConfirmed | member | schedule_version: u32 |
| Started | — | started_at: u64 |
| MemberLeft | member | effective_round: u16 (zero in Forming) |
| Cancelled | — | — |
| Contributed | round, member | amount: u128, late: bool |
| SavingsReleased | member | amount: u256 |

### Savings verification checklist

Tests: `contracts/tests/savings_common.cairo` (fixtures), `savings_forming.cairo`, `savings_rounds.cairo`, `savings_tokens.cairo`.

- [x] Deployment through the unchanged factory, registry, constructor checks, Forming defaults and bounded round views.
- [x] Organizer-only calls, roster changes that keep the schedule and consent, schedule validation at every inclusive bound, hash commitment, stale and missing consent, start conditions and cancellation.
- [x] On-time, late and catch-up payments, payment before a round opens, double payment, non-members, non-payment, a member who stops paying, exit rules, release timing, release by anyone to the member only, double release and the final round up to unlock.
- [x] One base unit, max u128 contributions, 60 rounds and 30 members, conservation after every step, direct transfers left untracked.
- [x] False returns, wrong deltas, insufficient funds, reentry from every token callback and from the balance snapshot, pause, blocklisted member and blocklisted vault.
- [x] Local devnet end to end (`scripts/devnet-smoke-savings.sh`, also run by `scripts/verify.sh e2e`): deployment through the unchanged factory, consent, late payment, exit, refused early release, release by anyone, empty vault.
- [x] Independent review by a different account: R10 ([reviews/R10-savings-vault-review.md](reviews/R10-savings-vault-review.md)) approved the class for devnet and Sepolia with MockUSDC (never mainnet).
- [ ] App support (create, home, release screens).
