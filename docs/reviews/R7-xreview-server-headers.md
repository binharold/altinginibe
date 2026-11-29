# R7 cross-review: metadata/paymaster rate limits (1-2) and security headers (1-5)

- **Reviewer account:** claude (worktree `e95d89ce-2-2`, model Claude Sonnet 5.5). The reviewer did not write either branch.
- **Branches and commits reviewed:**
  - `ai-panel/e95d89ce-1-2` at `bc8d799`, author claude 113: shared rate limit, fail-closed verify, cap on unverified claims, unique names (R7 O-1, O-2 server side, D-1).
  - `ai-panel/e95d89ce-1-5` at `c012afd`, author codex: security headers, D-2, MIT LICENSE, personal-path cleanup (R7 O-3, D-2, D-7).
- **Base:** `main` at `901ef0c`, merged with `ai-panel/e95d89ce-1-1` … `1-5`. The octopus merge was clean.
- **Scope:** `contracts/` was not touched. No secrets, no push, no PAYMASTER_API_KEY.

## Step 0: merged tree before the fixes

- The first `scripts/verify.sh` run was red, but only because `app/node_modules` was missing in the fresh worktree. That is an environment problem, not a code failure. All 76 contract tests passed.
- After `scripts/setup.sh`, `scripts/verify.sh app` passed: 32 files, 377 tests, lint, typecheck and build all green.

## Owner requirements

### 1-2: rate limits, verify, unverified cap, unique names

| Owner requirement | Status | Evidence (after this review) |
| --- | --- | --- |
| IP-based shared Redis limit on `/api/circles/**` | Met | `app/src/lib/metadata/server.ts:114` (`limitMetadataRequest`) is called first in every route (`app/src/app/api/circles/route.ts`, `[vault]/claims`, `[vault]/view`, `[vault]/codes`). |
| Vault-based shared Redis limit on `/api/circles/**` | Met (fixed: X-1, view had none) | `server.ts:135` (`limitVault`), called from `handlers.ts:230,339` (organizer writes), `:414` (view) and `:437` (claim). |
| IP limit on `/api/paymaster` (shared, plus overall) | Met | `app/src/app/api/paymaster/route.ts:32`. The paymaster has no vault limit; `paymasterPolicy` already pins the vault. |
| Trusted client IP; `x-forwarded-for` cannot be spoofed | Met | Same helper as the paymaster: `getPaymasterClientKey` (`paymasterHandler.ts:126`). On Netlify it uses the edge-bound IP only. On Vercel it uses Vercel's overwritten `x-forwarded-for`. Elsewhere it uses the `shared` bucket. Test: `rateLimit.test.ts` "does not let a spoofed x-forwarded-for …". |
| Atomic Redis counter; a key never lives without a TTL | Met (fixed: X-4) | `rateLimit.ts:231` uses a Lua `INCR` + `TTL<0 → EXPIRE` script, one EVAL per bucket. |
| Redis error → in-memory fallback, never fail-open; memory map pruned | Met | `rateLimit.ts:301` (fallback) and `rateLimit.ts:172` (prune; now down to 90 % of the cap). |
| 429 carries `Retry-After` | Met | `rateLimit.ts:349`; per-vault 429 via `HandlerResult.headers` → `server.ts` `toResponse`. |
| `verify.ts`: "unverifiable" only for a not-deployed account (code 20); RPC error → 503, nothing stored | Met | `verify.ts:51-52`, `chain/rpc.ts:55`. Tests use the installed `starknet` `RpcError`, both directly and through a real `RpcProvider`: `verifySignature.test.ts` and `r7ServerXReview.test.ts` (codes 24, 63, -32603 → 503 with nothing stored; code 20 → stored unverified). |
| Separate, lower cap for unverified claims | Met | `handlers.ts:72` sets 10 live claims per circle; `:77` sets a 1 h TTL. |
| The same display name cannot be used twice in a circle | Met (hardened: X-5) | `handlers.ts:96` (`displayNameKey`: NFKC, invisible characters removed, trim, collapsed spaces, lower case). The check runs inside the atomic `store.update` (`handlers.ts:469-481`). Race tests: `redisMetadataStore.test.ts` (Redis CAS) and `r7ServerXReview.test.ts` (in-memory, two claims at once). |
| Client re-claims a verified name after deploy | Partly (client side, not in my files) | `starknetCircleService.ts:850` re-claims once and swallows errors. See X-7. |

### 1-5: headers, D-2, LICENSE, D-7

