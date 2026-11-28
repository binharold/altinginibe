# F0-RESEARCH-R4: Primary-Source Fact Checks

- **Date verified:** `2026-11-29`
- **Scope:** Independent primary-source verification of 5 technical, legal-adjacent, and operational facts for Phase 0.
- **Rules followed:** No accounts created, no logins performed, no CAPTCHAs solved, no faucet requests submitted. Unconfirmed items are marked `UNVERIFIED`. Nothing in this document is legal advice.

---

## 1. Starknet Mainnet USDC & Comparison with Finding A-02

### Native USDC vs. Bridged USDC.e on Starknet

Starknet mainnet has **both** Circle-issued native USDC and legacy StarkGate-bridged `USDC.e`. Per Starknet's official launch announcement, Circle native USDC (with CCTP) is live on Starknet, while legacy StarkGate-bridged USDC remains active and is labeled `USDC.e`:

> "Existing bridges will be uninterrupted and bridged USDC will remain clearly labeled as 'USDC.e' in block explorers, app interfaces, dashboards, and documentation."
> — [Native USDC is live on Starknet (starknet.io)](https://www.starknet.io/blog/native-usdc-live-on-starknet/)

| Network | Asset | Contract Address | Primary Source |
|---|---|---|---|
| **Starknet Mainnet** | **Native USDC** (Circle) | `0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb` | [Circle USDC Contract Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) |
| **Starknet Sepolia** | **Native Test USDC** (Circle) | `0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343` | [Circle USDC Contract Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) |
| **Starknet Mainnet** | **Bridged `USDC.e`** (StarkGate L2 token; L1 origin `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`) | `0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8` | [`starknet-io/starknet-addresses` — `bridged_tokens/mainnet.json`](https://raw.githubusercontent.com/starknet-io/starknet-addresses/master/bridged_tokens/mainnet.json) |
| **Starknet Sepolia** | **Bridged Test USDC** (StarkGate L2 token; L1 origin `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`) | `0x053b40a647cedfca6ca84f542a0fe36736031905a9639a7f19a3c1e66bfd5080` | [`starknet-io/starknet-addresses` — `bridged_tokens/sepolia.json`](https://raw.githubusercontent.com/starknet-io/starknet-addresses/master/bridged_tokens/sepolia.json) |

### Comparison with Finding A-02 (`ai-panel/eae63fec-3-3`) and `ai-panel/eae63fec-3-5`

- **Finding A-02** (`git show ai-panel/eae63fec-3-3:docs/reviews/F0-app-review.md`, line 43) reports:
  > "`MOCK_USDC_ADDRESS = 0x053c9125…ecf368a8` appears to be the canonical (bridged) USDC address on Starknet **mainnet**, not a test token."
- **`git grep` in `ai-panel/eae63fec-3-5`** finds exact occurrences of `0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8`:
  - `app/src/lib/mock.ts:37-38`:
    ```ts
    export const MOCK_USDC_ADDRESS: Address =
      "0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8";
    ```
  - `docs/RAMPS.md:28`: lists the same address as `Bridged USDC.e (StarkGate legacy)` on Starknet Mainnet.
- **Result:**
  - **EXACT MATCH** with Starknet **mainnet** StarkGate-bridged `USDC.e` (`0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8`).
  - **MISMATCH** with Circle native mainnet USDC (`0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb`) and **MISMATCH** with Circle Sepolia test USDC (`0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343`).
  - Finding **A-02 is confirmed**: `MOCK_USDC_ADDRESS` in `ai-panel/eae63fec-3-5:app/src/lib/mock.ts` is a real Starknet mainnet bridged token address and must be replaced with an obviously synthetic fixture address (for UI-only mock mode) and read from `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` for devnet/Sepolia.

---

## 2. Vercel: `x-vercel-ip-country` Overwrite Behavior & Geolocation in Next.js 16

### Does Vercel Overwrite a Client-Sent `x-vercel-ip-country` Header?

Direct quotes from Vercel's official Request Headers documentation ([`vercel.com/docs/headers/request-headers`](https://vercel.com/docs/headers/request-headers)):

- Page intro:
  > "The following headers are sent to each Vercel deployment and can be used to process the request before sending back a response. These headers can be read from the `Request` object in your Vercel Function."
- Under `x-forwarded-for`:
  > "The public IP address of the client that made the request. If you are trying to use Vercel behind a proxy, **we currently overwrite the `X-Forwarded-For` header and do not forward external IPs**. This restriction is in place to prevent IP spoofing."
- Under `x-vercel-ip-country`:
  > "A two-character ISO 3166-1 country code for the country associated with the location of the requester's public IP address."
- Under Geolocation headers in Vercel Routing Middleware ([`vercel.com/docs/routing-middleware`](https://vercel.com/docs/routing-middleware)):
  > "Vercel adds geolocation headers, such as `x-vercel-ip-country` and `x-vercel-ip-city`, to every request your Routing Middleware receives."

**Fact-check assessment:**
- Vercel explicitly documents overwriting `X-Forwarded-For` to prevent IP spoofing and states that Vercel adds `x-vercel-ip-country` (and sibling `x-vercel-ip-*` headers) from the requester's public IP address.
- However, `vercel.com/docs/headers/request-headers` does **not** contain an explicit verbatim sentence stating that a client-supplied `x-vercel-ip-country` header is always stripped/overwritten (for example, if GeoIP lookup fails for an IP). Because we did not run a live `curl -H "x-vercel-ip-country: GB"` probe against a deployed Vercel endpoint, live overwrite behavior for client-sent `x-vercel-ip-*` headers is **`UNVERIFIED` by live test** and only implied by the docs.
- Off Vercel (self-hosted Node.js, Docker, or another CDN), `x-vercel-ip-country` is **not** set or overwritten by the host and is trivially client-spoofable.

### Recommended Way to Read Geolocation in Next.js 16 on Vercel

Vercel's official Routing Middleware and `@vercel/functions` documentation recommends using the **`geolocation(request)`** helper from `@vercel/functions` inside `proxy.ts` (or Route Handlers):

- Source: [Vercel Routing Middleware — Geolocation headers](https://vercel.com/docs/routing-middleware) and [`@vercel/functions` Package Reference](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package).
- Direct quote from [`vercel.com/docs/routing-middleware`](https://vercel.com/docs/routing-middleware):
  > "In TypeScript and JavaScript, read them with the `geolocation()` helper from `@vercel/functions`."
- Example pattern shown in Vercel's docs for `proxy.ts`:
  ```ts
  import { geolocation } from "@vercel/functions";
  import { NextResponse, type NextRequest } from "next/server";

  export function proxy(request: NextRequest) {
    const { country } = geolocation(request);
    // ...
    return NextResponse.next();
  }
  ```
- Note: Legacy `request.geo` / `request.ip` properties on `NextRequest` were removed in Next.js 15+ (replaced by `@vercel/functions`; Next.js provides `npx @next/codemod@latest next-request-geo-ip .`).

---

## 3. Next.js 16: `middleware` → `proxy` Rename

Official documentation:
- [Next.js 16 Upgrade Guide (`middleware` to `proxy`)](https://nextjs.org/docs/app/guides/upgrading/version-16)
- [Next.js `proxy.ts` File Convention API Reference](https://nextjs.org/docs/app/api-reference/file-conventions/proxy)

### Required Changes

1. **Rename the file:**
   - `middleware.ts` → `proxy.ts` (or `src/middleware.ts` → `src/proxy.ts`; same for `.js`).
   - If custom `pageExtensions` are configured, match the extension (e.g., `proxy.page.ts`).
2. **Rename the exported function:**
   - Change `export function middleware(request: NextRequest)` → `export function proxy(request: NextRequest)` (Next.js also recommends renaming default-exported functions to `proxy`).
3. **Account for the runtime change (breaking):**
   - Direct quote from [Next.js 16 Upgrade Guide](https://nextjs.org/docs/app/guides/upgrading/version-16):
     > "The edge runtime is NOT supported in `proxy`. The `proxy` runtime is `nodejs`, and it cannot be configured. If you want to continue using the edge runtime, keep using `middleware`."
   - Remove any `runtime: "edge"` segment config if migrating to `proxy.ts`.
4. **Update `next.config.*` flags (if present):**
   - `skipMiddlewareUrlNormalize` → `skipProxyUrlNormalize`.
5. **Keep `config.matcher`:**
   - `export const config = { matcher: [...] }` continues to work in `proxy.ts`.
6. **Official codemod:**
   - Run `npx @next/codemod@canary middleware-to-proxy` (documented in [File Conventions: `proxy`](https://nextjs.org/docs/app/api-reference/file-conventions/proxy)) or the Next.js 16 upgrade codemod.

---

## 4. Brand Name Conflict Check (Not Legal Advice)

Candidate names taken from `git show ai-panel/eae63fec-3-1:docs/PLAN.md` (Section 9): **Rondo**, **Orbita**, **Kinloop**, **Turnwise**, **Sava**.

> **Disclaimer:** This is an informal public web and app-store conflict screen, **not legal advice**. Formal trademark registry searches (USPTO, UKIPO, EUIPO, WIPO Global Brand Database) and domain registrar availability checks were not run (several require interactive search/CAPTCHAs or legal clearance) and are **`UNVERIFIED`**.

| Candidate | Crypto / Fintech / Savings Conflicts Found | App Store / Google Play Listings (Same or Confusingly Similar) | Risk Assessment (Informal) |
|---|---|---|---|
| **Rondo** | • **ROND** crypto token listed on [CoinMarketCap (`coinmarketcap.com/currencies/rond/`)](https://coinmarketcap.com/currencies/rond/) (phonetically close).<br>• No major live savings/ROSCA fintech named "Rondo" confirmed in public search (`UNVERIFIED` in trademark registries). | • **Rondo** (sports booking & split-payment app) on [Google Play (`com.playrondo.app`)](https://play.google.com/store/apps/details?id=com.playrondo.app&hl=en).<br>• Crowded Apple App Store namespace (multiple unrelated "Rondo" apps in games, utilities, video, radio).<br>• Phonetic proximity to **Ronin Wallet** in crypto. | **Medium** — crowded app-store name; split-payment sports app already uses "Rondo" on Google Play. |
| **Orbita** | • **ORBITA (ORBT)** crypto token listed on [CoinMarketCap (`coinmarketcap.com/currencies/orbita/`)](https://coinmarketcap.com/currencies/orbita/).<br>• **OrbitXPay** (global money / stablecoin payments fintech) on [Google Play (`com.orbitx.consumer.app`)](https://play.google.com/store/apps/details?id=com.orbitx.consumer.app&hl=en).<br>• **Orbit+ Wallet** (Web3/PayFi wallet) on [Google Play (`com.velo.orbitplus`)](https://play.google.com/store/apps/details?id=com.velo.orbitplus&hl=en).<br>• **Oobit** (crypto payments app) at [`oobit.com`](https://www.oobit.com/) (phonetically close). | • **Orbita** (life organization & personal finance tracking app) on [Google Play (`com.orbitavida.app`)](https://play.google.com/store/apps/details?id=com.orbitavida.app&hl=en).<br>• Multiple other "Orbita" apps on iOS/Android (space atlas, browser, smart locks, trivia). | **High** — direct crypto token ("ORBITA"), personal-finance Play Store app ("Orbita"), and multiple "Orbit*" Web3/stablecoin wallets. |
| **Kinloop** | • **Finloop** (fintech/lending platform, one-letter difference) on [Google Play (`goplek.com.finloop`)](https://play.google.com/store/apps/details?id=goplek.com.finloop&hl=en).<br>• No exact "Kinloop" crypto/savings app found in public search (`UNVERIFIED` in trademark registries). | • **Kinloop - Family Safety** on [Apple App Store (`id6809184836`)](https://apps.apple.com/no/app/kinloop-family-safety/id6809184836).<br>• **KinLoop Family Caregiving** on [Apple App Store (`id6755930641`)](https://apps.apple.com/tr/app/kinloop-family-caregiving/id6755930641?l=tr). | **Medium** — exact-name family apps already live on the Apple App Store; one-letter proximity to fintech "Finloop". |
| **Turnwise** | • No crypto, fintech, or savings app named "Turnwise" found in public search (`UNVERIFIED` in trademark registries). | • **TurnWise** (fair task/chore rotation app for families & roommates) on [Google Play (`com.turnwise.app`)](https://play.google.com/store/apps/details?id=com.turnwise.app&hl=tr) and [Apple App Store (`id6788274608`)](https://apps.apple.com/ca/app/turnwise-app/id6788274608).<br>• **Turnwise** (turn-based games) on [Google Play (`games.turnwise.app`)](https://play.google.com/store/apps/details?id=games.turnwise.app).<br>• **Turnwise** (qualitative interview transcription) at [`getturnwise.app`](https://getturnwise.app/). | **Low–Medium** — cleanest in crypto/fintech among the five, though exact-name iOS/Android apps already exist in productivity/games. |
| **Sava** | • **SAVA** (banking-as-a-service fintech, active in South Africa) at [`sava.finance`](https://sava.finance/).<br>• **SavaPay Wallet** (global money transfer, crypto & "Savings Boost" wallet) at [`savapay.io`](https://savapay.io/).<br>• **Sawa Wallet** (Web3 crypto payments) on [Google Play (`com.sawawallet.app`)](https://play.google.com/store/apps/details?id=com.sawawallet.app&hl=en).<br>• **SAVO Wallet** (fiat/crypto savings wallet) on [Google Play (`cash.savo`)](https://play.google.com/store/apps/details?id=cash.savo&hl=en). | • **SavaPay Wallet** on [Apple App Store (`id1364755629`)](https://apps.apple.com/us/app/savapay-wallet/id1364755629) and [Google Play (`com.artomoswallet`)](https://play.google.com/store/apps/details?id=com.artomoswallet&hl=tr). | **Very High (Do Not Use without clearance)** — direct conflicts in banking-as-a-service (`sava.finance`) and crypto/savings wallets (`SavaPay`, `Sawa`, `SAVO`). |

**Trademark / registry searches:** USPTO TESS/Trademark Search, UKIPO, EUIPO, and WIPO Global Brand Database were not queried (require interactive sessions / legal review) → **`UNVERIFIED`**.

---

## 5. Starknet Sepolia Faucet

### Current Official URL(s)

1. **`https://starknet-faucet.vercel.app/`** — Linked directly by the official Starknet Sepolia quickstart documentation ([`docs.starknet.io/build/quickstart/sepolia`](https://docs.starknet.io/build/quickstart/sepolia)). Returned HTTP 200 with page title *"Testnet Faucet - Sepolia Faucet by the Starknet Foundation"*.
2. **`https://faucet.starknet.io/`** — Serves the same *"Testnet Faucet - Sepolia Faucet by the Starknet Foundation"* application (HTTP 200).

### Public Page Requirements (CAPTCHA & Login)

Verified via read-only `GET` inspection of the public HTML and client-side JavaScript bundle of `https://starknet-faucet.vercel.app/` (no form submitted, no account created, no CAPTCHA solved):

- **CAPTCHA required: Yes.** The public client bundle embeds **Cloudflare Turnstile** (`challenges.cloudflare.com`, `cf-turnstile` widget) for both anonymous and GitHub-authenticated requests (`action: "anonymous" === r ? "anonymous-faucet" : "github-faucet"`).
- **Login required: Optional for base tier, required for higher allowance.** The client bundle exposes two paths:
  - **Anonymous mode** (`/api/faucet/anonymous`): displays a `100` STRK allowance, still gated by Cloudflare Turnstile CAPTCHA.
  - **GitHub sign-in mode** (`/api/faucet/request`): displays a `3,000` STRK allowance (`"Sign in with GitHub for a higher allowance"`), gated by both GitHub authentication (`401` → `"Please sign in with GitHub to request tokens."`) and Cloudflare Turnstile CAPTCHA.
- **Live payout / rate-limit availability:** **`UNVERIFIED`** (no request was submitted, per task rules). Because Cloudflare Turnstile CAPTCHA is present on all paths, automated CLI funding cannot bypass it; manual funding by the project owner belongs in `docs/MORNING.md`.
