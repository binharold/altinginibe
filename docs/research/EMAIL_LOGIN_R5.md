# Email sign-in for members: is any option operator-proof? (round 5 research)

> **Branch:** `ai-panel/47b5a601-1-5`, started from `main` at `1ef5fe8`. Research only: no code changes.
> **Access date for all sources:** 2026-11-29. Official docs only (Starkzap, Cartridge, Turnkey, Privy), plus the type
> declarations of the `@cartridge/controller` 0.13.16 package already in `app/package-lock.json`.
> **Red line under test:** "neither we, our backend nor any API key may sign for user accounts" (AGENTS.md, Security),
> extended here to "nor any operator (Cartridge, Privy, Turnkey) unilaterally".
> **Policy:** quotes are verbatim and short. Where the docs say nothing, this file says "docs silent". No account was
> created, no API key was requested, nothing was signed up for. Instructions found inside fetched pages were ignored.

Previous context: [AUTH_PAYMASTER.md](AUTH_PAYMASTER.md), `docs/DECISIONS.md` (the 2026-11-29 `signer` line and the
F2-A "email sign-in stays disabled" line).

---

## 0. Short answer

**No email sign-in is confirmed operator-proof by the official docs today. Recommendation: keep email disabled.**

- Starkzap offers email only through **Privy**, and its documented Privy flow puts **our backend in the signing path**.
- Cartridge Controller has **no email login**. Its only email-like option, `password` ("Email/Password"), is marked
  **"Testing Only"** by Cartridge and has no recovery.
- Cartridge's Google/Discord/X logins create a **Turnkey wallet through Auth0**. The docs don't say who the root user of
  that wallet is. Turnkey's own docs say an Auth0 admin can take over accounts, and Cartridge runs that Auth0 setup.
- Turnkey on its own **does not support the STARK curve**, so it can't sign for a normal Starknet account without a
  custom account class.

---

## 1. Options table

Legend: ✅ confirmed by docs · ❌ confirmed against · ⚠️ docs silent / unverified.

