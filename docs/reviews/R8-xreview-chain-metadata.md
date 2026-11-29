# R8 Cross-Review: Chain & Metadata Fixes (A-2, A-3, A-4)

- **Reviewed branch / commit:** `ai-panel/eff16823-1-2` (`f9923997db2f386f7529eea7d7a89487658bf2b8`), merged `--no-ff` into `r8-xreview-chain-metadata` from `main` (`0a381e0`)
- **Author:** claudebenler (Claude Sonnet 5.5)
- **Reviewer:** Antigravity (read-only cross-review; no code modified)
- **Scope:** A-2 (`is_pending` bounded & chunked in 20s), A-3 (30 s future skew, verified-over-unverified upgrade, on-chain binding), A-4 (`is_valid_signature` RPC failure -> 503)

---

## Summary of Checklist Verification

### (a) A-2: Bounded & Chunked `is_pending` Reads
- `PENDING_CHECK_CHUNK_SIZE = 20` and `MAX_UNCLAIMED_PENDING_CHECKS = 20` (`app/src/lib/chain/starknetCircleService.ts:233,239`).
- `readPendingInChunks` (`app/src/lib/chain/starknetCircleService.ts:745-756`) runs sequential chunks of at most 20 concurrent `is_pending` calls, matching `RpcProvider({ batch: 0 })` (`app/src/lib/chain/rpc.ts:118`).
- In production with the real metadata server, `claims` is bounded by `MAX_CLAIMS_PER_CIRCLE = 64` (`app/src/lib/metadata/handlers.ts:64`), so `candidates.length <= 64 + 20 = 84` (at most 5 RPC batches). However, `pendingCheckCandidates` does not defensively cap `claimed` itself (see Finding 5).
- **Spam hiding & missing UI hint:** A real requester whose unverified claim expires after 1 hour (`UNVERIFIED_CLAIM_TTL_SECONDS = 3_600`) — or any requester when `metadata` is `null` (organizer on a second device without an invite code, or metadata outage) — counts as unclaimed. Because unclaimed candidates are kept newest-first and capped at 20, 21 spam `JoinRequested` events hide older real requesters. The organizer receives **no UI hint**; only a console warning via `this.warn(...)` is emitted (`app/src/lib/chain/starknetCircleService.ts:627-636`). See Finding 1.

### (b) A-3: Claim Freshness Window
- `SIGNATURE_MAX_AGE_SECONDS = 600` (`app/src/lib/metadata/typedData.ts:13`), `SIGNATURE_MAX_FUTURE_SKEW_SECONDS = 30` (`typedData.ts:19`), both inclusive in `checkFreshness` (`app/src/lib/metadata/handlers.ts:194-201`).
- Enforced across all three signed write handlers: `handleRegister` (`handlers.ts:242`), `handleAddInviteCode` (`handlers.ts:364`), and `handleClaim` (`handlers.ts:474`).
- Client lead is `MAX_ISSUED_AT_LEAD_SECONDS = SIGNATURE_MAX_FUTURE_SKEW_SECONDS - 10 = 20` (`app/src/lib/chain/starknetCircleService.ts:222`).
- Confirmed by `r8ChainMetadataFixes.test.ts:249-290` and updated `r6ChainFixes.test.ts` / `r6ChainReview.test.ts`.

### (c) A-3: Verified-Over-Unverified Upgrade Rule
- `upgradesUnverified = verified && existing !== undefined && !existing.verified` (`app/src/lib/metadata/handlers.ts:526-529`).
- A verified claim (requiring both a valid on-chain `is_valid_signature` AND `isLinkedOnChain === true`) bypasses `isReplay` only when replacing an unverified record for the **same** address.
- Downgrading verified -> unverified is still blocked with 409 (`handlers.ts:520-522`), and verified -> verified / unverified -> unverified keep strict `issuedAt > existing.issuedAt` replay protection.
- No third party can abuse this to forge or lock out an address; only a minor same-address old-signature replay edge case exists (see Finding 7).

