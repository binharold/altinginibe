# Independent Review R4: Home-Screen Gating (3-2) & Redis Metadata Store (3-3)

**Reviewer:** Independent worker (`ai-panel/934f4013-4-2`, did not author `ai-panel/934f4013-3-2` or `ai-panel/934f4013-3-3`)  
**Branches reviewed:** `ai-panel/934f4013-3-2`, `ai-panel/934f4013-3-3` merged onto `main` (`e6092fd`)  
**Reference specs:** `docs/CONTRACT_INTERFACE.md`, `AGENTS.md` (product red lines & trust boundary)

---

## Summary Table

| ID | Scope | Severity | Summary | Status |
|---|---|---|---|---|
| R4-01 | 3-2 | **important** | `canInvite` ignored `phase === "Forming"` and `HomeDashboard` rendered "Invite members" only when `phase !== "Forming"` | Fixed + Vitest |
| R4-02 | 3-2 | **important** | Pay button remained enabled at/after `closesAt` (and on settled/forfeited rounds), reverting with `WRONG_ROUND` | Fixed + Vitest |
| R4-03 | 3-2 | **important** | Exited member with `currentRound < exitEffectiveRound` still owes the current round on-chain, but Pay was hidden | Fixed + Vitest |
| R4-04 | 3-2 | **important** | `doesMemberOweRound` / `getMemberArrears` treated forfeited rounds as unpaid arrears, showing a reverting Pay button | Fixed + Vitest |
| R4-05 | 3-2 | **important** | Case-only `.toLowerCase()` address comparisons in `HomeDashboard.tsx` and `mock.ts` broke arrears Pay, payout slot, and leave UI when Starknet leading zeros differed | Fixed + Vitest |
| R4-06 | 3-2 | minor | `settleableRound` missed opened, fully-funded head rounds before `closesAt` (e.g., 0-payer round after exits) | Fixed + Vitest |
| R4-07 | 3-2 | minor | `userHasLeft` in `HomeDashboard.tsx` checked only `status === "left"`, ignoring `exitEffectiveRound > 0` | Fixed + Vitest |
| R4-08 | 3-2 | minor | `TxStatusToast.tsx` did not clear 4s auto-dismiss timers on unmount | Fixed |
| R4-09 | 3-2 | info | `AppShell.tsx` (owned by another worker; not edited) always shows the bottom-nav `Invite` tab regardless of phase or role | Open (other worker) |
| R4-10 | 3-3 | minor | `[vault]` API routes called `decodeURIComponent(vault)` without catching `URIError`, returning HTTP 500 on malformed percent-encoding | Fixed + Vitest |
| R4-11 | 3-3 | minor | `RedisRestMetadataStore.update()` slept via `backoff()` after the final failed CAS attempt before throwing | Fixed + Vitest |
| R4-12 | 3-3 | minor | `selectMetadataStore` checked `VERCEL` but not `VERCEL_ENV`; `methodNotAllowed()` omitted `Allow: POST` and `Cache-Control: no-store` | Fixed + Vitest |
| R4-13 | 3-3 | info | On Vercel without Redis, `POST /api/circles/[vault]/claims` returns 404 (via `get() -> null`) rather than 503 | Documented tradeoff |

---

## Part A: Home-Screen Gating (3-2)

Files reviewed: `app/src/lib/homeActions.ts`, `app/src/components/HomeDashboard.tsx`, `app/src/components/TxStatusToast.tsx`, `app/messages/en.json`, `app/src/lib/__tests__/homeActions.test.ts`, and domain helpers called by `HomeDashboard.tsx` in `app/src/lib/mock.ts`.

