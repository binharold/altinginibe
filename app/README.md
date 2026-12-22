# Crewturn PWA (`/app`)

Mobile-first Next.js 16 + Tailwind + `next-intl` (EN) Progressive Web App for invite-only Starknet savings circle vaults.

## Getting Started

```bash
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). In local development (`NODE_ENV=development`), the app runs in explicit simulated mock mode (`NEXT_PUBLIC_WALLET_MODE=mock`) with a visible simulation banner.

## Scripts

- `npm run lint` — ESLint checks
- `npm run typecheck` — TypeScript strict type-checking (`tsc --noEmit`)
- `npm test` — Vitest unit tests (fake provider; no network)
- `npm run test:devnet` — Integration tests against a running starknet-devnet (needs the `NEXT_PUBLIC_*` chain variables below; prints `SKIP` and exits 0 without them). Set `APP_BASE_URL` too to exercise the `/api/circles` routes of a running app over HTTP.
- `npm run build` — Production Next.js build

## Wallet modes

| `NEXT_PUBLIC_WALLET_MODE` | Who signs | Gas |
|---|---|---|
| `mock` (default) | nobody: simulated, labelled "Simulated" | none |
| `devnet` | Local test wallet (devnet): the devnet's predeployed accounts, fetched at runtime with `devnet_getPredeployedAccounts`; persona switcher in the header | paid by the prefunded test account |
| `starkzap` | Cartridge Controller passkey through Starkzap (key stays on the user's device). On devnet it falls back to the local test wallet; on Sepolia without Cartridge the app is read-only | Cartridge session-policy sponsorship; AVNU only through `/api/paymaster` |

Email sign-in is shown as "coming soon": no provider was confirmed where neither we nor our backend could sign (see `docs/archive/notes/f2-app.md`).

**STRK20 private mode (beta, off by default):** with `NEXT_PUBLIC_PRIVATE_MODE=1` in `starkzap` mode on Sepolia, a member can connect Ready or Xverse (starknet.js `WalletAccountV6`, Wallet API 0.10.4) and join, pay and receive the pot through a per-circle STRK20 shadow account; the circle's vault never sees the main wallet. Organizers keep the passkey flow. Code: `src/lib/strk20/`, `src/components/private/`. Design, what stays public, limits and manual test steps: `docs/STRK20_PRIVATE_MODE.md`.

## Off-chain metadata (`/api/circles`)

Circle name, home timezone, deadline time, a SHA-256 of the invite code and member display names. Never money or keys. No list or search endpoint. Every read needs the invite code (sent in the POST body; the link keeps it in the `#t=` fragment). Organizer writes and member join claims are SNIP-12 typed-data signatures checked server-side with the account's `is_valid_signature`; organizer writes must come from `vault.organizer()`. Store: Upstash Redis REST when a complete URL + token pair is set; otherwise the JSON file `app/.data/circles.json` (gitignored) or memory. On Cloudflare and Netlify (no persistent filesystem) Redis is **required**: without it writes return 503 "metadata store not configured".

## Environment Variables

Copy `.env.example` to `.env.local` for local configuration. Never commit `.env*` files or private keys.

### Public client-safe variables (`NEXT_PUBLIC_*`)

- `NEXT_PUBLIC_WALLET_MODE` — Explicit wallet mode: `mock`, `devnet` or `starkzap` (see above). `devnet` requires `NEXT_PUBLIC_STARKNET_NETWORK=devnet`. In production (`NODE_ENV=production`), `mock` mode (also the default when the variable is empty) throws on every page unless `ALLOW_MOCK_IN_PRODUCTION=1` is also set on a supported testnet (`devnet` or `sepolia`).
- `NEXT_PUBLIC_STARKNET_NETWORK` — Target network (`sepolia` or `devnet`). Mainnet is rejected during MVP.
- `NEXT_PUBLIC_STARKNET_RPC_URL` — Public RPC endpoint URL.
- `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS` — Deployed `CircleFactory` contract address.
- `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` — Testnet `MockUSDC` contract address (6 decimals). Mainnet bridged USDC is explicitly rejected.
- `NEXT_PUBLIC_VAULT_CLASS_HASH` — Pinned `CircleVault` class hash. Invites are refused unless the vault has this class, `factory.is_circle(vault)` is true and the vault's `factory()`/`token()` match the configuration.
- No Starkzap app ID is needed: Starkzap's Cartridge strategy has no app ID or API key.
- `NEXT_PUBLIC_APP_URL` — Base URL used when building invite links (off-chain invite tokens are placed in the URL `#t=` fragment).
- `NEXT_PUBLIC_PRIVATE_MODE` — STRK20 private mode (beta). Exactly `1` turns it on (also needs `NEXT_PUBLIC_WALLET_MODE=starkzap` and `NEXT_PUBLIC_STARKNET_NETWORK=sepolia`); anything else keeps it off and the `/api/circles/[vault]/private-claims` route answers 404. See `docs/STRK20_PRIVATE_MODE.md`.

### Server-only variables (never expose to the browser)

