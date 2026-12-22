# Netlify local production-like smoke test (mocked geo)

Date: 2026-11-29. Black-box run on branch `ai-panel/973520a9-4-2` after merging
`ai-panel/973520a9-3-1` and `ai-panel/973520a9-3-2` (clean merge, commit `d02cafd`).
No Netlify account, no login, no site linking. Only public Sepolia values were used (from
`docs/DEPLOY.md`), as shell variables. No `.env` file was created.

## Tool versions

| Tool | Version |
| --- | --- |
| netlify-cli (`npx -y netlify-cli@latest`) | 27.20.1 darwin-arm64 |
| @netlify/build | 37.8.0 |
| @netlify/plugin-nextjs (Next.js adapter, OpenNext) | 5.16.9 (`latest` on npm at test time) |
| Edge bundler | 16.2.0 |
| Deno (downloaded by netlify-cli for edge functions) | 2.9.8 |
| Next.js | 16.4.6 |
| Node / npm | 26.13.1 / 11.20.0 |

## Commands

```bash
git merge --no-ff ai-panel/973520a9-3-1 ai-panel/973520a9-3-2
(cd app && npm ci)

# Public Sepolia values only (docs/DEPLOY.md). NETLIFY=true was added for the serve runs (see L2).
export NEXT_PUBLIC_WALLET_MODE=starkzap NEXT_PUBLIC_STARKNET_NETWORK=sepolia \
  NEXT_PUBLIC_STARKNET_RPC_URL=https://api.zan.top/public/starknet-sepolia/rpc/v0_10 \
  NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS=0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83 \
  NEXT_PUBLIC_USDC_TOKEN_ADDRESS=0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0 \
  NEXT_PUBLIC_VAULT_CLASS_HASH=0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f \
  NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511 NEXT_PUBLIC_APP_URL=http://localhost:8888 BROWSER=none

# 1) Plain repo build (repo root)
npx -y netlify-cli@latest build --offline          # exit 0

# 2) Adapter build + serve in a scratch copy (gitignored, under .netlify/; repo files untouched)
mkdir -p .netlify/smoke-copy && git archive HEAD | tar -x -C .netlify/smoke-copy
cat >> .netlify/smoke-copy/netlify.toml <<'EOF'
[[plugins]]
  package = "@netlify/plugin-nextjs"
EOF
cd .netlify/smoke-copy && git init -q . && (cd app && npm ci && npm i -D --no-save @netlify/plugin-nextjs@latest)
npx -y netlify-cli@latest build --offline          # exit 0, "Using Next.js Runtime - v5.16.9"
export NETLIFY=true
npx -y netlify-cli@latest serve --offline --geo=mock --country=US --port 8888   # then TR, IN, GH, ZA
# local-only workarounds after "Local dev server ready" (see L3, L4):
ln -sfn .netlify/functions-serve/.unzipped/___netlify-server-handler/.next .next
cp -R app/.netlify/static/. app/.next/
```

`netlify serve` supports `--geo=mock --country=XX`, so this is **production-build serve mode,
not `netlify dev`**. One serve process per country (restarted each time).

## Edge-function order

The plain repo build (step 1) bundles only `country-gate`: offline local builds do not install the
Next.js adapter, which Netlify adds automatically on real builds (no `[[plugins]]` entry in the
repo). With the adapter (step 2), the build log and `app/.netlify/edge-functions-dist/manifest.json`
list, in this order:

1. `___netlify-edge-handler-node-middleware`, named **"Next.js Middleware Handler"**
   (generator `@netlify/plugin-nextjs@5.16.9`), from `.netlify/edge-functions` (framework dir)
2. `country-gate` (`path = "/*"`, from `netlify/edge-functions`, declared in `netlify.toml`)

So the adapter's Next.js middleware (our `src/proxy.ts`) runs **before** `country-gate`, as the
`netlify.toml` comment assumes. Both share the same static exclusions (`_next/static`,
`_next/image`, `favicon.ico`, `icons/`, `sw.js`, `manifest.webmanifest`). On served responses
the `x-nf-edge-functions` header showed only `country-gate`.

## Results