### R4-01 (important) — `canInvite` did not check `Forming`, and `HomeDashboard` rendered Invite in the opposite phase
- **Location:** `app/src/lib/homeActions.ts` (`canInvite`), `app/src/components/HomeDashboard.tsx` (forming vs non-forming sections).
- **Concrete scenario:**
  1. Organizer opens a circle in `Forming` phase. `HomeDashboard` renders `<FormingConfirmationPanel>`, which has no Invite link; the organizer has no Invite button on the home screen while members still need to join.
  2. Organizer opens a circle in `Active`, `Completed`, or `Cancelled` phase. `canInvite` returned `true` and `HomeDashboard` rendered "Invite members" inside `{circle.phase !== "Forming" && (...)}`, even though `request_join` and `approve_member` revert with `WRONG_PHASE` after start.
- **Fix status:** **Fixed.** `getHomeActions` now sets `canInvite: isOrganizer && circle.phase === "Forming"`. `HomeDashboard.tsx` renders the "Invite members" link only in the `Forming` block when `actions.canInvite` is true, and removes it from the `phase !== "Forming"` section. Verified by Vitest in `app/src/lib/__tests__/homeActions.test.ts`.

### R4-02 (important) — Pay button shown after `closesAt` (grace ended) or on settled/forfeited rounds, causing `WRONG_ROUND` revert
- **Location:** `app/src/lib/homeActions.ts`, `app/src/components/HomeDashboard.tsx`, `app/messages/en.json`.
- **Concrete scenario:** In an `Active` circle, round 2's 24h grace window expires (`nowSeconds >= roundState.closesAt`) and `settle_round(2)` has not yet been called (`settled === false`). Per `docs/CONTRACT_INTERFACE.md` predicate 2 ("Contribute iff Active, opens_at(r) ≤ now < closes_at(r), unsettled and owes(r,caller)... At close the old round accepts settlement only until settled, then arrears"), `contribute(2)` reverts with `WRONG_ROUND`. Previously `getHomeActions` checked `opensAt` but not `closesAt`, `settled`, or `forfeited`, so an unpaid member saw an active Pay button that reverted on submission.
- **Fix status:** **Fixed.** Added `"closed"` to `PayState`. `getHomeActions` returns `"none"` when `roundState.settled || roundState.forfeited`, and `"closed"` when `roundState.closesAt !== undefined && nowSeconds >= roundState.closesAt`. `HomeDashboard.tsx` displays `home.roundClosedNotice` (no Pay button), while the existing `settleableRound` control lets any connected user close the round so arrears can be paid. Verified by Vitest in `app/src/lib/__tests__/homeActions.test.ts`.

### R4-03 (important) — Exited member who still owes the current round (`currentRound < exitEffectiveRound`) could not pay
- **Location:** `app/src/lib/homeActions.ts`.
- **Concrete scenario:** Member Bob exits during `Active` round 2 (`leave()`). Per `docs/CONTRACT_INTERFACE.md` predicates 3–4, Bob's `exit_round` is `3` (`k + 1`), debts for rounds `≤ 2` are preserved, `owes(2, Bob)` is `true`, and `required_payers(2)` still counts Bob. Previously `getHomeActions` returned `payState: "left"` whenever `member.status === "left" || member.exitEffectiveRound > 0`, hiding the Pay button while Bob still owed round 2 and forcing the round to wait for grace expiry and partial settlement.
- **Fix status:** **Fixed.** `getHomeActions` computes `exemptFromCurrentRound` as `hasLeft && (member.exitEffectiveRound === 0 || circle.currentRound >= member.exitEffectiveRound)`. When `currentRound < exitEffectiveRound`, the member sees `"pay"` (or `"paid"` once paid) alongside the left-circle notice; once `currentRound >= exitEffectiveRound`, `payState` is `"left"`. Verified by Vitest in `app/src/lib/__tests__/homeActions.test.ts`.

