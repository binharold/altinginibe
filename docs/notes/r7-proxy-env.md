# R7 H-4: Anchored proxy matcher & server env documentation

## Summary

- **Task 1 (H-4 — anchored proxy matcher):** Anchored every exempt path alternative and escaped literal dots in `app/src/proxy.ts` so prefix/wildcard lookalikes cannot bypass the Next.js country gate proxy.
- **Task 2 (server env docs):** Documented `PAYMASTER_FORWARDER_ADDRESS`, `PAYMASTER_API_KEY`, `PAYMASTER_URL`, `PAYMASTER_ALLOW_SELF_HOSTED`, and the Redis REST pairs read by `app/src/lib/rateLimit.ts` as server-only (never `NEXT_PUBLIC_`) in `app/.env.example` and `docs/DEPLOY.md`, plus Netlify env scope and `curl -sI` duplicate security header verification steps.

## Changes (`file:line`)

- `app/src/proxy.ts:11-15`: Replaced unanchored matcher
  `"/((?!_next/static|_next/image|favicon.ico|icons/|sw.js|manifest.webmanifest).*)"`
  with anchored, dot-escaped matcher
  `"/((?!_next/static/|_next/image$|favicon\\.ico$|icons/|sw\\.js$|manifest\\.webmanifest$).*)"`.
  `app/src/lib/countryBlock.ts` was left untouched (its in-function exemption remains defense in depth).
- `app/src/lib/__tests__/proxyMatcher.test.ts:1-87`: Tests `config` exported by `app/src/proxy.ts` using Next.js 16.4.6's own matcher helper `unstable_doesMiddlewareMatch` from `next/experimental/testing/server` (setting `globalThis.AsyncLocalStorage` from `node:async_hooks` before import, matching Next's runtime bootstrap). Covers all required must-run and must-skip paths plus dot-escape and boundary cases, and proves the old unanchored matcher skipped bypass paths (`/_next/staticity`, `/_next/image-extra`, `/favicon.icox`, `/faviconXico`, `/sw.jsx`, `/sw.js.map`, `/manifest.webmanifestx`).
- `app/.env.example:33-65`: Documented `PAYMASTER_FORWARDER_ADDRESS` (fail-closed behavior for `paymaster_executeTransaction`, AVNU official source only, set before `PAYMASTER_API_KEY`), `PAYMASTER_API_KEY`, `PAYMASTER_URL`, `PAYMASTER_ALLOW_SELF_HOSTED`, and uncommented empty entries for `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `KV_REST_API_URL`, `KV_REST_API_TOKEN` with explanation of `app/src/lib/rateLimit.ts` fallback to per-instance in-memory limits.
- `docs/DEPLOY.md:147-255`: Updated Netlify environment variable guidance (**Site configuration → Environment variables**, **Functions** scope), added `PAYMASTER_FORWARDER_ADDRESS` before `PAYMASTER_API_KEY`, added `curl -sI https://<site>/` check that each security header appears exactly once, and updated the Paymaster & shared rate limiting section with exact Redis variable names (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`, or `KV_REST_API_URL` + `KV_REST_API_TOKEN`) and in-memory fallback behavior.
- `app/src/lib/__tests__/envExample.test.ts:1-131`: Verifies (1) every non-test server env var read in `app/src` is listed in `app/.env.example`, (2) no `PAYMASTER_*`, `*REDIS*`, or `KV_REST_*` variable is prefixed with `NEXT_PUBLIC_` in `app/src` or `app/.env.example`, and (3) all secret-looking keys in `app/.env.example` have empty values.

## Tests

- `cd app && npx vitest run src/lib/__tests__/proxyMatcher.test.ts` — 31 passed
- `cd app && npx vitest run src/lib/__tests__/envExample.test.ts` — 3 passed
- `scripts/verify.sh` — full contracts + app verification (lint, typecheck, test, build)

## Proposed `docs/DECISIONS.md` lines

- `2026-11-29: Anchor and dot-escape every exempt alternative in app/src/proxy.ts matcher (/_next/static/, /_next/image$, /favicon\.ico$, /icons/, /sw\.js$, /manifest\.webmanifest$) and verify against Next's unstable_doesMiddlewareMatch so prefix/wildcard lookalikes cannot bypass the proxy country gate (R7 H-4).`
- `2026-11-29: Require every server-only env var read in app/src (including PAYMASTER_FORWARDER_ADDRESS, PAYMASTER_ALLOW_SELF_HOSTED, and the Redis REST pairs shared with rateLimit.ts) to be declared with empty values in app/.env.example and guarded by Vitest against NEXT_PUBLIC_ exposure or committed secret values.`

## Changes needed outside my files

- `docs/DECISIONS.md`: Append the two proposed decision lines above.
- `docs/STATUS.md` and `docs/reviews/R7-owner-audit-response.md`: Mark R7 H-4 and env doc checks as fixed when consolidating round 4.
