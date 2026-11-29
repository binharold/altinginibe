# R8 Round 3 Cross-Review: Chain/Metadata Client (`3-1`) and Name Squat (`3-2`)

- **Base commit:** `d1d6777`
- **Reviewed branches:**
  - **A)** `ai-panel/eff16823-3-1` (`608c493`) — F1, F2, F4, F5
  - **B)** `ai-panel/eff16823-3-2` (`6f29bc6`) — F3, F6
- **Overall verdict:** **CHANGES REQUESTED**
  - `ai-panel/eff16823-3-1` (`608c493`): **CHANGES REQUESTED** (1 must-fix in F4; reproduced as a live `npm test` failure: 1 failed / 658 passed)
  - `ai-panel/eff16823-3-2` (`6f29bc6`): **APPROVE** on server-side scope (649/649 tests passed; 1 should-fix client-flow integration gap noted under F3)

---

## Test runs

- **`ai-panel/eff16823-3-1` (`608c493`)** — `cd app && npm test`:
  - **FAILED**: 48 passed, 1 failed (49 files); 658 passed, 1 failed (659 tests).
  - Failing test: `src/lib/__tests__/r8Round3ChainClient.test.ts > R8 round 3 F4: issued_at follows the server clock when the offset is known > a burst of 40 rapid writes stays within the server bound`
  - Error: `Error: The device clock is not advancing; metadata write not signed.` at `src/lib/chain/starknetCircleService.ts:968`.
- **`ai-panel/eff16823-3-2` (`6f29bc6`)** — `cd app && npm test`:
  - **PASSED**: 49 passed (49 files); 649 passed (649 tests), including `r8NameSquat.test.ts` (7/7) and `metadataApi.test.ts` (19/19).

---

## Per-item verdicts (F1–F6)

### F1 — Truncated join-request flag (`3-1`) — **OK**

- **Checked:**
  - `app/src/lib/chain/starknetCircleService.ts:646-664,762`
  - `app/src/lib/types.ts:69-74`
  - `app/src/lib/circleRules.ts:436-442`
  - `app/src/components/FormingConfirmationPanel.tsx:548-555`
  - `app/src/lib/__tests__/r8Round3ChainClient.test.ts:81-102`
- **Assessment:** When `phase === "Forming"` and `pendingCheckCandidates` drops either unclaimed (> `MAX_UNCLAIMED_PENDING_CHECKS = 20`) or claimed (> `MAX_CLAIMED_PENDING_CHECKS = 64`) join requesters, `pendingTruncated` is set to `true`, folded into `circle.eventHistoryTruncated` (`historyTruncated || pendingTruncated`), mapped to `"truncated"` by `eventHistoryNotice()`, and rendered to the organizer in `FormingConfirmationPanel.tsx:548-555` (`data-testid="pending-requests-truncated"`). A count-only warning is also emitted via `this.warn`. No silent drop.

---

### F2 — Longer verified re-claim backoff (`3-1`) — **OK**

- **Checked:**
  - `app/src/lib/chain/starknetCircleService.ts:177,196-201,1170-1204`
  - `app/src/lib/__tests__/r7ClientFixes.test.ts:111-216`
  - `app/src/lib/__tests__/r8Round3ChainClient.test.ts:175-207`
- **Assessment:** `VERIFIED_RECLAIM_DELAYS_MS` is `[2_000, 5_000, 12_000, 25_000]` (4 attempts max, 44 s total). `isRetryableClaimError` retries `MetadataTransportError`, HTTP `429`, and HTTP `500..599` (including `503` from owner rule A-4), and stops immediately on `401` and all other `4xx`. `reclaimVerifiedName` is bounded by `delaysMs.length` and never throws.

---

### F3 — Verified claim evicts another address's unverified name squat (`3-2`) — **issue**

- **Checked:**
  - `app/src/lib/metadata/handlers.ts:111-153,237-246,316-336,520-581`
  - `app/src/lib/metadata/store.ts:60-71`
  - `app/src/lib/__tests__/r8NameSquat.test.ts:1-207`
  - `app/src/lib/__tests__/metadataApi.test.ts:288-312`
  - `app/src/lib/chain/starknetCircleService.ts:1126-1146`
