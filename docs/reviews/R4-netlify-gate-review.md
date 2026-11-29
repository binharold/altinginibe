# R4 — Independent review: Netlify proxy defers to the edge country gate (68ffa3c)

- **Reviewed commit:** `68ffa3c` ("app: Netlify proxy always defers to the edge country gate"), merged with `3b1417f` (docs) in branch `ai-panel/973520a9-4-1`.
- **Reviewer:** a different worker account than the author (second-account review required by AGENTS.md).
- **Date:** 2026-11-29.
- **Scope:** `app/src/lib/countryGate.ts`, `netlifyEdgeGate.ts`, `hostingPlatform.ts`, `countryBlock.ts`, `paymasterHandler.ts`, `app/netlify/edge-functions/country-gate.ts`, repo-root `netlify.toml`, `app/src/proxy.ts`, `app/next.config.ts`, `docs/notes/netlify-hosting.md`, and `app/src/lib/__tests__/netlifyHosting.test.ts`.
- **Threat focus:** on Netlify the edge function is now the only country gate, so every fail-open path matters.

## Summary

| Check | Verdict |
| ----- | ------- |
| (a) `netlify.toml` declaration and `excludedPath` | PASS |
| (b) Edge gate rules (blocklist, case, missing geo, 451/307, `/blocked`) | PASS |
| (c) Client copy of `x-altinginibe-netlify-edge` stripped | PASS |
| (d) Vercel / other hosts unchanged; marker cannot be switched; VERCEL=1 + marker | **FAIL → fixed** (R4-01) |
| (e) Paymaster warning never logs header values or IPs | PASS |
| (f) Edge import chain Deno-bundlable | PASS (one note) |

One confirmed bug (R4-01), fixed with a regression test. No other code changes.

## (a) `netlify.toml` — PASS

- `[[edge_functions]] function = "country-gate"`, `path = "/*"`.
- `excludedPath = ["/_next/static/*", "/_next/image*", "/icons/*", "/sw.js", "/manifest.webmanifest", "/favicon.ico"]`.
- Every excluded path is a static asset or the Netlify image CDN endpoint. Checked against `app/src/app/`: the routes are `/`, `/create`, `/invite`, `/invite/[id]`, `/join/[id]`, `/blocked`, `/api/circles`, `/api/circles/[vault]/...`, `/api/paymaster`. None of them falls under an excluded pattern. `public/` holds `icons/`, `sw.js`, `manifest.webmanifest` and SVGs only; `favicon.ico` comes from `src/app/favicon.ico`.
- The list matches the Next.js proxy matcher in `src/proxy.ts` and is a subset of `isExemptFromCountryBlock` in `countryBlock.ts`, so the edge function and the in-function exemptions agree.
- Residual note (not a bug): Netlify matches `excludedPath` on the raw path. A crafted path such as `/_next/static/..%2f..%2fapi/circles` skips the edge function, but Next.js does not decode `%2f` into a path separator, so it cannot reach a page or API route. Worth one live check after the first real deploy.

## (b) Edge gate rules — PASS

Evidence (`app/src/lib/netlifyEdgeGate.ts`, `countryBlock.ts`):

- `env` passes `BLOCKED_COUNTRIES` and `GEO_MISSING_POLICY` from `Netlify.env.get`, and forces `NODE_ENV: "production"`. So missing geo fails closed unless `GEO_MISSING_POLICY=allow`. A runtime `NODE_ENV` cannot weaken this.
- `parseBlockedCountries` trims and upper-cases each entry and falls back to `IN,GH,ZA` when the value is empty or every entry is invalid. `GEO_MISSING_POLICY` is trimmed and lower-cased. `normalizeCountryCode` upper-cases `context.geo.country.code`; anything that is not ISO alpha-2 counts as missing.
- `blockedWebResponse`: `/api/*` → `451` JSON `{"error":"Service unavailable in your region."}`; any other path → `307` with `location: <origin>/blocked`.
- `/blocked` is exempt (`isExemptFromCountryBlock`), and so are `/_next/*`, `/icons*`, `/sw.js`, `/manifest.webmanifest` and `/favicon.ico`. The `/blocked` page (`src/app/blocked/page.tsx`) only uses `next-intl` server translations and calls no `/api/*` route, so a blocked user gets the page with its assets and no redirect loop.
- Path tricks fail closed: `/Blocked` or `/%62locked` are not exempt, so they are blocked. Dot segments are normalised by `new URL()`.
- Tests: `Netlify edge function gate (context.geo)` cases "redirects a blocked country page…", "blocks IN, GH, ZA and missing geo…", "fails closed when geo is missing or invalid, unless GEO_MISSING_POLICY=allow", "uses BLOCKED_COUNTRIES from the Netlify env and never blocks /blocked itself".

