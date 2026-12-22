# Netlify hosting (free plan) — findings and design

Date: 2026-11-29. Scope: `app/` (Next.js 16.4.6, `src/proxy.ts`) hosted on Netlify instead of Vercel.

> **Update 2026-12-02:** the owner cancelled Vercel and Vercel support was removed from the code. Netlify is the only hosting platform. The statements below about Vercel describe the state on 2026-11-29 and are kept as history; off Netlify, no geo or IP header is trusted (`docs/DECISIONS.md`, 2026-12-02 hosting).
Sources were read on this date. Adapter source was read from the published npm package
`@netlify/plugin-nextjs@5.16.9` (the OpenNext Netlify adapter, `github.com/opennextjs/opennextjs-netlify`).

## Findings (with sources)

### (a) Geo data for a Next.js 16 proxy and route handlers

- Netlify documents geo **only** through the function/edge `context.geo` object (`country.code`,
  `country.name`, `subdivision`, `city`, `timezone`, ...):
  https://docs.netlify.com/build/functions/api/ and https://docs.netlify.com/build/edge-functions/api/
- Edge Functions API: "Netlify doesn't add specific headers to edge function requests. To find
  information about the client request, use the `context` object instead."
  (https://docs.netlify.com/build/edge-functions/api/)
- `x-nf-geo`, `x-country` and `x-nf-client-connection-ip` are **not documented** in any page we read
  (Functions API, Edge Functions API, env vars, declarations, limits, request chain, Next.js overview).
  No page says Netlify sets or overwrites them, so **we do not trust them**: a client could send them.
- The adapter passes `context.geo` / `context.ip` to Next.js as `RequestData.geo` / `.ip`
  (`edge-runtime/lib/next-request.ts` in 5.16.9), but Next.js 16 no longer reads them
  (`request.geo`/`request.ip` were removed in Next 15; `next/dist/server/web/adapter.js` 16.4.6 has
  no `geo`). The adapter does not copy geo into headers. **Result: `src/proxy.ts` on Netlify gets no
  trustworthy geo at all.**

### (b) Client IP

- Documented only as `context.ip` ("A string containing the client IP address"):
  https://docs.netlify.com/build/functions/api/ , https://docs.netlify.com/build/edge-functions/api/
- `x-nf-client-connection-ip`, `x-forwarded-for`, `x-real-ip` behaviour on Netlify is not documented.

### (c) Runtime marker for Netlify

- https://docs.netlify.com/build/functions/environment-variables/ : "Netlify offers a number of
  read-only environment variables during the build step, but only the following variables are
  available to serverless functions during runtime:" `URL`, `SITE_NAME`, `SITE_ID`.
- `NETLIFY` ("always `true`. Can be used to check if the build is running on Netlify") is a
  **build** variable only: https://docs.netlify.com/build/configure-builds/environment-variables/
- `URL`/`SITE_ID` are generic names that other hosts or the owner could also set, so they are not a
  reliable marker either. Variables in `netlify.toml` are not available to functions.
- **Choice:** bake a server-side marker at build time. `app/next.config.ts` sets
  `env.HOSTING_PLATFORM_BUILD_MARKER = process.env.NETLIFY === "true" ? "netlify" : ""`. Next.js
  inlines the literal `process.env.HOSTING_PLATFORM_BUILD_MARKER` read in
  `src/lib/hostingPlatform.ts` (checked: the built proxy and server chunks contain
  `"netlify"` after `NETLIFY=true next build`, and `""` without it). `runtimeEnv()` always overrides a
  runtime variable of the same name with the baked value. No request can change it, and the owner
  sets nothing by hand. Vercel keeps `VERCEL === "1"` unchanged.

### (d) Runtime for Next 16 `proxy.ts`

- Netlify Next.js overview: middleware is "Implemented automatically via Edge Functions"; Node.js
  middleware limits: "C++ Addons are not supported", "Filesystem is not supported";
  "We actively maintain the adapter to support all Next.js versions starting from version 13.5."
  (https://docs.netlify.com/build/frameworks/framework-setup-guides/nextjs/overview/)
- Adapter 5.16.9 bundles a Node.js-runtime proxy (`functions-config-manifest` `/_middleware`) as the
  edge function `___netlify-edge-handler-node-middleware` (Deno with a Node shim), declared through the
  framework manifest `.netlify/edge-functions/manifest.json`.
- Order (https://docs.netlify.com/build/edge-functions/declarations/): framework functions declared
  in a configuration file run first, then functions declared in `netlify.toml`. Our local build's
  `.netlify/edge-functions-dist/manifest.json` confirms: Next.js proxy → `country-gate`.

### (e) netlify.toml

- "The Next.js Runtime installs automatically for new Next.js sites on Netlify" and "We recommend
  that you don't pin the adapter version" (README + overview), so no `[[plugins]]` entry.
- Monorepos: https://docs.netlify.com/build/configure-builds/monorepos/ — "A base directory specified
  in a root-level `netlify.toml` overrides the UI setting"; publish is relative to base.

## Design

1. **`app/netlify/edge-functions/country-gate.ts`** (logic in `src/lib/netlifyEdgeGate.ts`), declared
   in the root `netlify.toml` for `/*` (static assets excluded). It reads the documented
   `context.geo.country.code` and applies the same rules: default `IN,GH,ZA`, `BLOCKED_COUNTRIES`,
   `GEO_MISSING_POLICY` (read with `Netlify.env.get`; set in the site environment variables, see below), fail closed when geo is
   missing or invalid, 307 → `/blocked` for pages, HTTP 451 JSON for `/api/*`. It is the
   authoritative gate on Netlify and runs before every page and route handler.
2. For allowed requests it removes any client copy of `x-altinginibe-netlify-edge` and sets it to
   `{"requestID", "country", "ip"}` from `context.geo` / `context.ip`, bound to the platform's
   `x-nf-request-id`. The server only accepts the header when its `requestID` equals the
   `x-nf-request-id` it sees. This is the same trick the adapter uses for `x-next-request-meta`
   (`edge-runtime/lib/private-request-meta.ts`: "A client can't predict that id, so it can't forge a
   header the server handler will accept").
3. `src/proxy.ts` (via `countryGate.ts`) on Netlify **always defers** (`NextResponse.next()`),
   whether the edge meta header is absent, forged, unbound or valid. The edge function is the only
   country gate on Netlify (see "Proxy update" below). Vercel and self-hosted behaviour are
   unchanged; off Netlify and off Vercel no geo header is trusted.
4. Metadata store: Netlify marker + no complete Redis pair → `unconfigured` (503 on writes), like
   Vercel. Upstash Redis REST stays the persistent store.
5. Paymaster: on Netlify the rate-limit bucket is the edge meta `ip` (single valid IPv4/IPv6 only,
   else the shared bucket) and sponsorship is enabled, like Vercel.

## Local build check (no account, no login, no site, no deploy)

- `npx -y netlify-cli build --offline` (netlify-cli 27.20.1, @netlify/build 37.8.0) from the repo
  root: **passes**. Offline there is no site config, so the auto-installed adapter does not run;
  only `next build` and the `country-gate` edge function bundle.
- With the adapter added for the test only (`npm i --no-save @netlify/plugin-nextjs@5.16.9` and a
  temporary `[[plugins]]` entry, reverted afterwards) and `NETLIFY=true`: **passes**. It produces
  `___netlify-server-handler` and `___netlify-edge-handler-node-middleware` plus `country-gate`.
  First run failed with `Error: Your publish directory cannot be the same as the base directory of
  your site.` → fixed with `publish = ".next"` in `netlify.toml`.
- `npx -y netlify-cli serve --offline --country IN` could not start locally:
  `Error: When applying configuration from @netlify/plugin-nextjs: Base directory does not exist:
  .../app/app` (the CLI's local serve applies `base` twice). See the independent review below for a
  working local HTTP check with `netlify dev`.

## Open points to check after the first real deploy

- Open the site from an allowed country: pages load (no redirect to `/blocked`).
- Use the Netlify deploy log to confirm `Next.js Middleware Handler` and `country-gate` are listed.
- If Netlify ever stops forwarding `x-nf-request-id` to functions, the meta header is rejected:
  the paymaster falls back to the shared bucket (still capped), and the page gate stays in the edge
  function.

## Decisions for manager

- Netlify marker: build-time `HOSTING_PLATFORM_BUILD_MARKER` baked from `NETLIFY=true` in `next.config.ts`, because Netlify documents `NETLIFY` as build-only and only `URL`/`SITE_NAME`/`SITE_ID` at function runtime.
- Undocumented `x-nf-geo` / `x-country` / `x-nf-client-connection-ip` headers are not trusted; geo and IP come only from the documented `context.geo` / `context.ip` in our own edge function.
- On Netlify the regional gate is enforced by `netlify/edge-functions/country-gate.ts`, because the adapter runs the Next.js proxy first and Next 16 gives it no geo; the proxy defers when the edge meta header is absent.
- Edge→server hand-off header `x-altinginibe-netlify-edge` is bound to `x-nf-request-id` (same pattern as the adapter's `x-next-request-meta`).
- (Superseded the earlier "proxy evaluates a present meta header and fails closed" rule.) On Netlify the Next.js proxy always defers; the `country-gate` edge function is the only country gate.
- `netlify.toml` sets `publish = ".next"` (otherwise the adapter fails locally with "publish directory cannot be the same as the base directory"); no `[[plugins]]` entry, following Netlify's "don't pin" advice.
- `tsconfig.json` enables `allowImportingTsExtensions` so shared gate code can use `.ts` import paths that Deno (edge) requires.
- Netlify without a complete Upstash/KV Redis pair → metadata store `unconfigured` (503), never the ephemeral file store.
- On Netlify, set `BLOCKED_COUNTRIES` / `GEO_MISSING_POLICY` (if used) and the Redis pair in the site environment variables (UI/CLI). On the free plan variables apply to all scopes; scope selection exists only on Pro and above, where the scope must include **Functions**. Never in `netlify.toml` (not visible to functions; secrets never go there).

## Independent review (second account, 2026-11-29)

Sources: docs.netlify.com pages `build/edge-functions/{api,declarations,optional-configuration,limits,overview,environment-variables}`,
`build/functions/{api,optional-configuration,environment-variables}`, `build/environment-variables/{overview,get-started}`,
`resources/troubleshooting/request-chain`; adapter source `@netlify/plugin-nextjs@5.16.9` (npm tarball of
github.com/opennextjs/opennextjs-netlify): `edge-runtime/middleware.ts`, `edge-runtime/lib/response.ts`,
`edge-runtime/lib/private-request-meta.ts`, `dist/run/headers.js`, `dist/build/templates/handler.tmpl.js`,
`dist/build/content/static.js`, `dist/build/functions/edge.js`.

- (a) Order: declarations page lists framework functions declared in a config file first, then
  `netlify.toml` functions. The adapter declares the Next proxy in a manifest (`generator` field). OK.
- (b) `context.next(request)` is documented ("explicitly requires a `Request` object"), not
  deprecated; the adapter itself forwards modified headers with `context.next(newRequest)`. OK.
- (c) Edge API: "Netlify doesn't add specific headers to edge function requests"; the documented id
  is `context.requestId`. The adapter reads `x-nf-request-id` both in its edge function and in the
  server handler and relies on them matching. Fix: the edge gate now only sends the meta when
  `context.requestId` (if present) equals the `x-nf-request-id` header. Local `netlify dev`
  replaced a client `x-nf-request-id: FORGED` with its own id.
- (d) Functions optional-configuration: "When you set a custom `path`, the function is only available
  at that path — not at the default `/.netlify/functions/<name>` URL." The server handler uses
  `path: '/*', preferStatic: true`, and our edge path `/*` covers it. No bypass found, so no extra
  server-side check was added (it would also break if the request ids ever differ, see below).
- (e) `onError` default is `fail` (generic error page) and it is inline-config only; adding inline
  config would merge the declaration into an inline one. Default already fails closed: unchanged.
- (f) Request chain: edge functions run "immediately after a request has passed the security
  checks", before the edge cache, functions, redirects and static files. Our function has no
  `cache = "manual"`, so it runs on every request. The adapter serves prerendered pages from blobs via
  the server handler (`static.js`), not as `.html` files.
- (g) `path`/`excludedPath` use URLPattern; `*` also matches the empty string. Local check: with
  `--country IN`, `/_next/static/*`, `/sw.js`, `/manifest.webmanifest`, `/favicon.ico`, `/icons/*.svg`
  and `/blocked` all returned 200.
- (h) Edge env vars page: UI/CLI/API variables are available; "the scope must include Functions";
  `netlify.toml` variables are not available to edge functions. Env overview: scopes are "available
  on Pro and Enterprise plans"; by default variables apply to all scopes.
- (i) `NETLIFY=true next build`: proxy (`middleware.js` chunk), paymaster route and circles route
  chunks contain `("u">typeof process?"netlify":void 0)`; without `NETLIFY` they contain `""`.
- Hardening: `hostingPlatform.ts` reads the marker inside try/catch, so the Deno edge bundle still
  loads if `process.env` access is denied there.

### Local HTTP check (no account)

Run from the repo root after `cd app && NETLIFY=true npx next build`:

```bash
npx -y netlify-cli dev --offline --country IN --port 8899 \
  --command "npx --prefix app next start app -p 3123" --target-port 3123
```

Results (netlify-cli 27.20.1, Deno 2.9.8): `/` and `/join/x` → 307 `/blocked`; `/api/paymaster` →
451 `{"error":"Service unavailable in your region."}`; `/blocked` and its assets → 200.
With `--country GB` the edge gate passed, but pages still got 307 from `src/proxy.ts`: in
`netlify dev` there is no adapter, so the Next proxy runs **after** the edge function, and the CLI
gives the origin a **different** `x-nf-request-id` than the edge function saw (seen with an echo
origin). The bound meta is then rejected and the proxy fails closed. This is a local-emulation
artifact; it does not show what production does. Without a real Next server
(`netlify dev --offline` alone) the CLI static server probes `/blocked.html`, `/blocked.htm` and
loops; also a local artifact.

### Check after the first real deploy

- From an allowed country: pages 200, `/api/paymaster` GET 200.
- If paymaster requests get 429 for everyone, Netlify is not forwarding the same `x-nf-request-id`
  to functions and every client shares one rate-limit bucket (fail closed, but degraded).

## Proxy update: always defer on Netlify (2026-11-29)

### Problem

`handleCountryGate` deferred only when the edge meta header was absent and **failed closed** when
it was present but not bound to `x-nf-request-id`. In local `netlify dev` the origin received a
different `x-nf-request-id` than the edge function saw, so allowed-country pages went to
`/blocked`. If the same mismatch ever happens in production, the whole site is blocked for
everyone. The check added no security: anyone able to bypass the edge function could simply omit
the header, and on the normal path the edge function has already blocked IN/GH/ZA/missing geo and
stripped client copies of the header.

### Research (read-only, 2026-11-29)

Adapter: `@netlify/plugin-nextjs@5.16.9` (npm `latest`; `gitHead`
`28b7c83533b6e30aeab466b855f85a60cc41be5e` of github.com/opennextjs/opennextjs-netlify). Line
numbers refer to the published npm tarball files; source files are the matching `src/**/*.ts` at
that commit.

**(a) Where a Next 16 `proxy.ts` (Node.js runtime) runs on Netlify** — as a **framework edge
function before user edge functions**, not inside the server handler.
- `dist/build/functions/edge.js:145` `NODE_MIDDLEWARE_NAME = "node-middleware"`;
  `:261-267` a `functions-config-manifest` `"/_middleware"` entry (Node.js proxy) becomes an edge
  handler with `runtime: "nodejs"`; `:236-243` declares it as `"Next.js Middleware Handler"` with a
  `generator` field in the framework manifest (`writeEdgeManifest`). Function name prefix
  `___netlify-edge-handler` (`dist/build/plugin-context.js:26`).
- The server handler never runs it: `dist/build/content/server.js:293-315`
  (`replaceFunctionsConfigManifest`) rewrites every `/_middleware` matcher to `regexp: "(?!.*)"`,
  commented "this is meant to disable actually running middleware in the server handler" (the same
  for edge-runtime middleware at `:268-281`).
- Order: https://docs.netlify.com/build/edge-functions/declarations/ — "framework-generated edge
  functions run before user-created edge functions"; step 1 "Edge functions your framework
  generates and declares for the path in a configuration file", step 2 "Edge functions you declare
  for the path in `netlify.toml`". Our `country-gate` is declared in `netlify.toml`, so it runs
  right after the proxy. Consequence: on the normal path the proxy never sees our meta header; a
  copy it does see came from the client.

**(b) Same `x-nf-request-id` in the server handler as in the user edge function?** — the adapter
**assumes yes**, Netlify docs **do not say**.
- `edge-runtime/lib/private-request-meta.ts:1-6`: "`requestID` has to match the
  platform-generated `x-nf-request-id` the server handler sees". The edge side sets it from the
  request header (`edge-runtime/lib/response.ts:233-236`, `InternalHeaders.NFRequestID` =
  `'x-nf-request-id'` in `edge-runtime/lib/headers.ts:3`), and the server compares with its own
  request header (`dist/run/headers.js:14-24` `getRequestMeta`). The server request context also
  takes its ID from that header (`dist/run/handlers/request-context.cjs:129`).
- `context.requestId` is documented in both APIs only as "A string containing the Netlify request
  ID." (https://docs.netlify.com/build/edge-functions/api/ ,
  https://docs.netlify.com/build/functions/api/). Neither page mentions `x-nf-request-id` or says
  the value is shared between edge function and function. The adapter only uses
  `context.requestId` for tracing (`dist/build/templates/handler.tmpl.js:20`).
- **Change:** `netlifyEdgeGate.ts` now binds the meta to the `x-nf-request-id` **request header**
  (what the server compares against, exactly like the adapter), and uses `context.requestId` only
  as a fallback when the header is missing. It no longer requires the two to be equal: that check
  added no security and a pure format difference would have pushed every client into the shared
  paymaster bucket. Client copies of the meta header are still always deleted.

**(c) Can clients set/override `x-nf-request-id`?** — **not documented.** The Edge Functions API
says "Netlify doesn't add specific headers to edge function requests" and points to `context`
instead; no page we read mentions the header. The adapter's comment ("A client can't predict that
id") implies Netlify generates it, but that is the adapter's claim, not Netlify documentation.
Locally, `netlify dev` replaced a client `x-nf-request-id: FORGED` with its own ID (earlier review).
This no longer matters for the country gate (the proxy ignores the header on Netlify). For the
paymaster a forged ID can only make a client's own meta unbound → shared bucket (fail closed).

### New behaviour

- `src/lib/countryGate.ts`: `isNetlifyRuntime(env)` → always `NextResponse.next()`. Vercel and
  self-hosted are unchanged.
- `netlify/edge-functions/country-gate.ts` (logic `src/lib/netlifyEdgeGate.ts`) unchanged in
  strength: blocks IN, GH, ZA (`BLOCKED_COUNTRIES`), fails closed on missing/invalid geo unless
  `GEO_MISSING_POLICY=allow`, 307 `/blocked` for pages and 451 JSON for `/api/*`, strips client
  meta.
- Paymaster: per-IP bucket only from request-bound meta; forged/unbound meta → shared bucket, and
  `console.warn("[paymaster] Netlify edge meta header is not bound to this request; using the
  shared rate-limit bucket")` once per process (no header values or IPs logged).
- `netlify.toml`: unchanged (research did not require a change).

### Still unverified until the first real Netlify deploy

- That production edge functions and the server handler see the same `x-nf-request-id` (only the
  adapter's own design relies on it). If not, the paymaster warning above appears once in the
  function logs and every client shares one rate-limit bucket; pages are not affected any more.
- That Netlify overwrites a client-supplied `x-nf-request-id` in production.
- That the deploy log lists `Next.js Middleware Handler` before `country-gate`, and that an
  allowed country gets 200 pages while IN/GH/ZA get 307 `/blocked` / 451 on `/api/*`.
