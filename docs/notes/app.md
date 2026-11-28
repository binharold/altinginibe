# Frontend App Notes (`app/`)

## Decisions

- Scaffolded `app/` with Next.js 16.4.6 (App Router, TypeScript, `src/`), Tailwind CSS v4, ESLint, `next-intl` 4.16.2, and Vitest 5.1.2.
- Upgraded `@types/node` to `^22` to satisfy Vitest 5 peer dependency requirements under Node 26.
- Kept `src/middleware.ts` per Phase 0 spec for `x-vercel-ip-country` geo-blocking (Next.js 16 logs a deprecation notice favoring `proxy.ts`; migration can happen in Phase 1).
- Disabled Next.js `cacheComponents` in `next.config.ts` so `next-intl` server helpers and dynamic invite/join routes build cleanly without extra Suspense boundaries.
- Used a minimal hand-written `public/sw.js` and `public/manifest.webmanifest` with SVG icons instead of a heavy third-party PWA plugin to keep the Next.js 16 + Turbopack build fast and dependency-light.
- Backed the mock `CircleService` with `sessionStorage` in the browser and an in-memory seed on the server so Create -> Invite -> Join -> Pay flows persist across page navigations without a backend.
- Kept all wallet/paymaster configuration strictly behind `NEXT_PUBLIC_*` env vars with automatic fallback to the local mock wallet when Starkzap or paymaster keys are unset.

## Status

- **Branch**: `ai-panel/f0-d-app`
- **Completed**:
  - Next.js PWA skeleton (`manifest.webmanifest`, SVG icons, theme color, minimal service worker registration, mobile-first layout).
  - i18n setup via `next-intl` with `messages/en.json` and locale config (`src/i18n/config.ts`, `src/i18n/request.ts`) ready for additional locales.
  - Mock data layer (`src/lib/types.ts`, `src/lib/circleService.ts`, `src/lib/mock.ts`, `src/lib/wallet.ts`, `src/lib/dates.ts`, `app/.env.example`).
  - Screens: Home dashboard (`/`), Create circle (`/create`), Invite (`/invite` and `/invite/[id]`), Join (`/join/[id]`), and Blocked (`/blocked`).
  - Country blocking via pure functions (`src/lib/countryBlock.ts`) and `src/middleware.ts` (defaults to `IN,GH,ZA`, allows missing header in dev).
  - Unit tests (`src/lib/__tests__/countryBlock.test.ts`, `dates.test.ts`, `i18n.test.ts`).
- **Verification**:
  - `npm run lint`: passed (0 errors, 0 warnings)
  - `npm run typecheck`: passed (`tsc --noEmit`)
  - `npm test -- --run`: passed (3 files, 14 tests)
  - `npm run build`: passed (Next.js 16.4.6 Turbopack production build)

## Morning todo

1. **Vercel deployment**: Connect `binharold/altinginibe` on [Vercel](https://vercel.com/new), set Root Directory to `app`, and configure `BLOCKED_COUNTRIES=IN,GH,ZA` and `NEXT_PUBLIC_APP_URL` in project environment variables. Verify `x-vercel-ip-country` header behavior on a preview URL.
2. **Starkzap SDK & Paymaster API keys**: Obtain Starkzap app credentials and an AVNU or Cartridge paymaster API key for Sepolia testnet, then populate `NEXT_PUBLIC_STARKZAP_APP_ID`, `NEXT_PUBLIC_PAYMASTER_API_KEY`, and `NEXT_PUBLIC_PAYMASTER_URL` in Vercel / local `.env.local` (never commit `.env.local`).
3. **Contract addresses**: Once Phase 1 deploys the factory and mock USDC on Sepolia, set `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS`, `NEXT_PUBLIC_USDC_TOKEN_ADDRESS`, and `NEXT_PUBLIC_STARKNET_RPC_URL` and replace `MockCircleService` with the on-chain implementation.
4. **Next.js 16 proxy migration**: Optionally rename `src/middleware.ts` to `src/proxy.ts` using `npx @next/codemod@canary middleware-to-proxy .` when ready.