### R4-04 (important) — Forfeited rounds were counted as unpaid arrears, showing a reverting "Pay round N" button
- **Location:** `app/src/lib/mock.ts` (`doesMemberOweRound`, `getMemberArrears`), rendered by `app/src/components/HomeDashboard.tsx`.
- **Concrete scenario:** Member Alice (slot 2) exits during round 1; round 2 is forfeited (`forfeited: true`, `RoundSkipped`) and `currentRound` advances to 3. Per `docs/CONTRACT_INTERFACE.md` predicate 4 ("For forfeited r, eligible(r) is empty") and `pay_arrears` ("Require settled payable round (`WRONG_ROUND`)"), nobody owes round 2. Previously `doesMemberOweRound` ignored `roundState.forfeited`, so `getAllMembersArrears` and `getMemberArrears` listed round 2 as unpaid arrears for every active member and rendered a "Pay round 2" button that reverted with `WRONG_ROUND`.
- **Fix status:** **Fixed.** `doesMemberOweRound` now returns `false` when `roundState?.forfeited` is true, and `getMemberArrears` skips rounds with `!roundState.settled || roundState.forfeited`. Verified by Vitest in `app/src/lib/__tests__/homeActions.test.ts`.

### R4-05 (important) — `.toLowerCase()` address comparisons broke arrears Pay, payout slot, and leave UI when leading zeros differed
- **Location:** `app/src/components/HomeDashboard.tsx`, `app/src/lib/mock.ts` (`sameAddr`).
- **Concrete scenario:** A Starknet wallet returns a zero-padded address (`0x0000...0333`) while on-chain reads normalize felts (`0x333`). `getHomeActions` matched by numeric value (`sameAddress`), so current-round Pay worked, but `HomeDashboard.tsx` and `mock.ts` used `.toLowerCase()`. As a result, `getMemberArrears` returned empty `[]` and `isMe` evaluated to `false`, hiding the member's "Pay round N" arrears button, showing "Pending" for their payout month, and hiding the Leave section.
- **Fix status:** **Fixed.** `sameAddr` in `app/src/lib/mock.ts` now compares by `BigInt` value (with `.toLowerCase()` fallback), and `HomeDashboard.tsx` uses `sameAddress` for recipient, current-user, member-row, contribution, and arrears matching (also gating the arrears Pay button on `walletConnected`). Verified by Vitest in `app/src/lib/__tests__/homeActions.test.ts`.

