# Netlify hosting (free plan) — findings and design

Date: 2026-11-29. Scope: `app/` (Next.js 16.4.6, `src/proxy.ts`) hosted on Netlify instead of Vercel.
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
   `GEO_MISSING_POLICY` (read with `Netlify.env.get`, Functions scope), fail closed when geo is
   missing or invalid, 307 → `/blocked` for pages, HTTP 451 JSON for `/api/*`. It is the
   authoritative gate on Netlify and runs before every page and route handler.
2. For allowed requests it removes any client copy of `x-altinginibe-netlify-edge` and sets it to
   `{"requestID", "country", "ip"}` from `context.geo` / `context.ip`, bound to the platform's
   `x-nf-request-id`. The server only accepts the header when its `requestID` equals the
   `x-nf-request-id` it sees. This is the same trick the adapter uses for `x-next-request-meta`
   (`edge-runtime/lib/private-request-meta.ts`: "A client can't predict that id, so it can't forge a
   header the server handler will accept").
3. `src/proxy.ts` (via `countryGate.ts`) on Netlify: when that header is absent (the normal case,
   because the proxy runs first) it defers to the edge gate; when present it is evaluated and a
   forged/malformed one fails closed. Off Netlify and off Vercel no geo header is trusted.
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
  .../app/app` (the CLI's local serve applies `base` twice). So the edge gate was not exercised over
  HTTP locally; it is covered by unit tests (`src/lib/__tests__/netlifyHosting.test.ts`).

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
- `netlify.toml` sets `publish = ".next"` (otherwise the adapter fails locally with "publish directory cannot be the same as the base directory"); no `[[plugins]]` entry, following Netlify's "don't pin" advice.
- `tsconfig.json` enables `allowImportingTsExtensions` so shared gate code can use `.ts` import paths that Deno (edge) requires.
- Netlify without a complete Upstash/KV Redis pair → metadata store `unconfigured` (503), never the ephemeral file store.
- On Netlify, set `BLOCKED_COUNTRIES` / `GEO_MISSING_POLICY` (if used) with the **Functions** scope so both the edge function and the server functions see them.