## (c) Header stripping — PASS

- `headers.delete(NETLIFY_EDGE_META_HEADER)` runs on every forwarded request, before the request-ID check. So allowed paths, exempt paths that still reach the function (`/blocked`, `/_next/data`, …) and the no-request-ID case all lose the client copy. `Headers.delete` is case-insensitive and removes every value.
- Blocked requests are answered at the edge and never forwarded.
- Excluded static paths never reach a server function that reads the header.
- Tests: "passes an allowed country and replaces a client-supplied meta header with a bound one", "drops a client meta header when there is no platform request id", "still blocks a blocked country when request ids are missing or forged".

## (d) Vercel / other hosts and the build marker — FAIL → fixed (R4-01)

**Marker integrity — PASS.** `next.config.ts` bakes `HOSTING_PLATFORM_BUILD_MARKER` from `NETLIFY === "true"` at build time. `runtimeEnv()` always overwrites a runtime variable of the same name with the baked value, and `isNetlifyRuntime` checks the marker only (a runtime `NETLIFY=true` is ignored). No request header is consulted. Tests: "Netlify platform marker", "enables sponsorship on Netlify (but not from a runtime NETLIFY variable)".

**Vercel / self-hosted unchanged — PASS.** With no marker, `handleCountryGate` runs exactly the `main` code path. Tests "keeps Vercel behavior…", "keeps local dev behavior…" and "off Netlify the same requests still fail closed".

**R4-01 (confirmed bug, fixed): VERCEL=1 plus the Netlify marker left the site with no gate.**

- Before: `handleCountryGate` checked `isNetlifyRuntime(env)` first and returned `NextResponse.next()`. But `extractTrustedCountryHeader` and `getPaymasterClientKey` both give `VERCEL === "1"` precedence. If a build has the marker while running on Vercel (for example `NETLIFY=true` set as a Vercel build variable, or a Netlify-built bundle served elsewhere with `VERCEL=1`), the proxy deferred. Vercel has no `country-gate` edge function, so IN/GH/ZA and missing geo were allowed: a fail-open, and the three modules disagreed about the platform.
- Fix (`app/src/lib/countryGate.ts`): defer only when `isNetlifyRuntime(env) && !isVercelRuntime(env)`, the same precedence as the paymaster. On real Netlify `VERCEL` is never `"1"`, so Netlify behaviour is unchanged. If someone sets `VERCEL=1` on Netlify by hand, the proxy runs the Vercel rules on a header it cannot trust there. In production that fails closed, and the edge gate still runs first, so it cannot open a path.
- Regression test: "R4 fix: VERCEL=1 plus the Netlify marker runs the Vercel gate instead of deferring" (IN → 307 / 451; missing Vercel geo with a valid-looking Netlify meta → 307; GB → 200; paymaster key = Vercel `x-forwarded-for`). It fails on `68ffa3c` and passes with the fix.
- `getPaymasterClientKey` was already correct (`isRunningOnNetlify(env) && !isRunningOnVercel(env)`).

## (e) Paymaster warning — PASS

- `UNBOUND_NETLIFY_META_WARNING` is a constant string. `warnUnboundNetlifyMetaOnce()` calls `console.warn` with that string only, once per process. No header value, request ID or IP is interpolated.
- Test "forged or unbound meta uses the shared bucket and warns exactly once, without values" asserts the exact single argument.

## (f) Deno-bundlable import chain — PASS (one note)

- Chain: `netlify/edge-functions/country-gate.ts` → `../../src/lib/netlifyEdgeGate.ts` → `./countryBlock.ts` + `./hostingPlatform.ts`. All imports are relative with explicit `.ts` extensions (`allowImportingTsExtensions` is on in `tsconfig.json`). No `next/*`, `node:*` or npm import in the chain.
- `hostingPlatform.ts` reads `process` only inside `readBuildHostingPlatform()`, behind `typeof process !== "undefined"` and a `try/catch`.
- Note: `runtimeEnv(base = process.env)` and the `env = runtimeEnv()` default parameters in `countryBlock.ts` touch `process` without a guard, but only when the caller omits `env`. The edge path always passes `env` explicitly, so nothing in the edge function evaluates them. Not a bug; keep passing `env` explicitly if the edge code changes.
- Only Web APIs are used (`Request`, `Response`, `Headers`, `URL`, `JSON`, `console`).

## Verification

- `scripts/verify.sh` (after the merge, the fix and the `vitest.config.mts` rename): **RESULT: OK**. Results: snforge 76 passed / 0 failed; app lint clean (0 warnings); typecheck; vitest 25 files / 273 tests passed; build; enable-ci tests 21 PASS.