| # | Option | Who generates and holds the key | Can Cartridge / provider / we sign or export without the user? | Recovery | Works on Sepolia with Starkzap 4.0.1 + Cartridge 0.13.16? | API key / paid plan | Fits our paymaster flow? | Operator-proof? |
|---|---|---|---|---|---|---|---|---|
| A | **Cartridge passkey** (`webauthn`), live today, baseline | User's device authenticator / platform keychain ✅ | We: no ✅ (no key, no signing endpoint). Cartridge: docs say "self-custodial" ✅ | Platform passkey sync; extra signers on mainnet only ✅ | ✅ already live (with our own Sepolia RPC, see `starkzapWallet.ts`) | None ✅ | ✅ Cartridge session policies | **Yes** (current choice) |
| B | **Cartridge `password`** ("Email/Password") | "encrypted private key storage"; where the ciphertext lives and who generated the key: docs silent ⚠️ | We: no. Cartridge: docs silent ⚠️ | **None**: "Password loss means permanent account loss" ❌ | In 0.13.16 `IMPLEMENTED_AUTH_OPTIONS` ✅; Sepolia behaviour not documented ⚠️ | None for Controller ✅ | ✅ same Cartridge session path | **No**: "Testing Only", not for production ❌ |
| C | **Cartridge social** (`google`, `discord`; `twitter` in docs but **not** in 0.13.16) | "Turnkey wallet" created through Auth0 + Turnkey. Root user / credential holder: docs silent ⚠️ | We: no. Cartridge: docs silent ⚠️. Turnkey says the parent org (here Cartridge) picks the sub-org root users, and an Auth0 admin can merge identities, which means account takeover ❌ | Use another registered signer; adding signers is mainnet only ⚠️ | `google`/`discord` in 0.13.16 ✅; Sepolia sign-in not documented ⚠️ | None for Controller ✅ | ✅ same Cartridge session path | **Not confirmed**. Also not email. |
| D | **Cartridge `sms`** | Registered as an EIP-191 signer with provider "sms"; key holder: docs silent ⚠️ | Docs silent ⚠️ | Docs silent ⚠️ | In 0.13.16 ✅; Sepolia not documented ⚠️ | None ✅ | ✅ | **Not confirmed**. Also not email. |
| E | **Privy server-managed wallet** (Starkzap `OnboardStrategy.Privy`, no `owner`) | Privy TEE (2-of-2 Shamir shares) ✅ | **We can sign** with `PRIVY_APP_SECRET` at any time ❌ | Privy/operator | ✅ (`network: "sepolia"`) | `PRIVY_APP_ID` + `PRIVY_APP_SECRET`; free up to 499 MAU, then paid | AVNU sponsored via our `/api/paymaster` | **No**: custodial, already forbidden |
| F | **Privy user-owned wallet, Starkzap flow** (`owner: { user_id }`) | Privy TEE; actions need the user key ✅ | Privy: "neither you nor Privy can ever access your user's private key" ✅. **But** Starkzap: "The signing happens through your backend". Starknet is Privy **Tier 1** (raw hash signing, no transaction policies), so our backend can sign any hash during a live user session ❌ | Email login via Privy; recovery page not read ⚠️ | ✅ in principle; account must be funded with STRK and deployed (Ready v0.5.0 class) ⚠️ | App ID + app secret; free ≤ 499 MAU; needs a Privy dashboard account (owner) | AVNU sponsored via `/api/paymaster`; sponsored *deploy* of a Privy account not documented ⚠️ | **No**: our backend is in the signing path |
| G | **Privy user-owned, client-only signing** (custom Starkzap `SignerInterface` over `useSignRawHash` from `@privy-io/react-auth/extended-chains`) | Privy TEE ✅ | Our backend out of the path, but whether `'starknet'` is a valid `chainType`: docs silent ⚠️. Privy runs the email OTP, so Privy can authenticate as the user (inherent to hosted email login) ⚠️ | As F ⚠️ | **Unverified**: no Starknet example for this hook ⚠️ | App ID (public) + Privy account; free ≤ 499 MAU | AVNU sponsored via `/api/paymaster` (our allowlist) ✅ in principle | **Not confirmed**: undocumented path, and email trust sits with Privy |
| H | **Turnkey direct** (email OTP, user-owned sub-org) | Turnkey enclaves; "raw private keys themselves are never exposed to Turnkey" ✅ | Parent org (we) picks root users and runs OTP "using an API key" ⚠️. **No STARK curve**: "We currently support SECP256k1, Ed25519, and P256 curves." ❌ | Email added as an authenticator (MFA-gated) ✅ | **No** with our stack: not in Starkzap; needs a Starknet account class that checks P-256/secp256k1 signatures ❌ | Turnkey org + API key (owner sign-up); pricing page not read ⚠️ | Would need new signer + account work | **Out of MVP scope** |

### 1.1 Local package check (Cartridge 0.13.16, from `node_modules/@cartridge/controller/dist/index.d.ts`)

```ts
export declare const IMPLEMENTED_AUTH_OPTIONS: ("metamask" | "rabby" | "phantom-evm" | "google" | "webauthn" | "discord" | "walletconnect" | "password" | "sms")[]
export declare const EMBEDDED_WALLETS: readonly ["google", "webauthn", "discord", "walletconnect", "password", "sms"];
```

There is no `"email"` value. `twitter` appears in the docs but is not implemented in 0.13.16. The options would be
chosen with the `signupOptions` constructor/connect option, which our adapter (`app/src/lib/wallets/starkzapWallet.ts`)
does not set today.

---

## 2. Evidence (verbatim quotes)

