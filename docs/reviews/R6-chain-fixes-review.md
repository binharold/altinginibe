# R6 · Independent review of the chain-service fixes R5-C-01/02/03

- **Scope:** commit `2ec2c5c` (`git diff ai-panel/47b5a601-2-1 ai-panel/47b5a601-3-1`), measured against
  findings R5-C-01/02/03 in `docs/reviews/R5-crosscheck.md` and the author's notes in
  `docs/archive/notes/r6-chain-fixes.md`.
- **Reviewer:** an account other than the author (task 4-2). No `contracts/` changes, no Sepolia transactions.
- **Line references** point to the reviewed commit unless marked "now" (this branch after the fixes).

## Findings

| ID | Severity | File:line | Concrete failure scenario | Recommendation / status |
| --- | --- | --- | --- | --- |
| R6-02 | **medium** | `app/src/lib/chain/starknetCircleService.ts:639` (`nextIssuedAt`) | The R5-C-03 wait is not bounded when the device clock moves back. Example: a claim is signed at `T` (slot value `T`). The device clock is then corrected 1 h backwards (NTP, manual fix, or after a first write was rejected because the clock was fast). The next write in the same slot computes `issuedAt = T+1` and `lead = 3601`. It then sleeps about 3000 s with the spinner showing, and every later write in that slot queues behind it. With an injected clock that never advances, the loop spins forever. | **Fixed.** A lead above `600 + 1` s can only come from a backward clock jump, because a burst never exceeds it by more than 1 s. In that case the value restarts from the clock and the server's replay check decides (409 instead of a hang). The wait loop is capped at 3 rounds; after that it throws "device clock is not advancing" and the slot stays usable. Tests: `r6ChainReview.test.ts` R6-02 (3 tests). |
| R6-03 | low | `starknetCircleService.ts:616` (`signedWrite`) | A write whose wallet prompt or metadata request never settles blocks every later write in the same slot until a page reload. The metadata client has no request timeout. | **Fixed.** A write waits for its slot predecessor for at most `SLOT_WAIT_TIMEOUT_MS` (60 s, injectable), then proceeds. Ordering is still enforced by the server's replay check. Test R6-03. |
| R6-01 | low | `app/src/lib/chain/config.ts:131` | The empty, negative, hex and non-numeric cases are safe: empty or whitespace uses the default, and the others throw (fail closed). The default applies only to `sepolia` plus a `BigInt`-normalized match on the factory address. However, an explicit value overrides the verified Sepolia block in both directions. Setting `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=0` gives "no bound", so history shows as unavailable. A typo that is later than `18866511` (e.g. `18866611`) silently hides JoinRequested/Contributed/PayoutReleased events of vaults created in between: a pending applicant goes missing, a late payment shows as on time, and a release shows as unreleased. This is the exact R5-C-01 failure mode, reintroduced through an operator typo. | **Fixed.** For a known deployment the bound can only move earlier: `min(explicit, 18866511)`, and `0` falls back to `18866511`. Other factories and devnet keep the explicit value. Tests R6-01 (7 tests, including malformed metadata `fromBlock`). |
| R6-06 | low | `starknetCircleService.ts:319` | Devnet fallback: `fromBlock: metadataFromBlock ?? this.config.deployBlock` only receives non-positive or malformed values at that point. A metadata `fromBlock` of `-1` (or `2.5`) is forwarded to `starknet_getEvents`, the RPC rejects it, and the whole circle page fails to load on devnet. | **Fixed.** Pass `undefined` (genesis). This is safe on devnet only; Sepolia never reaches this branch. Test R6-06. |
| R6-04 | low | `starknetCircleService.ts:201` (`lastIssuedAt`) | `slotQueues` is cleaned correctly (only the current tail deletes itself). `lastIssuedAt` keeps one entry per slot for the whole session, a small but unbounded map. | **Fixed.** Entries below the current second are pruned (they no longer affect `max(now, last+1)`). Test R6-04. |
| R6-05 | low | `app/src/components/HomeDashboard.tsx:553` | The null handling was correct by inspection, but no component test covers it. A later reorder of the `if` chain (for example moving `paid` before `late === null`) would show a contribution with unknown late status as "Paid" (on time) without any test failing. An undefined `late` value also fell through to "Paid". | **Fixed.** The mapping moved to the pure `app/src/lib/chain/historyStatus.ts` (`contributionStatusKey`, `releaseUnknownRounds`). Anything other than an explicit boolean counts as unknown. Tests cover every state and every new i18n key, including the dynamic `tx.settlement.*` / `tx.release.*` keys that `i18n.test.ts` cannot see. |
| R6-07 | low (open) | `starknetCircleService.ts:615` | The client models `claim:<vault>:<organizer>` and `organizer:<vault>` as separate slots. On the server, `handleRegister` also writes `claims[organizer].issuedAt`. If an organizer whose circle was created with `organizerIsMember=false` later joins through their own invite link within the same second as a register or add_code, the claim can get 409. Before R5-C-03 the single global counter hid this. The normal flow never calls `claimName` for the organizer. | Not fixed (low, rare). Option: for the organizer's own address, route `claim` through the `organizer:<vault>` slot. |
| R6-08 | info | `starknetCircleService.ts:314` | The metadata `fromBlock` can only lower the bound (`min`). A metadata server that is compromised or misconfigured could send `1` and force a near-full scan on Sepolia: slow, but nothing is hidden and nothing is scanned from 0. | Not fixed. Optional: ignore metadata values below the configured factory block, since no vault can predate its factory. |

