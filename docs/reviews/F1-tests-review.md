# Phase 1 Independent Test Review — Ported Contract Tests (`2-1`)

- **Reviewed diff:** `git diff ai-panel/5dc90be5-1-2 ai-panel/5dc90be5-2-1 -- contracts/`
- **Files changed:** `contracts/src/mocks/test_token.cairo`, `contracts/tests/common.cairo`, `contracts/tests/exits.cairo`, `contracts/tests/rounds.cairo`, `contracts/tests/tokens.cairo`
- **Reviewer:** Independent account (did not author `1-2`, `2-1`, or `2-2`)

## Verdict

**MERGE OK** — 0 High, 0 Medium, 0 Low, 1 Info.

All ported tests, conservation assertions, and test-token changes are sound, non-vacuous, and confined to test infrastructure.

## Required Checks

| Check | Result | Evidence |
|---|---|---|
| (a) `contracts/src/` scope | **PASS** | Only `contracts/src/mocks/test_token.cairo` changed under `contracts/src/`. Zero production contract files (`circle_vault.cairo`, `circle_factory.cairo`, `interfaces.cairo`, `errors.cairo`, `mocks/mock_usdc.cairo`, `lib.cairo`) were modified. |
| (b) `TestToken` `balance_of` reentry is test-only | **PASS** | `set_balance_of_reentry`, `clear_balance_of_reentry`, and `TestToken` are referenced only in `contracts/src/mocks/test_token.cairo`, `contracts/tests/common.cairo`, and `contracts/tests/tokens.cairo`. Not used by `MockUSDC`, `scripts/devnet-smoke.sh`, or `scripts/deploy-testnet.sh`. |
| (c) `assert_conserved` not weakened | **PASS** | `contracts/tests/common.cairo:254-275`: `tracked_funds` sums `if info.settled { info.payout_owed } else { info.total }` across `1..=size`, and `assert_conserved` enforces `bal(vault) == tracked_funds + 0`. Strictly generalizes prior `sum_owed` to hold mid-round without weakening end-of-round equality. |
| (d) New tests assert what their names claim | **PASS** | All four new tests assert concrete state, balance, error, and conservation invariants (see per-test verification below); no vacuous or always-true assertions. |

### Per-Test Verification

1. `delayed_settlement_across_openings_and_unsolicited_direct_transfer` (`contracts/tests/rounds.cairo:282-332`): Transfers `5 * C` directly to the vault, verifies zero round totals/payers/payouts, fills round 3 while `current_round == 1`, settles rounds 1 and 2 empty, asserts round 3 cascades to `Completed` with C-01 netting (`payout_owed(1) == C`, `payout_owed(2) == C`, `payout_owed(3) == 0`), verifies `release_payout(3)` fails with `NOTHING_OWED`, and asserts the exact `5 * C` surplus remains locked in the vault with `assert_conserved_with_surplus`.
2. `reentry_from_balance_of_snapshot_is_blocked_on_every_path` (`contracts/tests/tokens.cairo:158-190`): Arms `set_balance_of_reentry` on `contribute(2)`, `release_payout(1)`, and `pay_arrears(1)`, asserts each reverts with `ReentrancyGuard: reentrant call`, verifies full state/balance rollback and `assert_conserved`, then disarms and executes all three paths successfully to prove none failed for an unrelated reason.
3. `active_exit_drains_forfeited_head_without_closing_unopened_payable_round` (`contracts/tests/exits.cairo:194-221`): Settles round 1 at `T0`, has `m(2)` call `leave()`, asserts round 2 is `forfeited && settled` with `payout_owed == 0`, `current_round == 3`, `phase == Active`, round 3 remains `!settled` with `TOO_EARLY` on both `contribute(3)` and `settle_round(3)`, then warps to `opens(3)` and completes round 3 cleanly.
4. `exit_keeps_debts_for_already_open_rounds` (`contracts/tests/exits.cairo:227-256`): Warps to `opens(2) + 1`, has `m(4)` leave, asserts `exit_round == 3`, `owes` true for rounds 1–2 and false for round 3, `required_payers` unchanged for rounds 1–2 and decremented for round 3, verifies `m(4)` can still contribute to round 2 and pay arrears on settled round 1 while `contribute(3)` reverts with `BAD_MEMBER`.

## Findings

| ID | Severity | Location | Finding |
|---|---|---|---|
| **F1T-01** | **Info** | `contracts/tests/tokens.cairo:158-183` | `reentry_from_balance_of_snapshot_is_blocked_on_every_path` exercises same-function reentry (`contribute -> contribute`, `release_payout -> release_payout`, `pay_arrears -> pay_arrears`) rather than cross-function reentry from `balance_of`. Acceptable as-is: all 13 lifecycle writes share the same single `ReentrancyGuardComponent` lock, and cross-function reentry is already covered in `reentry_from_transfer_from_during_contribute_is_blocked` (`contracts/tests/tokens.cairo:105-120`). |
