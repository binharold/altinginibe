# Phase 3 contract fix cross-check

**MERGE OK.** No important defect found in the reviewed changes. Payout destinations and accounting are preserved, and all nine published gas measurements reproduce.

**Reviewer** — Codex account, independent of the Antigravity fix author. The assigned branch started at main `86f29aa` and fast-forwarded via `git merge ai-panel/2efaa880-1-2`. Reviewed contract and test commit `edcda0c` and review/measurement commit `5230422` against that baseline.

## Findings

| ID | Severity | File:line | Concrete failing scenario | Proposed minimal fix and test |
|---|---|---|---|---|
| XC-01 | minor | `docs/CONTRACT_INTERFACE.md:24` | For capacity 1 a reader expecting a deployment failure instead receives the factory's own error before deployment. | Use the replacement below. The new safe-dispatcher test checks the exact error. |
| XC-02 | minor | `contracts/tests/scaffold.cairo:239` | If the first successful deployment used salt 1 after the four failures, the registered, correctly configured vault would still pass this assertion. | Compute the expected salt-zero address from factory, class and valid serialized config. Check its registry entry before and after creation and assert equality with the returned address. Check the rejected calls emit no creation events. |
| XC-03 | nit | `docs/archive/notes/f3-contracts.md:15` | Attributing the full first-row delta to the cache misses the settlement guard's additional 63,260 Sierra gas on this call. | Label the after column with commit `edcda0c`. Use the isolated revert measurements below to distinguish the two effects. |
| XC-04 | nit | `docs/reviews/F3-contract-security-review.md:49` | A client hashing just the concatenated addresses and deadlines would derive a different proposal hash. | Spell out the two length prefixes as in interface line 149. Verify against `forming::order_is_readable_on_chain_and_hash_matches`. |

**Exact replacement for “Native deployment errors propagate and roll back the salt.”**

> Before consuming a salt or attempting deployment, the factory rejects a zero organizer, a member capacity outside 2–30 inclusive, or a zero contribution with `INVALID_CONFIG`, while any subsequent native deployment error propagates and reverts the salt increment, leaving the registry unchanged.

## Contract and test evidence

- **Settlement** (`circle_vault.cairo:703`). The reentrancy guard runs first, then the Active check (`WRONG_PHASE`) and round range (`WRONG_ROUND`). Settlement is permissionless, so no organizer check applies. Cursor and flag checks yield `WRONG_ROUND` before the opening and partial-round close checks (`TOO_EARLY`). This matches interface lines 129 and 143. Start sets the cursor to a fresh round 1. Explicit settlement advances immediately after closing. Within `drain`, each close or skip advances the local cursor before it is stored. Active exit calls `drain` after forfeiture, including when the forfeited slot is the head. Completion clears the cursor and exits Active. No external call intervenes during those transitions. At a reachable Active call boundary the head satisfies both new predicates. Reachable settlement results are unchanged.
- **Netting** (`circle_vault.cairo:298`). The constructor is the sole writer of config. One read now supplies the original u128 event amount and its exact u256 widening for the ledger. Each matched debt still subtracts one contribution from the later pot, adds it to the earlier credit and marks it paid. The `ArrearsPaid` keys remain the earlier round and later recipient as debtor. The data remain the earlier recipient and the u128 amount. Loop order and exhaustion checks are identical. The event assertion at `rounds.cairo:428` exercises these fields.
- **Factory and custody** (`circle_factory.cairo:55`). Nonzero caller, inclusive capacity 2 through MAX_MEMBERS (30), and positive u128 contribution exactly match the vault constructor on user inputs. Its remaining predicate, nonzero token, holds because the factory constructor enforces it and the token has no setter. Both period variants pass through. Invalid inputs fail before the salt read or any write. A later deployment failure unwinds the salt increment. Registration and the event follow successful deployment. Compared compiled ABI arrays, including event layouts, and entry-point selector lists for both classes against baseline. Both match. Neither class gained an admin, owner, upgrade, pause, rescue or sweep path. Contributions enter the vault. Release sends only to the frozen round recipient, and direct arrears use that same scheduled destination.
- **Tests.** The scaffold test checks the exact error for zero caller, capacities 1 and 31, and zero contribution, followed by successful registration and Forming state (coverage limit XC-02). The token test makes member 3 skip round 1, blocks that member after round 2, and funds round 3. It verifies both credits, discharge of the earlier debt, member 1's balance after release, failure of the blocked release, retained credit and vault balance. Settlement itself makes zero token calls. The surrounding contribution still collects tokens. The two schedule helper annotations declare use of the safe-dispatcher feature. The baseline emitted two E2065 warnings and the reviewed run emitted neither. The schedule assertions are unchanged.

## Mutation checks

Each disposable copy used the reviewed test suite and reverted exactly one production change to its baseline form. The project contract sources stayed at the reviewed revision.

| Change reverted alone | Full snforge result | Observation |
|---|---|---|
| Extra settlement flags | 76 passed, 0 failed | No reachable-state test fails. The 225-netting call falls to 137,362,270 Sierra gas. |
| Contribution cache | 76 passed, 0 failed | The 225-netting call rises to 166,722,180, and the 29-debt contribution rises to 20,974,430. Both remain below the 500,000,000 test ceiling. |
| Factory precheck | 75 passed, 1 failed | Only `scaffold::factory_create_circle_rejects_invalid_config_without_side_effects` fails. On zero caller, snforge reports a vault constructor exception containing `INVALID_CONFIG` instead of returning the expected factory error array. |

## Reproduced measurements

Scarb 2.22.0 and snforge/sncast 0.65.0. Ran the baseline gas tests and reviewed suite separately. Each cell is the Sierra gas measured around one dispatcher call in `contracts/tests/gas.cairo`.

| Measured operation, 30 members | 86f29aa | edcda0c |
|---|---:|---:|
| Settle round 15, drain 15 rounds, net 225 debts, complete | 166,658,920 | 137,425,530 |
| Settle round 1, drain 29 rounds, net 29 debts, complete | 105,258,530 | 101,353,240 |
| Contribute, net 29 debts, complete | 20,974,430 | 17,205,980 |
| Replace payout order | 16,770,062 | 16,770,062 |
| Contribute, skip 28 rounds, complete | 10,382,690 | 10,382,290 |
| Start | 4,951,320 | 4,951,320 |
| Leave and recompute 28 future rounds | 4,650,060 | 4,650,060 |
| Contribute and close a 29-payer round | 3,366,380 | 3,366,480 |
| Release 29 contributions of u128::MAX | 1,843,050 | 1,843,050 |

Ran `sncast utils class-hash --sierra-file` on the dev and release artifacts. Both profiles produced the following values.

| Class | Sierra class hash |
|---|---|
| CircleVault | `0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f` |
| CircleFactory | `0x03e20c2a8dd2c53ffe25cf550c410dd5bb0adb608f07ddae839d4694c17eb1a4` |
| MockUSDC | `0x0742d7d7e61bb81a2aac436d0e88f5ff71bee51162342e370f37cc3547dcc190` |

`scripts/verify.sh contracts` passed all 3 checks, with 76 contract tests passed, 0 failed and 0 ignored. `scripts/verify.sh` passed all 7 checks, including the same 76 contract tests, 136 app tests across 14 files, lint, typecheck and production build. The default verification target on this branch excludes the opt-in devnet suite.
