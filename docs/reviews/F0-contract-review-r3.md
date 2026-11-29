# F0 contract review, round 3

Reviewer: independent account (not the author). Scope: the `ai-panel/eae63fec-3-2` branch merged into this branch. Files reviewed: `docs/CONTRACT_INTERFACE.md`, `contracts/src/*`, `contracts/tests/scaffold.cairo`, `docs/reviews/F0-review-response.md`, `docs/archive/notes/r3-contracts.md`, `scripts/devnet-smoke.sh` and the contract entries in `docs/DECISIONS.md`. No code was changed.

## Runs

| Command | Result |
|---|---|
| `scripts/verify.sh contracts` | OK: `scarb fmt --check`, `scarb build` and `snforge test` all pass, 12 passed, 0 failed, 0 ignored (about 6 s) |
| `scripts/devnet-smoke.sh` (starknet-devnet 0.12.0) | All 8 steps PASS (about 3 s): build, devnet, declare, deploy, two vaults, config/phase views, mint, `contribute` reverts `NOT_IMPLEMENTED` |

The executable surface is small: the constructors, the factory registry, the views and MockUSDC. All 13 lifecycle writes panic with `NOT_IMPLEMENTED` (`contracts/src/circle_vault.cairo:264-304`). Most of this review is therefore about the specification that Phase 1 will implement.

## Red lines

| Red line | Verdict | Evidence |
|---|---|---|
| No admin, backdoor, upgrade or sweep | Pass | Neither contract has an owner, an upgrade component, a pause, a rescue or a withdrawal selector (`circle_factory.cairo`, `circle_vault.cairo`). The spec states this in `CONTRACT_INTERFACE.md:7`. The only token-moving paths in the spec are collection, release to the fixed recipient, and arrears to the original recipient (`CONTRACT_INTERFACE.md:158-162`). |
| Organizer controls but cannot drain | Pass | Organizer powers exist only in Forming (approve, reject, remove, set order, start, cancel). No vault funds exist in Forming. In Active the organizer has no role (`CONTRACT_INTERFACE.md:129-143`). |
| Fixed fee only, free MVP | Pass | No fee anywhere in the code or the ABI. `CONTRACT_INTERFACE.md:9` says any future fee is fixed. |
| Order set upfront, no lottery | Pass | The order is proposed by the organizer, every member consents to a version, and the order freezes at start (`CONTRACT_INTERFACE.md:135-137`). There is no randomness. |
| Invite only, no discovery | Pass with notes | There is no enumeration view, and `is_circle` is a point lookup (`circle_factory.cairo:45`). `request_join` is permissionless, but approval gates it. See C-05 and C-09. |
| No bidding | Pass | There is no bid, auction or swap selector. |
| No yield, credit or points | Pass | There are no external protocol calls other than the fixed ERC-20. No interest, no points. |

## Decisions D1-D12

`docs/DECISIONS.md` does not label these as D1-D12. I mapped them to `docs/archive/notes/r3-contracts.md` and the response table.

| # | Decision | In spec | In skeleton | Note |
|---|---|---|---|---|
| D1 | release_payout separate from contribute | Yes (`:142`, `:151-152`) | Selector only | Correct fix for F-01 |
| D2 | Per-round state | Yes (`:123`) | Storage maps `circle_vault.cairo:33-39` | Good |
| D3 | On-chain order and schedule confirmed by all | Yes (`:122`, `:136-137`) | `order_version`, `confirmed_version` storage, `is_confirmed` view | The preimage is not readable on-chain (C-03) |
| D4 | Explicit calendar deadlines | Yes (`:147`) | `deadlines` map, `round_info` | Good |
| D5 | MAX_MEMBERS = 30 | Yes (`:52`, `:24`) | Enforced and tested at 2, 30, 1 and 31 | Gas at 30 not measured (C-08) |
| D6 | Token fixed per factory, plus `is_circle` | Yes (`:15`, `:24`) | Implemented and tested | Good |
| D7 | Reject and remove | Yes (`:133-134`) | Selectors only | No roster index storage (C-06) |
| D8 | Recipient exempt from own round | Yes (`:150`) | `owes` view (`circle_vault.cairo:254-263`) | Good |
| D9 | Views and keys | Yes (`:77-99`, `:166-182`) | Views and `#[key]` fields implemented, raw keys tested for CircleCreated | See C-03 and C-07 |
| D10 | u16 rounds | Yes (`:168`) | Everywhere | Good |
| D11 | Trust boundary | Yes (`:5-11`) | Not applicable | Signer mode still TO VERIFY |
| D12 | Permissionless keeper | Yes (`:152`) | Not applicable | Good |