- **Server-side verification (passes owner rules A-3 and A-4):**
  - `isUnverifiedClaim` (`handlers.ts:122-124`) matches only `!claim.verified && claim.source === "unverifiable"`, so verified (`source: "signature"`) and seed (`source: "seed"`) holders are protected and return `409 NAME_TAKEN`.
  - Unverified writers (`writerVerified === false`) always get `409 NAME_TAKEN` and never evict any claim.
  - Replay checks run before `nameConflict` and eviction in both `handleRegister` (`handlers.ts:317-328`) and `handleClaim` (`handlers.ts:551-560`), so replayed requests cannot evict anyone.
  - Same-address upgrade (`upgradesUnverified`, `handlers.ts:551`) lets a verified signature always replace the same address's unverified claim even with an older `issuedAt` (A-3).
  - `isLinkedOnChain` (`handlers.ts:237-246,528-534`) grants `verified = true` only for `vault.organizer()`, `is_member`, or `is_pending`, and fails closed with `503` on RPC errors (A-3, A-4). `checkSignature` (`handlers.ts:156-165,302-304,520-522`) also returns `503` on `SignatureCheckUnavailableError` (A-4).
  - `store.update` (`store.ts:67`) clones before invoking `mutate`, so deleting evicted keys at `handlers.ts:560` does not leak on a subsequent `record: null` return and correctly frees slots before the `MAX_CLAIMS_PER_CIRCLE` check at `handlers.ts:561`.
  - `metadataApi.test.ts:293-294` is an intentional update (switching from verified `CAROL` to unverified `claimGhost(99)` so the test still exercises unverified-vs-unverified `409`, while verified eviction is covered in `r8NameSquat.test.ts`). No wall-clock time bombs (`NOW = 1_900_000_000` is injected via `deps.now`).
- **Findings:**
  1. **`app/src/lib/chain/starknetCircleService.ts:1134-1135` (integration with `app/src/lib/metadata/handlers.ts:527-560`) — `should-fix`:**
     - **Failure scenario:** An attacker `0xbad1` (undeployed) posts an unverified claim for `"Bob"`. The real member Bob opens `/join/[id]`, enters `"Bob"`, and calls `requestJoin()`. `requestJoin()` awaits `this.claimName(vault, "Bob", expectedAccount)` *before* sending `request_join` on-chain (`starknetCircleService.ts:1134-1135`). Because Bob is not yet `is_pending` on-chain, `handleClaim` evaluates `verified = false`, `nameConflict` returns `409 NAME_TAKEN`, and `requestJoin()` throws before `request_join` is ever sent. In the actual app join flow, the unverified squatter still blocks Bob unless Bob joins under a different name first and later calls `claimName` directly.

---

### F4 — Server clock offset for `issued_at` (`3-1`) — **issue**

- **Checked:**
  - `app/src/lib/metadata/server.ts:62-178`
  - `app/src/lib/metadata/client.ts:47-98`
  - `app/src/lib/chain/starknetCircleService.ts:940-975`
  - `app/src/lib/__tests__/r8Round3ChainClient.test.ts:218-385`
  - `app/src/app/api/circles/route.ts`, `app/src/app/api/circles/[vault]/claims/route.ts`, `app/src/app/api/circles/[vault]/view/route.ts`, `app/src/app/api/circles/[vault]/codes/route.ts`