## Checklist results

**(a) Event-scan bound.**
- Configuration parsing behaves as follows:
  - Empty or whitespace: the default (Sepolia, known factory) or no bound.
  - `0`: was "no bound" (history unavailable, never block 0); now capped to the known block (R6-01).
  - Negative, hex, decimal, exponent or trailing garbage: throws (`/^\d{1,15}$/`).
- Metadata values that are 0, negative, non-integer or strings are dropped by `positive()`. A later metadata value cannot hide events because of `min`.
- The default is gated on `network === "sepolia"` and `sameFelt` (`BigInt` comparison, so case and leading zeros do not matter). Devnet gets no default.
- The server (`metadata/server.ts`) uses the same `readChainConfig`, so it gets the same default.

**(b) Null handling.** I grepped every consumer of `Contribution.late`, `RoundState.payoutReleased` and `circle.eventHistoryAvailable`:
- `HomeDashboard` (status list, release list, settle/release gating): `!r.payoutReleased` in `releasableRound` treats null as not released. It also requires `payoutOwed > 0`, and in that case `payoutReleasedFor` always returns `false`, so null never reaches it.
- `FormingConfirmationPanel` shows the notice instead of an empty list.
- The mock service only produces booleans. `PayContributionResult` is not rendered.
- Every new key exists in `app/messages/en.json`, which is now tested.

**(c) R5-C-02.**
- `sendTracked` emits `confirmed` only after `executionStatus === "SUCCEEDED"`. A reverted or receipt-less submission keeps its `failed` event with its own hash.
- The `recorded` event gets a fresh id and carries no `transactionHash`.
- `TxStatusToast` uses separate wording for it (not "Transaction confirmed").
- `USER_REJECTED` / `WRONG_ACCOUNT` is rethrown before `has_paid` on both the first attempt and the retry (author's tests verified).

**(d) R5-C-03.**
- A thrown error does not block the slot (`previous` errors are swallowed for sequencing).
- Before this review, a backward clock jump made the wait unbounded (R6-02), and a write that never settled blocked its slot forever (R6-03). Both are fixed.
- The queue map is cleaned up; the issued_at map is now pruned (R6-04).

**(e) Metadata `handleRegister`.**
- `fromBlock` comes only from the server's `deps.config.deployBlock`; nothing from the request body is read. A client therefore cannot move the bound at all.
- Dropping the old stored value is safe. No writer ever set `fromBlock` before this commit (only `existing?.fromBlock` was copied forward). `handleAddInviteCode` (`...existing`) and `handleClaim` (mutates `current`) preserve it.
- The client falls back to its own configured bound anyway.

## Proposed DECISIONS.md lines (for the integrator)

- R6 · For a known factory deployment the event-scan bound can only move earlier: explicit NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK is capped at the verified deploy block, 0 falls back to it (R6-01).
- R6 · Metadata issued_at: a lead > 601 s (device clock moved back) restarts from the clock instead of waiting; the wait is capped at 3 rounds; a stuck predecessor blocks its slot for at most 60 s; server replay/freshness checks unchanged (R6-02/03).

## Merge verdict

**Merge `ai-panel/47b5a601-3-1` together with this branch's fixes.** The R5-C-01/02/03 fixes are correct in substance. The only medium finding (R6-02, unbounded wait) and the low findings R6-01/03/04/05/06 are fixed and tested here. R6-07 and R6-08 are low/info and can wait. No contract code is touched.
