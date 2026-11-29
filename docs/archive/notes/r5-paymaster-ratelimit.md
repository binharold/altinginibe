# R5 — F2R-09: Paymaster Rate Limiter & Forwarding Header Trust Boundary

Date: 2026-11-29  
Branch: `ai-panel/47b5a601-1-3` (from `main` `1ef5fe8`)

## What changed

- `app/src/lib/paymasterHandler.ts`:
  - Added `isRunningOnVercel(env)` using the same detection rule as `app/src/lib/metadata/storeConfig.ts` (`VERCEL` or `VERCEL_ENV` non-empty after trim).
  - Replaced private `getClientKey(request)` with exported `getPaymasterClientKey(request, env)` and `SHARED_RATE_LIMIT_KEY = "shared"`.
  - **Off Vercel**: ignores all client-supplied forwarding headers (`x-forwarded-for`, `x-real-ip`, `x-vercel-forwarded-for`) and always keys the rate limiter on `SHARED_RATE_LIMIT_KEY` (fail closed into one shared bucket).
  - **On Vercel**: keys on `x-forwarded-for` (first trimmed entry), falling back to `x-real-ip`, and failing closed to `SHARED_RATE_LIMIT_KEY` if neither header is present.
  - Added optional `env` parameter (default `process.env`) to `handlePaymasterPost` so tests can exercise both Vercel and off-Vercel modes cleanly without mutating global env state.
- `app/src/lib/__tests__/paymasterRateLimit.test.ts`:
  - Added 5 Vitest tests covering Vercel detection (`VERCEL` and `VERCEL_ENV`), ignoring spoofed headers off Vercel, sharing one bucket and triggering HTTP 429 off Vercel when rotating spoofed headers, per-IP isolation on Vercel via `x-forwarded-for` / `x-real-ip`, and HTTP 429 enforcement per IP on Vercel.

## Vercel platform header source

- Source URL: https://vercel.com/docs/headers/request-headers (verified HTTP 200).
- Per Vercel's Request Headers documentation:
  - `x-forwarded-for` contains the client's public IP address, and Vercel overwrites incoming `x-forwarded-for` headers to prevent IP spoofing (unless an Enterprise Trusted Proxy is explicitly configured).
  - `x-real-ip` is set identically to `x-forwarded-for` by Vercel's edge network.

## Country gate / proxy check (report only, no changes)

- Checked `app/src/proxy.ts`, `app/src/lib/countryGate.ts`, and `app/src/lib/countryBlock.ts`.
- `extractTrustedCountryHeader` (`app/src/lib/countryBlock.ts:63-81`) reads `x-vercel-ip-country` **only** when `env.VERCEL === "1"` (or in non-production when `TRUST_GEO_HEADER_IN_DEV === "1"`). Off Vercel in production, client-supplied geo headers are ignored and `resolveGeoMissingPolicy` fails closed (`"block"`) unless `GEO_MISSING_POLICY=allow` is explicitly set.
- No change required.

## X-02 status (kept open on purpose)

- `X-02` (`docs/reviews/F2-fix-crosscheck.md` line 25 — `register` and `add_code` sharing `organizerIssuedAt` across two organizer devices with clock skew) **stays open on purpose**: it is not a lock-out (a retry succeeds once the second device's clock passes the previous `issued_at`), and loosening or splitting the replay guard is riskier than the minor skew edge case.

## Exact test output lines

Targeted Vitest run (`cd app && npx vitest run src/lib/__tests__/paymasterRateLimit.test.ts`):

```text
 ✓ src/lib/__tests__/paymasterRateLimit.test.ts (5 tests) 6ms
   ✓ F2R-09: paymaster rate-limiter client key & Vercel trust boundary (5)
     ✓ detects Vercel via VERCEL or VERCEL_ENV (matching metadata/storeConfig) 1ms
     ✓ off Vercel, ignores spoofed forwarding headers and uses one shared bucket key 1ms
     ✓ on Vercel, keys on platform-overwritten x-forwarded-for or x-real-ip and fails closed if absent 0ms
     ✓ off Vercel, rotating spoofed x-forwarded-for / x-real-ip headers shares one bucket and triggers 429 2ms
     ✓ on Vercel, platform header isolates per-IP buckets and still triggers 429 per client 1ms

 Test Files  1 passed (1)
      Tests  5 passed (5)
```

Full `scripts/verify.sh` run:

```text
Tests: 76 passed, 0 failed, 0 ignored, 0 filtered out
 ✓ src/lib/__tests__/paymasterRateLimit.test.ts (5 tests) 11ms
 Test Files  20 passed (20)
      Tests  188 passed (188)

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

(Note: an earlier `scripts/verify.sh` run hit a transient CAS contention flake in the unrelated `redisMetadataStore.test.ts` multi-instance race test; the subsequent full `scripts/verify.sh` run passed all 7 checks with 0 failures.)

## Proposed DECISIONS.md line

```text
- 2026-11-29 | app | F2R-09: paymaster rate limiter trusts `x-forwarded-for`/`x-real-ip` only when `VERCEL` or `VERCEL_ENV` is set (matching `metadata/storeConfig.ts`, per https://vercel.com/docs/headers/request-headers) and fails closed into one shared bucket off Vercel; X-02 stays open on purpose (not a lock-out; changing the replay guard is riskier).
```

## R6 follow-up

R5 cross-check findings `R5-C-04` (strict `VERCEL === "1"` check and single-IP `node:net` `isIP` validation) and `R5-C-05` (off-Vercel sponsorship refusal without explicit `PAYMASTER_ALLOW_SELF_HOSTED=1` opt-in, plus an overall process-wide sponsor cap) are addressed in `docs/archive/notes/r6-paymaster.md`.