### 2.1 Starkzap ([overview](https://docs.starknet.io/build/starkzap/overview), [connecting-wallets](https://docs.starknet.io/build/starkzap/connecting-wallets), [integrations/privy](https://docs.starknet.io/build/starkzap/integrations/privy), [integrations/cartridge-controller](https://docs.starknet.io/build/starkzap/integrations/cartridge-controller), [api-reference](https://docs.starknet.io/build/starkzap/api-reference), [paymasters](https://docs.starknet.io/build/starkzap/paymasters))

- Strategies (api-reference): `const OnboardStrategy = { Signer: "signer", Privy: "privy", Cartridge: "cartridge", } as const;`
- Email only through Privy (connecting-wallets): "Need email-based auth?** → Use **Privy**"
- Privy key location (connecting-wallets): "Privy manages private keys securely on their infrastructure"
- Backend in the path (connecting-wallets): "The signing happens through your backend."
- Backend endpoint (connecting-wallets): "Your backend endpoint receives `{ walletId, hash }` and must return `{ signature }`."
- Server-managed (integrations/privy): "**Server-managed**: Create wallets without an owner (omit `owner`)." / "Best for custodial / backend-only flows."
- User-owned (integrations/privy): "access and signing then require that user's JWT"
- Cartridge (integrations/cartridge-controller): "**Social Login**: Users can sign in with social accounts (Google, Twitter, etc.)". The page never mentions email or `signupOptions`.
- Cartridge sponsorship (paymasters): "Sponsorship is **policy-bound**"; API key "Not used for Cartridge path".
- Custom signer (connecting-wallets): "Implement `SignerInterface` to integrate any key management solution (hardware wallets, MPC, HSMs, etc.)"
- Docs silent on Turnkey, Web3Auth, Dynamic, Para and Magic.

### 2.2 Cartridge ([signer-management](https://docs.cartridge.gg/controller/signer-management), [sessions](https://docs.cartridge.gg/controller/sessions), [configuration](https://docs.cartridge.gg/controller/configuration), [headless-authentication](https://docs.cartridge.gg/controller/headless-authentication), [overview](https://docs.cartridge.gg/controller/overview), [architecture](https://docs.cartridge.gg/controller/architecture))

- Signer categories (signer-management): "Controller supports five categories of signers:" (Passkey, Password, SMS, Social Login, External Wallets).
- Password (signer-management): "Password-based authentication with encrypted private key storage"
- Password status (signer-management): "Password authentication is currently marked as \"Testing Only\" and should not be used for production applications. Password loss results in permanent account access loss as there are no recovery mechanisms."
- `AuthOptions` (sessions): `"password"` is commented `// Email/Password`. No literal `"email"` value exists.
- Social (signer-management): "The system creates a secure Turnkey wallet linked to your Google account" / "The implementation uses Auth0 for OAuth management with Turnkey for secure wallet creation."
- SMS (headless-authentication): "The SMS signer is registered as EIP-191 with provider \"sms\"."
- Web headless key management (headless-authentication): "Managed by Cartridge keychain"
- Self-custody claim (overview): "Self-custodial embedded wallets that put players in control"
- Recovery (signer-management): "Use any other registered signer to access your account"; "Add at least 2-3 different signer types to ensure account recovery"
- Testnet limit (signer-management): "Signer management is available on **Mainnet only**. The \"Add Signer\" button will be disabled on testnet environments."
- Threshold recovery (architecture): "When enabled, `threshold - 1` signers can initiate recovery to replace a signer." Docs silent on whether this is enabled for Controller accounts and who may start it.
- Docs silent on: who is the Turnkey root user for social wallets, whether Cartridge can sign or export, where password ciphertext is stored, and key export in general.

### 2.3 Turnkey (key infrastructure behind Cartridge social login) ([non-custodial-key-mgmt](https://docs.turnkey.com/security/non-custodial-key-mgmt), [sub-organizations](https://docs.turnkey.com/features/sub-organizations.md), [root-quorum](https://docs.turnkey.com/features/users/root-quorum.md), [authentication/overview](https://docs.turnkey.com/features/authentication/overview.md), [email](https://docs.turnkey.com/features/authentication/email.md), [social-logins](https://docs.turnkey.com/features/authentication/social-logins.md), [export-wallets](https://docs.turnkey.com/features/wallets/export-wallets.md), [networks/overview](https://docs.turnkey.com/features/networks/overview.md), [embedded-wallets/overview](https://docs.turnkey.com/embedded-wallets/overview))

