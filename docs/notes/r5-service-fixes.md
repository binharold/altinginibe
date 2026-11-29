# R5 service fixes: F2R-13, X-01, X-03

Branch: `ai-panel/47b5a601-1-2` (from `main` at `1ef5fe8`).
Scope: `app/src/lib/chain/starknetCircleService.ts`, `app/src/lib/circleService.ts`, `app/src/lib/__tests__/r5ServiceFixes.test.ts`, `app/src/lib/__tests__/chainService.test.ts` (1-line fixture update). No changes to `contracts/`.

## What changed

1. **F2R-13 (`payoutReleased` in `readDetails`)**
   - `docs/CONTRACT_INTERFACE.md` exposes no `payout_released` view or `RoundInfo` field; `PayoutReleased(round)` is the on-chain source of truth.
   - `StarknetCircleService.readDetails` now includes `SEL.payoutReleased` in the existing single vault `getEvents` call (`[SEL.joinRequested, SEL.contributed, SEL.payoutReleased]`), avoiding any extra per-round RPC loops.
   - The scan uses `resolveEventFromBlock`: positive `metadata.fromBlock` first, else positive `config.deployBlock`. On non-devnet networks (e.g. Sepolia), if neither positive lower bound exists, `getEvents` is skipped (never scans from block 0) and `payoutReleased` stays `false` (never `"released"`).
   - `payoutReleased` is derived as `info.settled && info.payoutOwed === 0n && releasedRounds !== null && releasedRounds.has(r)`. Full C-01 netting (`payoutOwed == 0` with no `PayoutReleased` event) reports `false`, and R4 C-01 re-growth (`payoutOwed > 0` after an earlier release) stays `false` so the round remains in `unreleasedRounds`.
   - Updated the existing `chainService.test.ts` line 178 fixture to include the `PayoutReleased` event for round 1 so it matches the on-chain event requirement.

2. **X-01 (monotonic `issued_at` per service instance)**
   - Added `private lastIssuedAt = 0` and `nextIssuedAt()` (`Math.max(Math.floor(this.now()), this.lastIssuedAt + 1)`) in `StarknetCircleService.signAction`.
   - Two SNIP-12 metadata signatures within the same wall-clock second (such as `requestJoin` upgrading a counterfactual claim right after `request_join`) now get strictly increasing `issued_at` values and succeed instead of hitting 409.
   - The server-side replay guard in `app/src/lib/metadata/handlers.ts` is unchanged.

3. **X-03 (`alreadyPaidResult` real state, unknown on failure, accurate toast)**
   - Made `PayContributionResult.roundSettled` and `payoutReleased` optional (`boolean | undefined`) in `app/src/lib/circleService.ts` so unreadable state is reported as `undefined` (unknown) rather than `false`.
   - `alreadyPaidResult` reads `round_info` once after confirming `has_paid`:
     - If `round_info` fails, both `roundSettled` and `payoutReleased` are `undefined`.
     - If settled with `total > 0` and `payoutOwed === 0n`, it checks `PayoutReleased` using the same bounded `readReleasedRounds` helper (returning `undefined` if no safe lower bound exists on non-devnet or if the scan fails).
   - Added `sendTracked` so `alreadyPaidResult` replaces the failed `txStatusBus` toast (same `id`) with a `"confirmed"` toast whose label accurately reflects settled+released, settled, or unknown round status.

4. **Tests**
   - Added `app/src/lib/__tests__/r5ServiceFixes.test.ts` (8 tests) covering C-01 full netting, R4 re-growth, Sepolia no-block-0 guard, X-01 same-second counterfactual claim upgrade + strict 409 replay check, and X-03 settled+released / C-01 netted / `round_info` failure / Sepolia unbounded-scan cases with toast assertions.

## Exact test output lines

### `bash scripts/verify.sh`
```
Tests: 76 passed, 0 failed, 0 ignored, 0 filtered out
 ✓ src/lib/__tests__/chainService.test.ts (24 tests) 94ms
 ✓ src/lib/__tests__/r5ServiceFixes.test.ts (8 tests) 142ms
 Test Files  20 passed (20)
      Tests  191 passed (191)
================ verify summary (17s) ================
PASS  contracts: scarb fmt --check
PASS  contracts: scarb build
PASS  contracts: snforge test
PASS  app: npm run lint
PASS  app: npm run typecheck
PASS  app: npm test
PASS  app: npm run build
RESULT: OK
```

### `DEVNET_PORT=5062 bash scripts/verify.sh e2e`
```
 Test Files  1 passed | 1 skipped (2)
      Tests  3 passed | 1 skipped (4)
  ✓  1 …agree a weekly circle and the final payer releases the first pot (17.7s)
  1 passed (18.9s)
================ verify summary (51s) ================
PASS  e2e: scripts/devnet-smoke.sh
PASS  e2e: deploy-testnet.sh
PASS  e2e: scripts/demo-seed.sh
PASS  e2e: app devnet integration
PASS  e2e: Playwright Chromium
RESULT: OK
```

## Proposed `DECISIONS.md` lines

```
- 2026-11-29 | app | R5 (F2R-13): derive RoundState.payoutReleased from the single bounded vault event scan (PayoutReleased + settled && payoutOwed == 0) using metadata.fromBlock or deployBlock; on non-devnet networks without a positive lower bound, skip the scan and never mark rounds as released.
- 2026-11-29 | app | R5 (X-01, X-03): StarknetCircleService makes SNIP-12 metadata issued_at monotonic per instance (max(now, last + 1)) without weakening server replay checks, and alreadyPaidResult reads round_info once (reporting undefined/unknown on read failure and replacing the failed toast with a confirmed status).
```