### (d) A-3: On-Chain Binding & Post-Join Background Re-Claim
- `isLinkedOnChain` (`app/src/lib/metadata/handlers.ts:216-225`) reads `vault.organizer()`, `is_member(address)`, and `is_pending(address)` in parallel. Any RPC failure in any of the three views is caught in `handleClaim` (`handlers.ts:504-508`), returning `503` without writing to `deps.store`.
- In `starknet.js@10.8.0`, `waitForTransaction` defaults to `successStates: [ACCEPTED_ON_L2, ACCEPTED_ON_L1]`, so by the time `send("requestJoin", ...)` returns, the client's RPC node has seen `ACCEPTED_ON_L2`.
- However, under A-3 **every** non-organizer joiner (including already-deployed accounts) now receives `verified: false` on the pre-join `claimName` call and depends on `startBackgroundReclaim` (`VERIFIED_RECLAIM_DELAYS_MS = [1_000, 3_000, 9_000]`, 13 s total). If the server's `"latest"` RPC node lags behind the client's RPC by > 13 s on Sepolia, or the user closes the tab / misses a second signing prompt, the claim stays unverified with no recovery path and expires after 1 hour. See Finding 2.

### (e) Open Remainder of Owner's "Sorun 3" (Cross-Address Name Squatting)
- A-3 closes same-address squatting and prevents unlinked accounts from holding permanent verified claims.
- However, `nameHeldByOther` (`app/src/lib/metadata/handlers.ts:127-132,530-532`) still lets an **unverified** claim from another address (`0xbad1`) block a real, on-chain-linked member (`0xb0b`) from claiming their own name (`409 NAME_TAKEN`) for up to `UNVERIFIED_CLAIM_TTL_SECONDS` (1 hour) — and `0xbad1` can renew that unverified claim indefinitely without consuming additional unverified slots (`replacesOwnUnverified`, `handlers.ts:537-553`). See Finding 3.

### (f) A-4: `is_valid_signature` RPC Error Classification (`starknet@10.8.0`)
- Verified against `app/package.json` (`"starknet": "10.8.0"`) and `app/node_modules/starknet/dist/index.mjs` + `@starknet-io/starknet-types-09` / `starknet-types-0104`:
  - `errorCodes.CONTRACT_ERROR = 40`, `errorCodes.ENTRYPOINT_NOT_FOUND = 21`.
  - `RpcError` exposes `this.baseError` (`{ code, message, data }`) and `get code() { return this.baseError.code; }`. Both batched (`BatchClient`) and direct `RpcChannel.fetchEndpoint` calls throw `new RpcError(rpcError, method, params)`.
  - `isContractRejectionError` (`app/src/lib/chain/rpc.ts:87-92`) checks `const code = e.baseError?.code ?? e.code` for `40` or `21`, matching both real `RpcError` instances and test doubles.
- Real account behavior for invalid signatures:
  - **Argent (Ready) / Cairo 2** and **Cartridge Controller** accounts return `0x0` (non-`'VALID'`) for well-formed signatures that fail cryptographic verification, and revert/panic on malformed signature spans or invalid signer variants (surfaced by Starknet JSON-RPC as `CONTRACT_ERROR`, code `40`). Non-SRC-6 contracts without `is_valid_signature` return `ENTRYPOINT_NOT_FOUND` (code `21`).
  - Transport failures (`TypeError`), timeouts, HTTP 5xx, JSON-RPC `-32603`, and transient `CONTRACT_NOT_FOUND` (20) from a lagging replica between `getClassHashAt` and `callContract` all return `false` from `isContractRejectionError` and map to `SignatureCheckUnavailableError` (`503`), which `reclaimVerifiedName` retries.
- Implementation of A-4 is solid; no functional bugs found.

### (g) Clock Skew Risk (> 10 s / > 30 s Fast Phone Clock)
- With `SIGNATURE_MAX_FUTURE_SKEW_SECONDS = 30` and `MAX_ISSUED_AT_LEAD_SECONDS = 20`, a device whose clock is > 30 s fast fails on its very first signed write with `401`, and a device > 10 s fast fails with `401` during a rapid burst in the same slot (and `reclaimVerifiedName` does not retry `401`).
- A safe client-side server-time offset (derived from HTTP `Date` or an explicit `X-Server-Time` response header) mitigates this while keeping the 30 s server bound intact. See Finding 4.

---

## Findings

