# Research Notes (F0-E: Ramps & Legal Questions)

## Decisions
- Target Circle's **Native USDC** on Starknet Mainnet (`0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb`) for production and a mock USDC token on devnet/Sepolia for MVP, never mixing `USDC.e`.
- Keep all fiat on/off-ramp integrations strictly external and non-custodial (hosted widget/deep-link handoff) driven by a configurable per-country routing table.
- Default MVP ramp UX to USDC-only (no ETH/STRK gas purchase prompt) since Starkzap + paymaster sponsors gas.
- Treat Qatar (`QA`), Kuwait (`KW`), Saudi Arabia (`SA`), Oman (`OM`), and Pakistan (`PK`) as bring-your-own-USDC (or counsel-gated) until local ramp rails and regulatory permissibility are verified.
- Keep the `IN`, `GH`, `ZA` country blocklist section in `docs/LEGAL_QUESTIONS.md` strictly as a configurable placeholder pending counsel confirmation, without asserting legal conclusions.

## Status
- `2026-11-28`: Created branch `ai-panel/f0-e-research` from `main`.
- `2026-11-28`: Completed `docs/RAMPS.md` covering native USDC vs `USDC.e`, official Circle Mainnet/Sepolia USDC and CCTP V2 contract addresses, StarkGate and third-party bridges (Layerswap, Orbiter, Rhino.fi), CEX Starknet USDC support and licensing, fiat on/off-ramp corridor matrix, and MVP integration notes.
- `2026-11-28`: Completed `docs/LEGAL_QUESTIONS.md` covering cross-cutting and per-corridor counsel questions for `UK`, `PK`, `AE`, `SA`, `QA`, `KW`, `BH`, `OM`, and `PH`, plus the `IN`/`GH`/`ZA` placeholder.
- `2026-11-28`: All factual claims in `docs/RAMPS.md` include source links and checked date `2026-11-28`; unverified items are explicitly marked `UNVERIFIED`.

## Morning todo
1. **Push branch `ai-panel/f0-e-research` to GitHub (blocked on GitHub login/credentials):**
   - `gh auth status` reported no active GitHub login and `git push -u origin ai-panel/f0-e-research` prompted for `https://github.com` credentials.
   - Run `gh auth login` (or configure git credentials for `https://github.com/binharold/altinginibe.git`), then run `git push -u origin ai-panel/f0-e-research` from the repo/worktree.
2. **Live widget / account checks (human verification required — login/geo-IP/KYC gated):**
   - Test **Due** (`opendue.com` via Ready/Braavos) live for Starknet native USDC on/off-ramp availability in `PK`, `SA`, `QA`, `KW`, `BH`, `OM`, and `PH`.
   - Test **Ramp Network**, **Alchemy Pay**, **Transak**, **MoonPay**, and **Onramp.money** live widgets with geo-IP/country selectors for `QA`, `KW`, `BH`, `OM`, `SA`, `PK`, and `PH` to confirm (a) whether **native USDC** (not `USDC.e`) is delivered on Starknet and (b) whether **off-ramp (sell)** from Starknet USDC is actually enabled.
   - Check live deposit/withdrawal network dropdowns (requires logged-in accounts) on **Bitget**, **Gate.io**, **MEXC**, **OKX**, **Bybit**, **KuCoin**, **Coinbase**, **Kraken**, **Rain**, **CoinMENA**, **Coins.ph**, and **PDAX** to confirm native Starknet USDC support.
   - Check live **StarkGate**, **Layerswap**, **Orbiter Finance**, and **Rhino.fi** UIs to confirm whether default Starknet USDC routes output **native USDC** vs legacy `USDC.e`.
2. **Legal counsel review:**
   - Send `docs/LEGAL_QUESTIONS.md` to qualified counsel for `UK`, `AE` (CBUAE PTSR Foreign Payment Token rule), `PK` (Virtual Assets Act, 2026 / PVARA), and `PH` (SEC 2025 CASP rules & BSP moratorium).
   - Ask counsel whether `QA` and `KW` should be added to the default geo-blocklist alongside `IN`, `GH`, `ZA` prior to mainnet launch.
   - Confirm the formal legal rationale for the `IN`, `GH`, `ZA` blocklist entries.
