# Phase 0 App QA Notes

## Decisions

- Removed `NEXT_PUBLIC_PAYMASTER_API_KEY` from client code and `.env.example`; paymaster keys are server-only (`PAYMASTER_API_KEY`) read exclusively in `app/src/app/api/paymaster/route.ts` (returning HTTP `501` when unset).
- Per Starkzap SDK documentation (`https://docs.starknet.io/build/starkzap/overview`), public runtime identifiers (`NEXT_PUBLIC_STARKZAP_APP_ID`, network, RPC URL, factory/token addresses) are safe in browser bundles, while paymaster API keys (e.g. AVNU `x-paymaster-api-key`) must remain behind a server proxy.
- Aligned app domain types and mock data with `CONTRACT_INTERFACE.md`: `PeriodKind` (`Weekly` = 604800s, `Monthly` = 2592000s fixed 30 days), `Phase` (`Forming`, `Active`, `Completed`, `Cancelled`), 1-based `currentRound` (0 before start/on completion), `memberCount >= 2`, `graceSeconds = 86400`, and 6-decimal base units with `BigInt`/string arithmetic only.
- Stored `startedAt: 0` with an optional UI-only `plannedStartAt` for `Forming` circles so mock state preserves the contract invariant that `started_at` is zero until `start()`.
- Rendered the home summary line directly from the i18n template `home.summaryLine` (`"{circleName} · {memberCount} {membersLabel} · {amount} {token}/{period} · your payout: {payout}"`).
- Added Web Share API support alongside pure URL builders for WhatsApp, Telegram, and SMS invite sharing, all backed by `messages/en.json`.
- Removed negated red-line words ("interest", "yield", "lottery", "bidding") from `messages/en.json` and added an automated i18n red-line check.

## Changes

- `app/src/app/api/paymaster/route.ts`: Added server-only placeholder `GET` and `POST` handlers reading `PAYMASTER_API_KEY` and returning `501` when unset.
- `app/src/lib/wallet.ts`, `app/.env.example`, `app/README.md`: Replaced `NEXT_PUBLIC_PAYMASTER_API_KEY` with server-only `PAYMASTER_API_KEY` + `/api/paymaster` proxy path; kept local mock wallet fallback; documented public vs server-only env vars.
- `app/src/lib/types.ts`: Aligned `PeriodKind`, `Phase`, `Circle` (`memberCount`, `token`, `startedAt`, `plannedStartAt`, `graceSeconds`, `phase`, 1-based `currentRound`), `Member` (`approved`, `exitEffectiveRound`), and `CreateCircleInput`.
- `app/src/lib/dates.ts`: Updated to 1-based slot math (`started_at + r * period`, `GRACE_SECONDS = 86400`), added `isContributionLate`, `computePotBaseUnits`, and `bigint | string` `formatUsdcAmount` with zero floating-point money operations.
- `app/src/lib/mock.ts`: Updated mock seed and service to `v2` schema (1-based round 1, `graceSeconds = 86400`, realistic late timestamp inside grace window, `Forming` circles with `startedAt = 0` and `currentRound = 0`, `BigInt` validation).
- `app/src/lib/share.ts` & `app/src/components/InviteView.tsx`: Extracted pure WhatsApp/Telegram/SMS URL builders and added conditional Web Share API button (`invite.webShareButton`).
- `app/src/components/HomeDashboard.tsx`, `app/src/app/create/page.tsx`, `app/src/app/join/[id]/page.tsx`, `app/messages/en.json`: Updated to aligned types, i18n `home.summaryLine`, paid progress counter, float-free USDC validation, and clean red-line-compliant copy.
- `app/src/lib/__tests__/dates.test.ts`, `share.test.ts`, `paymaster.test.ts`, `i18n.test.ts`: Added Vitest coverage for `Europe/London` and `America/New_York` March DST transitions, `Asia/Karachi`/`Asia/Dubai`/`Asia/Manila` fixed-offset zones, float-free base-unit formatting/parsing, share URL encoding, `/api/paymaster` 501 behavior, and UI red-line wording checks.