The decisions are captured in the spec. `docs/DECISIONS.md` still contains the superseded round-1 contract decisions (C-02).

## Scenario coverage

| Scenario | Spec defines behaviour | Test in skeleton |
|---|---|---|
| Late payment | Yes, `:148` (window, informational late flag) | No |
| Never paying | Yes, `:141`, `:151` (partial settle after close, voluntary arrears) | No |
| Recipient stops paying after payout | Yes, `:149` ("social trust and voluntary arrears") | No |
| Defaulter receives a full pot before paying | Not addressed (C-01) | No |
| Leaving | Yes, `:138`, `:149-150` | No |
| Double payment | Yes, `ALREADY_PAID` `:140`, `:143` | No |
| Wrong amount | Yes, no caller amount, delta checks `:156-164` | No |
| Out-of-order release or settle | Yes, `:141-142`, `:151` | No |
| Reentrancy through ERC-20 | Yes, `:156` (guard around all external calls) | No |
| Rounding | Yes, no division `:164` | No |
| Closing the final round | Yes, `:151` (Completed once, release and arrears after completion) | No |
| USDC blacklist or pause on a recipient | Partly, `:152` (delay, no redirection) | No (C-04) |
| Griefing via join, leave, order reset | Partly, F-03 response (pending withdrawal does not bump version) | No (C-09) |
| 30-member gas and steps | Open checklist `:190` | No (C-08) |
| Timestamp tolerance | Yes, `:148` (inclusion time, late flag informational) | No (C-10) |
| Events sufficient to rebuild state | Mostly (C-03, C-07) | Only CircleCreated keys |

The spec now defines behaviour for every scenario in the brief except C-01. The test file has 12 tests, and all of them cover the constructors, views and the `NOT_IMPLEMENTED` stubs. None is a todo or `#[ignore]` placeholder for the lifecycle scenarios (C-11).

## Findings

| ID | Severity | Location | Summary |
|---|---|---|---|
| C-01 | high | `docs/CONTRACT_INTERFACE.md:142`, `:149-150` | A member who never paid can still collect a full pot |
| C-02 | medium | `docs/DECISIONS.md:15`, `:19-21`, `:36` | DECISIONS.md contradicts the current spec (push payout, token parameter, 30-day month) |
| C-03 | medium | `docs/CONTRACT_INTERFACE.md:122`, `:174`; `contracts/src/circle_vault.cairo:230-249` | The proposed order and deadlines cannot be read on-chain before start |
| C-04 | medium | `docs/CONTRACT_INTERFACE.md:152`, `:196` | Behaviour under USDC pause, recipient blacklist and vault blacklist is not fully specified |
| C-05 | low | `docs/CONTRACT_INTERFACE.md:131`, `:9` | Invite-only is enforced only off-chain, and anyone can spam `request_join` |
| C-06 | low | `contracts/src/circle_vault.cairo:22-26`, `:196-202`; `docs/CONTRACT_INTERFACE.md:120-121` | Roster removal has no index map, and `members()` uses `approved_count` instead of `size` after start |
| C-07 | low | `docs/CONTRACT_INTERFACE.md:173`, `:177` | Events do not distinguish pending withdrawal from approved departure, and do not carry version bumps |
| C-08 | low | `docs/CONTRACT_INTERFACE.md:190` | Gas and steps at 30 members are unmeasured |
| C-09 | low | `docs/CONTRACT_INTERFACE.md:131-138` | Join, leave and reset loops are bounded only by organizer patience |
| C-10 | low | `docs/CONTRACT_INTERFACE.md:137`, `:147` | The first-deadline window at start can expire while members are confirming |
| C-11 | medium | `contracts/tests/scaffold.cairo` (whole file) | No placeholder tests for the lifecycle scenarios |
| C-12 | info | `docs/CONTRACT_INTERFACE.md:149-150` | After an exit, later recipients receive smaller pots, and the UI must disclose this |
| C-13 | info | `contracts/src/circle_factory.cairo:24-30`, `:66-67` | Factory events allow anyone to list all circles and their organizers |
| C-14 | info | `scripts/verify.sh:49-66`, `scripts/ci/github-ci.yml` | The devnet smoke test is not part of verify, and CI is not active |

### C-01 (high): a member who never paid can still collect a full pot

`release_payout` (`CONTRACT_INTERFACE.md:142`) pays `payout_owed` to the fixed recipient without checking whether that recipient owes anything. `owes` and arrears are purely voluntary (`:143`, `:149`).