`curl -s -o /dev/null -w '%{http_code} %{redirect_url}'` against `http://localhost:8888`.
"Forged" = the same request plus
`x-altinginibe-netlify-edge: {"requestID":"forged-req-1","country":"US","ip":"203.0.113.7"}` and
`x-nf-request-id: forged-req-1`. Static asset = first `.js` under `/_next/static/chunks/`.

| Request | US | TR | IN | GH | ZA |
| --- | --- | --- | --- | --- | --- |
| GET `/` | 200 | 200 | 307 → /blocked | 307 → /blocked | 307 → /blocked |
| GET `/join/0x0123abc?ref=whatsapp` | 200 | 200 | 307 → /blocked | 307 → /blocked | 307 → /blocked |
| GET `/blocked` | 200 | 200 | 200 | 200 | 200 |
| GET `/` with `-L` (final, hops) | 200, 0 | 200, 0 | 200 /blocked, 1 | 200 /blocked, 1 | 200 /blocked, 1 |
| POST `/api/paymaster` `{}` | 400 ¹ | 400 ¹ | 451 | 451 | 451 |
| GET `/api/circles` | 405 ² | 405 ² | 451 | 451 | 451 |
| POST `/api/circles/0x0123abc/view` `{}` | 404 ³ | 404 ³ | 451 | 451 | 451 |
| GET `/_next/static/chunks/*.js` | 200 | 200 | 200 | 200 | 200 |
| GET `/manifest.webmanifest` | 200 | 200 | 200 | 200 | 200 |
| GET `/sw.js` | 200 | 200 | 200 | 200 | 200 |
| Forged GET `/` | 200 | 200 | 307 → /blocked | 307 → /blocked | 307 → /blocked |
| Forged GET `/join/...` | 200 | 200 | 307 → /blocked | 307 → /blocked | 307 → /blocked |
| Forged POST `/api/paymaster` | 400 ¹ | 400 ¹ | 451 | 451 | 451 |
| Forged POST `/api/circles/0x0123abc/view` | 404 ³ | 404 ³ | 451 | 451 | 451 |

¹ `{"error":"Unsupported paymaster RPC method."}`: the handler ran; expected for an empty body.
² `allow: POST`: the collection is never listed (red line 4).
³ Reads with no Upstash store return "not found"; see finding F1 for the body.

All results match the expectation: allowed countries get no `/blocked` redirect, IN/GH/ZA pages get
307 to `/blocked`, `/api/*` gets 451, `/blocked` loads with 200 and no loop, static assets load
in every country. Forged headers did not change any result.

Build-time marker check: with `NETLIFY=true` the server chunks contain
`("u">typeof process?"netlify":void 0)` (marker baked); without it they contain `""` (see L2).

### Paymaster "not bound" warning

`[paymaster] Netlify edge meta header is not bound to this request; using the shared rate-limit bucket`
**does appear for normal requests** in local serve: after a fresh US serve, `GET /` logged nothing
and the first plain `POST /api/paymaster` logged it once (once per process, as designed). IN/GH/ZA
logs have none because `/api/*` is answered 451 by the edge.

Cause (local tool, from netlify-cli 27.20.1 `dist/utils/proxy.js`, `proxy.on('proxyReq')`): the
CLI proxy sets a **new** `x-nf-request-id` (`generateRequestID()`, a ULID) on every proxied hop.
The edge function binds the meta header to the id it sees; when `context.next()` goes back through
the CLI proxy to the server function, the function sees a different id, so
`readNetlifyEdgeMeta` rejects it. Locally every paymaster request therefore uses the shared
bucket. Whether real Netlify keeps `x-nf-request-id` identical between the edge and the server
function **cannot be verified locally**. Check it on the first real deploy (below).

## Findings

### F1. JSON 404 from `/view` and `/claims` becomes the HTML not-found page under the Netlify adapter

**Status (round 5): handled in the client.** `HttpMetadataClient` (`app/src/lib/metadata/client.ts`)
now falls back to a status-based message when the body has no JSON `error` (404 → `"Not found."`,
plus 413/429/451/503), so `claim()` no longer shows the generic `"Claim failed"` for this case.
`view()` already returned `null` on any 404. Tests: `app/src/lib/__tests__/httpMetadataClient.test.ts`.
The adapter source (`@netlify/plugin-nextjs@5.16.9`) has no code that rewrites a route's 404
body, so the root cause is not identified; whether real Netlify does the same is checked once
after the first deploy (DEPLOY.md, post-deploy item (f)).

