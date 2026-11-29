# R7: metadata API rate limits, fail-closed verify, unverified cap, unique names

Scope: owner audit `docs/reviews/R7-owner-audit.tr.md`, findings O-1, O-2 (server part) and
D-1 (shared paymaster limit). Base: `main` at 901ef0c. `contracts/` untouched.

## Changes

- **New `app/src/lib/rateLimit.ts`.** An async `RateLimiter` with fixed windows.
  - `RedisRateLimiter` sends one Upstash/Vercel KV REST `/pipeline` call per request, with `INCR` + `EXPIRE <window+1> NX` for each bucket. The window index is part of the key.
  - `MemoryRateLimiter` keeps buckets per instance. It prunes expired buckets and stops at 50 000 buckets.
  - Redis is chosen through `selectMetadataStore` (`metadata/storeConfig.ts`), so env parsing is not duplicated. Without Redis, or when a Redis call fails, the in-memory limiter answers that request. This never fails open. A single warning is logged per process, with no URL, token or body in it.
  - Bucket ids (IPs, vaults) are SHA-256 hashed before use as keys.
  - A refused request gets HTTP 429 `{error}` with `Retry-After` and `cache-control: no-store`.
- **Routes.** Every POST under `/api/circles/**` passes `limitMetadataRequest` (`metadata/server.ts`) before any RPC or store work.
  - The trusted IP comes from `getPaymasterClientKey`: the Netlify edge-bound IP, the Vercel IP, or `shared`.
  - Writes (`/api/circles`, `/claims`, `/codes`) count per IP and per vault. Register reads the vault from the body, so its per-vault check runs after the 4 KB body parse.
  - `/view` counts per IP.
  - `POST /api/paymaster` (`route.ts`) puts the shared per-IP and overall limits in front of `handlePaymasterPost`. The handler's own in-memory limits stay as they were.
- **Fail-closed verify (`metadata/verify.ts`, `chain/rpc.ts`).** `verifyAccountSignature` returns `"unverifiable"` only for JSON-RPC error 20 (CONTRACT_NOT_FOUND).
  - starknet.js 10.8 throws `RpcError`, whose `code` getter is `baseError.code`. `withChainGuard` passes errors through unchanged. `isContractNotFoundError` checks `code` / `baseError.code === 20`.
  - Any other `getClassHashAt` failure (network, timeout, other RPC code, wrong chain) throws `SignatureCheckUnavailableError`. Register, add-code and claim then answer **503** and store nothing.
  - Checked against a real `starknet-devnet`: an undeployed address answers `{"code":20,"message":"Contract not found"}` and is classified unverifiable. An unreachable RPC is not.
- **Unverified cap and expiry (`metadata/handlers.ts`).**
  - `MAX_UNVERIFIED_CLAIMS_PER_CIRCLE = 10` live unverified claims. Over the cap: 429.
  - `UNVERIFIED_CLAIM_TTL_SECONDS = 3600`.
  - Expired unverified claims are pruned on every claim and register update. Views hide them right away.
  - An address refreshing its own unverified claim takes no new slot.
  - Verified and seed claims never expire and never count against the unverified cap.
  - The total `MAX_CLAIMS_PER_CIRCLE = 64` is unchanged.
- **Unique display names (O-2).**
  - Names are compared with `displayNameKey`: NFKC, trim, whitespace collapse, lower-case, NFKC again.
  - The rule applies to claims and to the organizer's register. The organizer's registered name is held in its claim, so it is reserved.
  - The same address may re-claim its own name.
  - A conflict answers 409 `{error:"Name already taken in this circle.", code:"NAME_TAKEN"}`.
- **`MetadataError.code`** (`types.ts`) is optional and typed `MetadataErrorCode = "NAME_TAKEN"`.
  - `HttpMetadataClient` and `InProcessMetadataClient` set it only for known codes, using `metadataErrorCode` in `client.ts`.
  - The UI can check `err instanceof MetadataError && err.code === "NAME_TAKEN"`.
- **Test fake (outside the file list).** `app/src/lib/__tests__/fakeChain.ts` now throws `{ code: 20 }` for an unknown account instead of a plain `Error`. That is what a real node does.
  - Without this fix, three existing tests (`f2ReviewFixes`, `r5ServiceFixes`, `metadataApi`) correctly fail closed with 503.
  - It is a one-line change. Merge it with this branch.

## Limits chosen

All windows are 60 s fixed windows. "Shared" is the cap for the single `shared` bucket (no trusted IP: self-hosted, devnet, Playwright, or Netlify without the edge meta header).

| Bucket | Limit | Shared | Why |
| --- | --- | --- | --- |
| `circles:write:ip` | 20/min | 2 000 | One join needs about 2 writes (claim, verified re-claim). 20 still allows an organizer to register and add codes again. |
| `circles:write:vault` | 60/min | n/a | A 30-member circle (contract max) joining at once needs about 60 writes. Caps RPC/Redis cost per circle, whatever the source IPs. |
| `circles:view:ip` | 60/min | 5 000 | Normal page loads and polling. Each view is one Redis read. |
| `paymaster:ip` | 30/min | 2 000 | Same as the handler's per-instance limit, now shared across instances. |
| `paymaster:overall` | 120/min | n/a | Same as the handler's overall cap, now shared across instances (D-1). |
| Unverified claims per circle | 10 live, 1 h TTL | n/a | A real unverified claim lives only seconds, between the first claim and the verified re-claim after `request_join` (`starknetCircleService.requestJoin`). 10 covers a burst of new members joining together. |