Scenario: 10 members, slot 8 is Mallory. Mallory pays nothing in rounds 1-7. Each of those rounds settles one contribution short, and each of those recipients loses `c`. Round 8 opens, the other 9 members pay, and anyone (the keeper) calls `release_payout(8)`. Mallory receives `9c` having paid `0`, then stops. Social trust alone handles "the recipient stops paying after payout". But a defaulter who has not received the pot yet is something the contract can enforce without any debt, interest or admin.

Fix (pure accounting, no extra token calls, no admin): at settlement of round r, or at the start of `release_payout(r)`, for each earlier settled payable round j < r where `owes(j, recipient(r))` is true, move `c` from `payout_owed[r]` to `payout_owed[j]`, set `paid[(j, recipient)] = true` and emit `ArrearsPaid { round: j, member: recipient(r), recipient: recipient(j), amount: c }`. Each earlier recipient then gets the money through their own `release_payout(j)` retry. A blocked earlier recipient therefore cannot block round r. The loop is bounded by 29. `release_payout` must accept a round whose owed amount grew after an earlier release. The spec already allows that ("outstanding positive amount"), so state it explicitly. Add tests: a defaulter's payout is reduced by exactly `k × c`, the earlier recipients' owed amounts increase, the totals are conserved, and the vault balance equals the sum of `payout_owed`.

A weaker option is to block release until the recipient pays arrears. Do not use it: if the recipient never pays, the pot stays locked in the vault forever.

### C-02 (medium): DECISIONS.md contradicts the spec

`docs/DECISIONS.md:15` says `create_circle(token, member_count, ...)`. `:20` says "Pot is pushed to the round recipient when the last contribution lands". `:36` says "monthly = 30 days". `:21` gives the old exit rule. Every one of these has been superseded (D1, D4, D6, F-09). A Phase 1 implementer who reads DECISIONS first could reintroduce the F-01 blocker (a stuck circle).

Fix: add dated lines that supersede each of these entries and point to `CONTRACT_INTERFACE.md`. For example: "2026-11-29 | contracts | Supersedes 11-28 push payout: settlement makes no token call, release_payout is separate (F-01)." Do the same for the token parameter, the 30-day period and the exit rule. Keep the history, but mark the old lines "superseded".

### C-03 (medium): the proposed schedule is not readable on-chain before start

In Forming, `size() == 0`, so `round_info`, `has_paid` and every other round view revert with `WRONG_ROUND` (`circle_vault.cairo:160-162`, tested in `scaffold.cairo:200-220`). `OrderSet` carries only `order_version` and `order_hash` (`CONTRACT_INTERFACE.md:174`). `slot_of` gives the order, but the proposed deadlines exist only in the calldata of the `set_payout_order` transaction. To show a member what they are consenting to, the client must get the preimage from our backend or a full-node trace. If our service is down or gone, members cannot see the dates they are asked to sign. That weakens D3 (on-chain consent) and the "events and views rebuild state" goal.

Fix: add the view `proposed_schedule() -> (Array<ContractAddress>, Array<u64>)` (bounded by 30, valid in any phase, empty when invalidated) and `order_hash() -> felt252` stored at `set_payout_order`. Alternatively, include `order: Span<ContractAddress>, deadlines: Span<u64>` in the `OrderSet` data (at most 62 felts plus 2 length prefixes, which is well inside event limits). Then `confirm_order` can also take `order_hash` and revert `STALE_VERSION` if it differs, which binds consent to content and not only to a counter.

### C-04 (medium): pause and blacklist behaviour is incomplete

The spec covers a reverting recipient: "a blocked recipient can delay their own payout indefinitely. There is no redirection" (`:152`). Three cases are not written down:

1. Token paused for a whole round window. Every `contribute` reverts, and the round settles partial or at zero after close. Every member becomes "owing" through no fault of their own, and the recipient gets their money only through arrears, one transfer at a time.
2. Recipient permanently blacklisted. The pot stays in the vault forever. That is deliberate: a recipient-chosen redirect would help evade an issuer sanction and creates legal exposure. But it must be a written decision, not an accident.
3. Vault address blacklisted. Every unreleased pot and every future contribution is frozen, with no rescue path (red line 1).