Repro (US serve from step 2, no Upstash variables):

```bash
curl -s -i -X POST -H 'content-type: application/json' --data '{}' \
  http://localhost:8888/api/circles/0x0123abc/view | head -20
# HTTP/1.1 404, content-type: text/html; charset=utf-8, x-nextjs-prerender: 1,
# netlify-cache-tag: _N_T_/layout,_N_T_/_not-found/layout,... -> the prerendered /_not-found page
# same for .../claims; .../codes returns JSON 400 {"error":"Invalid address."} as expected
```

The same build under plain `next start -p 3123` (same env) returns
`{"error":"Not found."}` with 404 and `application/json` for `/view` and `/claims`.
Impact: `HttpMetadataClient.view()` checks only the status, so it still returns `null`.
`claim()` catches the JSON parse error and throws the generic `"Claim failed"` instead of the
server message. Not yet confirmed on real Netlify; repeat the curl above on the deploy.

### F2. Local builds do not set `NETLIFY=true`

`@netlify/config` sets `NETLIFY_LOCAL=true` for CLI builds and `NETLIFY=true` only for CI builds
(comment in `@netlify/config/lib/env/main.js`). `next.config.ts` bakes the Netlify marker only from
`NETLIFY=true`, so a plain local `netlify build` produces a build that does **not** know it runs on
Netlify (Netlify-specific store/paymaster/proxy behaviour off). Real Netlify CI builds set
`NETLIFY=true`, so production is expected to be fine; local tests must export `NETLIFY=true`.

## Limits of local testing vs real Netlify production

- **L1 Adapter not auto-installed offline.** Real Netlify installs `@netlify/plugin-nextjs`
  automatically. Locally it had to be added in a scratch copy of `netlify.toml`, at the npm
  `latest` version. Production may use another version.
- **L2 `NETLIFY=true` set by hand** (F2).
- **L3 Server function cwd.** `netlify serve` runs the server handler with `process.cwd()` at the
  repo root, but the adapter passes `dir: process.cwd()` to Next.js. All pages returned 500
  "Could not find a production build in the '.next' directory" until the scratch copy got a
  `.next` symlink to the unzipped function's `.next`. On Netlify, the function root is the cwd.
- **L4 Static files.** The adapter swaps the publish dir only during the build and restores it at
  the end, so `netlify serve`'s static server served the original `app/.next` and `sw.js`,
  `manifest.webmanifest` returned 404. Copying `app/.netlify/static` into `app/.next` fixed it
  locally. `serve --dir app/.netlify/static` crashed with
  `TypeError: The "paths[0]" argument must be of type string`.
- **L5 Repo root detection.** In a copy without `.git`, `netlify serve` resolved
  `base = "app"` twice (`.../app/app` does not exist). `git init` in the copy fixed it. The real
  repo has `.git`, so this does not apply to Netlify.
- **L6 Geo and IP are mocked.** `--country` mocks only `context.geo.country.code`. `context.ip`,
  missing-geo (fail-closed) behaviour, IPv6 and real CDN caching of 307/451 were not tested.
- **L7 Request id.** The CLI rewrites `x-nf-request-id` per hop. That is why the meta header is
  unbound locally, and a client-forged `x-nf-request-id` never reaches the edge. The binding and
  per-IP paymaster bucket can only be verified on real Netlify.
- **L8 No secrets.** No Upstash or paymaster variables. Metadata writes (503 path) and sponsored
  paymaster calls were not exercised.

## Check on the first real deploy

1. From an allowed country: `/`, an invite link and `/blocked` return 200. From a VPN in IN/GH/ZA:
   307 to `/blocked` and 451 on `/api/paymaster`.
2. Send a few `POST /api/paymaster` and search the function logs for
   `Netlify edge meta header is not bound`. If it shows up there, all clients share one rate-limit
   bucket in production.
3. Repeat the F1 curl against the deploy. Check whether `/view` still returns HTML instead of JSON
   on 404.