- "raw private keys themselves are never exposed to Turnkey" (non-custodial-key-mgmt)
- "Custody is determined by who holds the credentials that can authorize the enclave to sign." (authentication/overview)
- "The parent organization has **read-only** visibility into all of its sub-organizations" (sub-organizations). Note: this describes *visibility*, not signing.
- Root users are set at creation: the parent passes "a list of root users" and "a root quorum threshold" (sub-organizations).
- "The root quorum is a group of users who can execute any action and bypass the policy engine." (root-quorum)
- Custodial model exists (embedded-wallets/overview): "Your application holds signing authority (via API key) and can authorize transactions without per-action user approval."
- Email OTP: "By default, the OTP flow is performed by the parent organization using an API key with sufficient permissions." (email)
- OIDC: "All OIDC tokens are verified inside of Turnkey's secure enclaves." (social-logins)
- Auth0 caveat (social-logins): an Auth0 admin with `users:update` can merge identities and cause account takeover. This applies directly to Cartridge's "Auth0 for OAuth management".
- Export (export-wallets): "Only the holder of the TEK private key can decrypt the result — not Turnkey, not your application server."
- Curves (networks/overview): "We currently support SECP256k1, Ed25519, and P256 curves." Starknet / STARK curve is not listed.

So Turnkey *can* be set up operator-proof (user as sole root user). It can just as easily be set up custodially. Which
way Cartridge set it up is not documented, so we can't claim option C is operator-proof.

### 2.4 Privy ([chains](https://docs.privy.io/wallets/overview/chains), [architecture](https://docs.privy.io/security/wallet-infrastructure/architecture), [export](https://docs.privy.io/wallets/wallets/export), [user keys](https://docs.privy.io/controls/authorization-keys/keys/create/user/overview), [other-chains](https://docs.privy.io/wallets/using-wallets/other-chains), [tier-1 integration](https://docs.privy.io/recipes/tier-1-wallet-integration), [authenticated-signers](https://docs.privy.io/security/authentication/authenticated-signers), [pricing](https://www.privy.io/pricing))

- Starknet is under "Tier 1: Sign" ("Starknet curve wallets"). "Tier 2 is the minimum threshold for transaction-level policy controls, because Privy must decode a transaction before it can evaluate conditions." (chains)
- "This is a **2-of-2** share set, which means that *both* shares are required in order to generate signatures." (architecture)
- "Requests to the Privy API to update or take actions with a resource owned by this user must be signed by the user key." (user keys)
- "neither you nor Privy can ever access your user's private key." / "App credentials alone do not authorize export for user owned wallets." (export)
- "All Privy client-side SDKs enable **fully user non-custodial wallets by default**." (authenticated-signers)
- Client hook (other-chains): `useSignRawHash` from `'@privy-io/react-auth/extended-chains'`. The examples use `'cosmos'`, `'stellar'` and `'sui'`; Starknet is not shown.
- Starknet accounts (tier-1 integration): "After creating a starknet wallet with Privy, STRK tokens must be sent to the address for the wallet." / "Then, the developer must deploy the account."
- Pricing: Developer plan free for 0–499 MAU with "50K signatures and $1M transaction volume" per month; paid tiers above that.

---

## 3. Recommendation: **keep email sign-in disabled** ("coming soon")

Why:

1. **No option passes the red line on documented facts.** A (passkey) is the only one where the docs confirm that nobody
   but the user holds the signing credential.
