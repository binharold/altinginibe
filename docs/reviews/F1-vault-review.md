# Phase 1 Independent Security Review — CircleVault & CircleFactory

- **Reviewed branch / commit:** `ai-panel/5dc90be5-1-2` (`ceea92d`, fast-forward merged into review branch)
- **Files audited:** `contracts/src/circle_vault.cairo`, `contracts/src/circle_factory.cairo`, `contracts/src/interfaces.cairo`, `contracts/src/errors.cairo`
- **Single source of truth:** `docs/CONTRACT_INTERFACE.md` (same commit) and product red lines in `AGENTS.md`
- **Baseline check:** `scripts/verify.sh contracts` — PASS (`scarb fmt --check`, `scarb build`, `snforge test`: 68 passed, 0 failed)

## Verdict

**MERGE OK** — 0 High, 0 Medium, 1 Low, 3 Info.

No blocking security, accounting, or specification-compliance issues were found in the Phase 1 vault or factory contracts. All 13 lifecycle writes, 24 vault views, 4 factory functions, 17 events, and 16 error codes match `docs/CONTRACT_INTERFACE.md`. Token accounting, reentrancy protection, C-01 arrears netting, active exits, and `drain()` invariants hold under adversarial analysis.

---

## Findings

| ID | Severity | Location | Concrete Scenario | Suggested Minimal Fix |
|---|---|---|---|---|
| **F1-01** | **Low** | `contracts/src/circle_vault.cairo:326-350`, `295-322` | At `MAX_MEMBERS = 30`, if rounds 1–14 settle partially with `m(16)..m(30)` unpaid, round 15 stays unsettled with `m(16)..m(30)` unpaid, and rounds 16–30 are all fully funded before `settle_round(15)` is called, a single `settle_round(15)` call drains all 15 queued full rounds and performs `15 × 15 = 225` C-01 nettings (242 events: 16 `RoundSettled` + 225 `ArrearsPaid` + 1 `Completed`). Local PoC measured **166,658,920 Sierra gas** — 8× higher than the 20,974,430 gas benchmark currently in `tests/gas.cairo`. Still within the 500M test budget (33.3%) and 1B `execute_max_sierra_gas` (16.7%), so safe at 30 members, but `MAX_MEMBERS` must not be raised without bounding `drain()`. | Add the 15×15 cascade test (PoC below) to `contracts/tests/gas.cairo` and record the 166.7M figure in `docs/STATUS.md`. Keep `MAX_MEMBERS <= 30`. Target-chain per-tx event limits for 242 events: **TO VERIFY**. |
| **F1-02** | **Info** | `contracts/src/circle_vault.cairo:298-318` | Inside `close_round`'s `for j in 1..round` loop, line 314 re-reads the 5-field `self.config.read().contribution` on every netted debt even though `config.contribution` was already loaded on line 298. Additionally, `owes_internal(@self, j, recipient)` re-reads `approved(recipient)` and `exit_round(recipient)` on every iteration (up to 435 times in a 29-round cascade), even though for any non-forfeited `round`, `recipient` is guaranteed approved with `exit_round == 0` and `recipient != recipients(j)`. | Cache `let contribution = self.config.read().contribution;` on line 298 and reuse it on line 314. Optionally leave `owes_internal` as-is for readability since gas is well within budget. |
| **F1-03** | **Info** | `contracts/src/circle_vault.cairo:449-451` | If an applicant calls `request_join()` during `Forming` and is neither approved nor rejected before `start()` or `cancel()`, `is_pending(member)` continues to return `true` in `Active`, `Completed`, and `Cancelled`. No on-chain privilege is granted (`requests` is only checked in `Forming`), but a frontend displaying pending requests could show stale requests if it does not gate on `phase() == Phase::Forming`. | Either gate pending-request UI on `phase() == Phase::Forming`, or change `is_pending` to `self.phase.read() == Phase::Forming && self.requests.read(member)` (if desired in a future doc+code revision). |
| **F1-04** | **Info** | `contracts/src/circle_vault.cairo:702-716` | `settle_round` checks `round == self.current_round.read()` and calls `close_round(ref self, round)` without an explicit local `assert(!self.settled.read(round) && !self.forfeited.read(round), WRONG_ROUND)`. This is safe because `start()` initializes `current_round = 1` (unsettled, unforfeited) and every transition that settles or forfeits a round (`contribute`, `leave`, `settle_round`) immediately calls `drain()`, which advances `current_round` past all settled and forfeited heads. | Optional defense-in-depth: add `assert(!self.settled.read(round) && !self.forfeited.read(round), WRONG_ROUND);` in `settle_round` so safety does not rely solely on a global invariant. |

