# Netlify hosting: how the gate and the server trust data

Current design, short. Research, sources and the 2026-11-29 local runs are archived in
[netlify-hosting-2026-11-29.md](../archive/notes/netlify-hosting-2026-11-29.md) and
[netlify-local-smoke-2026-11-29.md](../archive/notes/netlify-local-smoke-2026-11-29.md).
Setup steps: [DEPLOY.md](../DEPLOY.md#netlify-free-plan--free-upstash-redis).

## Request path on Netlify

1. Netlify runs the adapter's Next.js proxy (`src/proxy.ts`) first. On Netlify it never blocks:
   Next.js 16 gives it no geo there (`src/lib/countryGate.ts`). It only adds the page script policy.
2. Then our edge function `country-gate` (`app/netlify/edge-functions/country-gate.ts`, logic in
   `src/lib/netlifyEdgeGate.ts`, declared in `netlify.toml` for `/*`) reads Netlify's documented
   `context.geo.country.code`. Blocked country (`BLOCKED_COUNTRIES`, default `IN,GH,ZA`) or missing
   geo (unless `GEO_MISSING_POLICY=allow`) gives 307 `/blocked` for pages and 451 JSON on `/api/*`.
3. For an allowed request it deletes any client copy of `x-altinginibe-netlify-edge` and sets it to
   `{requestID, country, ip}` from `context.geo` / `context.ip`, bound to the platform's
   `x-nf-request-id`. The server accepts it only when the IDs match.
4. Server functions use that bound IP for the paymaster's per-client rate limit. Unbound or missing
   meta falls into one shared bucket and logs
   `[paymaster] Netlify edge meta header is not bound to this request` once per process.

No other header is trusted (`x-nf-geo`, `x-country`, `x-forwarded-for`, other hosts' geo headers).

## Netlify detection

Netlify sets `NETLIFY=true` only during the build. `app/next.config.ts` bakes
`HOSTING_PLATFORM_BUILD_MARKER` ("netlify" or "") into the bundle; a runtime variable or request
cannot change it. On Netlify without a complete Upstash pair the metadata store is
"unconfigured": reads find nothing and writes answer 503 `metadata store not configured`.

## Checking locally (no account)

- `next build` then `next start` without `NETLIFY`: production fails closed, so every page
  redirects to `/blocked` and `/api/*` answers 451. Add `GEO_MISSING_POLICY=allow` to `next start`
  to look at the pages. Spoofed geo headers do not change the result.
- `NETLIFY=true next build` then `next start`: the proxy defers, but no edge function runs, so
  pages open from any "country". This shows only the server side of Netlify.
- The netlify-cli runs (`netlify build --offline`, `netlify serve --geo=mock --country=XX`) and
  their local-only workarounds are in the archived smoke note.

## Still unverified until the first real deploy

- That the deploy log lists `country-gate` and an allowed country gets 200 pages while `IN`, `GH`,
  `ZA` get 307 `/blocked` and 451 on `/api/*` (DEPLOY.md, checks (a) to (c)).
- That the edge function and the server function see the same `x-nf-request-id` (check (e)).
- Whether a JSON 404 from `/api/circles/<vault>/view` reaches the client as JSON or as the HTML
  not-found page (check (f)). The client reads only the status code, so both work.