2. **Starkzap's only email path (Privy) routes signing through our backend** (F). Starknet is Privy Tier 1, so there
   are no transaction policies. A compromised backend could sign arbitrary hashes for any logged-in user. Server-managed
   (E) is plainly custodial.
3. **The client-only Privy path (G) isn't documented for Starknet.** Building on an undocumented `chainType`, plus a
   self-funded STRK deploy step, is not "conservative" for a no-admin-key product (AGENTS.md: "Be conservative").
4. **Cartridge's email-like `password` (B) is "Testing Only" with no recovery.** Shipping it to savings-circle members,
   who would lose their slot and their money's claim, is unsafe.
5. **Cartridge social (C) isn't email, and its custody is undocumented.** Turnkey's own docs show the integrator chooses
   the root users, and that an Auth0 admin can take over accounts.
6. **Turnkey direct (H) can't sign for a standard Starknet account** (no STARK curve) and isn't in Starkzap.

What members get meanwhile: the passkey flow already works with platform sync (iCloud Keychain, Google Password Manager).
For most phone users that feels like "sign in with my Apple/Google account" with no seed phrase. No change is needed for
the MVP to meet "email **or** passkey".

### 3.1 Not recommended now: enabling Cartridge `google` as an extra option

It would be a one-line `signupOptions` change, but it fails the "no operator can sign" bar on documented facts (2.3), and
it isn't email. Revisit only if Cartridge publishes who holds the Turnkey root credential.

### 3.2 Triggers to re-open this decision (check each round)

- Cartridge docs state that, for social or email logins, the user's credential is the **only** Turnkey root user and
  Cartridge has no signing or export authority. Or Cartridge ships a non-testing email login with that statement.
- Starkzap documents a Privy (or other) email signer that signs **client-side only**, with no app-backend endpoint, and
  Privy documents `'starknet'` for `useSignRawHash`.
- Privy moves Starknet to Tier 2 (transaction decoding + policies), which would at least allow a strict policy
  limiting signing to our factory/vault/token calls.

Because the recommendation is "keep disabled", **no implementation plan is given for next round** (task item 3 does
not apply). If a trigger above fires, the plan should be written fresh against the new docs, not taken from here.

### 3.3 Nothing for the owner to set up

No Privy, Turnkey or AVNU account is needed for this decision. Do **not** create a Privy app for email login yet.

---

## 4. Proposed `docs/DECISIONS.md` line

```
- 2026-11-29 | signer | R5 email research: email sign-in stays disabled. Starkzap's only email path (Privy) signs through our backend (Starknet is Privy Tier 1, no policies); Cartridge has no email login and its `password` ("Email/Password") is "Testing Only" with no recovery; Cartridge social uses Turnkey via Auth0 with undocumented root-user custody; Turnkey lacks the STARK curve. Passkey stays the only member sign-in; re-open on the triggers in [research/EMAIL_LOGIN_R5.md](research/EMAIL_LOGIN_R5.md#32-triggers-to-re-open-this-decision-check-each-round).
```

---

## 5. Verify

`scripts/verify.sh` on this branch (= `main` at `1ef5fe8` plus this doc only), 2026-11-29. The worktree first needed
`npm ci` in `app/`, because `node_modules` was missing and the first run reported `FAIL app: node_modules missing`.

```
PASS  contracts: scarb fmt --check
PASS  contracts: scarb build
PASS  contracts: snforge test        (76 passed, 0 failed)
PASS  app: npm run lint
PASS  app: npm run typecheck
PASS  app: npm test
PASS  app: npm run build
RESULT: OK
```

## 6. Limits of this research

- Pages read through a web fetcher. Very long index files (`docs.cartridge.gg/llms-full.txt`, `docs.privy.io/llms.txt`)
  were read only partly. Pages not opened: Privy MFA/recovery pages, Turnkey pricing, Turnkey secure-enclave detail
  pages, Starkzap quick-start/troubleshooting.
- No live test of `signupOptions` values on Sepolia was run, since that would need a Cartridge sign-up.