### F1-01 PoC Test Sketch (verified locally, not committed)

Executed locally against `contracts/tests/gas.cairo` (`snforge test gas_30_cascade_15x15`), measured **166,658,920 Sierra gas** (`PASS`, under the 500,000,000 budget):

```cairo
#[test]
fn gas_30_cascade_15x15_nettings() {
    // Rounds 1..15: m(16)..m(30) do not pay (each owes 15 rounds).
    // Rounds 1..14 settle partially; round 15 stays unsettled while rounds 16..30
    // are all fully funded. settle_round(15) drains rounds 16..30 and executes
    // 15 * 15 = 225 C-01 arrears nettings in one transaction.
    let e = active30(1);
    let skip = array![16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30];
    let mut r = 1_u16;
    while r <= 14 {
        warp(opens(r));
        pay_all_except(@e, r, skip.span());
        warp(closes(r));
        settle(@e, r);
        r += 1;
    }
    warp(opens(15));
    pay_all_except(@e, 15, skip.span());
    r = 16;
    while r <= 30 {
        warp(opens(r));
        pay_all(@e, r);
        r += 1;
    }
    let g = get_available_gas();
    settle(@e, 15);
    check("settle_round(15) + drain 15 full rounds + 225 nettings + Completed", g);
    assert_eq!(e.vault.phase(), Phase::Completed);
    assert_eq!(e.vault.payout_owed(1), 29);
    assert_eq!(e.vault.payout_owed(30), 14);
    assert_conserved(@e);
}
```

A second local cascade PoC (`settle_round(1)` draining 29 queued full rounds with 29 nettings and 435 `owes_internal` iterations) measured **105,258,530 Sierra gas** (`PASS`).

---

## Product Red-Lines Checklist

| # | Red Line (`AGENTS.md`) | Status | Evidence |
|---|---|---|---|
| 1 | No custody; no admin key, backdoor, upgrade-to-drain, pause, sweep, rescue, or redirect | **PASS** | Neither `CircleFactory` nor `CircleVault` has an owner/admin, `replace_class_syscall`, pause, sweep, rescue, or redirect function. `organizer` has Forming-only permissions and zero special authority once `Active`. `release_payout` always sends exclusively to `self.recipients.read(round)` (frozen at `start()`). Only `ReentrancyGuardComponent::InternalImpl` is embedded (no extra external entrypoints). |
| 2 | Flat software fee (MVP: free); never a percentage of the pot | **PASS** | Zero fees in factory and vault. Exact `contribution` is collected and exact sum is allocated to `payout_owed`. |
| 3 | Payout order fixed by group up front; every member confirms on-chain before start; no lottery/randomness | **PASS** | `set_payout_order` validates an explicit permutation of the approved roster; `start()` verifies `confirmed_version == order_version` for every member in `0..approved_count`. No randomness or VRF. |
| 4 | Invite-only; no public listing, search, or matching | **PASS** | `CircleFactory` exposes only `is_circle(vault) -> bool`, `vault_class_hash()`, and `token()` — no enumeration function. Membership requires explicit `approve_member` by the organizer. |
| 5 | No bidding / auction for early payout | **PASS** | Payout slots and deadlines are immutable after `start()`. |
| 6 | No yield or interest; no points or credit convertible to money | **PASS** | External calls are strictly limited to `IERC20::{balance_of, transfer, transfer_from}` on the immutable configured token. |
| 7 | Country blocking infrastructure (IN, GH, ZA default, configurable) | **N/A (off-chain)** | Handled in `app/`, outside contract scope. |

