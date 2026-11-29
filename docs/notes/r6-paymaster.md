# R6 — Paymaster Fixes (R5-C-04 & R5-C-05)

Date: 2026-11-29  
Branch: `ai-panel/47b5a601-3-3` (fast-forwarded from `ai-panel/47b5a601-2-1`)

## What changed

### R5-C-04: Strict Vercel ingress detection and single-IP validation

- `app/src/lib/paymasterHandler.ts`:
  - Changed `isRunningOnVercel(env)` to require `env.VERCEL === "1"` exactly, matching the country gate (`app/src/lib/countryBlock.ts`, invoked by `app/src/proxy.ts`). `VERCEL_ENV` alone, `VERCEL="0"`, `VERCEL=" 1 "`, or any other value is no longer trusted.
  - Added `parseSingleIp(raw)` using `isIP` from `node:net`. Any missing header, comma-separated multi-value header (for example `198.51.100.10, 10.0.0.1`), or malformed/invalid IP falls back to `SHARED_RATE_LIMIT_KEY` (`"shared"`).
  - On `VERCEL === "1"`, `getPaymasterClientKey` checks `x-forwarded-for` first; if present and invalid/multi-value, it fails closed to `SHARED_RATE_LIMIT_KEY` without falling back to `x-real-ip`. When `x-forwarded-for` is absent, it validates `x-real-ip` with the same `parseSingleIp` check.

### R5-C-05: Refuse off-Vercel sponsorship by default + overall sponsor cap

- **Devnet & client impact check:**
  - In `devnet` mode (`app/src/lib/wallets/devnetWallet.ts`), predeployed devnet accounts pay devnet fees directly via `account.execute(calls)` and never call `/api/paymaster`.
  - In `mock` mode (`app/src/lib/wallet.ts`), operations are simulated in-memory and never call `/api/paymaster`.
  - In `starkzap` mode on Sepolia (`app/src/lib/wallets/starkzapWallet.ts`), Cartridge Controller uses Cartridge's own policy sponsorship, while `/api/paymaster` is configured for AVNU sponsorship; an HTTP 503 JSON error from `/api/paymaster` surfaces cleanly on `wallet.execute(...)` without affecting local devnet or the local wallet fallback.
- `app/src/lib/paymasterHandler.ts`:
  - Added `isPaymasterSponsorshipAllowed(env)`:
    - On Vercel (`VERCEL === "1"`): allowed.
    - Off Vercel: refused with HTTP `503` `{ "error": "Paymaster sponsorship is disabled in self-hosted environments." }` (zero upstream `fetch` calls, no env var names or secrets leaked) unless the server-only opt-in `PAYMASTER_ALLOW_SELF_HOSTED=1` is set (never `NEXT_PUBLIC_`).
    - Under Vitest (`NODE_ENV === "test" && VITEST === "true"` with default `process.env`), existing unit tests in `paymaster.test.ts` continue to exercise upstream forwarding without mutating global env; any explicit `env` object without `VERCEL="1"` or `PAYMASTER_ALLOW_SELF_HOSTED="1"` is refused.
  - Updated `handlePaymasterGet(env)` to return `{ sponsored: false }` off Vercel unless `PAYMASTER_ALLOW_SELF_HOSTED=1` (and `PAYMASTER_API_KEY` + `PAYMASTER_URL`) are set.
  - Added a separate process-wide overall sponsor cap (`PAYMASTER_OVERALL_RATE_LIMIT_MAX_REQUESTS = 120` per 60 seconds via `defaultOverallRateLimiter`, reset by `resetPaymasterRateLimiter`) alongside the per-client / shared bucket limiter (`30` per 60 seconds).
- `app/src/lib/__tests__/paymasterRateLimit.test.ts`:
  - Covers `VERCEL="0"`, `VERCEL_ENV="preview"` alone, multi-value `x-forwarded-for`, invalid IPs, valid single IPv4/IPv6 on `VERCEL="1"`, overall sponsor cap across distinct IPs, off-Vercel 503 refusal without opt-in (including ignoring `NEXT_PUBLIC_PAYMASTER_ALLOW_SELF_HOSTED`), and off-Vercel 200 success with `PAYMASTER_ALLOW_SELF_HOSTED="1"` while preserving the shared cap.

## Invariants kept unchanged

- `app/src/proxy.ts` country gate still returns HTTP 451 for blocked countries on `/api/paymaster` before the route handler runs.
- `validatePaymasterRequest` still runs before any upstream `fetch`.
- `PAYMASTER_API_KEY`, `PAYMASTER_URL`, and `PAYMASTER_ALLOW_SELF_HOSTED` are strictly server-only (never `NEXT_PUBLIC_`).
- The paymaster never signs transactions on behalf of users.

## Proposed `docs/DEPLOY.md` text

```markdown
## Paymaster sponsorship (`/api/paymaster`)

Server-proxied gasless sponsorship requires two server-only variables (never prefix with `NEXT_PUBLIC_`):

- `PAYMASTER_API_KEY`
- `PAYMASTER_URL`

**On Vercel (`VERCEL=1`):** `/api/paymaster` trusts a single valid IP from Vercel's overwritten `x-forwarded-for` (or `x-real-ip` when absent) to enforce a per-IP rate limit (30 requests / 60 s) alongside an overall process-wide sponsor cap (120 requests / 60 s). Missing, multi-value, or invalid IP headers fall back to a shared bucket.

**Off Vercel (self-hosted / local):** Because all clients off Vercel share one process-wide bucket (so one client could exhaust quota for others), `/api/paymaster` refuses sponsorship with HTTP 503 by default and `GET /api/paymaster` reports `{ "sponsored": false }`. Local devnet mode pays fees from predeployed accounts and does not use `/api/paymaster`.

To test `/api/paymaster` locally off Vercel, set the server-only opt-in:

```sh
PAYMASTER_ALLOW_SELF_HOSTED=1
```

Never enable `PAYMASTER_ALLOW_SELF_HOSTED=1` on a public self-hosted server without an upstream trusted ingress enforcing per-client rate limits.
```

## Proposed `docs/DECISIONS.md` line

```text
- 2026-11-29 | app | R5-C-04 & R5-C-05: trust paymaster IP headers only when `VERCEL === "1"` (matching country gate) with `node:net` `isIP` single-IP validation, enforce an overall 120 req/min sponsor cap alongside per-IP/shared buckets, and refuse off-Vercel sponsorship (HTTP 503) unless server-only `PAYMASTER_ALLOW_SELF_HOSTED=1` is set for local testing.
```