### Finding 1 — Silent dropping of unclaimed join requests without any UI indicator (A-2)
- **Severity:** `should-fix`
- **Location:** `app/src/lib/chain/starknetCircleService.ts:247-278`, `app/src/lib/chain/starknetCircleService.ts:625-652`
- **Concrete failure scenario:**
  1. A real member sends `request_join`, but their background re-claim fails (e.g., tab closed or Sepolia RPC lag). After 1 hour (`UNVERIFIED_CLAIM_TTL_SECONDS`), `toView()` filters out their unverified claim (`handlers.ts:180`), so they become **unclaimed**. (Alternatively, the organizer opens the circle on a device without the invite code or during a metadata outage, making `metadata === null` and *all* requesters unclaimed.)
  2. An attacker without the invite code submits 21 `JoinRequested` transactions on-chain.
  3. `pendingCheckCandidates` slices `unclaimed` newest-first to `MAX_UNCLAIMED_PENDING_CHECKS` (20) and drops the real member's older request.
  4. `readDetails` logs a console warning (`this.warn(...)`) that end users never see; `Circle` / `CircleDetails` exposes no `droppedPendingRequests` count, so the organizer sees no warning that pending requests were hidden.
- **Suggested fix:** Expose `droppedPendingRequests?: number` on `Circle` (or `CircleDetails`) and show a concise banner in the organizer's Forming view when `droppedPendingRequests > 0` (e.g., explaining that older unverified join requests were not loaded and advising members to re-open the invite link / verify their name).

### Finding 2 — Every joiner now depends on a 13 s detached background re-claim with no recovery path (A-3)
- **Severity:** `should-fix`
- **Location:** `app/src/lib/chain/starknetCircleService.ts:176`, `app/src/lib/chain/starknetCircleService.ts:1082-1160`
- **Concrete failure scenario:**
  1. Because `handleClaim` now requires `isLinkedOnChain` for `verified: true`, **every** non-organizer joiner (even with an already-deployed account) gets `first.verified === false` on line 1090 and relies on `startBackgroundReclaim` after `request_join`.
  2. On Sepolia, `startBackgroundReclaim` sleeps `1 s`, `3 s`, `9 s` (13 s total). If the server's `"latest"` RPC node lags behind the client's RPC by > 13 s, OR the user closes the mobile browser tab right after seeing "Join requested", OR a wallet that prompts on `signTypedData` is dismissed/missed in the background, all attempts fail and only `this.warn` is logged.
  3. Because there is no load-time retry (`XCF-2`) and no manual "Verify name" action in the UI, the member's claim remains unverified and is pruned after 1 hour (`UNVERIFIED_CLAIM_TTL_SECONDS`), turning their name into a truncated hex address and exposing them to Finding 1's spam hiding.
- **Suggested fix:**
  1. Consider either calling `claimName` *after* `request_join` when possible (or keeping pre-join claim for immediate feedback while extending/jittering re-claim backoff, e.g., `[2_000, 5_000, 12_000, 25_000]`).
  2. Add an explicit, user-triggered "Verify my name" button in the member's UI whenever their own claim is unverified (`!member.nameVerified`) or missing while `is_pending` / `is_member`, which calls `claimName` using the saved `DisplayNameStore` entry.

### Finding 3 — Cross-address unverified name squatting remains open ("Sorun 3")
- **Severity:** `should-fix`
- **Location:** `app/src/lib/metadata/handlers.ts:127-132`, `app/src/lib/metadata/handlers.ts:530-553`
- **Concrete failure scenario:**
  1. An attacker with a leaked invite link submits an unverified claim for `"Bob"` from any random undeployed (or unlinked) address `0xbad1`.
  2. The real member `0xb0b` deploys, calls `request_join` (`is_pending === true`), and submits a validly signed claim for `"Bob"`.
  3. `nameHeldByOther(current.claims, address, displayName)` returns `true` because it does not distinguish verified vs. unverified holders, so `0xb0b` receives `409 NAME_TAKEN`.
  4. Before the 1-hour TTL expires, `0xbad1` can submit another claim for `0xbad1` with a higher `issuedAt`; `replacesOwnUnverified` (`handlers.ts:537`) lets it refresh `claimedAt: now` without consuming another unverified slot, keeping `"Bob"` squatted indefinitely.
- **Suggested fix:** In `handleClaim`, when the incoming claim has `verified === true`, ignore/evict any conflicting *unverified* (`!c.verified && c.source === "unverifiable"`) claim held by another address for the same `displayNameKey` (delete that unverified entry when storing the verified claim), while continuing to return `409 NAME_TAKEN` if the conflicting claim is `verified` or `source: "seed"` (or if the incoming claim is itself unverified).