---

## Verified Areas (Checked and Found Correct)

1. **C-01 Arrears Netting (`close_round`, `circle_vault.cairo:295-322`):**
   - Iterates `j in 1..round` strictly in ascending order; breaks immediately when `owed < c` so `owed` never underflows and netting is capped at `total(round)`.
   - Uses `owes_internal(@self, j, recipient)`, which skips forfeited rounds (`!forfeited(j)`), self-rounds (`recipient != recipients(j)`), exempt rounds (`exit == 0 || j < exit`), and already-paid/already-netted rounds (`!paid((j, recipient))`).
   - Marks `paid((j, recipient)) = true` so subsequent `pay_arrears(j)` reverts with `ALREADY_PAID` (no double counting), and respects prior `pay_arrears(j)`.
   - Leaves `total(j)` and `payers(j)` unchanged, matching `pay_arrears`.
   - Conservation invariant `vault_balance == Σ (settled(r) ? payout_owed(r) : total(r))` (excluding untracked direct transfers) holds across every transition: `start`, `contribute`, `drain` (forfeited skip where `total(head) == 0` because `opens_at(slot) > now` at exit time), `close_round` (zero-sum transfer from `total(round)` to `payout_owed(j)` and `payout_owed(round)`), `release_payout`, and `pay_arrears` (direct member-to-recipient transfer, vault untouched).
   - Makes zero token calls; a blocklisted recipient's debts to non-blocklisted earlier recipients are still netted and claimable by those earlier recipients.

2. **Active `leave` (`circle_vault.cairo:635-657`):**
   - `k` loop (`k = 1; while k < size && deadlines[k] <= now { k += 1; }`) computes the exact greatest round with `opens_at(r) <= now` (since `opens_at(1) = started_at` and `opens_at(r) = deadlines[r - 1]` for `r >= 2`).
   - `assert(slot > k && !self.settled.read(slot), EXIT_LOCKED)` blocks exiting on current, past, or already-settled slots (including any member who received their pot).
   - Induction confirms `required_payers(r) == |eligible(r)|` across arbitrary overlapping exits; for every `r >= k + 1` with `r != slot && !forfeited(r)`, the exiting member was counted in `required_payers(r)`, so `required_payers(r) - 1` cannot underflow. Furthermore, slot 1 can never exit (`k >= 1`), so non-forfeited rounds always retain `required_payers(r) >= 1`.
   - `exit_round` is set to `k + 1`, preserving `r < exit_round` (and thus debts and collections) for all rounds `<= k`.

3. **`drain` (`circle_vault.cairo:326-350`):**
   - Advances `head` from `current_round` while `head <= size`.
   - Immediately skips consecutive forfeited heads (`settled = true`, `payout_owed = 0`, emits `RoundSkipped`).
   - Closes payable heads only when `opens_at(head) <= now && payers(head) == required_payers(head)` — never closes an unopened payable round early.
   - Transitions to `Phase::Completed`, sets `current_round = 0`, and emits `Completed` when `head > size`. No `Completed`-phase write invokes `drain()`, so `Completed` is emitted exactly once.

4. **`contribute` Window Boundaries & `late` Flag (`circle_vault.cairo:672-700`):**
   - Rejects `now < opens_at(round)` with `TOO_EARLY` before checking settled/forfeited/close (`WRONG_ROUND`), matching the spec check-order rule.
   - Accepts `opens_at(round) <= now < closes_at(round)` (`closes_at = deadline + 86400`), allowing both neighboring rounds at `now == deadline(r)`.
   - Sets `late: now > self.deadlines.read(round)` (`false` at `now == deadline`, `true` at `deadline + 1` through `closes_at - 1`).