Fix: add a short "Issuer controls" subsection at `:152`. It should state: (1) a pause only delays; `release_payout` and `pay_arrears` can be retried after unpause; the app keeper retries; the UI shows "token paused" rather than "late". (2) A blacklisted recipient keeps an unreleased credit forever, with no redirect, by design. (3) A blacklisted vault freezes all funds; disclose this before joining. Add a mock token with `pause` and `blacklist` switches (test-only, deployed directly, not through the factory) and tests: release reverts and later rounds still progress; release succeeds on retry after unpause; arrears to a blacklisted recipient revert without changing state. Add both cases to `docs/LEGAL_QUESTIONS.md` (who owns a pot that is frozen for a sanctioned member).

### C-05 (low): invite-only is enforced only off-chain

`request_join` accepts any nonzero caller (`:131`). Invite-only depends on the organizer checking an off-chain secret (`:9`). That is acceptable for the MVP and does not break red line 4, because approval is required. But it leaves a public write surface on every vault, and it adds two calls (request, approve) where one would do.

Fix (Phase 1, simpler than SRC-6): drop `request_join`. Let the organizer call `add_member(member)` after the invitee shares their address through the invite link, and let the member's `confirm_order` serve as their on-chain consent to join. Outsiders then have no write path at all in Forming. If request/approve is kept, keep the client filter, and see C-09.

### C-06 (low): no roster index, and `members()` uses the wrong counter after start

The storage has `roster: Map<u16, ContractAddress>` and `approved_count` (`circle_vault.cairo:22-26`), but no member-to-index map. `remove_member` and Forming `leave` must find the member's index to swap-and-pop. Without a reverse map that is a linear scan, and the spec does not say how compaction works (`CONTRACT_INTERFACE.md:120-121`). `members()` iterates `0..approved_count` (`circle_vault.cairo:198`). After start the spec says the roster and size freeze, but it does not say whether an Active `leave` decrements `approved_count`. If it does, `members()` silently drops the last roster entry.

Fix: add `roster_index: Map<ContractAddress, u16>` (stored as index + 1, so zero means absent). Specify swap-and-pop on removal. Specify that `approved_count` never changes after start, and make `members()` iterate `size` once Active. Test approve A, B, C, remove B, and check that `members() == [A, C]` in some documented order.

### C-07 (low): event gaps for rebuilding state

1. `MemberLeft` with `effective_round = 0` (`:177`) is used both for a pending applicant withdrawing and for an approved member leaving. Only the second bumps the version. An indexer cannot tell them apart without replaying the earlier events.
2. Approve, remove and approved departure bump `order_version`, but no event carries the new version, so clients must poll the view.
3. `Started` carries no `size`, and `RoundSettled` carries no `payers`.

Fix: emit `RequestWithdrawn { member }` for a pending withdrawal. Add `order_version: u32` to the data of `MemberApproved`, `MemberRemoved` and Forming `MemberLeft`. Add `size: u16` to `Started` and `payers: u16` to `RoundSettled`. Then add an indexer test that replays the spy events of a full three-member run and compares the result with the views.

### C-08 (low): gas and steps at 30 members

The heaviest planned paths are `set_payout_order` (30 addresses plus 30 deadlines, permutation check, clearing up to 30 stale slots), `start` (30 required-count writes), an Active `leave` (recomputing up to 29 future counts), and a `contribute` that cascades through up to 30 ready or forfeited rounds (`:151`). With C-01, release adds up to 29 accounting moves. Nothing has been measured (`:190` unchecked).

Fix: add snforge tests at capacity 30 for each of these worst cases, record the l2_gas reported by `snforge test`, and write the numbers into STATUS. Make the test fail if a measured value exceeds a stated fraction (for example half) of the current Starknet per-transaction limit taken from the versioned constants. Do not lower `MAX_MEMBERS` unless a measurement requires it.

### C-09 (low): griefing loops in Forming

A rejected applicant can call `request_join` again immediately, indefinitely (`:131-133`). Each call emits `JoinRequested`. An approved member can leave and be re-approved, and each cycle bumps the version and forces all members to reconfirm. The second loop needs the organizer's cooperation, and no funds are at risk in Forming. But a spammer can bury real requests.

Fix: either C-05 (remove `request_join`), or add `rejected: Map<ContractAddress, bool>` so that a rejected address gets `BAD_MEMBER` on the next request until the organizer approves it directly. Add a test that 50 pending requests do not change `order_version` or any `is_confirmed`.

### C-10 (low): the start window can expire while members confirm

At start, the first deadline must be between 1 day and the maximum spacing (7 days + 1 hour, or 31 days + 1 hour) after inclusion time (`:147`). Members confirm over several days. For a weekly circle, if confirmation takes longer than about six days, `start` reverts `BAD_SCHEDULE`. The organizer must then propose new dates, which bumps the version, and everyone must confirm again.

