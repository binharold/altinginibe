# Starknet USDC Ramps & Corridor Liquidity Guide

> **Scope:** Research on moving USDC onto and off Starknet for a non-custodial, invite-only ROSCA savings-circle application.
> **Target corridors:** United Kingdom (`UK`), Pakistan (`PK`), Gulf Cooperation Council (`AE`, `SA`, `QA`, `KW`, `BH`, `OM`), and the Philippines (`PH`).
> **Blocked jurisdictions (configurable):** India (`IN`), Ghana (`GH`), South Africa (`ZA`).
> **Last checked:** `2026-11-28`. Every factual claim below is paired with a source URL and checked date. Items that could not be verified from primary documentation are explicitly marked `UNVERIFIED`. No fees, limits, or conversion rates are invented.

---

## 1. How USDC Gets Onto and Off Starknet Today

### 1.1 Native USDC vs. Bridged `USDC.e`

Starknet currently has two distinct USDC token contracts on Mainnet:

1. **Native USDC (Circle-issued):** Issued directly by Circle on Starknet and transferable across supported chains via Circle's **Cross-Chain Transfer Protocol (CCTP V2)** burn-and-mint mechanism rather than a lock-and-mint bridge. (Source: [Circle Developer Docs – USDC Contract Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses), [Circle Developer Docs – CCTP Starknet Contracts](https://developers.circle.com/cctp/starknet-contracts), [Starknet Docs](https://docs.starknet.io/), checked `2026-11-28`.)
2. **Bridged `USDC.e` (Legacy StarkGate):** A bridged representation of Ethereum L1 USDC locked in the canonical StarkGate bridge contract on Ethereum and minted on Starknet. (Source: [Circle Developer Docs – USDC Contract Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses), [StarkGate](https://starkgate.starknet.io/), checked `2026-11-28`.)

**MVP / Production Token Standard:**
- **Testnet / Devnet (MVP):** Per project rules, testnet deployments use a mock USDC test token rather than real USDC. Circle also provides official Sepolia native USDC (address below) for integration testing if needed.
- **Mainnet (Production):** Circle vaults MUST target **Native USDC** only so users do not get fragmented liquidity or incompatible bridge receipts. The UI must warn users not to send `USDC.e` directly to a vault expecting native USDC.

### 1.2 Official Starknet USDC & CCTP Contract Addresses

| Network | Asset / Contract | Address | Source | Checked Date |
| :--- | :--- | :--- | :--- | :--- |
| **Starknet Mainnet** | **Native USDC (Circle)** | `0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb` | [Circle USDC Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) | `2026-11-28` |
| **Starknet Mainnet** | Bridged `USDC.e` (StarkGate legacy) | `0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8` | [Circle USDC Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) | `2026-11-28` |
| **Starknet Mainnet** | CCTP `TokenMessengerMinterV2` (Domain `25`) | `0x07d421B9cA8aA32DF259965cDA8ACb93F7599F69209A41872AE84638B2A20F2a` | [Circle CCTP Contracts](https://developers.circle.com/cctp/starknet-contracts) | `2026-11-28` |
| **Starknet Mainnet** | CCTP `MessageTransmitterV2` (Domain `25`) | `0x02EBB5777B6dD8B26ea11D68Fdf1D2c85cD2099335328Be845a28c77A8AEf183` | [Circle CCTP Contracts](https://developers.circle.com/cctp/starknet-contracts) | `2026-11-28` |
| **Starknet Sepolia** | **Native USDC (Circle Testnet)** | `0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343` | [Circle USDC Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) | `2026-11-28` |
| **Starknet Sepolia** | CCTP `TokenMessengerMinterV2` (Domain `25`) | `0x04bDdE1E09a4B09a2F95d893D94a967b7717eB85A3f6dEcA8c080Ee01fBc3370` | [Circle CCTP Contracts](https://developers.circle.com/cctp/starknet-contracts) | `2026-11-28` |
| **Starknet Sepolia** | CCTP `MessageTransmitterV2` (Domain `25`) | `0x04db7926C64f1f32a840F3Fa95cB551f3801a3600Bae87aF87807A54DCE12Fe8` | [Circle CCTP Contracts](https://developers.circle.com/cctp/starknet-contracts) | `2026-11-28` |

### 1.3 Bridges Supporting Starknet USDC

| Bridge | Mechanism | Starknet USDC Support | Notes | Source | Checked Date |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Circle CCTP V2** | Canonical burn-and-mint | Yes (Native USDC, Domain `25`) | Eliminates lock-and-mint bridge risk for native USDC between Starknet and other CCTP chains. | [Circle CCTP Docs](https://developers.circle.com/cctp/starknet-contracts) | `2026-11-28` |
| **StarkGate** | Canonical Ethereum L1 ↔ Starknet L2 bridge | Yes (legacy `USDC.e`; native USDC routing via StarkGate UI: `UNVERIFIED`) | Canonical bridge for Ethereum ↔ Starknet; users must verify whether a transfer outputs `USDC.e` or native USDC. | [StarkGate](https://starkgate.starknet.io/) | `2026-11-28` |
| **Layerswap** | Fast cross-chain & CEX-to-L2 liquidity bridge | Yes (supports Starknet USDC; distinguishes native USDC vs `USDC.e`) | Useful for users moving USDC from exchanges or EVM L2s into Starknet. Exact live CEX route list requires UI check (`UNVERIFIED`). | [Layerswap](https://www.layerswap.io/) | `2026-11-28` |
| **Orbiter Finance** | Cross-rollup maker-taker bridge | Yes (Starknet supported; live native-USDC vs `USDC.e` route parity: `UNVERIFIED`) | Fast L2-to-L2 transfers; active USDC routes fluctuate with maker liquidity and must be checked in live UI. | [Orbiter Finance](https://www.orbiter.finance/) | `2026-11-28` |
| **Rhino.fi** | Cross-chain liquidity bridge | Yes (supports Starknet ETH, USDT, USDC; native vs `USDC.e` default: `UNVERIFIED`) | Supports fast onboarding from EVM networks to Starknet via app UI and API. | [Rhino.fi](https://rhino.fi/) | `2026-11-28` |

---

## 2. Centralized Exchanges (CEXs) Supporting Direct Starknet USDC Deposits/Withdrawals

Direct CEX support for **USDC on the Starknet network** remains narrower than support for USDC on Ethereum, Arbitrum, Base, Polygon, or Solana.

| Exchange | Direct Starknet USDC Deposit/Withdrawal? | Corridor Licensing / Availability Notes | Source | Checked Date |
| :--- | :--- | :--- | :--- | :--- |
| **Binance** | **Yes** (officially integrated USDC on Starknet) | **UK:** Unlicensed; stopped onboarding new UK retail users under FCA rules. **AE:** Fully licensed (Dubai VARA via Binance FZE; Abu Dhabi ADGM FSRA). **BH:** Fully licensed (CBB Category 4 CASP via Binance Bahrain B.S.C.). **PK:** Provisional NOC and FMU AML registration under PVARA. **PH:** Previously blocked/warned by PH SEC; pursuing local partner sandbox via BlockShoals Technologies Inc. (SEC StratBox) — direct retail Starknet USDC rail status `UNVERIFIED`. **SA:** Unlicensed by SAMA/CMA. **QA / KW / OM:** Unlicensed / local fiat rail availability `UNVERIFIED`. | [Binance Support / Announcements](https://www.binance.com/en/support/announcement), [VARA Public Register](https://www.vara.ae/) | `2026-11-28` |
| **MEXC** | **Yes** (reported Starknet USDC support; live native vs `USDC.e` contract: `UNVERIFIED`) | Global offshore exchange; local licensing in UK, PK, GCC, and PH is `UNVERIFIED` / generally unlicensed domestically. | [MEXC](https://www.mexc.com/) | `2026-11-28` |
| **Bitget** | `UNVERIFIED` (supports Starknet network assets; live native USDC deposit/withdrawal status requires live account check) | Global exchange; corridor-by-corridor local licensing is `UNVERIFIED`. | [Bitget](https://www.bitget.com/) | `2026-11-28` |
| **Gate.io** | `UNVERIFIED` (supports Starknet network assets; live native USDC deposit/withdrawal status requires live account check) | Global exchange; corridor-by-corridor local licensing is `UNVERIFIED`. | [Gate.io](https://www.gate.io/) | `2026-11-28` |
| **OKX, Bybit, KuCoin, Coinbase, Kraken** | **No / `UNVERIFIED`** (USDC rails primarily on Ethereum, Arbitrum, Optimism, Base, Polygon, Solana; live Starknet USDC addition requires account check) | Coinbase and Kraken are regulated in the UK; OKX holds UAE VARA license (`UNVERIFIED` for direct Starknet USDC). Users on these exchanges currently need a bridge hop (e.g., Arbitrum/Base/Ethereum → Starknet via CCTP/Layerswap/Rhino.fi). | [Binance / Exchange Network Docs](https://www.binance.com/en/support/announcement) | `2026-11-28` |
| **Regional Licensed CEXs (Rain, CoinMENA, Coins.ph, PDAX)** | **No / `UNVERIFIED`** (local fiat rails + mainstream chains; no confirmed direct Starknet USDC withdrawal rail) | **Rain / CoinMENA:** Licensed in Bahrain (CBB) / UAE (`UNVERIFIED` exact scope) for AED/SAR/BHD/KWD/OMR fiat rails. **Coins.ph / PDAX:** Regulated in Philippines (BSP/SEC) for PHP cash-in/cash-out (GCash, Maya, local banks). Users must withdraw USDC on a supported EVM chain and bridge to Starknet. | [PDAX](https://pdax.ph/), [Starknet Ecosystem](https://www.starknet.io/) | `2026-11-28` |

---

## 3. Fiat On-Ramp & Off-Ramp Providers Supporting Starknet

> **Legend:** `Yes` = verified supported; `No` = verified unsupported/restricted; `On-only` = verified for buy/on-ramp only (no direct Starknet off-ramp); `Limited` = partial or partner-dependent availability; `UNVERIFIED` = could not be conclusively confirmed from primary provider documentation for that exact country + Starknet USDC + direction combination.

| Provider | On/Off | Starknet USDC? | UK | PK | AE | SA | QA | KW | BH | OM | PH | Source URL | Checked date |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Due** *(integrated in Braavos & Ready wallets)* | On & Off | Yes | Yes | Limited / `UNVERIFIED` | Yes | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | Yes | [Starknet Blog / Ecosystem](https://www.starknet.io/), [Due Docs](https://opendue.com/) | `2026-11-28` |
| **Ramp Network** *(integrated in Ready/Argent & Braavos)* | On (Off on Starknet USDC: `UNVERIFIED`) | Yes (On); Off `UNVERIFIED` | Yes | No | Yes | Yes (On-only / cards) | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | Yes (On) | [Ramp Network](https://rampnetwork.com/), [Starknet Ecosystem](https://www.starknet.io/) | `2026-11-28` |
| **Banxa** *(integrated in Braavos)* | On-only (Starknet Sell/Off-ramp explicitly unsupported) | Yes (On); No (Off) | On-only | No / Limited | On-only | On-only | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | On-only | [Banxa Docs](https://docs.banxa.com/) | `2026-11-28` |
| **Alchemy Pay** | On (Off on Starknet USDC: `UNVERIFIED`) | Yes (`USDC - STARKNET`) | Yes (On) | Yes (On: Easypaisa, JazzCash, cards); Off `UNVERIFIED` | Yes (On: cards, UAE bank); Off `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | Yes (On: GCash, Maya, Coins.ph, QRPH, BPI); Off `UNVERIFIED` | [Alchemy Pay](https://alchemypay.org/) | `2026-11-28` |
| **Transak** | On (Starknet L2 Off-ramp generally disabled / `UNVERIFIED`) | On `UNVERIFIED` for native vs `USDC.e`; Off `UNVERIFIED` | Yes (On) | No / Limited | Yes (On) | Yes (On) | `UNVERIFIED` (Off No/Limited) | `UNVERIFIED` (KWD on-ramp reported; Off No/Limited) | `UNVERIFIED` (Off No/Limited) | `UNVERIFIED` (Off No/Limited) | Yes (On) | [Transak](https://transak.com/) | `2026-11-28` |
| **MoonPay** | On (Starknet Off-ramp `UNVERIFIED` / mostly USD/EUR/GBP) | Starknet supported; native USDC widget route `UNVERIFIED` | Yes (On) | No (explicitly unsupported) | Yes (On) | Yes (On) | `UNVERIFIED` (Off No/Limited) | `UNVERIFIED` (Off No/Limited) | Yes (On); Off `UNVERIFIED` | `UNVERIFIED` (Off No/Limited) | Yes (On, card-issuer dependent) | [MoonPay](https://www.moonpay.com/) | `2026-11-28` |
| **Onramp.money** | On (`UNVERIFIED` for Starknet Off-ramp) | Starknet supported; native USDC parity `UNVERIFIED` | Yes (On) | Limited / No | Yes (On) | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | Yes (On) | [Onramp.money](https://onramp.money/) | `2026-11-28` |

---

## 4. Recommended MVP Ramp Path per Corridor & App Integration Notes

### 4.1 Recommended Paths per Corridor

1. **United Kingdom (`UK`)**
   - **Primary (Direct On & Off):** **Due** (GBP / Faster Payments ↔ Starknet USDC) for both funding contributions and cashing out payouts.
   - **Secondary (On-ramp):** **Ramp Network** or **Banxa** (Faster Payments / cards / Apple Pay) directly to the user's Starknet address.
   - **Fallback (Bridge):** UK-regulated exchange (e.g., Coinbase/Kraken) → withdraw USDC on Base/Arbitrum → bridge to Starknet native USDC via **Circle CCTP** or **Layerswap**.
   - **Note:** Do **not** recommend Binance for UK retail users due to FCA restrictions.

2. **UAE (`AE`) & Bahrain (`BH`)**
   - **Primary (Direct On & Off):** **Binance** (licensed under Dubai VARA, ADGM FSRA, and Bahrain CBB) for direct Starknet USDC deposits/withdrawals, or **Due** (AED rails in UAE).
   - **Secondary (On-ramp):** **Alchemy Pay**, **Ramp Network**, or **Banxa** (AED / cards / UAE bank transfer).
   - **Fallback (Regional CEX + Bridge):** Licensed regional exchanges (**Rain**, **CoinMENA**) for AED/BHD fiat rails → withdraw USDC on an EVM L2 → bridge to Starknet via **Layerswap** or **CCTP**.
   - **Regulatory caveat:** Confirm with UAE counsel how CBUAE Payment Token Services Regulation restrictions on Foreign Payment Tokens apply before promoting UAE mainland fiat↔USDC flows (see `docs/LEGAL_QUESTIONS.md`).

3. **Saudi Arabia (`SA`), Qatar (`QA`), Kuwait (`KW`), Oman (`OM`)**
   - **Direct Starknet off-ramp gap:** Retail widget off-ramps to local bank accounts in `SA`, `QA`, `KW`, and `OM` are largely unavailable or `UNVERIFIED`.
   - **Recommended MVP stance:** Do **not** market or embed localized fiat ramp claims for `QA` or `KW` (given strict local virtual asset prohibitions — see `docs/LEGAL_QUESTIONS.md`). For `SA` and `OM`, treat the app as **bring-your-own-USDC on Starknet** during MVP (users fund from their existing self-custodial wallet or bridge via **CCTP / Layerswap / Rhino.fi**) until counsel clears local ramp integration.

4. **Philippines (`PH`)**
   - **Primary (On-ramp):** **Alchemy Pay** (GCash, Maya, Coins.ph, QRPH, BPI → `USDC - STARKNET`) or **Due** (PHP rails ↔ Starknet USDC).
   - **Primary (Off-ramp):** **Due** (if live PHP payout rail is verified in sandbox/production), OR 2-hop via **Layerswap / CCTP** (Starknet USDC → Polygon/Arbitrum USDC) → BSP/SEC-regulated local exchange (**Coins.ph** or **PDAX**) → GCash / Maya / InstaPay / PESONet.
   - **Note:** Avoid recommending unregistered offshore exchanges for PH retail users given Philippine SEC enforcement under 2025 CASP rules.

5. **Pakistan (`PK`)**
   - **Primary (On-ramp):** **Alchemy Pay** (Easypaisa / JazzCash / cards → `USDC - STARKNET`, subject to live production verification) or **Binance** (direct Starknet USDC deposits/withdrawals, subject to PVARA NOC/licensing evolution).
   - **Primary (Off-ramp):** Direct fiat widget off-ramps to PKR bank accounts are generally unavailable (`MoonPay`, `Ramp`, `Banxa`, `Transak`). Users will likely rely on **bring-your-own-USDC** or PVARA-compliant exchange rails once fully licensed.
   - **Note:** Keep Pakistan ramp links behind a feature flag until PVARA licensing status and live Alchemy Pay / Due PKR rails are verified by a human tester.

### 4.2 App Integration Notes (Non-Custodial Architecture)

1. **Zero Custody / External Handoff:** The app never touches fiat, holds user funds, or acts as a ramp intermediary. Ramp actions open an external hosted widget or deep-link (e.g., Due, Ramp Network, Alchemy Pay) pre-populated with:
   - `walletAddress`: the user's Starkzap/Starknet account address
   - `asset`: **Native USDC** (`0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb`)
   - `network`: `STARKNET`
2. **Gasless UX (No ETH/STRK Needed):** Because members sign in via email/passkey (Starkzap SDK) and transactions are sponsored via AVNU or Cartridge paymaster, users only need **USDC** on Starknet—not ETH or STRK—to contribute or receive payouts. Ramp flows should therefore default strictly to **USDC**, never prompting users to buy ETH/STRK for gas.
3. **Token Guardrail (`USDC` vs `USDC.e`):** Display a clear UI check if a user's wallet holds `USDC.e` instead of native USDC, offering a one-click external swap link (e.g., AVNU aggregator) rather than failing silently.
4. **Configurable Country Routing:** Store the ramp provider matrix in a server/edge config keyed by ISO-3166-1 alpha-2 country code (alongside the configurable geo-blocklist `IN`, `GH`, `ZA`) so providers can be toggled per country without a contract or app redeploy.
5. **MVP Testnet Mode:** On `starknet-devnet` and Starknet Sepolia, replace all fiat ramp buttons with a **"Get Test USDC (Faucet)"** button that mints mock USDC to the connected test wallet.
