# R6 chain-service fixes (R5-C-01, R5-C-02, R5-C-03)

Branch `ai-panel/47b5a601-3-1`, on top of `ai-panel/47b5a601-2-1`. No contract changes, no Sepolia transactions.

## R5-C-01 · missing event bound (high)

- `chain/config.ts`: `KNOWN_FACTORY_DEPLOYMENTS` holds the Sepolia factory from `docs/DEPLOY.md`. If the network is `sepolia`, the factory address matches, and `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` is unset, `deployBlock` defaults to `18866511`. An explicit value always wins. Devnet gets no default.
- `starknetCircleService.ts`: the scan bound is the **earliest** positive value among the configured factory block and the metadata `fromBlock`. A later metadata value can therefore never hide events. If no bound exists outside devnet, nothing is scanned and `circle.eventHistoryAvailable = false`:
  - pending join requests: the organizer sees a translated "join requests can't be listed" notice (`forming.pendingRequestsUnavailable`), not an empty list;
  - late flag: `Contribution.late = null` for paid contributions. The home list shows "Paid · on-time status unavailable", never "Paid" (on time);
  - payout release: `RoundState.payoutReleased = null` when contract views cannot decide (settled, nothing owed, total > 0, not forfeited). The home screen shows a "Some history is unavailable" card that lists those rounds.
  - Paid bits (`has_paid`), owed amounts, phase and members still come from views and stay definitive.
- `metadata/handlers.ts` `handleRegister`: stores `fromBlock` only from the configured factory deploy block. The vault has passed the pin check for that factory, so this bound is never later than the vault's creation block. Otherwise the field is left out, and any older stored value is dropped.
- `app/.env.example` and `docs/DEPLOY.md` (Sepolia notes and Vercel step 4) state that `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511` is required for the current Sepolia factory.

## R5-C-02 · transaction outcome (medium)

- If the chain shows the member's payment after this submission reverted or lost its receipt, the service no longer replaces the failed event with "confirmed". The failed toast keeps this submission's hash. A **separate** event with the new status `recorded` follows, without any hash, and shows "Contribution already recorded on-chain".
- That event carries `settlement` (`settled` / `open` / `unknown`) and `release` (`released` / `notReleased` / `unknown`) separately. A known settlement is therefore never labelled unknown just because release history is unavailable.
- `USER_REJECTED` / `WRONG_ACCOUNT` on the release-free retry is rethrown without consulting `has_paid`. This is the same rule as on the first attempt.
- The `late` flag in an already-recorded result is `null` (unknown). The paying transaction may not be ours.

## R5-C-03 · issued_at lead (low)

- `signedWrite` serializes signed metadata writes per server replay slot: `organizer:<vault>` for register/add_code and `claim:<vault>:<member>` for claims. The whole sequence (allocate, sign, submit) runs in order. A failed write does not block the slot.
- `issued_at` is monotonic per slot. It never runs more than `MAX_ISSUED_AT_LEAD_SECONDS` (= `SIGNATURE_MAX_AGE_SECONDS`, 600) ahead of the local clock; beyond that, the write sleeps until the next real second. Server checks (`handlers.ts` freshness/replay, `typedData.ts`) are unchanged.

## Tests

New `app/src/lib/__tests__/r6ChainFixes.test.ts` (18 tests):

- Sepolia default, explicit override, other factory, devnet.
- No-bound pending, late and release states, plus recovery with a factory bound.
- Devnet unchanged.
- `handleRegister` fromBlock with and without a bound.
- Reverted hash after another device paid, missing receipt, known settlement with unknown release, rejected retry, and rejected first attempt.
- Inclusive 600 s client boundary, server 600/601 boundary, reversed concurrent completion, and a failed write in the slot.

Updated: `r5ServiceFixes.test.ts` (X-03 toasts now expect `recorded`; the no-bound release is `null`) and `sepoliaReadPath.test.ts` (earliest bound wins).

## Proposed DECISIONS.md lines

- R6 · Event-scan bound = earliest of configured factory deploy block and metadata fromBlock; built-in default 18866511 for the known Sepolia factory when the env var is unset; no bound outside devnet ⇒ "history unavailable" (null late/payoutReleased, pending-list notice), never empty or block 0 (R5-C-01).
- R6 · Metadata register stores fromBlock only from the configured factory deploy block (≤ any vault creation block); otherwise omitted (R5-C-01).
- R6 · A payment found on-chain after our tx reverted or lost its receipt shows a separate hash-less "contribution already recorded" notice, never "Transaction confirmed"; wallet rejection is final on the retry too (R5-C-02).
- R6 · Client metadata issued_at: serialized per server replay slot, monotonic, at most 600 s (server window, inclusive) ahead of the local clock, otherwise wait for the next second; server checks unchanged (R5-C-03).

## Open

- An operator who deploys a **new** factory still has to set `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK`; otherwise the app shows "history unavailable" (safe, but less informative).
- A client clock that is itself more than 600 s fast still gets 401 from the server. That is a device-clock problem; the server window was not loosened.