Fix: no contract change is needed. The spec should tell the client to propose a first deadline close to the maximum, to show "start before <date>" to the organizer, and to warn when less than 24 hours of start window remain. Add boundary tests for `deadline1 - now` equal to 86399, 86400, max and max + 1.

### C-11 (medium): no placeholder tests for the lifecycle scenarios

The brief accepts todo or ignored tests, but `contracts/tests/scaffold.cairo` has none for late payment, never paying, recipient default, leaving, double payment, wrong amount, out-of-order release, reentrancy, rounding, final close, pause or blacklist. The checklist at `CONTRACT_INTERFACE.md:189-196` is the only trace. Because there is no admin key, a scenario forgotten in Phase 1 cannot be fixed after deployment.

Fix: add `contracts/tests/lifecycle.cairo` with one `#[test] #[ignore]` function per scenario in the table above (including C-01 and C-04), each with a doc comment naming the spec line it checks. The `ignored` count in `snforge test` then gives Phase 1 a visible to-do list. Add a malicious ERC-20 mock that reenters `contribute`, `release_payout` and `pay_arrears` from `transfer` and `transfer_from`, to be deployed directly (the factory token is fixed).

### C-12 (info): exits shrink later pots

After an Active exit, `required_payers` drops for every later round (`:150`). Members with late slots, who paid full contributions into earlier pots, receive `(n − 1 − exits) × c`. The leaver also gets no refund (`:149`). Both follow from the rules and are not bugs, but users will feel them.

Fix: the home screen should show "expected pot" and update it after each exit. The leave dialog already discloses the non-refunded amount (F-24). The forfeiture is also in LEGAL_QUESTIONS (penalty clauses).

### C-13 (info): on-chain discovery through factory events

`CircleCreated { #[key] organizer, #[key] vault }` (`circle_factory.cairo:24-30`) lets anyone call `starknet_getEvents` on the factory and list every circle and every organizer address. Contract deployments are public on Starknet anyway, so this cannot be fully hidden. It does not break red line 4, because the product has no listing and joining needs approval.

Fix: never put a circle name, phone number or any other metadata on-chain. Keep the app free of any "browse circles" feature. With C-05, discovery no longer gives a write path. STRK20 privacy is already planned as a later version.

### C-14 (info): verify and CI

`scripts/verify.sh contracts` runs fmt, build and snforge, but not `scripts/devnet-smoke.sh`. The CI workflow is staged at `scripts/ci/github-ci.yml` and is not in `.github/workflows`, so CI is not active.

Fix: add an optional `verify.sh devnet` target that skips when starknet-devnet is absent. Move the workflow into place when the person who owns repository settings agrees.

## If the payout recipient runs away

In the MVP this is handled by social trust, as the spec says (`:149`). C-01 is the one contract change that is clearly worth making: a member cannot collect a pot while they still owe earlier rounds. After the payout, the contract cannot force anyone to pay without introducing debt, collateral seizure by an admin or interest, and all of these are out. Options for the next version that are not debt or interest:

1. **Later slots for new or unvouched members.** The organizer marks members as "known" or "new". The order validation (or only the client) requires that new members take slots in the second half. By the time they receive the pot they have already paid most of their contributions, so a run-away costs the group less.
2. **Organizer-set deposit, returned in full at the end.** Each member locks a fixed deposit (for example one contribution) at start. It earns nothing and is not lent out. It is returned in full to each member when the circle completes. A member who stopped paying after their payout has the missed contributions taken from their own deposit and routed to the affected recipients through the C-01 accounting. The rule must be fixed and confirmed by all at start, with no organizer discretion. A legal check is needed on whether holding deposits changes the regulatory picture.
3. **In-group-only reputation.** A circle's history (paid on time, late, defaulted) is shown only to members of circles the person later joins, and only if they share it themselves. It is never a public score, never tradable and never redeemable.
4. **Social vouching.** An existing member vouches for a newcomer when the organizer adds them. The voucher's name is shown next to the newcomer's in the group. The voucher stakes reputation only, not money, so this is not a guarantee or credit.
5. **Recipient-last for the organizer's own unknown invitees.** Simpler than option 1: any member added without a voucher must take a slot after all vouched members.

None of these has been tested with users, and no default rates or success figures are claimed here.

## Verdict

The round-3 spec satisfies every red line and captures all twelve decisions. The scaffold builds, its 12 tests pass and the devnet smoke test passes. Before Phase 1 starts, fix C-01 in the spec and add the C-11 placeholder tests. Fix C-02 and C-03 before any UI work relies on the schedule. The remaining findings can be handled during Phase 1.
