# R7 8c — Public On-Chain Stats Page (`/stats` & `GET /api/stats`)

## Goal

Provide verifiable testnet usage proof for the Starknet Foundation Seed Grant jury without violating **Red Line 4 (invite-only: no public listing, search or matching of circles or members)**.

## Design

### Event definitions (from `docs/CONTRACT_INTERFACE.md`)

All metrics are computed directly from on-chain Starknet events through a chain-guarded `ChainRpc` (`withChainGuard`, rejecting `SN_MAIN` before any block or event read):

- **Circles created (`circlesCreated`)**: unique non-zero `vault` addresses (`keys[2]`) extracted from `CircleCreated` events emitted by the configured, pinned `CircleFactory` (`fromAddress == factoryAddress`, `keys.length == 3`, `keys[0] == selector("CircleCreated")`).
- **Circles started (`circlesStarted`)**: `Started` events emitted by those registered vaults.
- **Circles completed (`circlesCompleted`)**: `Completed` events emitted by those registered vaults.
- **Payments made (`paymentsMade`)**: sum of `Contributed` (`contributionsCount`) and `ArrearsPaid` (`arrearsPaymentsCount`) events emitted by those registered vaults. Both the combined total and the breakdown are exposed as aggregate counts.
- **Pots paid out (`potsPaidOut`)**: count of `PayoutReleased` events emitted by those registered vaults.
- **Total paid out (`totalPaidOutBaseUnits`, `totalPaidOutUsdc`)**: exact `bigint` sum of `PayoutReleased.amount` (`u256`, 6 decimals, decoded via `FeltReader.u256`), formatted without floating-point arithmetic (`formatUsdcAmount`).
- **Freshness (`asOfBlock`, `asOfTimestamp`)**: read from the latest accepted block (`provider.getBlock("latest")`) after `getChainId()` passes the chain guard, and rendered in the viewer's local time zone.

Events emitted by any contract whose `fromAddress` is not in the factory's `CircleCreated` vault set are strictly ignored so lookalike contracts using identical event selectors cannot inflate totals.

### Server route (`GET /api/stats`)

- **Runtime**: `nodejs` (`export const runtime = "nodejs"`, `export const dynamic = "force-dynamic"`).
- **Rate limit**: per-IP fixed-window limit (`STATS_PER_IP`: 30 req/min per IP, 2,000 req/min shared fallback) using `enforceRateLimit`, `clientBucketId` (IPv6 `/64` bucketing), and `getPaymasterClientKey`. Runs before cache or RPC access.
- **Caching**: 5-minute in-memory cache (`STATS_CACHE_TTL_MS = 300_000`) keyed by `network:factoryAddress:deployBlock`, with single in-flight promise coalescing so concurrent cold requests trigger only one RPC scan. Failures are never cached.
- **HTTP cache header**: `cache-control: no-store` on all responses so a shared CDN edge can never serve a cached 200 to a request from a blocked country (the country gate applies to `/stats` and `/api/stats` with no exemption).
- **Mock / unconfigured mode**: when `NEXT_PUBLIC_WALLET_MODE=mock` (or unset) or no factory is configured, `/api/stats` returns `{ status: "unavailable", reason: "testnet_only" }` without calling RPC, and `/stats` displays a testnet-only notice — never mock numbers.
- **RPC / chain-guard failures**: returns HTTP 503 `{ error: "..." }` with **no numbers** (never 0 or guessed values).

### Bounded work & `partial` flag

- **Vault cap**: `MAX_STATS_VAULTS = 200` vaults scanned per refresh (concurrency = 5).
- **Event scan cap**: `RPC_EVENT_SCAN_CAP = 25_000` events per `ChainRpc.getEvents` call (50 pages × 500 chunk size; tracked as audit item **D-6** for next round).
- When either the factory scan or any vault scan reaches `RPC_EVENT_SCAN_CAP`, or more than `MAX_STATS_VAULTS` vaults exist, the response sets `partial: true` and the `/stats` page labels totals as `"at least N"`.

## Privacy argument (Red Line 4 & audit T-6)

- **Public chain reality (T-6)**: Starknet transactions and events are public by default on L2 until STRK20 privacy is available. Anyone with an RPC node can already inspect `CircleCreated` and vault events directly.
- **App boundary (Red Line 4)**: The app must never act as a directory, search index, or listing of circles or members. Accordingly:
  - `/api/stats` returns a flat JSON object containing **only** the allowlisted scalar aggregate keys (`ALLOWED_STATS_OK_KEYS`).
  - No vault address, factory address, organizer address, member address, recipient address, circle name, per-circle count, or array/list is ever included in the API response or rendered on `/stats`.
  - Automated privacy tests (`app/src/lib/__tests__/stats.test.ts`) serialize the API response and assert both exact key allowlisting and the complete absence of any `0x`-hex address-like string.

## Proposed `docs/DECISIONS.md` lines

- `2026-11-29 | Public stats (/stats, /api/stats) expose only flat on-chain aggregate totals (circles, payments = Contributed + ArrearsPaid, pots, exact u256 USDC sum) with 5-min in-memory cache, 200-vault / 25k-event caps (partial=true -> "at least N"), cache-control: no-store to preserve country gating, and fail-closed 503 with no numbers on RPC error.`

## Changes needed outside my files

- None for this round. Once audit item **D-6** updates `ChainRpc.getEvents` to surface explicit truncation metadata instead of silently stopping at 25,000 events, `computeOnChainStats` can read that flag directly in addition to the `RPC_EVENT_SCAN_CAP` check.