5. **`settle_round`, `release_payout`, `pay_arrears`, and All Forming Writes (`circle_vault.cairo:499-746`):**
   - All 13 lifecycle writes follow the spec check order (`guard -> phase -> organizer -> round range -> preconditions`) and raise the exact specified error codes.
   - `release_payout` zeroes `payout_owed(round)` before calling `move_tokens`; a failed transfer rolls back atomically for retry, and if later C-01 netting increases `payout_owed(round)` from 0 to `> 0`, `release_payout` can be called again in `Active` or `Completed`.
   - `pay_arrears` validates settled payable round (`WRONG_ROUND`), historical eligibility (`BAD_MEMBER`), and unpaid (`ALREADY_PAID`), marks `paid = true`, and pulls `c` directly from caller to `recipients(round)`.
   - `remove_from_roster` implements exact swap-and-pop (`[A, B, C]` removing `A` yields `[C, B]`), clears `confirmed_version`, and `invalidate_order` clears `slot_of`, `recipients`, `deadlines`, `order_len`, `order_hash`, and bumps `order_version` without wraparound.

6. **Token Safety & Arithmetic (`circle_vault.cairo:353-373`, `circle_factory.cairo:32-69`):**
   - `ReentrancyGuardComponent` wraps all 13 lifecycle writes (`guard.start()` at entry, `guard.end()` at exit), held across all `balance_of` and `transfer`/`transfer_from` calls.
   - Strict Checks-Effects-Interactions on `contribute`, `release_payout`, and `pay_arrears`.
   - `move_tokens` checks `ok` (`TOKEN_FAILED`) and both `from` and `to` balance deltas with underflow guards (`from_before >= from_after`, `to_after >= to_before`, `BAD_AMOUNT`). Source and destination are always distinct (`is_eligible` excludes `recipient(round)`).
   - All `u16`, `u32`, `u64`, `u128`, and `u256` arithmetic is checked and bounded (`MAX_DEADLINE = u64::MAX - GRACE_SECONDS`, `MAX_MEMBERS = 30`, `29 * u128::MAX << u256::MAX`).
   - `CircleFactory::create_circle` deploys with `deploy_from_zero = false` (factory-bound salt) and propagates constructor reverts, rolling back `next_salt` and registry writes.

7. **ABI, Events, and Errors (`interfaces.cairo`, `errors.cairo`, `circle_vault.cairo`, `circle_factory.cairo`):**
   - Every trait method, struct/enum field and variant order, event name/key/data field (including `order_hash`, `proposed_schedule`, and `RequestWithdrawn`), and all 16 error constants match `docs/CONTRACT_INTERFACE.md` verbatim.
   - `order_hash` computes `poseidon_hash_span` over `order.serialize` concatenated with `deadlines.serialize`, matching the spec.

8. **Gas Bounds at 30 Members (`tests/gas.cairo` + local cascade PoCs):**
   - Existing suite max: 20,974,430 Sierra gas (`contribute + 29 netted debts + Completed`).
   - Worst-case cascade PoC (F1-01): 166,658,920 Sierra gas (`settle_round(15) + drain 15 full rounds + 225 nettings + Completed`), safely within 500M budget.

---

## Items Marked `TO VERIFY` (Outside Static / Mock-Token Review)

- **Real Starknet USDC token:** deployed class hash, `IERC20` snake_case selectors (`balance_of`, `transfer`, `transfer_from`), pause and blocklist revert behavior, and exact balance-delta semantics on Sepolia and mainnet — **TO VERIFY** before any non-mock deployment.
- **Target protocol limits:** per-transaction event count limit (242 events in the F1-01 15×15 cascade) and calldata/Sierra gas caps on the target Starknet network version — **TO VERIFY**.
