# Starknet USDC Ramps & Corridor Liquidity Guide

> **Scope:** Research on moving USDC onto and off Starknet for a non-custodial, invite-only ROSCA savings-circle application.
> **Target corridors:** United Kingdom (`UK`), Pakistan (`PK`), Gulf Cooperation Council (`AE`, `SA`, `QA`, `KW`, `BH`, `OM`), and the Philippines (`PH`).
> **Blocked jurisdictions (configurable):** India (`IN`), Ghana (`GH`), South Africa (`ZA`).
> **Last checked:** `2026-12-22` (hosted-page integration check, Ramp Network native USDC contract & off-ramp API, Banxa/MoonPay/Transak/Due/Alchemy Pay/Onramper/Onramp.money primary docs; earlier bridge/CEX checks `2026-11-28`). Every factual claim below is paired with a specific source page that states it. Claims that could not be confirmed from a specific primary page are explicitly marked `UNVERIFIED`. No fees, limits, user counts, license numbers, or dates are invented.

---

## 1. How USDC Gets Onto and Off Starknet Today

### 1.1 Native USDC vs. Bridged `USDC.e`

Starknet currently has two distinct USDC token contracts on Mainnet:

1. **Native USDC (Circle-issued):** Issued directly by Circle on Starknet and transferable across supported chains via Circle's **Cross-Chain Transfer Protocol (CCTP V2)** burn-and-mint mechanism rather than a lock-and-mint bridge. (Sources: [Circle USDC Contract Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses), [Circle CCTP Starknet Contracts](https://developers.circle.com/cctp/references/starknet-contracts), checked `2026-11-28`.)
2. **Bridged `USDC.e` (Legacy StarkGate):** A bridged representation of Ethereum L1 USDC (`0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`) locked in the canonical StarkGate bridge contract on Ethereum and minted on Starknet. (Source: [starknet-io/starknet-addresses `bridged_tokens/mainnet.json`](https://github.com/starknet-io/starknet-addresses/blob/master/bridged_tokens/mainnet.json), checked `2026-11-28`.)

**MVP / Production Token Standard:**
- **Testnet / Devnet (MVP):** Per project rules, testnet deployments use a mock USDC test token rather than real USDC. Circle also provides official Sepolia native USDC (address below) for integration testing if needed.
- **Mainnet (Production):** Circle vaults MUST target **Native USDC** only so users do not get fragmented liquidity or incompatible bridge receipts. The UI must warn users not to send `USDC.e` directly to a vault expecting native USDC.

**Issuer controls (see [research/STARKNET_FACTS.md](research/STARKNET_FACTS.md#12-admin--control-functions-confirmed-in-on-chain-abi), checked `2026-11-29`):** Circle native USDC on Starknet Mainnet and Sepolia shares class hash `0x78a357382d29a07ab7e32c5ce3ffae20021abee67c353b8885737b1d643eac9`, has `6` decimals, and its on-chain ABI includes `blocklist`, `pause` and `upgrade` functions. Source: [Circle USDC Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses), [circlefin/stablecoin-starknet](https://github.com/circlefin/stablecoin-starknet).

### 1.2 Official Starknet USDC & CCTP Contract Addresses

All Circle addresses below were verified character-by-character against `developers.circle.com` on `2026-11-28`. The StarkGate bridged `USDC.e` address was verified against `starknet-io/starknet-addresses` (note: Circle's `usdc-contract-addresses` page lists only native USDC, not `USDC.e`).

| Network | Asset / Contract | Address | Source | Checked Date |
| :--- | :--- | :--- | :--- | :--- |
| **Starknet Mainnet** | **Native USDC (Circle)** | `0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb` | [Circle USDC Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) | `2026-11-28` |
| **Starknet Mainnet** | Bridged `USDC.e` (StarkGate legacy) | `0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8` | [starknet-addresses `mainnet.json`](https://github.com/starknet-io/starknet-addresses/blob/master/bridged_tokens/mainnet.json) | `2026-11-28` |
| **Starknet Mainnet** | CCTP `TokenMessengerMinterV2` (Domain `25`) | `0x07d421B9cA8aA32DF259965cDA8ACb93F7599F69209A41872AE84638B2A20F2a` | [Circle CCTP Starknet Contracts](https://developers.circle.com/cctp/references/starknet-contracts) | `2026-11-28` |
| **Starknet Mainnet** | CCTP `MessageTransmitterV2` (Domain `25`) | `0x02EBB5777B6dD8B26ea11D68Fdf1D2c85cD2099335328Be845a28c77A8AEf183` | [Circle CCTP Starknet Contracts](https://developers.circle.com/cctp/references/starknet-contracts) | `2026-11-28` |
| **Starknet Sepolia** | **Native USDC (Circle Testnet)** | `0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343` | [Circle USDC Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) | `2026-11-28` |
| **Starknet Sepolia** | CCTP `TokenMessengerMinterV2` (Domain `25`) | `0x04bDdE1E09a4B09a2F95d893D94a967b7717eB85A3f6dEcA8c080Ee01fBc3370` | [Circle CCTP Starknet Contracts](https://developers.circle.com/cctp/references/starknet-contracts) | `2026-11-28` |
| **Starknet Sepolia** | CCTP `MessageTransmitterV2` (Domain `25`) | `0x04db7926C64f1f32a840F3Fa95cB551f3801a3600Bae87aF87807A54DCE12Fe8` | [Circle CCTP Starknet Contracts](https://developers.circle.com/cctp/references/starknet-contracts) | `2026-11-28` |

### 1.3 Bridges Supporting Starknet USDC

| Bridge | Mechanism | Starknet USDC Support | Notes | Source | Checked Date |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Circle CCTP V2** | Canonical burn-and-mint | Yes (Native USDC, Domain `25`) | Eliminates lock-and-mint bridge risk for native USDC between Starknet and other CCTP chains. | [Circle CCTP Starknet Contracts](https://developers.circle.com/cctp/references/starknet-contracts) | `2026-11-28` |
| **StarkGate** | Canonical Ethereum L1 ↔ Starknet L2 bridge | Yes (legacy `USDC.e`; native USDC routing via StarkGate UI: `UNVERIFIED`) | Canonical bridge listed by Starknet; users must verify whether a transfer outputs `USDC.e` or native USDC. | [Starknet Bridges & Onramps](https://www.starknet.io/bridges-and-onramps/), [starknet-addresses `mainnet.json`](https://github.com/starknet-io/starknet-addresses/blob/master/bridged_tokens/mainnet.json) | `2026-11-28` |
| **Layerswap** | Fast cross-chain & CEX-to-L2 liquidity bridge | Yes (Starknet transfer page active; distinguishes native USDC vs `USDC.e`) | Listed on Starknet's official bridges page. Exact live CEX route list requires live UI/API check (`UNVERIFIED`). | [Layerswap Starknet Transfer](https://layerswap.io/transfer/starknet), [Starknet Bridges & Onramps](https://www.starknet.io/bridges-and-onramps/) | `2026-11-28` |
| **Rhino.fi** | Cross-chain liquidity bridge | Starknet chain supported; live native USDC vs `USDC.e` default: `UNVERIFIED` | Lists Starknet among supported chains in official docs. | [Rhino.fi Supported Chains](https://docs.rhino.fi/get-started/supported-chains) | `2026-11-28` |
| **Orbiter Finance** | Cross-rollup maker-taker bridge | `UNVERIFIED` | No specific primary Orbiter Finance documentation page could be verified for live Starknet native USDC routes. | No primary confirmation page verified | `2026-11-28` |

---

## 2. Centralized Exchanges (CEXs) Supporting Direct Starknet USDC Deposits/Withdrawals

Direct CEX support for **USDC on the Starknet network** remains narrower than support for USDC on Ethereum, Arbitrum, Base, Polygon, or Solana.

| Exchange | Direct Starknet USDC Deposit/Withdrawal? | Corridor Licensing / Availability Notes | Source | Checked Date |
| :--- | :--- | :--- | :--- | :--- |
| **Binance** | **Yes** (official integration of USDC on Starknet completed April 30, 2026; deposits and withdrawals open) | **UK:** Unlicensed by FCA; FCA consumer warning issued against Binance Markets Limited / Binance Group, and Binance stopped onboarding new UK users following Oct 2023 FCA financial promotion restrictions. **AE:** Licensed in Dubai (VARA VASP license via `Binance FZE`) and Abu Dhabi (ADGM FSRA global authorization). **BH:** Licensed by Central Bank of Bahrain (Category 4 CASP via `Binance Bahrain B.S.C.`). **PK:** PVARA No Objection Certificate (NOC) and FMU AML registration reported in secondary/community sources, but primary PVARA / official Binance press-release confirmation is `UNVERIFIED`. **PH:** Previously warned/blocked by PH SEC; Binance announced a May 25, 2026 partnership with `BlockShoals Technologies Inc.` under the PH SEC Strategic Sandbox (StratBox) — direct retail Starknet USDC rail status `UNVERIFIED`. **SA:** Unlicensed; SAMA warns that virtual currencies are outside the regulatory framework and no parties are licensed. **QA / KW / OM:** Unlicensed / local fiat rail availability `UNVERIFIED`. | [Binance USDC on Starknet Announcement](https://www.binance.com/en/support/announcement/detail/d14b5531a8fc4029a19e8c6e00c34e0b), [FCA Consumer Warning](https://www.fca.org.uk/news/news-stories/consumer-warning-binance-markets-limited-and-binance-group), [VARA Public Register (Binance FZE)](https://www.vara.ae/en/licenses-and-register/public-register/binance-fze/), [ADGM Announcement](https://www.adgm.com/media/announcements/binance-becomes-first-crypto-exchange-to-secure-a-global-license-under-adgm-framework-setting-a-new-standard-in-digital-asset-regulation), [Binance Bahrain CBB Blog](https://www.binance.com/en/blog/ecosystem/421499824684903903), [Binance BlockShoals PH Blog](https://www.binance.com/en/blog/ecosystem/8356662887922619394), [SAMA Virtual Currencies Warning](http://sama.gov.sa/en-US/MediaCenter/News/pages/news21082019.aspx) | `2026-11-28` |
| **MEXC** | **Yes** (announced USDC support on Starknet network; live native vs `USDC.e` contract: `UNVERIFIED`) | Global offshore exchange; local licensing in UK, PK, GCC, and PH is `UNVERIFIED`. | [MEXC Starknet USDC Announcement](https://www.mexc.com/announcements/article/mexc-to-support-usdc-on-starknet-network-17827791532133) | `2026-11-28` |
| **Bitget** | `UNVERIFIED` (supports Starknet network for assets such as ETH/STRK; no specific page confirms Starknet USDC deposits/withdrawals) | Global exchange; corridor-by-corridor local licensing is `UNVERIFIED`. | No primary Starknet USDC confirmation page verified | `2026-11-28` |
| **Gate.io** | `UNVERIFIED` (no specific page confirms Starknet USDC deposits/withdrawals; requires live account check) | Global exchange; corridor-by-corridor local licensing is `UNVERIFIED`. | No primary Starknet USDC confirmation page verified | `2026-11-28` |
| **OKX, Bybit, KuCoin, Coinbase, Kraken** | **No / `UNVERIFIED`** (no specific announcement verified for direct Starknet USDC deposits/withdrawals) | Users on these exchanges should assume a bridge hop is required (e.g., Arbitrum/Base/Ethereum → Starknet via CCTP or Layerswap) until a direct Starknet USDC route is verified. | No primary Starknet USDC confirmation page verified | `2026-11-28` |
| **Regional Licensed CEXs (Rain, CoinMENA, Coins.ph, PDAX)** | **No / `UNVERIFIED`** (no confirmed direct Starknet USDC withdrawal rail) | **Rain / CoinMENA:** Licensed by Central Bank of Bahrain (CBB) for regional fiat rails. **Coins.ph / PDAX:** Regulated in the Philippines as BSP-licensed VASPs for PHP cash-in/cash-out. Users must withdraw USDC on a supported EVM chain and bridge to Starknet. | [Rain About Us](https://www.rain.com/about-us), [CoinMENA About Us](https://www.coinmena.com/en/about-us), [Coins.ph About](https://www.coins.ph/en-ph/about) | `2026-11-28` |

---

## 3. Fiat On-Ramp & Off-Ramp Providers Supporting Starknet

> **Legend:** `Yes` = verified supported from a specific provider/Starknet page; `No` = verified unsupported or explicitly restricted; `On-only` = verified for buy/on-ramp only (sell/off-ramp explicitly unsupported); `UNVERIFIED` = could not be conclusively confirmed from a specific primary page for that exact country + Starknet USDC + direction combination.
> **Note:** `IN`, `GH`, and `ZA` are product-blocked regardless of provider availability.

| Provider | On/Off | Starknet USDC? | UK | PK | AE | SA | QA | KW | BH | OM | PH | Source URL | Checked date |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Due** | On & Off | Yes | Yes | `UNVERIFIED` *(PK listed in remittance page; live Starknet USDC on/off parity unverified)* | Yes | `UNVERIFIED` *(SA listed in remittance page; live Starknet USDC parity unverified)* | `UNVERIFIED` *(QA listed in remittance page; live Starknet USDC parity unverified)* | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | Yes | [Starknet Blog – Due Integration](https://www.starknet.io/blog/global-payments-settled-fast-on-starknet-powered-by-due/), [Due Remittance Coverage](https://www.opendue.com/remittance) | `2026-11-28` |
| **Ramp Network** | On-only *(Sell/Off-ramp explicitly unsupported for Starknet USDC)* | Yes (Buy `✅`); **No** (Sell `❌`) | On-only | No | On-only | **No** *(not in supported countries list)* | **No** *(not in supported countries list)* | On-only *(listed as supported by Ramp; note local KW legal restrictions)* | **No** *(not in supported countries list)* | **No** *(not in supported countries list)* | On-only | [Ramp Network Supported Cryptoassets](https://support.rampnetwork.com/en/articles/892049-supported-cryptoassets-and-networks), [Ramp Network Supported Countries](https://support.rampnetwork.com/en/articles/892048-where-can-i-use-ramp-network) | `2026-11-28` |
| **Banxa** | On-only *(Sell/Off-ramp explicitly unsupported for `USDC` on `STARK`)* | Yes (Buy `✅`); **No** (Sell `❌`) | **No** *(UK explicitly in Restricted Geos for `USDC` on `STARK`)* | `UNVERIFIED` / No | On-only *(unrestricted in `USDC-STARK` table; local rail `UNVERIFIED`)* | On-only *(unrestricted in `USDC-STARK` table; local rail `UNVERIFIED`)* | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | On-only *(unrestricted in `USDC-STARK` table; local rail `UNVERIFIED`)* | [Banxa Supported Cryptocurrencies & Blockchains](https://docs.banxa.com/reference/supported-cryptocurrencies-and-blockchains), [Banxa Supported Fiat Currencies](https://support.banxa.com/en/support/solutions/articles/44002280809-which-fiat-currencies-does-banxa-support-) | `2026-11-28` |
| **Alchemy Pay** | On (`Off` `UNVERIFIED`) | `UNVERIFIED` *(no specific primary `alchemypay.org` page verified for `USDC - STARKNET`)* | `UNVERIFIED` *(GBP/cards supported generally; Starknet USDC route unverified)* | `UNVERIFIED` *(Easypaisa & JazzCash listed for general crypto; Starknet USDC route unverified)* | `UNVERIFIED` *(AED/cards supported generally; Starknet USDC route unverified)* | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` *(QRPH, Maya, Coins.ph, GrabPay listed for general crypto; Starknet USDC route unverified)* | [Alchemy Pay Supported Payment Methods](https://support.alchemypay.org/hc/en-us/articles/23455052460443-What-payment-methods-and-currencies-are-supported-on-Alchemy-Pay), [Alchemy Pay Philippines Press Release](https://alchemypay.org/news-and-press/alchemy-pay-adds-local-payment-channels-for-crypto-purchases-in-philippines) | `2026-11-28` |
| **Transak** | `UNVERIFIED` | `UNVERIFIED` *(no specific Transak doc page verified for Starknet USDC)* | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | [Transak Off-Ramp](https://transak.com/off-ramp) *(Starknet USDC not confirmed)* | `2026-11-28` |
| **MoonPay** | On (`Off` `UNVERIFIED`) | `UNVERIFIED` *(listed on Starknet Bridges & Onramps, but MoonPay docs do not confirm a Starknet USDC widget route)* | `UNVERIFIED` *(UK supported generally)* | **No** *(explicitly unsupported)* | `UNVERIFIED` *(AE supported generally)* | `UNVERIFIED` *(SA supported generally)* | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` *(BH supported generally)* | **No** *(explicitly unsupported)* | `UNVERIFIED` *(PH supported generally)* | [MoonPay Unsupported Countries](https://support.moonpay.com/en/articles/380968-moonpay-s-unsupported-countries), [Starknet Bridges & Onramps](https://www.starknet.io/bridges-and-onramps/) | `2026-11-28` |
| **Onramp.money** | `UNVERIFIED` | `UNVERIFIED` *(listed on Starknet Bridges & Onramps and has a Starknet coin page, but native USDC on Starknet and per-country routes are unverified)* | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | [Starknet Bridges & Onramps](https://www.starknet.io/bridges-and-onramps/), [Onramp.money Starknet](https://onramp.money/coins/starknet) | `2026-12-22` |

### 3.2 Hosted-Page Integration Check (Plain Redirect vs. Server Secret, checked `2026-12-22`)

Before wiring any provider into the non-custodial client-side ramp rail (`app/src/lib/ramps`), we re-checked each provider's current official developer documentation for: (a) a plain `https://` redirect URL using only a public client identifier (no server-side secret or URL signature), (b) confirmed **native Circle USDC on Starknet** (`0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb`), (c) verified buy/sell directions, and (d) mainnet vs. testnet availability.

| Provider | Plain hosted URL (public key only)? | Native Starknet USDC? | Directions | Networks | App rail status | Primary source URLs (checked `2026-12-22`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Ramp Network** | **Yes** (`https://app.rampnetwork.com/` with public `hostApiKey`, `hostAppName`, `hostLogoUrl`, unified params `enabledFlows`, `defaultFlow`, `enabledCryptoAssets`, `outAsset`, `userAddress`, optional `inAsset`/`inAssetValue` in minor units) | **Yes** — `STARKNET_USDC` resolves to `0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb` (6 decimals) in the public host API | **Buy only** (`offramp/assets` returns 0 Starknet assets; support article marks Sell `❌`) | **Mainnet only** (`api.dev.ramp-network.org` lists only Starknet ETH, not USDC; testing docs do not list Starknet Sepolia) | **Adapter implemented (`ramp-network`, off by default):** refuses `devnet`/`sepolia`, unavailable without public `NEXT_PUBLIC_RAMP_NETWORK_APP_ID` + `https://` `NEXT_PUBLIC_APP_URL`, buy-only, corridor map `GB`/`AE`/`PH` (`KW` omitted pending counsel) | [Hosted Mode](https://docs.rampnetwork.com/web/quick-start-hosted), [Configuration](https://docs.rampnetwork.com/configuration), [Search Params Migration](https://docs.rampnetwork.com/search-params-migration), [Testing Environment](https://docs.rampnetwork.com/testing-environment), [Host Assets API](https://api.rampnetwork.com/api/host-api/v3/assets), [Offramp Assets API](https://api.rampnetwork.com/api/host-api/v3/offramp/assets), [Supported Assets](https://support.rampnetwork.com/en/articles/892049-supported-cryptoassets-and-networks), [Supported Countries](https://support.rampnetwork.com/en/articles/892048-where-can-i-use-ramp-network) |
| **Due** | **No** — server-side REST API (`Authorization: Bearer dk_...` + `Due-Account-Id`); hosted links are created per session via API | Yes (per Starknet blog; contract address not echoed in public auth doc) | On & Off (`UK`, `AE`, `PH`; `PK`/`SA`/`QA` parity `UNVERIFIED`) | Sandbox + Mainnet (API keys required) | **Not wired** — requires a server-only secret and reviewed backend session route | [Due API Authentication](https://due.readme.io/docs/authentication), [Starknet Blog – Due](https://www.starknet.io/blog/global-payments-settled-fast-on-starknet-powered-by-due/) |
| **Banxa** | **No** — Hosted Checkout requires server-side order creation (`POST /{partnerRef}/v2/buy` with `x-api-key` header) returning a `checkoutUrl` | `UNVERIFIED` (table lists `USDC` on `STARK` without stating native vs. `USDC.e`) | Buy only (`✅` / `❌`); `UK`, EEA and `CA` explicitly restricted | Sandbox + Mainnet (API keys required) | **Not wired** — requires server-only API credentials; also excludes `UK` and Sell | [Banxa Create Buy Order](https://docs.banxa.com/products/hosted-checkout/docs/api-integration/create-buy-order), [Banxa Supported Cryptocurrencies](https://docs.banxa.com/reference/supported-cryptocurrencies-and-blockchains) |
| **MoonPay** | **No** — passing `walletAddress` requires a server-generated HMAC `signature` using MoonPay's Secret Key (unsigned URLs fail to load) | `UNVERIFIED` | `UNVERIFIED` for Starknet USDC | `UNVERIFIED` | **Not wired** — requires server-side URL signing secret and Starknet native USDC confirmation | [MoonPay URL Signing](https://dev.moonpay.com/docs/on-ramp-enhance-security-using-signed-urls), [MoonPay Unsupported Countries](https://support.moonpay.com/en/articles/380968-moonpay-s-unsupported-countries) |
| **Transak** | **No** — client-side query parameters are deprecated; backend must mint a Partner Access Token using the API secret and call `POST /api/v2/auth/session` for a single-use 5-minute `widgetUrl` | `UNVERIFIED` | `UNVERIFIED` for Starknet USDC | `UNVERIFIED` | **Not wired** — requires server-side session token route and Starknet native USDC confirmation | [Transak Website Redirection](https://docs.transak.com/integration/web/website-redirection) |
| **Alchemy Pay** | **No** — hosted checkout URLs require a server-computed HMAC-SHA256 `sign` using `appSecret` and a 5-minute millisecond `timestamp` | `UNVERIFIED` | `UNVERIFIED` for Starknet USDC | `UNVERIFIED` | **Not wired** — requires server-side signing secret and Starknet native USDC confirmation | [Alchemy Pay Ramp Signature](https://alchemypay.readme.io/docs/ramp-signature-description) |
| **Onramper** | **No** — passing `wallets` requires a server-computed `signature` using Onramper's secret key | `UNVERIFIED` | `UNVERIFIED` for Starknet USDC | `UNVERIFIED` | **Not wired** — requires server-side signing secret and Starknet native USDC confirmation | [Onramper Widget URL Signing](https://docs.onramper.com/docs/signing-widget-url) |
| **Onramp.money** | Public `appId` widget documented, but Starknet native USDC parameters, directions and corridor routes are `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | **Not wired** — Starknet native USDC support unconfirmed | [Onramp.money Widget Integration](https://docs.onramp.money/onramp/widget-integration) |

---

## 4. Recommended MVP Ramp Path per Corridor & App Integration Notes

### 4.1 Recommended Paths per Corridor

1. **United Kingdom (`UK`)**
   - **Primary (Direct On & Off):** **Due** (GBP / Faster Payments ↔ Starknet USDC) for both funding contributions and cashing out payouts.
   - **Secondary (On-ramp only):** **Ramp Network** directly to the user's Starknet address (note: Ramp Network does **not** support Starknet USDC off-ramp).
   - **Fallback (Bridge):** UK-regulated exchange → withdraw USDC on Base/Arbitrum → bridge to Starknet native USDC via **Circle CCTP V2** or **Layerswap**.
   - **Notes:** Do **not** recommend **Banxa** for UK Starknet USDC (UK is explicitly restricted for `USDC` on `STARK` in Banxa's docs). Do **not** recommend **Binance** for UK retail users due to FCA restrictions.

2. **UAE (`AE`) & Bahrain (`BH`)**
   - **Primary (Direct On & Off):** **Binance** (licensed under Dubai VARA, ADGM FSRA, and Bahrain CBB) for direct Starknet USDC deposits/withdrawals, or **Due** (UAE coverage).
   - **Secondary (On-ramp only):** **Ramp Network** (UAE only; Bahrain not supported) or **Banxa** (UAE; `USDC-STARK` on-only, local rail to be verified in sandbox).
   - **Fallback (Regional CEX + Bridge):** Licensed regional exchanges (**Rain**, **CoinMENA**) → withdraw USDC on an EVM L2 → bridge to Starknet via **Layerswap** or **CCTP V2**.
   - **Regulatory caveat:** Confirm with UAE counsel how CBUAE Payment Token Services Regulation restrictions on Foreign Payment Tokens apply before promoting UAE mainland fiat↔USDC flows (see `docs/LEGAL_QUESTIONS.md`).

3. **Saudi Arabia (`SA`), Qatar (`QA`), Kuwait (`KW`), Oman (`OM`)**
   - **Direct Starknet off-ramp gap:** Retail widget off-ramps to local bank accounts in `SA`, `QA`, `KW`, and `OM` are unavailable or `UNVERIFIED` (Ramp Network does not list `SA`, `QA`, or `OM`; MoonPay explicitly does not support `OM`).
   - **Recommended MVP stance:** Do **not** market or embed localized fiat ramp claims for `QA` or `KW` (even though `KW` appears on Ramp Network's global list, local virtual asset prohibitions must be cleared by counsel — see `docs/LEGAL_QUESTIONS.md`). For `SA` and `OM`, treat the app as **bring-your-own-USDC on Starknet** during MVP (users fund from their existing self-custodial wallet or bridge via **CCTP V2 / Layerswap / Rhino.fi**) until counsel clears local ramp integration.

4. **Philippines (`PH`)**
   - **Primary (On & Off):** **Due** (PHP rails ↔ Starknet USDC, subject to live sandbox verification).
   - **Secondary (On-ramp only):** **Ramp Network** (confirmed On-only for Starknet USDC in PH) or **Banxa** (`USDC-STARK` on-only, local rail to be verified). **Alchemy Pay** supports PH local rails (QRPH, Maya, Coins.ph, GrabPay), but direct Starknet USDC routing remains `UNVERIFIED` and must be checked in sandbox before enabling.
   - **Fallback (Off-ramp via 2-hop):** **Layerswap / CCTP V2** (Starknet USDC → Polygon/Arbitrum USDC) → BSP-regulated local exchange (**Coins.ph** or **PDAX**) → local PHP rails.
   - **Note:** Avoid recommending unregistered offshore exchanges for PH retail users given Philippine SEC enforcement under 2025 CASP rules.

5. **Pakistan (`PK`)**
   - **Current status:** Direct Starknet USDC fiat ramps in Pakistan are largely unavailable (`Ramp Network` and `MoonPay` do not support `PK`) or `UNVERIFIED` (`Due` PK Starknet parity, `Alchemy Pay` Starknet USDC route, and `Binance` PVARA NOC primary regulator confirmation).
   - **Recommended MVP stance:** Treat Pakistan as **bring-your-own-USDC** and keep any Pakistan ramp links behind a feature flag until legal counsel clears PVARA requirements and a human tester verifies live production rails.

### 4.2 App Integration Notes (Non-Custodial Architecture)

1. **Zero Custody / External Handoff:** The app never touches fiat, holds user funds, or acts as a ramp intermediary. Ramp actions open an external hosted widget or deep-link (e.g., Due, Ramp Network) pre-populated with:
   - `walletAddress`: the user's Starkzap/Starknet account address
   - `asset`: **Native USDC** (`0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb`)
   - `network`: `STARKNET`
2. **Gasless UX (No ETH/STRK Needed):** Because members sign in via email/passkey (Starkzap SDK) and transactions are sponsored via AVNU or Cartridge paymaster, users only need **USDC** on Starknet—not ETH or STRK—to contribute or receive payouts. Ramp flows should therefore default strictly to **USDC**, never prompting users to buy ETH/STRK for gas.
3. **Token Guardrail (`USDC` vs `USDC.e`):** Display a clear UI check if a user's wallet holds `USDC.e` instead of native USDC, offering a one-click external swap link (e.g., AVNU aggregator) rather than failing silently.
4. **Configurable Country Routing:** Store the ramp provider matrix in a server/edge config keyed by ISO-3166-1 alpha-2 country code (alongside the configurable geo-blocklist `IN`, `GH`, `ZA`) so providers can be toggled per country without a contract or app redeploy.
5. **MVP Testnet Mode:** On `starknet-devnet` and Starknet Sepolia, replace all fiat ramp buttons with a **"Get Test USDC (Faucet)"** button that mints mock USDC to the connected test wallet.

---

## 5. App integration (`app/src/lib/ramps`, 2026-12-02)

Updated 2026-12-22.

The app has a provider-agnostic ramp rail. It is off by default.

- **Flags (build time, public — never secrets):**
  - `NEXT_PUBLIC_RAMP_PROVIDER`:
    - Empty (default): no ramp buttons.
    - `mock`: the testnet demo (`devnet` and `sepolia` only; refuses `mainnet`). **Add money** mints test USDC to the member's own wallet; **Cash out** explains that it needs a licensed partner.
    - `ramp-network`: the documented Ramp Network hosted-page adapter (`app/src/lib/ramps/rampNetwork.ts`). **Mainnet buy-only**: strictly refuses `devnet` and `sepolia` (never sends a testnet user to a real-money page) and only offers **Add money** (never **Cash out**).
    - Any unknown value counts as off.
  - `NEXT_PUBLIC_RAMP_NETWORK_APP_ID`: Ramp Network's publishable client-side `hostApiKey` (required together with an `https://` `NEXT_PUBLIC_APP_URL` for `hostLogoUrl` when `NEXT_PUBLIC_RAMP_PROVIDER=ramp-network`). When missing or invalid, the adapter reports `isConfigured = false` and shows honest unavailable text instead of a broken button.
- **Buttons & honest availability:** with a provider set, the wallet strip shows only the directions available on the active network and (for country-scoped partners) selected country, with the partner's name and a note that this app never holds the money. Buy-only partners also explain that cash-out is not available through that partner yet.
- **Country / corridor awareness (`app/src/lib/ramps/corridors.ts`):**
  - Each provider declares `supportedNetworks` and a data-driven `countryCoverage` map (`"all"` for `mock`, or an explicit uppercase ISO 3166-1 alpha-2 allow-list per direction, such as `{ GB: ["buy"], AE: ["buy"], PH: ["buy"] }` for Ramp Network).
  - For country-scoped providers, the wallet strip lets the user check their country locally in React state so unsupported countries (such as `PK`, `SA`, `QA`, `BH`, `OM`, or unlisted countries) display honest *"not available in this country yet"* text rather than a broken button.
  - **Privacy and security boundary:** the user's country is **never** sent in any partner redirect URL or API call, and client-supplied country is **never** trusted for security or compliance. Geo-blocking (`IN`, `GH`, `ZA` by default) remains enforced by the server/edge country gate (`app/src/lib/countryBlock.ts`) and each partner's own KYC/geo controls.
- **Handoff only & CSP:**
  - A partner adapter returns a link to the partner's own hosted page, built with `hostedRampUrl`: `https://` only, exact allow-listed host, default port, no credentials in the URL.
  - The link carries only public values: the member's own `0x`-prefixed Starknet address, the asset (`STARKNET_USDC`), branding params and an optional suggested dollar amount.
  - The page opens in a new tab with `noopener,noreferrer`. Because it never embeds an iframe, script or XHR, `app/src/lib/securityHeaders.ts` needs no ramp origins added to the Content Security Policy.
  - The app never sees card or bank details, never holds funds and never signs for the member.
- **Adding another licensed partner:**
  1. Confirm the partner's hosted redirect parameters and native Starknet USDC contract (`0x033068...35fb`) in primary docs, and log the source URL and date in Section 3.2 above.
  2. Add a small adapter module under `app/src/lib/ramps/` declaring `directions`, `supportedNetworks`, `countryCoverage`, `isConfigured`, and an exact host allow-list, then register it in `PROVIDER_FACTORIES` in `app/src/lib/ramps/index.ts`.
  3. Add unit tests in `app/src/lib/__tests__/ramps.test.ts`, list any new public build var in `app/.env.example` and `docs/DEPLOY.md` (verified by `deployEnv.test.ts`), and keep `app/e2e/ramps.spec.ts` passing.
  4. A partner that requires server-side signed URLs or API sessions (Due, Banxa, MoonPay, Transak, Alchemy Pay, Onramper) needs a server-only secret, never `NEXT_PUBLIC_`. That is a separate, reviewed server-route change.
- **Per country:** the partner's own identity checks and country list apply. The app's country block (`IN`, `GH`, `ZA` by default) applies before any button is shown. No live partner account or production key is configured in this repository: each needs the owner's contract with that partner and counsel's view (`docs/LEGAL_QUESTIONS.md`).

## Verification log (2026-11-28)

| Claim | Previous Status | New Status | Source URL |
| :--- | :--- | :--- | :--- |
| Circle Mainnet Native USDC address (`0x033068...35fb`) | Claimed | Confirmed (exact match) | https://developers.circle.com/stablecoins/usdc-contract-addresses |
| Circle Sepolia Native USDC address (`0x0512fe...8343`) | Claimed | Confirmed (exact match) | https://developers.circle.com/stablecoins/usdc-contract-addresses |
| Bridged `USDC.e` Mainnet address (`0x053c91...68a8`) | Claimed (cited Circle docs) | Corrected (address confirmed; source fixed to `starknet-addresses` since Circle page omits `USDC.e`) | https://github.com/starknet-io/starknet-addresses/blob/master/bridged_tokens/mainnet.json |
| CCTP V2 Mainnet `TokenMessengerMinterV2` & `MessageTransmitterV2` (Domain `25`) | Claimed | Confirmed (exact match; canonical URL updated) | https://developers.circle.com/cctp/references/starknet-contracts |
| CCTP V2 Sepolia `TokenMessengerMinterV2` & `MessageTransmitterV2` (Domain `25`) | Claimed | Confirmed (exact match; canonical URL updated) | https://developers.circle.com/cctp/references/starknet-contracts |
| StarkGate, Layerswap, and Rhino.fi Starknet support | Claimed (homepage links) | Confirmed (updated to specific docs/bridge pages; live native USDC parity notes preserved) | https://www.starknet.io/bridges-and-onramps/ ; https://layerswap.io/transfer/starknet ; https://docs.rhino.fi/get-started/supported-chains |
| Orbiter Finance Starknet USDC support | Claimed (Yes, homepage link) | Changed to `UNVERIFIED` (no primary doc page confirmed) | N/A |
| Binance direct Starknet USDC deposits & withdrawals | Claimed (Yes, generic announcement hub) | Confirmed (completed April 30, 2026) | https://www.binance.com/en/support/announcement/detail/d14b5531a8fc4029a19e8c6e00c34e0b |
| Binance UK licensing (unlicensed by FCA) | Claimed (generic link) | Confirmed | https://www.fca.org.uk/news/news-stories/consumer-warning-binance-markets-limited-and-binance-group |
| Binance UAE licensing (Dubai VARA `Binance FZE` & Abu Dhabi ADGM FSRA) | Claimed (VARA homepage) | Confirmed (specific register & ADGM pages) | https://www.vara.ae/en/licenses-and-register/public-register/binance-fze/ ; https://www.adgm.com/media/announcements/binance-becomes-first-crypto-exchange-to-secure-a-global-license-under-adgm-framework-setting-a-new-standard-in-digital-asset-regulation |
| Binance Bahrain licensing (CBB Category 4 CASP) | Claimed (generic link) | Confirmed | https://www.binance.com/en/blog/ecosystem/421499824684903903 |
| Binance Pakistan PVARA NOC & FMU AML registration | Claimed | Changed to `UNVERIFIED` (only secondary/community posts found; no primary PVARA or official Binance press release opened) | N/A |
| Binance Philippines BlockShoals Technologies Inc. / SEC StratBox partnership | Claimed (generic link) | Confirmed (May 25, 2026 official Binance blog) | https://www.binance.com/en/blog/ecosystem/8356662887922619394 |
| Binance Saudi Arabia licensing (unlicensed by SAMA/CMA) | Claimed (generic link) | Confirmed | http://sama.gov.sa/en-US/MediaCenter/News/pages/news21082019.aspx |
| MEXC direct Starknet USDC support | Claimed (Yes, homepage link) | Confirmed (specific MEXC announcement) | https://www.mexc.com/announcements/article/mexc-to-support-usdc-on-starknet-network-17827791532133 |
| Bitget & Gate.io direct Starknet USDC support | `UNVERIFIED` (homepage links) | Confirmed `UNVERIFIED` (removed homepage links as sources) | N/A |
| Regional CEXs (Rain, CoinMENA, Coins.ph, PDAX) & OKX VARA aside | Claimed (generic links) | Corrected (specific About pages added for Rain, CoinMENA, Coins.ph; unverified OKX VARA aside removed) | https://www.rain.com/about-us ; https://www.coinmena.com/en/about-us ; https://www.coins.ph/en-ph/about |
| Due Starknet USDC on/off-ramp (UK, AE, PH) | Claimed (homepage links) | Confirmed (specific Starknet blog & Due remittance page) | https://www.starknet.io/blog/global-payments-settled-fast-on-starknet-powered-by-due/ ; https://www.opendue.com/remittance |
| Ramp Network Starknet USDC Sell/Off-ramp | `UNVERIFIED` | Corrected to `No` (explicitly `❌` for Sell) | https://support.rampnetwork.com/en/articles/892049-supported-cryptoassets-and-networks |
| Ramp Network country coverage (`SA`, `QA`, `KW`, `BH`, `OM`) | `SA` = `Yes (On-only / cards)`; `QA/KW/BH/OM` = `UNVERIFIED` | Corrected (`SA`, `QA`, `BH`, `OM` = `No`; `KW` = `On-only`) | https://support.rampnetwork.com/en/articles/892048-where-can-i-use-ramp-network |
| Banxa Starknet USDC UK support | `On-only` (and recommended in Sec. 4.1) | Corrected to `No` (`UK` explicitly in Restricted Geos for `USDC` on `STARK`; removed from UK recommendations) | https://docs.banxa.com/reference/supported-cryptocurrencies-and-blockchains |
| Banxa Starknet USDC Sell/Off-ramp | `No` (homepage docs link) | Confirmed `No` (explicitly `❌` for Sell) | https://docs.banxa.com/reference/supported-cryptocurrencies-and-blockchains |
| Alchemy Pay Starknet USDC (`USDC - STARKNET`) | Claimed (`Yes`, homepage link) | Changed to `UNVERIFIED` (no primary `alchemypay.org` page confirmed Starknet USDC) | https://support.alchemypay.org/hc/en-us/articles/23455052460443-What-payment-methods-and-currencies-are-supported-on-Alchemy-Pay |
| Alchemy Pay Philippines `GCash` and `BPI` payment channels | Claimed | Removed (not confirmed on Alchemy Pay PH press release or payment methods page; retained verified QRPH, Maya, Coins.ph, GrabPay) | https://alchemypay.org/news-and-press/alchemy-pay-adds-local-payment-channels-for-crypto-purchases-in-philippines |
| Transak Starknet USDC & country coverage (`UK`, `AE`, `SA`, `PH`, `KW` KWD claim) | Claimed `Yes (On)` & `KWD on-ramp reported` | Changed to `UNVERIFIED` (and removed unverified KWD claim) | https://transak.com/off-ramp |
| MoonPay Oman (`OM`) support | `UNVERIFIED` | Corrected to `No` (explicitly listed as unsupported alongside `PK`) | https://support.moonpay.com/en/articles/380968-moonpay-s-unsupported-countries |
| MoonPay Starknet USDC widget route | Claimed (`Starknet supported`, `Yes (On)` per country) | Changed to `UNVERIFIED` for Starknet USDC route (confirmed `PK` = `No`, `OM` = `No`) | https://support.moonpay.com/en/articles/380968-moonpay-s-unsupported-countries ; https://www.starknet.io/bridges-and-onramps/ |
| Onramp.money Starknet USDC & country coverage (`UK`, `AE`, `PH`) | Claimed `Yes (On)` (homepage link) | Changed to `UNVERIFIED` (no primary page confirms Starknet USDC routes per country) | https://onramp.money/coins/starknet ; https://www.starknet.io/bridges-and-onramps/ |

## Verification log (2026-12-22)

| Claim | Status (`2026-12-22`) | Source URL |
| :--- | :--- | :--- |
| Ramp Network Hosted Mode plain URL redirect (`https://app.rampnetwork.com/`, public `hostApiKey`, `hostAppName`, `hostLogoUrl`, `userAddress`, unified `enabledFlows`/`defaultFlow`/`enabledCryptoAssets`/`outAsset`/`inAsset`/`inAssetValue`) | Confirmed | https://docs.rampnetwork.com/web/quick-start-hosted ; https://docs.rampnetwork.com/configuration ; https://docs.rampnetwork.com/search-params-migration |
| Ramp Network `STARKNET_USDC` maps to Circle Native USDC on Starknet Mainnet (`0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb`, 6 decimals) | Confirmed (exact match) | https://api.rampnetwork.com/api/host-api/v3/assets |
| Ramp Network Starknet USDC off-ramp (Sell) unsupported | Confirmed (`0` Starknet assets in offramp API; Sell `❌` in support table) | https://api.rampnetwork.com/api/host-api/v3/offramp/assets ; https://support.rampnetwork.com/en/articles/892049-supported-cryptoassets-and-networks |
| Ramp Network testing environment (`app.dev.ramp-network.org`) lacks `STARKNET_USDC` (only Starknet ETH listed) | Confirmed (adapter restricted to `mainnet` only) | https://docs.rampnetwork.com/testing-environment ; https://api.dev.ramp-network.org/api/host-api/v3/assets |
| Ramp Network country coverage (`GB`, `AE`, `PH`, `KW` listed; `PK`, `SA`, `QA`, `BH`, `OM` absent) | Confirmed (`KW` omitted in app adapter pending counsel per §4.1) | https://support.rampnetwork.com/en/articles/892048-where-can-i-use-ramp-network |
| Due requires server-side Bearer API key (`dk_...`) + `Due-Account-Id` (not a plain client redirect) | Confirmed | https://due.readme.io/docs/authentication |
| Banxa Hosted Checkout requires server-side order creation (`POST /{partnerRef}/v2/buy`, `x-api-key`); `USDC` on `STARK` is Buy-only and restricts `UK` | Confirmed | https://docs.banxa.com/products/hosted-checkout/docs/api-integration/create-buy-order ; https://docs.banxa.com/reference/supported-cryptocurrencies-and-blockchains |
| MoonPay requires server-generated HMAC `signature` whenever `walletAddress` is passed | Confirmed | https://dev.moonpay.com/docs/on-ramp-enhance-security-using-signed-urls |
| Transak deprecated client query params; requires backend session API (`POST /api/v2/auth/session`) for 5-minute `widgetUrl` | Confirmed | https://docs.transak.com/integration/web/website-redirection |
| Alchemy Pay requires server-computed HMAC-SHA256 `sign` with `appSecret` | Confirmed | https://alchemypay.readme.io/docs/ramp-signature-description |
| Onramper requires server-computed `signature` when passing `wallets` | Confirmed | https://docs.onramper.com/docs/signing-widget-url |
| Onramp.money widget docs do not confirm Starknet native USDC routes | Confirmed `UNVERIFIED` | https://docs.onramp.money/onramp/widget-integration |