| Owner requirement | Status | Evidence |
| --- | --- | --- |
| frame-ancestors, X-Frame-Options, Referrer-Policy, nosniff, HSTS, Permissions-Policy in `netlify.toml` and `next.config.ts` | Met | `app/src/lib/securityHeaders.ts:21-30`, `app/next.config.ts:8`, `netlify.toml:33-39` |
| Full CSP report-only, so the passkey flow is not broken | Met | Enforced: only `frame-ancestors 'none'; base-uri 'self'; object-src 'none'`. Everything else is in `Content-Security-Policy-Report-Only`. |
| Permissions-Policy delegation covers the Cartridge keychain | Met (verified against node_modules) | Installed `@cartridge/controller` 0.13.16: the keychain origin constant is `https://x.cartridge.gg` (`dist/policies-*.js`). The iframe `allow` is `publickey-credentials-create *; publickey-credentials-get *; clipboard-write; geolocation *; payment *` (`dist/index.js`, `buildIframeAllowList`). Our policy delegates both WebAuthn features to `(self "https://x.cartridge.gg")`. Test `r7HeadersXReview.test.ts` reads the installed bundle. |
| No doubled values between toml and Next | Met (parity test) | There is exactly one `[[headers]]` rule. Every value is a single value and the toml values equal `securityHeaders()` (`securityHeaders.test.ts`, `r7HeadersXReview.test.ts`). Netlify applies `[[headers]]` only to static files (see H-1). |
| Report-only `connect-src` has the configured RPC origin and Cartridge | Met | `securityHeaders.ts` adds the origin of `NEXT_PUBLIC_STARKNET_RPC_URL`, `api.cartridge.gg` and `static.cartridge.gg` (added, H-2). |
| D-2: exemptions are only `/_next/static/*`, `/_next/image`, `/icons`, manifest, sw.js, favicon, `/blocked` | Met (fixed: H-3) | `countryBlock.ts:118-126`, `netlify.toml:24`. The tests show `/_next/data/x`, `/_next/foo`, `/_next/static`, `/api/*`, `/iconsx` and `/icons` stay gated, and that the toml list is a subset of the allowed set. |
| MIT LICENSE at the repo root | Met | `LICENSE` |
| D-7: no personal paths | Met | `git grep` for macOS home paths and `file:` URLs (the task's pattern) on the merged tree: 0 matches before and after this review. |

## Findings

Severity: High / Medium / Low / Info.

### Branch 1-2 (server)

| Id | Sev | Where | Finding | Status |
| --- | --- | --- | --- | --- |
| X-1 | **High** | `metadata/server.ts` (before: per-vault bucket counted in the route, before the invite-code check); `[vault]/view` had no vault limit | Anyone who only knows a vault address could use up that circle's per-vault write budget (60/min). Vault addresses are public on-chain, and no invite code was needed. Together with X-2, one IP was enough: 61 requests/min, of which 41 were refused by the IP limit but still counted for the vault. Real members then got 429 on join. | **Fixed (this commit).** Claims and views count the vault bucket only after the invite code matched (`handlers.ts:414,437`). Organizer writes use a separate `circles:org:vault` bucket (`handlers.ts:230,339`), so register spam cannot block claims. `view` now has a per-vault limit (300/min). Tests: `r7ServerXReview.test.ts` X-1 (3). |
| X-2 | **High** | `rateLimit.ts` `verdict()` (before) | Every bucket in a request was incremented even when an earlier one refused. On `/api/paymaster`, one IP sending 121 requests/min used up the **overall** 120/min sponsorship cap for everyone (D-1 regression). | **Fixed.** Buckets are consumed in order and the request stops at the first refusal, in both memory and Redis (`RateLimiter` doc, `rateLimit.ts`). Tests: memory and Redis "X-2" in `rateLimit.test.ts`. |
| X-3 | Medium | `rateLimit.ts`, `server.ts`, `paymaster/route.ts` | Each IPv6 /128 was its own bucket. A client with a /64 (the normal home or cloud allocation) has 2^64 buckets. | **Fixed.** `clientBucketId` maps IPv6 to its /64 and `::ffff:a.b.c.d` to IPv4 (`rateLimit.ts:142`). It is used by the circles routes and the shared paymaster limit. Test X-3. The paymaster handler's own per-instance limiter (not my file) still keys by the full address; that is listed below. |
| X-4 | Medium | `rateLimit.ts` (before: `/pipeline` with `INCR` + `EXPIRE … NX`) | A pipeline is not a transaction. `EXPIRE … NX` needs Redis ≥ 7. On a server that rejects `NX`, `INCR` still succeeded, so keys were left **without a TTL**. Every request then fell back to memory, with only one log line. | **Fixed.** One Lua script per bucket (`RATE_LIMIT_SCRIPT`, `rateLimit.ts:231`): `INCR`, then `EXPIRE` whenever `TTL < 0`. It is atomic, works on any Redis version, and repairs a key without a TTL. The same `EVAL` REST shape is already used by `redisStore.ts`. Tests: the request body, the script contents and the failure fallbacks. |
| X-5 | Medium | `handlers.ts:96` `displayNameKey` | Zero-width and other invisible characters (`U+200B`, soft hyphen, `U+2060`, BOM, variation selectors) passed `validateDisplayName`. So "Ada" and "Ada​" counted as different names but looked identical on the confirm screen (an O-2 bypass). | **Fixed.** `\p{Default_Ignorable_Code_Point}` is removed from the comparison key only; the stored name is unchanged. Tests X-5. |
| X-6 | Low | `rateLimit.ts` `MemoryRateLimiter.prune` | When full (50 000 live buckets), every request swept the whole map, because pruning stopped at exactly the cap. | **Fixed.** It now prunes down to 90 % of the cap. Test "drops to 90 %". |
| X-7 | Medium | `chain/starknetCircleService.ts:850` (client, not my file) | After `request_join`, the verified re-claim is tried **once**, and any error is swallowed (`.catch(() => undefined)`). If it fails (503 during an RPC blip, a 429, or the tab closed), the unverified name expires after 1 h. The member is then shown only by address, and someone else can take the name. Nothing retries later. | **Deferred (outside my files).** Owner of the client files (worker antigravity-72b08f97 this round) should retry the verified re-claim with backoff. They should also re-claim on circle load when the stored claim for the connected account is missing or unverified and the account is now deployed. See "Changes needed outside my files". |
| X-8 | Info | `handlers.ts` name rule | **Squatting decision.** An unverified claim keeps its name until it expires; a verified claim does **not** evict it. Eviction would let a deployed attacker take the name of a real member who is still joining (undeployed), and the attacker's copy would carry a *verified* badge, which is worse than a blocked name. Squatting is bounded: it needs the invite code, at most 10 unverified slots per circle, a 1 h TTL, and the confirm screen shows an unverified badge and short address (T-2). | **Not an issue (documented decision).** |
| X-9 | Low | `verify.ts` `callContract` catch | An RPC outage during `is_valid_signature` (after `getClassHashAt` succeeded) answers 401 "Signature rejected" instead of 503. Likewise `deps.rpc.getChainId()` failing on a cold start throws, which gives a 500. Both still store nothing, so the check stays fail-closed. | **Not an issue (fail-closed).** A UX-only improvement is left for later. |
| X-10 | Low | per-vault limit with many IPs | With the invite code, someone controlling ≥ 4 IPs (or /64s) can still use up a circle's 60/min claim budget. | **Deferred.** This needs invite-code revoke or one-time invites (below). |
| X-11 | Info | invite revoke / one-time SRC-6 invites deferred by the author | **Reasonable to defer.** Revoke needs a new signed organizer action plus a migration of the primary `inviteCodeHash`, which today cannot be removed. One-time invites need per-invite nonces issued by the organizer. Both are interface-level changes to `docs/CONTRACT_INTERFACE.md`-adjacent flows, and both are larger than this hardening round. Until then, the TTL, the unverified cap and now X-1 limit the damage. Neither touches custody. | Agreed: deferred. |

### Branch 1-5 (headers, D-2, LICENSE, D-7)

| Id | Sev | Where | Finding | Status |
| --- | --- | --- | --- | --- |
| H-1 | Low | `netlify.toml` and `next.config.ts` | **Possible double headers.** Netlify's docs say `[[headers]]` apply only to files from its backing store, not to function or edge responses, so normally each response gets one copy. The Netlify Next.js adapter may also copy `next.config` headers onto static files. If it does, the values are identical (enforced by the parity tests), and "DENY, DENY" is deduplicated by the HTML spec. One unclear case remains: HSTS sent twice could be ignored by the browser, and Netlify may add its own HSTS. | **Mitigated with tests.** Now there is a single `[[headers]]` rule, a single value per header, and a toml-to-`securityHeaders()` parity test. The owner checks the live deploy (see Owner actions). |
| H-2 | Low | `securityHeaders.ts` | Report-only `connect-src`/`img-src` lacked `https://static.cartridge.gg`. The installed controller fetches presets and icons from it in the app page, so this would have produced noise reports. | **Fixed.** Added to `connect-src` and `img-src`, mirrored in toml. Test H-2. |
| H-3 | Low | `countryBlock.ts` `startsWith("/icons")` | `/iconsX…` (any path starting with `/icons`) skipped the gate. The owner's list is `/icons/` only. | **Fixed.** Changed to `startsWith("/icons/")`. Tests: `/iconsx`, `/icons`. |
| H-4 | Low | `app/src/proxy.ts:13` matcher (not my file) | The middleware matcher `(?!_next/static\|_next/image\|favicon.ico\|icons/\|sw.js\|manifest.webmanifest)` has no anchors or trailing slash, so on Vercel `/_next/staticX`, `/_next/image-foo` and `/sw.jsX` skip the proxy and its gate. These paths only 404 today, so no content leaks. | **Deferred (outside my files).** Proposed matcher below. |
| H-5 | Info | Permissions-Policy | `payment=()` and `geolocation=()` also switch off the `payment *` / `geolocation *` that the Cartridge iframe asks for. Our flow does not need them: there is no card purchase and gas is sponsored. | **Not an issue.** Revisit only if Cartridge's purchase flow is ever used. |
| H-6 | Info | CSP report-only | There is no `report-to` endpoint, so violations show only in the browser DevTools console. | **Not an issue for now.** The owner checks the console during the phone passkey test before the CSP is enforced. |
| H-7 | Info | `LICENSE` | Standard MIT text, "altinginibe contributors". | OK. |

## Changes needed outside my files

1. `app/src/lib/chain/starknetCircleService.ts` (client files owner), for X-7:
   - Retry the verified re-claim after `request_join` (for example 3 tries with 1 s / 3 s / 9 s backoff), and do not swallow the error silently.
   - When a circle loads, if the connected account is deployed and its claim is missing or `verified: false`, call `claimName` again with the last-used display name.
2. `app/src/proxy.ts:13`, for H-4:
   - Anchor the exemptions: `"/((?!_next/static/|_next/image$|favicon\\.ico$|icons/|sw\\.js$|manifest\\.webmanifest$).*)"`.
   - Add a test that `/_next/staticX` and `/sw.jsX` hit the proxy.
3. `app/src/lib/paymasterHandler.ts`, for X-3:
   - Key the per-instance limiter with `clientBucketId(getPaymasterClientKey(...))` from `rateLimit.ts`, like the shared limiter.

## DECISIONS lines (proposed)

- `R7-X: per-vault metadata limits count only after the invite code matched (claims/views); organizer writes use a separate per-vault bucket — an outsider who knows a public vault address cannot block a circle's joins.`
- `R7-X: rate-limit buckets are consumed in order and stop at the first refusal; a client refused per-IP never consumes the per-vault or overall paymaster cap.`
- `R7-X: Redis rate-limit counter is one Lua script per bucket (INCR, EXPIRE when TTL<0); no Redis 7-only flags.`
- `R7-X: IPv6 clients are rate-limited per /64.`
- `R7-X: display-name uniqueness ignores invisible (Default_Ignorable) characters; an unverified claim keeps its name until its 1 h TTL — a verified claim does not evict it (prevents verified impersonation of a joining member).`
- `R7-X: Permissions-Policy delegates publickey-credentials-get/create to (self "https://x.cartridge.gg"), checked against installed @cartridge/controller 0.13.16; re-check on every controller upgrade.`

## Owner actions

- After the first Netlify deploy, run `curl -sI https://<site>/` and `curl -sI https://<site>/_next/static/<any-file>`. Each security header must appear **once**: `X-Frame-Options`, `Strict-Transport-Security`, `Permissions-Policy`, `Content-Security-Policy`. If HSTS appears twice, remove it from `netlify.toml`.
- Phone passkey test (create and sign in) on the HTTPS preview, with DevTools or remote debugging open. Note any `Content-Security-Policy-Report-Only` console messages before the CSP is enforced.
- Configure Redis (`UPSTASH_REDIS_REST_URL`/`_TOKEN` or `KV_REST_API_*`) on the host, so the limits are shared across instances.

## Tests added or changed

- `app/src/lib/__tests__/rateLimit.test.ts`:
  - X-2 (memory and Redis)
  - X-4 (EVAL body and script)
  - X-6 (prune)
  - X-3 (IPv6 /64)
  - spoofed `x-forwarded-for` on Netlify
  - per-vault keying
  - Redis failure shapes updated for EVAL
- `app/src/lib/__tests__/r7ServerXReview.test.ts` (new):
  - X-1 (outsider, register spam, 429 + Retry-After before RPC)
  - X-5
  - concurrent same-name claims
  - real `RpcError` codes through `handleClaim`
- `app/src/lib/__tests__/r7HeadersXReview.test.ts` (new):
  - D-2 toml ↔ `countryBlock.ts` parity and gated paths
  - single header rule and single values
  - Cartridge keychain delegation read from the installed package
  - `connect-src` contents
  - enforced CSP stays minimal

## Verification

Both were run in the foreground on the merged tree with these fixes:

- `scripts/verify.sh`: RESULT OK.
  - contracts: fmt, build, 76 snforge tests
  - app: lint, typecheck, 34 files / 410 Vitest tests, build
  - scripts: enable-ci tests, including interrupt-HUP with the default SIGHUP
- `scripts/verify.sh e2e`: RESULT OK. It ran devnet smoke, deploy-testnet, demo-seed, the app devnet integration and Playwright Chromium. The optional HTTP metadata smoke was skipped because `APP_BASE_URL` was unset, as before.
- Playwright rewrote `docs/assets/safe-area-iphone-390x844.png`. That change was reverted.