### Finding 4 — Fast mobile device clocks (> 10 s on burst, > 30 s on first write) get non-retryable 401 (A-3)
- **Severity:** `should-fix`
- **Location:** `app/src/lib/metadata/typedData.ts:19`, `app/src/lib/chain/starknetCircleService.ts:222,907-931`, `app/src/lib/metadata/client.ts:50-66`
- **Concrete failure scenario:**
  1. A mobile user's clock is 35 s ahead of UTC (or 15 s ahead during a rapid sequence of writes that pushes `nextIssuedAt` to `+16 s..+20 s`).
  2. `nextIssuedAt` computes `issuedAt` from `Date.now() / 1000`, producing `issuedAt - serverNow > 30`.
  3. `checkFreshness` rejects the request with `401 "Signature expired."`. In `reclaimVerifiedName`, `401` is treated as non-retryable (`isRetryableClaimError`, line 195), so the user cannot register or claim a name until they manually fix their phone clock.
- **Suggested fix:** Keep `SIGNATURE_MAX_FUTURE_SKEW_SECONDS = 30` on the server, and add a server-time offset on the client: emit `X-Server-Time` (UNIX seconds, or use the standard `Date` response header) from `toResponse` (`app/src/lib/metadata/server.ts:74-79`), capture `serverOffsetSeconds = serverNow - Math.floor(Date.now() / 1000)` in `HttpMetadataClient` on every response (including `view` and `401`), and compute `now()` as `Math.floor(Date.now() / 1000) + serverOffsetSeconds`.

### Finding 5 — `pendingCheckCandidates` does not defensively cap `claimed.length` (A-2)
- **Severity:** `nit`
- **Location:** `app/src/lib/chain/starknetCircleService.ts:263-265`
- **Concrete failure scenario:** `pendingCheckCandidates` relies on the server's `MAX_CLAIMS_PER_CIRCLE` (64) to bound `claimed`. If `meta` is supplied from a misconfigured/compromised metadata endpoint or a future store change with thousands of claims, `readPendingInChunks` would still issue unbounded `is_pending` chunks (20 at a time).
- **Suggested fix:** Cap `claimed` at `MAX_CLAIMS_PER_CIRCLE` (or a local constant like `MAX_CLAIMED_PENDING_CHECKS = 64`) inside `pendingCheckCandidates` as defense in depth.

### Finding 6 — `checkFreshness` is declared `async` without any `await` (A-3)
- **Severity:** `nit`
- **Location:** `app/src/lib/metadata/handlers.ts:194-201`
- **Concrete failure scenario:** No functional failure; minor unnecessary promise allocation and `await` at lines 242, 364, and 474.
- **Suggested fix:** Make `checkFreshness` synchronous (`function checkFreshness(issuedAt: unknown, now: number): boolean`).

### Finding 7 — Same-address pre-join signed claim replay during unverified-to-verified upgrade (A-3)
- **Severity:** `nit`
- **Location:** `app/src/lib/metadata/handlers.ts:526-529`
- **Concrete failure scenario:** Suppose a deployed user signs claim `C1` (`displayName: "Alice1"`, `issuedAt: 100`) before `request_join`, then signs `C2` (`displayName: "Alice2"`, `issuedAt: 105`) before `request_join` (both stored unverified). If an attacker captured `C1` and replays it right after `request_join` lands on-chain (within 600 s), `upgradesUnverified` is true and bypasses `isReplay`, upgrading the claim to `"Alice1"` instead of `"Alice2"`. Impact is minimal: `"Alice1"` was legitimately signed by the same user within the last 10 minutes, and the user can immediately overwrite it with `issuedAt > 100`.
- **Suggested fix:** Acceptable as-is given the trade-off against future-dated unverified squatter claims; no change required unless stronger nonce-based replay protection is introduced later.

---

## Verification Results

1. **Targeted R8 tests:**
   `cd app && npx vitest run src/lib/__tests__/r8ChainMetadataFixes.test.ts`
   - **PASS:** 1 test file, 22 / 22 tests passed (535 ms).

2. **Full verification suite (`scripts/verify.sh`, SIGHUP reset to default):**
   - `contracts: scarb fmt --check` — **PASS**
   - `contracts: scarb build` — **PASS**
   - `contracts: snforge test` — **PASS** (76 / 76 tests)
   - `app: npm run lint` — **PASS**
   - `app: npm run typecheck` — **PASS**
   - `app: npm test` — **PASS** (46 test files, 620 / 620 tests)
   - `app: npm run build` — **PASS**
   - `scripts: enable-ci tests` — **PASS** (22 / 22)
   - **RESULT: OK** (43 s)

---

Verdict: APPROVE