### R4-06 (minor) — `settleableRound` missed opened, fully-funded head rounds before `closesAt`
- **Location:** `app/src/lib/homeActions.ts` (`isRoundSettleable`), `app/src/components/HomeDashboard.tsx`.
- **Concrete scenario:** Per `docs/CONTRACT_INTERFACE.md` predicate 5, "Anyone may settle an opened, fully funded head, including a round with zero required payers. A partial head needs now ≥ closes_at." If exits reduce `expectedPayers` to 0 (or a round filled during an earlier round's grace), the UI previously waited until `closesAt` to show "Close round".
- **Fix status:** **Fixed.** Extracted `isRoundSettleable` in `app/src/lib/homeActions.ts` to allow settling when `nowSeconds >= closesAt` OR (`opensAt !== undefined && nowSeconds >= opensAt && paidCount >= expectedPayers`), wired into `HomeDashboard.tsx`, and verified by Vitest in `app/src/lib/__tests__/homeActions.test.ts`.

### R4-07 (minor) — `userHasLeft` ignored `exitEffectiveRound > 0`
- **Location:** `app/src/lib/homeActions.ts`, `app/src/components/HomeDashboard.tsx`.
- **Concrete scenario:** If a member snapshot carries `exitEffectiveRound > 0` without `status === "left"`, `HomeDashboard.tsx` previously missed showing `leftNotice`.
- **Fix status:** **Fixed.** Exposed `hasLeft` on `HomeActions` and used `actions.hasLeft` in `HomeDashboard.tsx`. Verified by Vitest in `app/src/lib/__tests__/homeActions.test.ts`.

### R4-08 (minor) — `TxStatusToast.tsx` did not clear auto-dismiss timers on unmount
- **Location:** `app/src/components/TxStatusToast.tsx`.
- **Concrete scenario:** If `TxStatusToast` unmounts within 4 seconds of a `confirmed` tx event, the pending `setTimeout` still fires after unmount.
- **Fix status:** **Fixed.** Tracked active timers in a `Set` inside `useEffect` and cleared them in the cleanup function.

### R4-09 (info) — `AppShell.tsx` always shows the bottom-nav `Invite` tab
- **Location:** `app/src/components/AppShell.tsx` lines 25–33 (owned by another worker this round; **not edited**).
- **Concrete scenario:** Non-organizers and visitors on an `Active` or `Completed` circle still see the bottom-nav `Invite` tab, which navigates to `/invite`. The home-screen CTA is now strictly gated to the organizer during `Forming` (`R4-01`), so this is a navigation-shell follow-up for the worker owning `AppShell.tsx`.
- **Fix status:** Open (outside file ownership for this review).

### Verified OK in 3-2
- **Timezones (viewer-local vs circle time):** `formatDeadlineForViewer` formats both deadlines and `opensAt` in the viewer's device timezone with a short zone label and adds `Circle time: <date>` whenever the circle's home timezone renders differently.
- **Unconnected visitors:** `signIn` shows "Sign in to pay" (or `notOpenYet` shows "Payments open <local> · Circle time <home>" before `opensAt`); no Pay, Invite, Settle, or Release buttons appear without a connected signer.
- **C-01 net pot & repeat release:** `potBaseUnits` uses `currentRoundState.payoutOwed` after settlement; in chain mode `payoutReleased` is derived from `info.payoutOwed === 0n`, so a round whose `payout_owed` grows via C-01 netting after an earlier release reappears in `unreleasedRounds`.

---

## Part B: Redis Metadata Store (3-3)

Files reviewed: `app/src/lib/metadata/redisStore.ts`, `app/src/lib/metadata/storeConfig.ts`, `app/src/lib/metadata/server.ts`, `app/src/app/api/circles/route.ts`, `app/src/app/api/circles/[vault]/view/route.ts`, `app/src/app/api/circles/[vault]/claims/route.ts`, `app/src/app/api/circles/[vault]/codes/route.ts`, `app/src/lib/__tests__/redisMetadataStore.test.ts`.

### R4-10 (minor) — Uncaught `URIError` from `decodeURIComponent(vault)` in `[vault]` API routes
- **Location:** `app/src/app/api/circles/[vault]/view/route.ts`, `claims/route.ts`, `codes/route.ts`, `app/src/lib/metadata/server.ts`.
- **Concrete scenario:** Sending `POST /api/circles/%E0%A4%A/view` (invalid percent-encoding) caused `decodeURIComponent(vault)` to throw `URIError: URI malformed`. Because `respond()` only catches `MetadataStoreError`, the error escaped as an unhandled HTTP 500 instead of a clean 400/404.
- **Fix status:** **Fixed.** Added `decodeVaultParam(raw: string): string | null` in `app/src/lib/metadata/server.ts` and used it in all three `[vault]` route handlers. Verified by Vitest in `app/src/lib/__tests__/redisMetadataStore.test.ts`.

### R4-11 (minor) — `RedisRestMetadataStore.update()` slept via `backoff()` after the final failed CAS attempt
- **Location:** `app/src/lib/metadata/redisStore.ts` line 167.
- **Concrete scenario:** Under sustained contention where all 16 CAS attempts (`REDIS_MAX_UPDATE_ATTEMPTS`) lose, iteration `attempt === 15` still awaited `this.backoff(15)` (up to 200 ms) even though the loop immediately exited and threw `MetadataStoreError`.
- **Fix status:** **Fixed.** Guarded backoff with `if (attempt + 1 < REDIS_MAX_UPDATE_ATTEMPTS) await this.backoff(attempt);`. Verified by Vitest in `app/src/lib/__tests__/redisMetadataStore.test.ts`.

### R4-12 (minor) — `VERCEL_ENV` check and `405 Method Not Allowed` response headers
- **Location:** `app/src/lib/metadata/storeConfig.ts` line 84, `app/src/lib/metadata/server.ts` line 94.
- **Concrete scenario:** (1) If an environment sets `VERCEL_ENV` without `VERCEL`, `selectMetadataStore` would have fallen back to the local file store instead of failing closed. (2) `methodNotAllowed()` returned 405 without `Allow: POST` or `Cache-Control: no-store`.
- **Fix status:** **Fixed.** `selectMetadataStore` now checks `value(env, "VERCEL") || value(env, "VERCEL_ENV")`, and `methodNotAllowed()` sets `allow: "POST"` and `cache-control: "no-store"`. Verified by Vitest in `app/src/lib/__tests__/redisMetadataStore.test.ts`.

### R4-13 (info) — `POST /api/circles/[vault]/claims` returns 404 instead of 503 on Vercel without Redis
- **Location:** `app/src/lib/metadata/storeConfig.ts` (`UnconfiguredMetadataStore.get`), `app/src/lib/metadata/handlers.ts` (`handleClaim`).
- **Concrete scenario:** On Vercel with no Redis configured, `handleRegister` and `handleAddInviteCode` hit `store.update()` and return `503 { error: "metadata store not configured" }`. `handleClaim` calls `loadWithCode()` (`store.get()`) first to avoid unauthenticated RPC calls; because `UnconfiguredMetadataStore.get()` returns `null`, `handleClaim` returns `404 { error: "Not found." }`.
- **Fix status:** Documented tradeoff. Keeping `get() -> null` preserves graceful read-only fallback on `/view` (the UI still renders on-chain state with short addresses).

### Verified OK in 3-3
- **Optimistic concurrency & bounded retries:** `CAS_SCRIPT` atomically checks `HGET version` (`false` -> `'0'` in Redis Lua) against `ARGV[1]`, increments `version`, and writes `data`; `PUT_SCRIPT` uses `HINCRBY version 1` so `put` cannot be silently overwritten by an in-flight `update`; retries are strictly bounded by `REDIS_MAX_UPDATE_ATTEMPTS = 16`, and `update` re-reads and parses a fresh copy on each retry.
- **Token confidentiality & server-only isolation:** `UPSTASH_REDIS_REST_*` and `KV_REST_API_*` are read only in server-side route code, never via `NEXT_PUBLIC_`, and never imported by client components. `MetadataStoreError` includes only the command name and HTTP status, with no `cause`, URL, response body, or token.
- **Fail-closed on Vercel & misconfiguration:** Partial pairs, non-HTTPS URLs (other than local loopback), URLs with embedded credentials, and Vercel without Redis all select `UnconfiguredMetadataStore` rather than silently falling back to ephemeral disk or memory.
- **Invite codes hashed only:** `handleRegister`, `handleAddInviteCode`, `handleClaim`, and `seedFromManifest` persist only 64-char lowercase hex SHA-256 hashes; `toView` omits even the hashes.
- **Red line 4 (no public listing/search):** `RedisRestMetadataStore` only issues `HMGET` and `EVAL` on exact `altinginibe:v1:circle:<normalized_vault>` keys (no `KEYS`, `SCAN`, or index); `GET` on all 4 API routes returns `405 Method Not Allowed`.
- **503 error mapping:** `respond()` catches `MetadataStoreError`, logs `err.message` (which contains no secrets), and returns HTTP 503 with `err.publicMessage` and `cache-control: no-store`.

---

## Proposed DECISIONS lines

- `2026-11-29 | Home gating: Invite CTA is shown only to the connected organizer while Forming; Pay hides at/after closesAt ("closed") and remains available to an exited member while currentRound < exitEffectiveRound (R4-01..R4-03).`
- `2026-11-29 | Arrears & addresses: forfeited rounds are never counted as arrears (CONTRACT_INTERFACE predicate 4), and UI/domain address matching uses BigInt felt comparison rather than string equality (R4-04, R4-05).`
- `2026-11-29 | Metadata store: fail closed on VERCEL_ENV as well as VERCEL, skip backoff after the final failed CAS attempt, and return 400/404 instead of 500 on malformed percent-encoded vault route params (R4-10..R4-12).`
