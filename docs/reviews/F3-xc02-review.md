# F3-XC02 — Review of the salt-0 factory test (commit `4398d32`)

- **Verdict: MERGE OK** — no changes requested; the test was merged unchanged.
- **Commit under review:** `4398d32` (branch `ai-panel/2efaa880-3-2`, author: codex account), cherry-picked to `ai-panel/2efaa880-4-1`. Changes only `contracts/tests/scaffold.cairo`.
- **Reviewer account:** Claude (Sonnet), which is a different account from the author (codex). Git shows the same local identity (`akay`) for both, because every agent commits from the same machine config.

## What was checked

1. **Same derivation as the factory** (`contracts/src/circle_factory.cairo`, `create_circle`):
   - Salt: the factory reads `next_salt` (default 0) and passes it to `deploy_syscall`. The test uses salt `0`.
   - Class hash: the factory deploys `vault_class`, set from the constructor arg; the test passes the same `*class.class_hash` to both the factory constructor and the address helper.
   - Calldata: the factory serializes `Config { organizer: caller, token: self.token, member_capacity, contribution, period_kind }`. The test serializes `config()` with caller cheated to `cfg.organizer`, factory token = `cfg.token`, and the same capacity/contribution/period, so the field layout and order match.
   - Deployer: `deploy_from_zero = false`, so the deployer is the factory. The test passes `contract_address` (the factory) as `deployer_address` to OpenZeppelin's `calculate_contract_address_from_deploy_syscall`.
2. **Not tautological:** `expected` comes from an independent hash (OZ helper), not from the factory's output. `!is_circle(expected)` before creation and `vault == expected` after creation pin the salt to 0.
3. **No weakened assertions:** all four `INVALID_CONFIG` assertions remain. `is_circle(vault)` became `is_circle(expected)`, which is equivalent because `vault == expected` is checked first. `assert_forming` is kept. New: `spy_events()` checks that the four rejected calls emit 0 events.

## Mutation check (contract source changed only temporarily, never committed)

Command: `cd contracts && snforge test factory_create_circle_rejects_invalid_config_without_side_effects`

| State | Result |
|---|---|
| Unmodified (`main` + `4398d32`) | PASS (1 passed) |
| Mutation A: `let salt = self.next_salt.read() + 1;` (first salt = 1) | **FAIL** — `assertion vault == expected failed` |
| Mutation B: `next_salt` incremented at the top of `create_circle`, before the config check | **FAIL** — `vault == expected` failed |
| Restored with `git checkout -- contracts/src/` (`git status` clean) | PASS (1 passed) |

Note on B: a rejected call panics, and its storage writes are rolled back. So B fails because the valid call also increments the salt before it deploys. B does not show that writes from a rejected call can persist; under Starknet semantics they cannot. Mutation A is the direct check of the salt-0 claim.

## Result

XC-02 (from `F3-fix-crosscheck.md`) is **closed**. Rejected `create_circle` calls consume no salt and emit no event, and the first valid circle is deployed at the salt-0 address.