- `PAYMASTER_API_KEY` — Secret API key for gas sponsorship (e.g., AVNU or Cartridge paymaster). Read **only** on the server in `src/lib/paymasterHandler.ts` (invoked by `src/app/api/paymaster/route.ts`). Never prefix with `NEXT_PUBLIC_`. Never echoed in responses or logs.
- `PAYMASTER_URL` — Upstream paymaster JSON-RPC endpoint. The proxy enforces a body size limit (8 KB), rate limiting, a JSON-RPC method allowlist, and a strict contract/selector allowlist (`factory.create_circle`, verified `factory.is_circle(vault)` lifecycle writes, and exact-amount `[token.approve, vault.contribute|pay_arrears]` multicalls, plus the final payer's `[approve, contribute(r), release_payout(r)]`). In chain modes the vault check is on-chain: pinned class hash, `is_circle`, `factory()`, `token()`, and the approve must equal `vault.config().contribution`.
- `BLOCKED_COUNTRIES` — Comma-separated ISO 3166-1 alpha-2 country codes blocked by `src/proxy.ts` (defaults to `IN,GH,ZA`).
- `GEO_MISSING_POLICY` — Behaviour when the geo-IP header is missing or untrusted (`block` or `allow`). Defaults to `block` (fail-closed) in production and `allow` in local development.
- `ALLOW_MOCK_IN_PRODUCTION` — Set to `1` only for a private preview on `devnet`/`sepolia` that intentionally runs in simulated mock mode. Read at build time and passed to the browser bundle too (`next.config.ts`), so it is not a secret.
- `METADATA_STORE` (`memory` or unset for the JSON file), `METADATA_FILE` (file path override).
- `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` — persistent metadata store. Required on Cloudflare and Netlify.
- No platform variable has to be set by hand: Cloudflare and Netlify are detected by a marker baked at build time (`next.config.ts` → `src/lib/hostingPlatform.ts`), from the OpenNext build command in `open-next.config.ts` or Netlify's build-only `NETLIFY=true`.
- `OFFCHAIN_SEED_FILE` — Devnet only, optional: absolute path to the scripts' demo manifest; seeds demo names marked "demo" (never "verified").

## Regional Access Control (`src/proxy.ts`)

Regional blocking runs in Next.js 16 `src/proxy.ts`:

- **Trusted geo, Cloudflare**: `cloudflare/worker.ts` wraps the app and gates every request with `request.cf.country` (`src/lib/cloudflareGate.ts`); `src/proxy.ts` checks again and fails closed if the wrapper did not run.
- **Trusted geo, Netlify**: Netlify documents geo only as the edge `context.geo` object, and the adapter runs `src/proxy.ts` before user edge functions without geo. So `netlify/edge-functions/country-gate.ts` (declared in the repo-root `netlify.toml`) applies the same rules with `context.geo.country.code` and is the authoritative gate on Netlify. It passes the country and `context.ip` to the server in `x-altinginibe-netlify-edge`, bound to the platform's `x-nf-request-id`. Undocumented headers (`x-nf-geo`, `x-country`, `x-nf-client-connection-ip`) are never trusted. Details: `docs/notes/netlify-hosting.md`.
- **Elsewhere** (self-hosted, local): every geo header, including other hosts' (such as `x-vercel-ip-country`), is client-controlled and ignored.
- **Fail-closed in production**: When `NODE_ENV === "production"` and the trusted geo value is missing, malformed or invalid, requests are blocked by default (`GEO_MISSING_POLICY=block`). Local development defaults to `GEO_MISSING_POLICY=allow`.
- **Responses**: Page requests from blocked regions redirect to `/blocked`. API requests (`/api/*`) return HTTP `451` JSON (`{ "error": "Service unavailable in your region." }`).
- **Scope**: Geo-IP blocking is a compliance gate and not a substitute for legal advice or VPN-proof enforcement.

## Hosting on Cloudflare

`npm run cf:preview` builds the Worker and serves it on http://localhost:8791 without an account; `npm run cf:deploy` is for the owner. Steps, checks and free-plan limits: `docs/DEPLOY.md`, "Cloudflare".

## Hosting on Netlify (alternative)

The repo-root `netlify.toml` sets `base = "app"`, `command = "npm run build"`, `publish = ".next"`, `NODE_VERSION = "22"` and declares the `country-gate` edge function. Netlify installs the Next.js adapter (`@netlify/plugin-nextjs`) automatically; it is not pinned. On Netlify:

- Set the Upstash Redis pair in the site's environment variables (Netlify UI/CLI) or circle metadata writes return 503. Never put secrets in `netlify.toml` (its variables are not visible to functions anyway).
- `BLOCKED_COUNTRIES` / `GEO_MISSING_POLICY` (optional) go in the same place. On the free plan variables apply to all scopes; scope selection exists only on Pro and above, where the scope must include **Functions** so the edge function sees them. Changes need a new deploy.
- Paymaster sponsorship (per-IP limit from Netlify's `context.ip` + overall cap) works once `PAYMASTER_URL` / `PAYMASTER_API_KEY` are set; sponsored executions also need the Redis pair (daily budgets) and `PAYMASTER_FORWARDER_ADDRESS` (docs/DEPLOY.md).
- Local check without an account: `npx -y netlify-cli build --offline` from the repo root. `.netlify/` is gitignored.
