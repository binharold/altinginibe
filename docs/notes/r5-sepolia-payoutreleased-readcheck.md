# R6 Read-Only Sepolia Check: F2R-13 `payoutReleased` Logic

> **Historical note (branch `ai-panel/47b5a601-2-4`, round 5).** Kept under this name because round 6 reused the file name `r6-sepolia-readcheck.md` for a different check. The fix it recommends was implemented as **R5-C-01** in branch 3-1 (built-in Sepolia factory deploy block `18866511` in `KNOWN_FACTORY_DEPLOYMENTS`, plus "history unavailable" when unbounded off devnet) and re-checked read-only on Sepolia in [r6-sepolia-readcheck.md](r6-sepolia-readcheck.md). The "main" results below refer to `1ef5fe8`, before that fix.

Date: 2026-11-29  
Scope: Strictly read-only Sepolia verification of `StarknetCircleService.readDetails()` on branch `ai-panel/47b5a601-1-2` (`260a614`) compared against `main` (`1ef5fe8`). No transactions were submitted, no `sncast` commands were run, no private keys were loaded or printed, and mainnet was never touched.

## Target & RPC Context

| Field | Value |
|---|---|
| Network | `sepolia` (`SN_SEPOLIA`) |
| Public RPC | `https://api.zan.top/public/starknet-sepolia/rpc/v0_10` |
| CircleFactory | `0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83` |
| Factory deploy block | `18866511` |
| MockUSDC | `0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0` |
| CircleVault class hash | `0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f` |
| E2E vault | `0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55` (2 members, 10 USDC/week, `Active`, `currentRound = 2`) |
| E2E vault creation block | `18866870` (`create_circle` tx `0x0303256f8f0fb87067499afa499a1b42ef66efa02016bb765f8e96930718dc19`) |
| Latest accepted block during runs | `18876872` (`1-2` run), `18876902` (`main` run) |

## On-Chain Confirmation of Round 1 `PayoutReleased`

Queried `starknet_getEvents` directly on the E2E vault from block `18866511` to `latest` for `PayoutReleased` (`0xebb15e0d1e9aa03649c03382552c8e2a229b6745e9c719db34bff6045e6197`):

- **Block number:** `18866946` (`block_hash`: `0x4c0d801cf7a1719f096ba458c1389c0dff81c326d627bb32b5090cc95459815`)
- **Transaction hash:** `0x6a47912b6490f8feec10dfb2f8965354819449a957bb6b18461412ef6dc512a` (`transaction_index: 1`, `event_index: 5`)
- **Keys:** `["0xebb15e0d1e9aa03649c03382552c8e2a229b6745e9c719db34bff6045e6197", "0x1"]` (round `1`)
- **Data:** recipient `0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30` (`circle-f0`), amount `0x989680` (`10,000,000` base units = `10` MockUSDC, u256 high `0x0`)

## Results by Case

| Case | Branch / Commit | Config & Metadata | Status | Round 1 `settled` | Round 1 `payoutOwed` | Round 1 `payoutReleased` | Members / Join requests | Late flags (contribs / late) | `getEvents` calls (service / raw RPC) | Block range (`from_block` → `to_block`) |
|---|---|---|---|---|---|---|---|---|---|---|
| **A** | `ai-panel/47b5a601-1-2` (`260a614`) | `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511`, no metadata | OK | `true` | `"0"` | **`true`** | `2` / `0` | `1` / `0` (`late: false`) | `1` / `1` (4 events, 1 page) | `18866511` → `latest` (`18876872`) |
| **B** | `ai-panel/47b5a601-1-2` (`260a614`) | No deploy block, no metadata | OK | `true` | `"0"` | **`false`** | `2` / `0` | `1` / `0` (`late: false`) | `0` / `0` (scan skipped) | none (skipped) |
| **C*** | `ai-panel/47b5a601-1-2` (`260a614`) | No deploy block, synthetic metadata with `fromBlock=18866870` | OK | `true` | `"0"` | **`true`** | `2` / `0` | `1` / `0` (`late: false`) | `1` / `1` (4 events, 1 page) | `18866870` → `latest` (`18876872`) |
| **D1** | `main` (`1ef5fe8`) | `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511`, no metadata | OK | `true` | `"0"` | **`true`** | `2` / `0` | `1` / `0` (`late: false`) | `1` / `1` (3 events, 1 page) | `18866511` → `latest` (`18876902`) |
| **D2** | `main` (`1ef5fe8`) | No deploy block, no metadata | **ERROR** (`results.find is not a function`) | — | — | — | — | — | `1` / `24` (all 24 pages returned `0` events + continuation token before RPC rate-limit error) | `0` → `latest` (`18876902`) |

