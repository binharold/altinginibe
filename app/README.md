# Savings Circle PWA (`/app`)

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
- `npm test -- --run` — Vitest unit tests
- `npm run build` — Production Next.js build

## Environment Variables

Copy `.env.example` to `.env.local` for local configuration. Never commit `.env*` files or private keys.

### Public client-safe variables (`NEXT_PUBLIC_*`)

- `NEXT_PUBLIC_WALLET_MODE` — Explicit wallet mode: `mock` or `starkzap`. In production (`NODE_ENV=production`), `mock` mode throws at startup unless `ALLOW_MOCK_IN_PRODUCTION=1` is also set on a supported testnet (`devnet` or `sepolia`).
- `NEXT_PUBLIC_STARKNET_NETWORK` — Target network (`sepolia` or `devnet`). Mainnet is rejected during MVP.
- `NEXT_PUBLIC_STARKNET_RPC_URL` — Public RPC endpoint URL.
- `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS` — Deployed `CircleFactory` contract address.
- `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` — Testnet `MockUSDC` contract address (6 decimals). Mainnet bridged USDC is explicitly rejected.
- `NEXT_PUBLIC_STARKZAP_APP_ID` — Public client identifier for Starkzap auth providers (required when `NEXT_PUBLIC_WALLET_MODE=starkzap`).
- `NEXT_PUBLIC_APP_URL` — Base URL used when building invite links (off-chain invite tokens are placed in the URL `#t=` fragment).

### Server-only variables (never expose to the browser)

- `PAYMASTER_API_KEY` — Secret API key for gas sponsorship (e.g., AVNU or Cartridge paymaster). Read **only** on the server in `src/lib/paymasterHandler.ts` (invoked by `src/app/api/paymaster/route.ts`). Never prefix with `NEXT_PUBLIC_`. Never echoed in responses or logs.
- `PAYMASTER_URL` — Upstream paymaster JSON-RPC endpoint. The proxy enforces a body size limit (8 KB), rate limiting, a JSON-RPC method allowlist, and a strict contract/selector allowlist (`factory.create_circle`, verified `factory.is_circle(vault)` lifecycle writes, and exact-amount `[token.approve, vault.contribute|pay_arrears]` multicalls only).
- `BLOCKED_COUNTRIES` — Comma-separated ISO 3166-1 alpha-2 country codes blocked by `src/proxy.ts` (defaults to `IN,GH,ZA`).
- `GEO_MISSING_POLICY` — Behaviour when the geo-IP header is missing or untrusted (`block` or `allow`). Defaults to `block` (fail-closed) in production and `allow` in local development.
- `ALLOW_MOCK_IN_PRODUCTION` — Set to `1` only for staging/preview deployments on `devnet`/`sepolia` that intentionally run in simulated mock mode.
- `TRUST_GEO_HEADER_IN_DEV` — Set to `1` in local development to test `x-vercel-ip-country` without `VERCEL=1`.

## Regional Access Control (`src/proxy.ts`)

Regional blocking runs in Next.js 16 `src/proxy.ts`:

- **Trusted geo header**: `x-vercel-ip-country` is trusted **only** when running on Vercel (`process.env.VERCEL === "1"`), where the platform sets and overwrites the header at the edge. On non-Vercel hosts, client-supplied `x-vercel-ip-country` headers are treated as untrusted and ignored.
- **Fail-closed in production**: When `NODE_ENV === "production"` and the trusted geo header is missing or invalid, requests are blocked by default (`GEO_MISSING_POLICY=block`). Local development defaults to `GEO_MISSING_POLICY=allow`.
- **Responses**: Page requests from blocked regions redirect to `/blocked`. API requests (`/api/*`) return HTTP `451` JSON (`{ "error": "Service unavailable in your region." }`).
- **Scope**: Geo-IP blocking is a compliance gate and not a substitute for legal advice or VPN-proof enforcement.
