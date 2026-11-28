# DECISIONS

One line per decision. Format: `YYYY-MM-DD | area | decision (reason)`. Newest at the bottom.
Workers append here when they make a choice under uncertainty.

- 2026-11-28 | product | Match the StarkWare idea page "Savings circle vaults the organizer holds, not you" exactly; the 7 red lines in PLAN.md are fixed (source of truth for scope).
- 2026-11-28 | custody | No admin, owner, backup, pause, upgrade or sweep key in any contract; only the organizer's account controls a vault (red line 1).
- 2026-11-28 | fees | MVP is free; any future fee is a flat software fee, never a % of the pot (red line 2).
- 2026-11-28 | order | Payout order is set by the organizer from the group's agreement before start and is immutable after `start`; no lottery or random draw (red line 3).
- 2026-11-28 | access | Invite-only via links shared on WhatsApp, Telegram or SMS; no public listing, search or matching (red line 4).
- 2026-11-28 | product | No bidding / auction for early payout (red line 5).
- 2026-11-28 | product | No yield, interest or DeFi integrations (Vesu, Endur, etc.); no points or credits convertible to money (red line 6).
- 2026-11-28 | compliance | Country blocking at the app edge via the host's IP country header and `BLOCKED_COUNTRIES` env var, default `IN,GH,ZA` (red line 7; contracts stay country-agnostic).
- 2026-11-28 | contracts | Cairo 2.x + Scarb + Starknet Foundry + OpenZeppelin Cairo; versions verified from current docs by the contracts worker.
- 2026-11-28 | contracts | `CircleFactory.create_circle(token, contribution, period_kind, max_members, start_time, grace_period)` deploys one `CircleVault` per circle; factory has no owner and no upgrade.
- 2026-11-28 | contracts | Vault lifecycle: Forming -> Active -> Completed, or Forming -> Cancelled before start.
- 2026-11-28 | contracts | Joining is `request_join` then organizer `approve_member`; invite secret is checked off-chain so it is never public on-chain.
- 2026-11-28 | contracts | Organizer calls `set_payout_order` then `start` while Forming; the order cannot change after start.
- 2026-11-28 | contracts | `contribute(round)` pulls the exact amount via `transferFrom`; double payment and wrong amount are rejected; payments after the deadline are accepted and flagged late.
- 2026-11-28 | contracts | Pot is pushed to the round recipient when the last contribution lands; otherwise anyone may call `settle_round` after deadline + grace to pay out what was collected; later arrears are forwarded to that round's recipient.
- 2026-11-28 | contracts | Exit is free before start; post-start exit rules are defined in docs/CONTRACT_INTERFACE.md.
- 2026-11-28 | contracts | ReentrancyGuard plus checks-effects-interactions on every token transfer; pot = contribution x payers, so no division and no rounding.
- 2026-11-28 | contracts | docs/CONTRACT_INTERFACE.md is the single source of truth for functions, events and errors; other docs link to it instead of copying.
- 2026-11-28 | security | Any change touching contracts is reviewed by a different account than its author (no admin key means bugs are permanent).
- 2026-11-28 | wallet | Login and gasless transactions through Starkzap SDK (email/passkey) with an AVNU or Cartridge paymaster; API keys only from env vars; fall back to a local test wallet when no key is set.
- 2026-11-28 | app | Next.js + Tailwind + i18n, mobile-first PWA; UI English only for now with i18n ready for more locales.
- 2026-11-28 | app | Times are stored on-chain as UTC unix seconds and rendered in the user's local timezone.
- 2026-11-28 | data | Invite codes, display names and contact info stay off-chain; money and circle rules stay on-chain.
- 2026-11-28 | networks | starknet-devnet end-to-end first, then Sepolia; never mainnet; mock USDC on testnets.
- 2026-11-28 | secrets | Testnet keys only under `~/.altinginibe-secrets/` with chmod 600; never commit keys, seeds or .env files.
- 2026-11-28 | risk | "Recipient runs away" is handled by social trust in the MVP; next version explores non-debt, non-interest options (recipient-last for new members, refundable deposit in the vault, in-group reputation, organizer vouching).
- 2026-11-28 | privacy | STRK20 privacy and date-locked savings mode are next-version features, not MVP.
- 2026-11-28 | brand | Five brand-name proposals in PLAN.md are unverified; trademark and domain checks pending before any public use.
- 2026-11-28 | docs | Product, code and docs in English; owner-facing reports and docs/MORNING.md in simple Turkish.
- 2026-11-28 | docs | The RFP page's market figures and partner user counts are not repeated in our docs (they are third-party claims we have not verified).