\* **Case C note:** No real off-chain metadata record exists for the Sepolia E2E vault, and in production `handleRegister` (`app/src/lib/metadata/handlers.ts:181`) only preserves `existing?.fromBlock` and never populates `fromBlock` on new registrations (`RegisterCircleBody` has no `fromBlock` field). Case C was therefore run with a synthetic `CircleMetadataView` setting `fromBlock: 18866870` (the vault's creation block) to verify the `metadata.fromBlock` branch; on a live Vercel deploy with Redis, `metadata.fromBlock` is `undefined`.

Note on RPC stability: ZAN's free public endpoint occasionally rate-limits rapid back-to-back JSON-RPC batch bursts (`results.find is not a function` from `starknet.js`'s batch client). In Case C, attempt 1 hit a transient batch error after the preceding cases and attempt 2 succeeded cleanly in 1 `getEvents` page. In Case D2, the block-0 scan itself reliably exhausts ZAN's rate limit after 24 empty continuation pages.

## Shipped Config & Vercel Default Audit

- `app/.env.example:21-22`: `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=` is **empty** and documented as `# Optional: block number of the factory deployment (lower bound for vault event scans)`.
- `docs/DEPLOY.md:105`: Under "Sepolia notes", states `"Without off-chain metadata, set NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511 (the factory deploy block) so the app does not scan vault events from block 0."` This wording implies off-chain metadata eliminates the need for the env var, which is untrue because `handleRegister` never writes `fromBlock`. Under "Vercel + free Redis store" (`docs/DEPLOY.md:126-138`), `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` is not mentioned.
- `README.md:136` lists `18866511` in the Sepolia deployment table, and `docs/notes/sepolia-passkey-and-ui.md:151` and `app/playwright.sepolia.config.ts:19` set `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511` for local read-only checks.
- Sepolia scripts (`scripts/deploy-testnet.sh`, `scripts/demo-seed.sh`, `scripts/sepolia-e2e.sh`) do not write an app env file or export `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK`.
- **Default Vercel deployment outcome:** An owner following `app/.env.example` and `docs/DEPLOY.md`'s Vercel section will leave `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` unset. Even after connecting Upstash Redis, live metadata records have `fromBlock: undefined`. On branch `1-2`, that deploy runs in **Case B**; on `main`, it runs in **Case D2**.

## Conclusion

1. **Does Case B regress compared to D?**
   - **Compared to D2 (`main`, no deploy block):** Case B is **not** a crash regression—it is a stability improvement. On `main`, omitting `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` triggers an unbounded block-0 scan (24+ empty RPC pages) that hits ZAN's rate limit and fails the entire `readDetails()` call. Branch `1-2` avoids the crash by skipping `getEvents` (`0` calls).
   - **Compared to D1 (`main`, with deploy block) and A (`1-2`, with deploy block):** Case B **silently degrades** event-derived state. Round 1 reports `payoutReleased: false` despite the confirmed on-chain `PayoutReleased` event at block `18866946`.
2. **How much does it matter for users?**
   - **For `payoutReleased` specifically (current UI): low immediate impact.** `HomeDashboard.tsx:220` only shows a "Release payout" action when `actions.canRelease && r.settled && !r.payoutReleased && BigInt(r.payoutOwed) > BigInt(0)`. Because round 1 has `payoutOwed = "0"`, the UI does not show a false release button. However, `RoundState.payoutReleased` is factually wrong for any history UI or consumer, and `alreadyPaidResult` (X-03) degrades to `payoutReleased: undefined`.
   - **For the skipped `getEvents` scan as a whole: high user impact on a default Vercel deploy.** Because `resolveEventFromBlock` skips the single combined `[JoinRequested, Contributed, PayoutReleased]` query whenever `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` is unset and `metadata.fromBlock` is absent (which is always true for live registrations), a default Vercel deploy on `1-2` silently drops **pending join requests** (organizers cannot see or approve joiners in `Forming` circles) and **late-payment flags** (`Contributed`), with no warning or error.

## Recommended Fix (No Code Change Here)

Require a positive `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` in `readChainConfig()` whenever `network !== "devnet"` (failing closed on misconfiguration instead of silently skipping all vault events), and update `app/.env.example` plus the Vercel section of `docs/DEPLOY.md` to mark `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511` as required for Sepolia.