Residual risk: someone with the invite code can keep 10 unverified slots full, refreshing them every hour. That blocks only *new, undeployed* joiners of that circle. Deployed accounts are not affected. Fixing it fully needs invite revocation (deferred, see below).

## Tests

- `rateLimit.test.ts` (new, 15 tests):
  - fixed window and Retry-After
  - id and scope separation
  - shared limit
  - multiple buckets
  - pruning and bucket cap
  - hashed keys
  - the exact Redis pipeline body (`INCR`, `EXPIRE … NX`, Bearer auth)
  - Redis failure falls back to memory and stays limited, logging once with no secrets
  - network error, command error and bad shape all count as Redis failures
  - Redis vs memory selection
  - `SHARED_CLIENT_KEY === SHARED_RATE_LIMIT_KEY`
  - IP/vault keying on Vercel and off-platform
  - all four POST routes (register, claims, view, paymaster) answer 429 + Retry-After before any other work
- `verifySignature.test.ts` (new, 8 tests):
  - only code 20 counts as CONTRACT_NOT_FOUND
  - a real batched `RpcProvider` with a faked node reply gives code 20 → unverifiable, and an internal error → throws
  - outage, timeout, other RPC codes and a mainnet chain guard all throw
  - claim, register and add-code answer 503 and store nothing during an outage
- `metadataApi.test.ts` (+8 tests):
  - name folding
  - first claim wins with 409 NAME_TAKEN, including full-width, case and space variants
  - the organizer's name is reserved
  - an address can re-claim its own name, and an unverified claim can be upgraded to verified
  - an organizer re-register cannot take a member's name
  - `InProcessMetadataClient` sets `code`
  - the unverified cap, with verified joins still allowed
  - TTL expiry frees the slot and the name, hides the claim in views, and never evicts a verified claim
- `redisMetadataStore.test.ts` (+1 test): claims racing across instances through Redis CAS. Exactly one of four same-name claims wins, and the unverified cap is never overshot.
- `httpMetadataClient.test.ts` (+2 tests): `NAME_TAKEN` is carried on `MetadataError`, unknown codes are ignored, and a bodiless 429 gets the rate-limit message.
- `scripts/verify.sh` (full): all checks pass. `scripts/verify.sh e2e`: all checks pass, including Playwright. The optional HTTP smoke `httpMetadata.devnet.test.ts` was skipped because `APP_BASE_URL` was unset, as before this change.

## Decisions

- Unverified claims: cap 10 per circle, 1 h TTL. Short-lived by design. Verified claims never expire.
- Display-name conflicts: first claim wins. An expired unverified holder frees the name. A verified claim does not bump an unverified holder until it expires.
- The organizer register uses the same uniqueness rule (409 NAME_TAKEN if a member already holds the name).
- An RPC failure during signature verification answers 503, never "unverifiable". A failure in `is_valid_signature` itself still answers 401, as before.
- The rate limiter falls back to in-memory limits per request when Redis fails. It never fails open.
- Rate-limit keys hash the IP/vault, so Redis never holds raw IPs.
- The `shared` bucket gets generous caps so devnet e2e and Playwright keep passing. Production Netlify/Vercel requests carry a trusted IP.
- Register's per-vault check runs after the body parse, because the vault is only in the body. The per-IP check runs before.

## Finding status

| Finding | Status | Note |
| --- | --- | --- |
| O-1 (a) no rate limit on `/api/circles/**` | **Fixed** | Shared Redis/memory limiter per IP and per vault on every POST. |
| O-1 (b) verify fails open on RPC errors | **Fixed** | Only CONTRACT_NOT_FOUND (code 20) is unverifiable; anything else → 503, nothing stored. |
| O-1 lower cap for unverified claims | **Fixed** | 10 live per circle, 1 h TTL, pruned on each update, verified never evicted. |
| O-2 (server) duplicate display names | **Fixed** | Unique per circle after NFKC/trim/collapse/case-fold; 409 `NAME_TAKEN`; `MetadataError.code`. Join-page UI is another worker's task. |
| D-1 paymaster limit per instance | **Fixed** (shared limit) | Per-IP 30/min and overall 120/min shared through Redis in `route.ts`. The per-instance limits in the handler stay as a second layer. Needs Redis configured on the host (Owner action: same `UPSTASH_REDIS_REST_*` / `KV_REST_API_*` as the metadata store). |
| Invite-code revocation | **Deferred** | Needs a new signed organizer action ("revoke_code"), a migration of the primary `inviteCodeHash` (today it cannot be removed, only added to), and a UI. That is a contract-interface-level product decision, not trivial. |
| Single-use SRC-6 invites | **Deferred** | Needs a per-invite signed nonce flow and organizer-side issuance. Bigger design change; the TTL and the unverified cap limit the damage meanwhile. |

## Cross-review addendum (R7 X)

Reviewed and hardened in `docs/reviews/R7-xreview-server-headers.md`. Changes:

- Buckets are consumed in order and stop at the first refusal (X-2).
- The Redis counter is one Lua `EVAL` per bucket. It replaces the `/pipeline` + `EXPIRE NX` (X-4).
- IPv6 clients are bucketed per /64 (X-3).
- Per-vault limits now run inside the handlers, after the invite code matched (X-1):
  - claims use `circles:write:vault` 60/min
  - views use `circles:view:vault` 300/min
  - organizer writes use the new `circles:org:vault` 20/min
- Invisible characters are ignored when display names are compared (X-5).
- `limitMetadataRequest` no longer takes a vault, and `limitVaultWrite` is gone.