- **Findings:**
  1. **`app/src/lib/chain/starknetCircleService.ts:970` + `app/src/lib/__tests__/r8Round3ChainClient.test.ts:295-330` — `must-fix`:**
     - `nextIssuedAt` computes the wait duration using real wall-clock `Date.now()`:
       `const msToNextSecond = 1000 - (Date.now() % 1000);`
       while checking progress against the injected clock `this.signingNow()` (derived from `this.now()`).
     - **Failure scenario (reproduced live during `npm test` on `608c493`):** In `r8Round3ChainClient.test.ts:295` (`"a burst of 40 rapid writes stays within the server bound"`), `device.ms` starts on an exact second boundary (`(NOW + FAST) * 1000`) and advances only by `sleep(ms)`. Whenever real wall-clock `Date.now() % 1000 > 666` (~33% of every second), each of the 3 wait rounds sleeps `< 334 ms`, so `device.ms` advances `< 1000 ms` in total, `Math.floor(this.now())` never crosses to the next second, and round 3 throws `Error: The device clock is not advancing; metadata write not signed.` at `starknetCircleService.ts:968`. Fix: compute `msToNextSecond` from `this.now()` (e.g., `1000 - (Math.floor(this.now() * 1000) % 1000)`), which matches `Date.now()` in production and is deterministic with injected clocks.
  2. **`app/src/lib/metadata/client.ts:47,94` and `app/src/lib/metadata/server.ts:62-64` — `nit`:**
     - The implementation uses a custom `X-Server-Time` integer UNIX-seconds header rather than the HTTP `Date` header mentioned in the brief. All four `/api/circles` routes emit `X-Server-Time` via `server.ts`, and missing/malformed headers are ignored without corrupting the last offset. However, host/CDN-generated responses that never reach Next.js (e.g., edge 502/503/429) will not carry `X-Server-Time`.
  3. **`app/src/lib/metadata/client.ts:50,62` and `app/src/lib/chain/starknetCircleService.ts:962` — `nit`:**
     - (a) `MAX_SERVER_OFFSET_SECONDS = 86_400` clamps offsets larger than 24 hours; a device with a wrong calendar date (> 1 day ahead or behind) remains outside the 30 s future / 300 s past window (reasonable safety cap).
     - (b) If a phone is 22–30 s ahead on its first write (no prior `view`), the server accepts `issuedAt = S + 25` (within 30 s) and stores `S + 25` as the replay nonce while teaching `offset = -25`. A second write to the same slot within 25 s hits `issuedAt - nowSeconds > MAX_ISSUED_AT_LEAD_SECONDS + 1` (25 > 21), resets `issuedAt` to `S + 1`, and fails with `409 Stale or replayed signature.` until server time passes `S + 25`.
  4. **`app/src/lib/metadata/server.ts:134` — `nit`:**
     - `limitMetadataRequest` accepts `options.nowMs` for `enforceRateLimit`, but calls `serverTimeHeader()` with no argument (`Date.now()`) instead of `options.nowMs`.

---

### F5 — Bounded `is_pending` queries in chunks of 20 (`3-1`) — **OK**

- **Checked:**
  - `app/src/lib/chain/starknetCircleService.ts:242-296,665,773-784`
  - `app/src/lib/__tests__/r8Round3ChainClient.test.ts:104-136`
- **Assessment:** `MAX_CLAIMED_PENDING_CHECKS = 64` (matching `MAX_CLAIMS_PER_CIRCLE`) and `MAX_UNCLAIMED_PENDING_CHECKS = 20`. For 1000 claimed requesters, `pendingCheckCandidates` keeps at most 64 (newest first); for 1000 unclaimed requesters, at most 20; combined worst case is bounded at `64 + 20 = 84` calls, executed sequentially in chunks of `PENDING_CHECK_CHUNK_SIZE = 20` by `readPendingInChunks` (owner rule A-2). No unbounded loops or RPC fan-out.

---

### F6 — Synchronous `checkFreshness` (`3-2`) — **OK**

- **Checked:**
  - `app/src/lib/metadata/handlers.ts:215-222,263,388,499`
- **Assessment:** `checkFreshness(issuedAt: unknown, now: number): boolean` is synchronous, enforces `now - issuedAt <= SIGNATURE_MAX_AGE_SECONDS` and `issuedAt - now <= SIGNATURE_MAX_FUTURE_SKEW_SECONDS` (30 s, owner rule A-3), and all three call sites (`handleRegister`, `handleAddInviteCode`, `handleClaim`) invoke it without `await`.
