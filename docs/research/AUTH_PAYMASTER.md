# Auth, Signer Model & Paymaster Research (Starkzap, Privy, Cartridge, AVNU, SNIP-29)

> **Scope:** Primary-source verification of Starkzap SDK signer modes, key-custody boundaries ("operator can never sign for users"), AVNU Paymaster, Cartridge Paymaster, and SNIP-29.
> **Access date for all sources:** `2026-11-29`.
> **Policy:** Primary sources only (official documentation, official GitHub repositories). Any item not confirmed from a primary source is explicitly marked `UNVERIFIED`. No numbers, quotas, or policies are invented.

---

## 1. Starkzap SDK Signer Modes & Key-Custody Analysis (Q1)

**Primary sources:**
- [Starkzap Overview](https://docs.starknet.io/build/starkzap/overview) (`2026-11-29`)
- [Starkzap Wallets & Signers](https://docs.starknet.io/build/starkzap/connecting-wallets.md) (`2026-11-29`)
- [Starkzap Privy Integration](https://docs.starknet.io/build/starkzap/integrations/privy.md) (`2026-11-29`)
- [Starkzap Cartridge Controller Integration](https://docs.starknet.io/build/starkzap/integrations/cartridge-controller.md) (`2026-11-29`)
- [Privy Chain Support](https://docs.privy.io/wallets/overview/chains.md) (`2026-11-29`)
- [Privy Types of Owners & Signers](https://docs.privy.io/controls/authorization-keys/owners/types.md) (`2026-11-29`)
- [Privy User Owners](https://docs.privy.io/controls/authorization-keys/keys/create/user/overview.md) (`2026-11-29`)
- [Privy Security Architecture](https://docs.privy.io/security/wallet-infrastructure/architecture.md) (`2026-11-29`)
- [Privy Pricing](https://www.privy.io/pricing) (`2026-11-29`)
- [Cartridge Controller Signer Management](https://docs.cartridge.gg/controller/signer-management) (`2026-11-29`)
- [Cartridge Controller Architecture](https://docs.cartridge.gg/controller/architecture) (`2026-11-29`)

### 1.1 Supported Signer Modes in Starkzap

Starkzap (`starkzap` npm package; `starkzap-native` for React Native) abstracts wallet authentication behind four connection strategies ([connecting-wallets.md](https://docs.starknet.io/build/starkzap/connecting-wallets.md), `2026-11-29`):

| Mode | Auth UX | Who Holds the Signing Key? | Can App Operator Backend / API Creds Sign for Users? | Key Export / Provider Recovery | App ID / API Key, Free Tier, Sepolia |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Cartridge Controller — Passkey (WebAuthn)** | Face ID / Touch ID / Windows Hello / hardware key / password manager (`secp256r1` passkey) | **User's device secure enclave / TPM** or user's platform password manager (Apple iCloud Keychain, Google Account, Bitwarden, 1Password). Raw private key never leaves user hardware/authenticator ([signer-management](https://docs.cartridge.gg/controller/signer-management), `2026-11-29`). | **No.** The app operator has no signing API key, no backend signing endpoint, and no access to user keys. Optional session keys are client-generated and strictly scoped on-chain by a Merkle root of user-approved policies (`allowed_policies_root`) and `expires_at` ([architecture](https://docs.cartridge.gg/controller/architecture), `2026-11-29`). | Recovery is handled by platform passkey sync (iCloud/Google/Windows) or user-added multi-signers on the Controller smart account (`multiple_owners`). Cartridge cannot recover a lost single-device passkey ([signer-management](https://docs.cartridge.gg/controller/signer-management), `2026-11-29`). | **No API key** required for web `@cartridge/controller` or Cartridge-native sponsorship path ([paymasters.md](https://docs.starknet.io/build/starkzap/paymasters.md), `2026-11-29`). **Sepolia supported** (`network: "sepolia"`, RPC `https://api.cartridge.gg/x/starknet/sepolia`). Production paymaster quota/limits for high-volume mainnet apps: `UNVERIFIED`. |
| **2. Cartridge Controller — Social Login (OAuth)** | Google, Discord, Twitter/X (via Cartridge popup) | Embedded signer managed by Cartridge's OAuth/embedded-wallet infrastructure (not the app operator). | **No (for app operator).** The app operator has no credentials to sign on behalf of the user. However, the third-party OAuth/embedded-wallet provider sits inside the account recovery/signing trust boundary. | Account access is tied to the user's OAuth provider; multi-signer lets users link a passkey or external wallet ([signer-management](https://docs.cartridge.gg/controller/signer-management), `2026-11-29`). | Same as Cartridge Passkey above. |
| **3. Privy — Server-Managed Wallet** (omitting `owner`) | Email, SMS, Google, Apple, social | **Privy TEE infrastructure** (AWS Nitro Enclaves + Shamir secret sharing; keys reconstructed ephemerally in-enclave) ([architecture.md](https://docs.privy.io/security/wallet-infrastructure/architecture.md), `2026-11-29`). | **YES.** Created without an `owner` field (`privy.wallets().create({ chain_type: "starknet" })`). The operator's backend (`PRIVY_APP_ID` + `PRIVY_APP_SECRET`) can call `rawSign` at any time **without a user JWT** ([privy.md](https://docs.starknet.io/build/starkzap/integrations/privy.md), `2026-11-29`). **Explicitly custodial / incompatible with RFP red line #1.** | Key export is supported by Privy for Tier 1 chains ([chains.md](https://docs.privy.io/wallets/overview/chains.md), `2026-11-29`). Provider/operator controls recovery. | Requires `PRIVY_APP_ID` + `PRIVY_APP_SECRET` ([privy.md](https://docs.starknet.io/build/starkzap/integrations/privy.md), `2026-11-29`). **Free tier:** Developer plan is free up to **499 MAU** (up to 50K signatures and $1M tx volume/month) ([privy.io/pricing](https://www.privy.io/pricing), `2026-11-29`). **Sepolia supported** (`new StarkZap({ network: "sepolia" })`). |
| **4. Privy — User-Owned Wallet** (`owner: { user_id }`) | Email, SMS, Google, Apple, social | **Privy TEE infrastructure** (AWS Nitro Enclaves + Shamir secret sharing), gated by time-bound user authorization keys ([user/overview.md](https://docs.privy.io/controls/authorization-keys/keys/create/user/overview.md), [architecture.md](https://docs.privy.io/security/wallet-infrastructure/architecture.md), `2026-11-29`). | **Partial risk during active sessions.** The operator cannot sign offline without a valid user access token (JWT). **However**, Privy classifies Starknet as **Tier 1** (`rawSign` on arbitrary hashes without transaction decoding or transaction-level policy controls) ([chains.md](https://docs.privy.io/wallets/overview/chains.md), `2026-11-29`). In Starkzap's Privy flow, the user's time-bound key is encrypted to the operator's server keypair ([user/overview.md](https://docs.privy.io/controls/authorization-keys/keys/create/user/overview.md)) and signing runs through the operator's backend `/api/wallet/sign` endpoint calling `rawSign(walletId, { params: { hash } })` ([privy.md](https://docs.starknet.io/build/starkzap/integrations/privy.md), `2026-11-29`). A compromised operator backend could request signatures on arbitrary hashes during an active user session, and Privy controls email/social auth recovery. | User key export is supported on Tier 1 chains ([chains.md](https://docs.privy.io/wallets/overview/chains.md), `2026-11-29`). Recovery relies on Privy's authentication & enclave infrastructure. | Same as Privy Server-Managed above (`PRIVY_APP_ID` + `PRIVY_APP_SECRET`; Free tier 0–499 MAU; Sepolia supported). |
| **5. Local Private Key (`StarkSigner`)** | Developer / CLI / automated backend | Local process memory / env var. | **Dev / server only.** Starkzap explicitly warns never to expose private keys in client-side code ([connecting-wallets.md](https://docs.starknet.io/build/starkzap/connecting-wallets.md), `2026-11-29`). | N/A (raw key). | No API key. Sepolia & devnet supported. |
| **6. Custom Signer (`SignerInterface`)** | External self-custodial wallet (e.g., Ready/Argent, Braavos), hardware wallet, or custom WebAuthn | **User's own wallet app / hardware device.** | **No.** Operator only submits unsigned calls to the user's wallet for approval. | Controlled entirely by the user's wallet. | No API key. Sepolia & devnet supported. |

### 1.2 Which Signer Mode Guarantees "The Operator Can Never Sign for Users"?

- **Recommended primary mode: Cartridge Controller (Passkey / WebAuthn)** — paired with optional **Custom Signer (External Wallet: Ready/Argent, Braavos)** for power users.
  - Why: Under Cartridge Passkey (`secp256r1` WebAuthn), the private key is generated and held exclusively in the user's hardware/platform authenticator. The app operator holds **zero** signing credentials, runs **zero** backend signing endpoints, and cannot produce signatures for any user account — even if the operator's servers are completely compromised.
  - Why **not** Privy as the primary non-custodial signer on Starknet today:
    1. Privy Server-Managed wallets allow unilateral backend signing (direct violation of RFP red line #1).
    2. Even with Privy User-Owned wallets (`owner: { user_id }`), Starknet is currently a **Tier 1** chain in Privy (no transaction decoding or transaction-level policy checks inside the enclave), and Starkzap's Privy integration routes raw hash signing (`rawSign`) through the operator's backend while holding the user's decrypted time-bound session key. Additionally, Privy's enclave/auth layer handles key reconstruction and email recovery, which creates an account-level custody question for legal counsel (see `docs/LEGAL_QUESTIONS.md`).
  - **Local devnet / keyless fallback:** When no external paymaster key is configured (or on `starknet-devnet`), fall back cleanly to `StarkSigner` with pre-funded devnet test accounts.

### 1.3 Gasless Transactions & Sponsorship Restriction in Starkzap

Starkzap supports two gas-abstraction paths ([paymasters.md](https://docs.starknet.io/build/starkzap/paymasters.md), `2026-11-29`):
1. **Cartridge Built-in Paymaster** (used with Cartridge Controller):
   - Configured by passing `policies` (`[{ target: "0x...", method: "..." }]`) to `sdk.onboard({ strategy: OnboardStrategy.Cartridge, cartridge: { policies } })` or `sdk.connectCartridge({ policies })`.
   - Only calls matching the user-approved `(target, method)` policies are automatically sponsored; calls outside those policies are not guaranteed to be sponsored and require explicit user approval/fees ([cartridge-controller.md](https://docs.starknet.io/build/starkzap/integrations/cartridge-controller.md), `2026-11-29`).
2. **AVNU Paymaster** (used with Privy, `StarkSigner`, or custom signers):
   - Configured via `new StarkZap({ network, paymaster: { nodeUrl, headers } })` and executed with `feeMode: { type: "paymaster" }`.
   - Sponsorship restriction to specific contracts and selectors is enforced by routing paymaster requests through the operator's **server-side paymaster proxy** (e.g. Next.js `app/api/paymaster/route.ts`), which inspects the incoming `calls` array (`contractAddress` and `entrypoint`) before forwarding with `x-paymaster-api-key` ([paymasters.md](https://docs.starknet.io/build/starkzap/paymasters.md), [gasfree.md](https://docs.avnu.fi/docs/paymaster/gasfree.md), `2026-11-29`).

---

## 2. Paymasters & SNIP-29 Verification (Q2)

**Primary sources:**
- [AVNU Paymaster Overview](https://docs.avnu.fi/docs/paymaster/index.md) (`2026-11-29`)
- [AVNU Gasfree Integration](https://docs.avnu.fi/docs/paymaster/gasfree.md) (`2026-11-29`)
- [AVNU / Starknet Foundation Propulsion Program](https://docs.avnu.fi/docs/paymaster/propulsion-program.md) (`2026-11-29`)
- [Starkzap Paymasters Guide](https://docs.starknet.io/build/starkzap/paymasters.md) (`2026-11-29`)
- [Cartridge Controller Overview](https://docs.cartridge.gg/controller/overview) (`2026-11-29`)
- [Cartridge Controller Architecture](https://docs.cartridge.gg/controller/architecture) (`2026-11-29`)
- [SNIP-29: Applicative Paymaster API Standard](https://github.com/starknet-io/SNIPs/blob/main/SNIPS/snip-29.md) (`2026-11-29`)

### 2.1 Comparison Matrix

| Paymaster | API Key Required? | Sepolia Support | Free Tier / Subsidies | Restricting Sponsored Calls (Contracts & Selectors) | Official Docs |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **AVNU Paymaster — Gasfree (Sponsored)** | **Yes.** Obtained at [portal.avnu.fi](https://portal.avnu.fi) (wallet login, no email/password). Passed via `x-paymaster-api-key` header. Must be kept server-side behind a proxy ([gasfree.md](https://docs.avnu.fi/docs/paymaster/gasfree.md), `2026-11-29`). | **Yes.** Endpoint: `https://sepolia.paymaster.avnu.fi`. Same API key works on Sepolia and Mainnet (`https://starknet.paymaster.avnu.fi`) ([gasfree.md](https://docs.avnu.fi/docs/paymaster/gasfree.md), `2026-11-29`). | **Sepolia:** Free, unlimited testing credits. **Mainnet:** Prepaid STRK credits, or up to **$1M in gas subsidies** via the Starknet Foundation [Propulsion Program](https://propulsion.starknet.org) ([gasfree.md](https://docs.avnu.fi/docs/paymaster/gasfree.md), [propulsion-program.md](https://docs.avnu.fi/docs/paymaster/propulsion-program.md), `2026-11-29`). | Enforced via the operator's **server-side proxy** (`app/api/paymaster/route.ts`) validating every call's `contractAddress` and `entrypoint` against an allowlist (factory + deployed vaults + USDC `approve`) before forwarding to AVNU ([gasfree.md](https://docs.avnu.fi/docs/paymaster/gasfree.md), `2026-11-29`). Whether AVNU Portal itself provides a built-in per-contract/selector allowlist UI is `UNVERIFIED` in public docs. | [docs.avnu.fi/docs/paymaster/index](https://docs.avnu.fi/docs/paymaster/index), [gasfree](https://docs.avnu.fi/docs/paymaster/gasfree) |
| **AVNU Paymaster — Gasless (User pays in ERC-20)** | **No.** Works out of the box without setup or API key ([index.md](https://docs.avnu.fi/docs/paymaster/index.md), `2026-11-29`). | **Yes.** (`https://sepolia.paymaster.avnu.fi`). | N/A (user pays gas in supported ERC-20 such as USDC, USDT, DAI, ETH, STRK). | N/A (user self-pays in ERC-20). | [docs.avnu.fi/docs/paymaster/index](https://docs.avnu.fi/docs/paymaster/index) |
| **Cartridge Paymaster** | **No** for the Cartridge-native Controller path ([paymasters.md](https://docs.starknet.io/build/starkzap/paymasters.md), `2026-11-29`). | **Yes.** Supported via Cartridge Controller on Sepolia (`https://api.cartridge.gg/x/starknet/sepolia`) ([cartridge-controller.md](https://docs.starknet.io/build/starkzap/integrations/cartridge-controller.md), `2026-11-29`). | Built-in sponsorship for policy-matching session calls. Exact mainnet free-tier volume limits or funding/whitelisting requirements for non-gaming production apps: `UNVERIFIED`. | Enforced natively via **Session Policies** (`target` contract address + `method` entrypoint) approved by the user on connect, plus optional **Paymaster Predicates** for conditional sponsorship ([cartridge-controller.md](https://docs.starknet.io/build/starkzap/integrations/cartridge-controller.md), `2026-11-29`). | [docs.cartridge.gg/controller/overview](https://docs.cartridge.gg/controller/overview), [architecture](https://docs.cartridge.gg/controller/architecture) |

### 2.2 SNIP-29 (Applicative Paymaster API Standard)

- **Source:** [starknet-io/SNIPs — `SNIPS/snip-29.md`](https://github.com/starknet-io/SNIPs/blob/main/SNIPS/snip-29.md) (Status: Review; created `2025-02-05`; accessed `2026-11-29`).
- **What it standardizes:** A vendor-neutral JSON-RPC API between dApps/wallets and off-chain paymaster services, built on top of **SNIP-9 (Outside Execution)** so a third party can relay and pay gas for a user-signed transaction.
- **Core JSON-RPC methods:** `paymaster_isAvailable`, `paymaster_buildTransaction`, and `paymaster_executeTransaction` (supported directly by `PaymasterRpc` in `starknet.js` and AVNU Paymaster) ([index.md](https://docs.avnu.fi/docs/paymaster/index.md), [snip-29.md](https://github.com/starknet-io/SNIPs/blob/main/SNIPS/snip-29.md), `2026-11-29`).
- **Implication for our architecture:** By coding our Next.js paymaster proxy and client adapter against the SNIP-29 `PaymasterRpc` interface, we avoid vendor lock-in and can switch between AVNU Paymaster, Cartridge Paymaster, or any future SNIP-29 paymaster without changing smart contracts.

---

## 3. Unverified Items (`UNVERIFIED`)

1. **AVNU Portal built-in contract/selector allowlist UI:** Public AVNU docs (`docs.avnu.fi/docs/paymaster/gasfree.md`) document a server-side proxy for securing `x-paymaster-api-key`, but do not document whether the AVNU Portal dashboard itself enforces per-contract/selector allowlists (`UNVERIFIED`). Therefore, our server-side paymaster proxy MUST enforce contract + selector allowlisting regardless.
2. **Cartridge Paymaster mainnet sponsorship limits for non-gaming consumer apps:** Public Cartridge docs confirm policy-based sponsorship without an API key, but do not publish mainnet free-tier ceilings or commercial funding terms for non-gaming DeFi/ROSCA apps (`UNVERIFIED`).
