# F2-XCHK — cross-check of the F2-REV app fixes

Scope: `git diff e895600 ai-panel/16786e4e-2-2 -- app/` only (the 8 F2-REV fixes).
Reviewer: the F2-A author (a different account from the F2-REV author).
Reference for (a): predicate 6 in `ai-panel/16786e4e-2-1:docs/CONTRACT_INTERFACE.md`.

**Result: no important findings.** No code was changed. Three minor notes are listed below for later.

## What was checked

| Area | Check | Verdict |
|---|---|---|
| (a) Last payment | After a failed bundle `has_paid` is read before any resubmit (`alreadyPaidResult`). `USER_REJECTED`/`WRONG_ACCOUNT` and contribution-side errors (`ALREADY_PAID`, `INSUFFICIENT_BALANCE`, `TOO_EARLY`, `WRONG_PHASE`, `BAD_MEMBER`, `BAD_AMOUNT`) are not retried. Release-side errors get exactly one retry of `[approve, contribute]`. `release_payout` is only bundled when `round === current_round`, so `contribute` closes the head itself and dropping `settle_round` is never needed (`slice(0,2)` is correct). A late duplicate fails with `ALREADY_PAID` on chain, and the second `has_paid` check maps that to "already on chain". Nothing is charged twice. This matches predicate 6. | OK |
| (b) Chain guard | Mock mode never builds a chain RPC (`services.ts` mock path unchanged). `assertChainIdAllowed`: SN_MAIN is refused for every network, and `sepolia` requires SN_SEPOLIA. A failed check is not cached. The metadata server, paymaster policy and client service all use `createGuardedChainRpc`. The devnet wallet module loads only when the inlined `NEXT_PUBLIC_STARKNET_NETWORK === "devnet"`, and `isDevnetAvailable` requires `devnet_getConfig` plus a non-mainnet chain id. | OK |
| (c) Store and replay | `update` runs the whole read-modify-write inside one serial queue (memory and JSON file). A failing task does not block later ones. `get` waits for pending writes. Replay slots are separate: one organizer slot per circle and one slot per member claim. Retries re-sign with a fresh `issued_at`, so the guard only blocks real replays (see minor notes M1–M2 for same-second and clock-skew edges). | OK |
| (d) `add_code` | The vault pin is checked. The signer must equal `vault.organizer()` (403 otherwise). The SNIP-12 signature must be `valid`. Only a SHA-256 is accepted (regex), never a code. There are at most 4 extra hashes (429), and a duplicate is idempotent. GET returns 405. Re-register keeps the extra hashes. The claim signs the hash of the member's own code, and the server matches it against every accepted hash in constant time. | OK |
| (e) Viewer time zone | `formatDeadlineForViewer` and the dashboard changes only pass a `timeZone` to `Intl.DateTimeFormat` on the contract instant. There is no date arithmetic, so month-end and DST cases render whatever the contract stores. The home-zone line appears only when it reads differently. | OK |
| (f) Red lines | No server-side signing for users (the server only verifies signatures). There are no `NEXT_PUBLIC_*KEY`/paymaster secrets (the `securityBoundaries` test still guards this). No listing or search endpoint was added, and `/codes` is POST-only and organizer-only. No yield, bidding or randomness. | OK |

## Findings

| ID | Area | Severity | Finding | File:line | Status |
|---|---|---|---|---|---|
| X-01 | (c) replay guard | minor | `requestJoin` re-claims the name after `request_join` to upgrade a counterfactual "unverified" claim. If both signatures fall in the same wall-clock second, the second gets 409 (`issued_at <= last`). The error is swallowed (best effort), so the name stays "unverified". This is unlikely on Sepolia (block inclusion takes seconds), and devnet accounts are pre-deployed. Possible later fix: make `issued_at` monotonic per service instance (`max(now, last + 1)`). | app/src/lib/chain/starknetCircleService.ts:622 | open (minor) |
| X-02 | (c) two devices | minor | `register` and `add_code` share `organizerIssuedAt`. If device B's clock runs behind device A's latest organizer write, `add_code` from B returns 409 until B's clock passes it (bounded by the skew; a retry later succeeds). This is not a lock-out. | app/src/lib/metadata/handlers.ts:243 | open (minor) |
| X-03 | (a) result shape | minor | `alreadyPaidResult` reports `roundSettled: false, payoutReleased: false` even when the landed bundle settled and released. The UI reloads details from chain afterwards, so only the immediate toast can be less specific. | app/src/lib/chain/starknetCircleService.ts:761 | open (minor) |
