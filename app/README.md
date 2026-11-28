# Savings Circle PWA (`/app`)

Mobile-first Next.js + Tailwind + `next-intl` (EN) Progressive Web App for invite-only Starknet savings circle vaults.

## Getting Started

```bash
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). When Starkzap or paymaster credentials are not configured, the app automatically falls back to a local mock wallet and in-memory/session mock circle service.

## Scripts

- `npm run lint` — ESLint checks
- `npm run typecheck` — TypeScript strict type-checking (`tsc --noEmit`)
- `npm test -- --run` — Vitest unit tests
- `npm run build` — Production Next.js build

## Environment Variables

Copy `.env.example` to `.env.local` for local configuration. Never commit `.env*` files or private keys.

### Public client-safe variables (`NEXT_PUBLIC_*`)

Per Starkzap SDK architecture, public runtime identifiers are safe to expose in browser bundles:

- `NEXT_PUBLIC_STARKNET_NETWORK` — Target network (`sepolia` or `devnet`; mainnet is disabled during MVP)
- `NEXT_PUBLIC_STARKNET_RPC_URL` — Public RPC endpoint URL
- `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS` — Deployed factory contract address
- `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` — Testnet mock USDC contract address (6 decimals)
- `NEXT_PUBLIC_STARKZAP_APP_ID` — Public client identifier for Starkzap auth providers (e.g., Privy App ID or Cartridge public client ID). Leave unset to use the local mock wallet.
- `NEXT_PUBLIC_APP_URL` — Base URL used when building invite links

### Server-only variables (never expose to the browser)

- `PAYMASTER_API_KEY` — Secret API key for gas sponsorship (e.g., AVNU paymaster). Read **only** on the server in `src/app/api/paymaster/route.ts` (which returns `501` when unset). Never prefix with `NEXT_PUBLIC_`.
- `PAYMASTER_URL` — Optional upstream paymaster endpoint used by the server proxy.
- `BLOCKED_COUNTRIES` — Comma-separated ISO 3166-1 alpha-2 country codes blocked by `src/middleware.ts` (defaults to `IN,GH,ZA`).
