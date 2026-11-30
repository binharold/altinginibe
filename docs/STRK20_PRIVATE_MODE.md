# STRK20 private mode (beta)

**Status (2026-11-30):** beta, **Starknet Sepolia only**, off by default. Turn it on with
`NEXT_PUBLIC_PRIVATE_MODE=1` (exact value; also needs `NEXT_PUBLIC_WALLET_MODE=starkzap` and
`NEXT_PUBLIC_STARKNET_NETWORK=sepolia`). Member-only: organizers keep using a signing account.
The Cartridge passkey flow stays the default and is unchanged. **No contract changed**
(`contracts/` untouched) and nothing was deployed. **Not yet tested with a real Ready or Xverse
wallet** (only with mocked wallets in unit tests): see [Manual test steps](#7-manual-test-steps-sepolia-real-wallet).

Private mode lets a member join a circle, pay contributions and receive the pot through a
**STRK20 shadow account** instead of their main wallet, so the circle's public vault never shows the
member's main wallet address.

## 1. How it works in one paragraph

The member connects a privacy wallet (Ready or Xverse, Starknet Wallet API 0.10.4) through
starknet.js `WalletAccountV6`. For each circle the wallet derives a separate shadow account: a keyless
contract that only the canonical `ShadowAccountAnonymizer` can drive, deployed lazily at a
deterministic address. Every circle action the member takes (request_join, confirm_order,
contribute, pay_arrears, leave, release_payout) runs **as that shadow account** through one STRK20
transaction (`shadow_account_invoke`). Payments are funded from the member's shielded balance in the
same transaction (`withdraw` of exactly one contribution to the shadow account). The pot is paid by
the vault to the shadow account; "Return to private balance" moves it back into the shielded balance
through an open note. The vault only ever sees the shadow address.

## 2. Design

### 2.1 Flag and availability (`app/src/lib/strk20/config.ts`)

| Condition | Result |
|---|---|
| `NEXT_PUBLIC_PRIVATE_MODE` is not exactly `1` | `off`: no private UI, private-claim route answers 404 |
| wallet mode is not `starkzap` (mock or devnet) | `unsupportedWalletMode`: off |
| network is not Sepolia (devnet has no STRK20 pool; mainnet is refused anyway) | `unsupportedNetwork`: off |
| all of the above hold | `on` |

The server reads the same flag (`getMetadataDeps` sets `deps.strk20` only when it is on).

Pinned Sepolia infrastructure (verified 2026-11-30, see [Evidence](#6-evidence)):

| Item | Value |
|---|---|
| STRK20 privacy pool (`get_version` "2.1") | `0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91` |
| `ShadowAccountAnonymizer` | `0x010a2285310c107c731d997afc147afb7495daff6397c2d242133d9fe8d9b147` |
| Anonymizer class (checked before use) | `0x0b61dee4f9f6b243f5310fbfab4224128db5c4815077b6329c232f8fc9af409` |
| Primer class (address derivation) | `0x00123e6bc1c14ae9934e933d3f64916a6116dd6b036a922b2b1f0815e0d1d300` |
| Shadow account class (after deployment) | `0x070e76435b6ddb74b11665d3bc3264aaf354f59329976f3ffcb03b2ab992b78f` |
| Dapp name (scopes every shadow account of this app; never change) | `altinginibe` |

### 2.2 Wallet connection (`discovery.ts`, `privateWallet.ts`)

- Discovery: a 40-line implementation of the Wallet Standard protocol (`wallet-standard:app-ready` /
  `wallet-standard:register-wallet`), the same route as `@starknet-io/get-starknet-discovery` 6.0.6
  used by the STRK20 starters, but **without** its MetaMask virtual-wallet adapter (that package pulls in
  `@module-federation/runtime`, `ox` and more; rejected to keep the dependency tree unchanged). Only
  wallets with the four Starknet features are listed. Legacy `window.starknet_*` injection is not
  scanned (shadow accounts need Wallet API 0.10.4, which only recent wallet-standard wallets expose).
- Connect: `wallet_supportedWalletApi` must include a version >= 0.10.4, `wallet_requestChainId`
  must be `SN_SEPOLIA`, then `WalletAccountV6.connect({ nodeUrl }, wallet)`. `strk20Balances` is never
  used as a probe (it asks the user to reveal balances); it only runs on the explicit
  "Check my private balance" tap.
- One identity at a time: connecting private mode ends a passkey or devnet session; signing in with
  the passkey or signing out ends private mode. An account or network switch in the wallet drops every
  private identity.

### 2.3 Per-circle shadow identity (`shadowIdentity.ts`, `privateSession.ts`)

- **Nonce per circle:** `nonce = poseidon(short_string("altinginibe:circle-nonce:v1"), vault) mod 2^63`.
  Deterministic, so the same wallet finds the same shadow account on any device (no local state to
  lose; the pot is always recoverable). Different per circle, so a member's circles get different,
  unlinked shadow accounts. The nonce alone reveals nothing: the address also depends on the member's
  private identity key, which never leaves the wallet.
- **Commitment:** the app asks the wallet for the **full** commitment of one circle only:
  `wallet_strk20ShadowAccountCommitment("altinginibe", nonce)`. It **never** asks for the partial
  commitment, which would let anyone holding it enumerate all of the member's circles.
- **Address:** derived offline exactly like the anonymizer:
  `commitment = poseidon(partial, nonce)`,
  `address = contract_address(salt = commitment, class = PRIMER_CLASS_HASH, calldata = [], deployer = anonymizer)`.
  Pinned by unit tests to three values read from the live Sepolia `get_shadow_accounts` view. (The
  starknet.js 10.8.0 guide's recipe uses `get_shadow_account_class_hash()` and gives a **wrong**
  address; see the demo repo's DX findings.)
- **Checks before use (fail closed):** the anonymizer's class hash and pool binding must match the pins;
  when the anonymizer registry already holds the commitment (`get_shadow_account`), it must equal the
  derived address. Any mismatch stops private mode before anything is sent.
- **No funding before deployment:** the join transaction deploys the shadow account (no funds move);
  funds only ever move to an address the anonymizer registry and the vault already know.
- Commitments and shadow addresses are kept **in memory only** (never in storage, never sent to our
  server except the private claim below). After a reload the wallet is asked again.

### 2.4 Actions (`actions.ts`, `shadowSigner.ts`)

A `CircleSigner` implementation (`createShadowSigner`) wraps the existing call builders, so the
existing screens and `StarknetCircleService` flows work unchanged with `address = shadow address`.

| Member action | STRK20 actions sent to the wallet (`strk20InvokeTransaction`) |
|---|---|
| Join | `shadow_account_invoke([vault.request_join()])` |
| Confirm order / leave / release a payout | `shadow_account_invoke([vault.<call>])` |
| Pay a contribution | `withdraw(mUSDC, exactly one contribution, shadow)`, then `shadow_account_invoke([approve(vault, c), contribute(r)])` |
| Last payer of a round | same, with `release_payout(r)` appended (retried without it if proving fails, as for Cartridge) |
| Pay arrears | `withdraw(c)`, then `shadow_account_invoke([approve(vault, c), pay_arrears(r)])` |
| Return to private balance | `transfer(mUSDC, "OPEN", member's own account)`, then `shadow_account_invoke([release_payout(r) for owed rounds, or a zero self-transfer])` with `collect_policy: all` |
| Testnet: shield | `deposit(mUSDC, amount)` (from the member's main account, public) |

All invokes use `collect_policy: { type: "exact", amount: "0x0" }` when no open note is created. The
wallet adds its own fee action (a withdrawal of shielded STRK to its relayer).

**Call guard:** a shadow signer refuses (before the wallet is asked) any call that is not a vault write
of *its own* circle or `token.approve(its vault, exact bounded amount)`; at most one approve per bundle.
So a shadow identity can never touch another circle (which would link circles on-chain), never transfer
tokens elsewhere, never approve an unbounded amount. Organizer actions are not offered (the create
page refuses private mode).

### 2.5 Display names: "Private member"

A shadow account has no keys (its class exposes only `execute`, `initialize`, `owner`, `upgrade`; no
`is_valid_signature`), so it cannot sign the SNIP-12 name claim. Signing with the main wallet is
**not** done, because it would hand the main-wallet ↔ shadow link to our server. Instead:

- After the join transaction is confirmed, the app posts an **unsigned private claim**
  `{ address, commitment, inviteCode, displayName }` to `POST /api/circles/[vault]/private-claims`
  (retried with backoff while the server's RPC catches up; it never fails the join).
- The server (`handlePrivateClaim`) accepts it only when: private mode is on (else 404); the invite code
  matches; the anonymizer registry maps `commitment` to `address` (only the anonymizer writes it, so this
  proves a real STRK20 shadow account); and the address is pending or a member of the vault on-chain.
- Stored as source `private`, `verified: false`, never expiring. **Write-once** (nobody with the invite
  link can rename a private member; the signed route cannot overwrite it either). Chain-linked like a
  verified claim, so it displaces unverified squatters on its name but never a verified, seed or
  private holder (409 `NAME_TAKEN`). The client checks the name list before sending the join.
- UI: a violet **Private member** badge with the explanation that the name cannot be signature-verified.
  Slot-1 warnings treat it as unverified. The organizer approves the request like any other matched
  request and should confirm the person outside the app.

### 2.6 Warning screen

Shown before the first private connection on a device (versioned key
`altinginibe:private-mode-ack:v1`), and on request via "What stays public?". It needs a tick and
covers: viewing-key backup (Ready: Settings → account → Export viewing key; Xverse: Settings →
Advanced → Export private viewing key), circle amounts being public, fixed amounts and dates weakening
privacy, the unverified name, who can still observe (wallet, prover, relayer, RPC, our server), and
testnet beta.

### 2.7 Code map

| File | Role |
|---|---|
| `app/src/lib/strk20/config.ts` | flag, pinned Sepolia infrastructure, dapp name |
| `app/src/lib/strk20/shadowIdentity.ts` | nonce, commitment, address, on-chain checks |
| `app/src/lib/strk20/actions.ts` | STRK20 action builders and the call guard (pure) |
| `app/src/lib/strk20/shadowSigner.ts` | `CircleSigner` for a shadow account |
| `app/src/lib/strk20/walletErrors.ts` | Wallet API error codes → `txErrors` keys |
| `app/src/lib/strk20/discovery.ts`, `privateWallet.ts` | Wallet Standard discovery, WalletAccountV6 connect |
| `app/src/lib/strk20/privateSession.ts`, `usePrivateSession.ts` | client session (connect, bind, helpers) |
| `app/src/lib/strk20/privateFlow.ts` | pure view model (panel steps, circle actions) |
| `app/src/components/private/*` | panel and warning screen |
| `app/src/lib/metadata/handlers.ts` (`handlePrivateClaim`), `app/src/app/api/circles/[vault]/private-claims/route.ts` | private claim |
| `app/src/lib/chain/starknetCircleService.ts` | private join, `returnPotToPrivate`, `readTokenBalance` |

## 3. What is hidden and what is not

| Hidden from public chain observers | Public on-chain |
|---|---|
| The link between the member's main wallet and the shadow account in the circle | The shadow address, its deployment and its token balance |
| Which shielded notes funded a contribution | Every vault call of the shadow account: join, confirmation, contributions, arrears, exit |
| The main wallet as transaction sender | Amounts (the fixed contribution, the pot, the open-note amount when the pot returns) |
| Who owns the open note that receives the pot | Timing of every action, the payout order and the dates |
| The member's viewing key and note state | The main wallet's own public actions: minting test tokens, shielding (deposit amount, time), unshielding |

Also **not hidden from**: the privacy wallet (it builds every action), its prover and relayer, the
deposit screening service (Elliptic screens depositors; with the `Delegated` policy the shadow address is
screened when the pot returns to an open note), the RPC provider (sees which addresses the browser
reads), and this app's server (sees the private claim and the IP; it never receives the main wallet
address). Shadow accounts give unlinkability against chain observers, not anonymity.

## 4. Limits and known risks

- **Untested with real wallets.** Ready and Xverse are named by the STRK20 docs; the shadow-account demo's
  own wallet matrix still marks most shadow-specific steps "UNTESTED". Zero-output invokes, custom tokens
  and fee behaviour must be confirmed by hand ([section 7](#7-manual-test-steps-sepolia-real-wallet)).
- **Fixed amount + fixed date.** Every member pays the same amount around the same deadline, so a shield or
  unshield of that amount near those dates can link a member. The UI warns; it cannot prevent it.
- **Fees.** Each private action costs a wallet fee paid from **shielded STRK** (observed on Sepolia: a
  2 STRK withdrawal to the relayer per transaction; pool `get_fee_amount` = 2·10^18). mUSDC has no market
  price, so the fee cannot be taken in mUSDC. A member needs shielded STRK for: join, confirm, every
  payment and the pot return.
- **Note maturity.** Shielded funds are spendable about 10 blocks after they arrive.
- **Viewing key.** Losing it can make shielded funds unreachable; leaking it exposes all private activity
  (not spending). The app never asks for it.
- **Names.** Private names are never verified; a member who joins privately with someone else's name could
  only be caught by the organizer checking outside the app (as for unverified names today).
- **Organizer, create circle, invite codes** stay on signing accounts. A private member who is also the
  organizer is out of scope.
- **Infrastructure changes.** If StarkWare replaces the anonymizer (it is replaceable) or moves the pool,
  the pinned checks stop private mode until the pins are updated and reviewed.
- **Discovery.** Wallets that only inject a legacy `window.starknet_*` object are not listed.
- **The leave screen** works for shadow accounts (same calls), but its exact-debt display is the existing
  A-1 logic; nothing private-specific was added there.

## 5. Token support check: can MockUSDC be shielded?

**Short answer: at the protocol level yes; in the wallets unverified.**

1. The Sepolia pool (v2.1) has **no token allowlist**: its ABI has no token registry or allowlist entry
   point, and `DepositInput` is just `{ token, amount }` (pulled with `transfer_from`, depositor screened).
2. Arbitrary test tokens were shielded on Sepolia: in the last 1.5 M blocks (to block ~18,929,200) the pool
   emitted `Deposit` for STRK (21), Sepolia USDC `0x0512fe…8343` (5) and **TZEC**, an 8-decimal test token
   (1); open notes and withdrawals also carried test tokens DIO, PTZC and LIL.
3. Our MockUSDC (`0x0073e6…71d0`, symbol `mUSDC`, 6 decimals) is a standard OpenZeppelin ERC-20 (snake and
   camel case, `transfer_from`, `approve`). It has never been deposited into the pool (no events).
4. Not verified: whether Ready or Xverse accept a dapp `deposit` of a token they do not list, whether they
   show its shielded balance, and whether they withdraw or open notes for it. The app offers a testnet
   "Shield test USDC" helper (Wallet API `deposit`) so this can be tested without the wallet's own token list.

**If the wallets refuse mUSDC — options (owner decision; nothing was deployed):**

- **A (preferred, no code change):** ask Ready / Xverse to allow custom tokens on Sepolia, or use a wallet
  build that does.
- **B (Owner action, new deployment):** deploy a **new CircleFactory instance bound to Sepolia USDC**
  `0x0512feac6339ff7889822cb5aa2a86c848e9d392bb0e3e237c008674feed8343` (already used in the pool; test
  funds from https://faucet.circle.com/). Same audited contract code, new constructor argument, new
  factory address and deploy block in the app config; the public test-mint button would not work (no
  public mint). Needs owner approval and the usual review.
- **C:** keep the public (Cartridge) flow for testing and run private mode only where a wallet supports mUSDC.

## 6. Evidence

Read on 2026-11-30:

- Docs: https://strk20.starknet.io/llms.txt and https://strk20.starknet.io/docs/llms-full.txt (Shadow
  Accounts, Deployed Contract Addresses checked 29 Sep 2026, Viewing Keys, Compliance, SDK pages).
- Starters: `starkience/strk20-shadow-account-starter` @ `f69489e` (WalletAccountV6, Wallet API 0.10.4,
  `get_shadow_accounts` resolution, zero-transfer no-op call, exact-0 collect policy),
  `starkience/shadow-account-demo` @ `bdb8ae6` (`docs/DX_FINDINGS.md`: wrong address recipe in the
  starknet.js guide, `NOT_REGISTERED` before registration), `Akashneelesh/strk20-starter-kit` @ `187fe78`
  (shield = Wallet API `deposit`).
- Anonymizer source: `starkware-libs/starknet-privacy` @ `11664fb`,
  `packages/shadow_account_anonymizer/src/shadow_account_anonymizer.cairo` (commitment formula,
  `PRIMER_CLASS_HASH`, `get_shadow_account`, `ZERO_BALANCE` / `NEGATIVE_DIFF` rules, delegated screening).
- Types: starknet.js 10.8.0 (`WalletAccountV6.strk20*`), `@starknet-io/types-js` 0.10.4 wallet API
  (errors 113 `USER_REFUSED_OP`, 118 `NOT_REGISTERED`, 119 `INSUFFICIENT_PRIVATE_BALANCE`, 120 `PRIVACY_LEAK`).
- Live Sepolia reads (ZAN RPC): pool class `0x6d163f2b…cf83`, `get_version` "2.1", not paused,
  `proof_validity_blocks` 450, `get_fee_amount` 2·10^18; anonymizer class as pinned,
  `get_privacy_contract` = pool, `get_shadow_account_class_hash` as pinned, pool screening policy for the
  anonymizer = 2 (`Delegated`); the three address fixtures in
  `app/src/lib/__tests__/strk20ShadowIdentity.test.ts`; pool event tallies of section 5.

## 7. Manual test steps (Sepolia, real wallet)

Needs: a desktop browser with **Ready** or **Xverse** (latest, Starknet Sepolia, STRK20 enabled), test STRK
from https://starknet-faucet.vercel.app/, and an organizer on a separate device or browser profile with the
normal passkey flow.

1. Run the app with private mode on, e.g. locally:
   `cd app && NEXT_PUBLIC_PRIVATE_MODE=1 NEXT_PUBLIC_WALLET_MODE=starkzap NEXT_PUBLIC_STARKNET_NETWORK=sepolia NEXT_PUBLIC_STARKNET_RPC_URL=https://api.zan.top/public/starknet-sepolia/rpc/v0_10 NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS=0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83 NEXT_PUBLIC_USDC_TOKEN_ADDRESS=0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0 NEXT_PUBLIC_VAULT_CLASS_HASH=0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511 npm run dev`
   (or a Netlify deploy preview with the same variables). Use a browser, not the passkey phone flow.
2. **Organizer (passkey, other profile):** create a 2-person weekly circle and copy the invite link.
3. **Member wallet prep:** in the wallet, fund the account with test STRK, then **shield some STRK** in the
   wallet (this registers the account in the pool). **Export and store the viewing key now.**
4. Open the invite link. In the **Private mode (beta)** panel: read the warning, tick, Continue; connect
   Ready/Xverse; **Use my private identity for this circle**. Expect a commitment request (no balance prompt).
   Note the shadow address shown.
5. Testnet tools: **Mint 1,000 test USDC to my wallet** (public tx from the main account), then **Shield
   test USDC** (e.g. 100). Record whether the wallet accepts the mUSDC deposit (section 5). Wait about
   10 blocks; **Check my private balance** should show the mUSDC and STRK.
6. Enter a display name and **Join privately**. Expect one wallet approval and a long proof (tens of
   seconds). On Voyager: the join transaction is from the relayer, the vault's `JoinRequested` member is the
   shadow address, and the main wallet does not appear.
7. **Organizer:** the request shows with a **Private member** badge; approve it, propose order and dates.
8. **Member:** confirm the order (private, no funds move). Organizer starts the circle.
9. **Member pays** round 1 (or the round where the member is a payer). On Voyager: a `Withdrawal` of exactly
   the contribution from the pool to the shadow address, then `approve` + `contribute` from the shadow
   address, plus the wallet's 2 STRK fee withdrawal.
10. When the member is the round recipient and the pot is released (by the last payer or the **Send pot**
    button), the dashboard shows the shadow's public balance. Tap **Return to private balance**; then
    **Check my private balance** shows the pot back in shielded mUSDC. On Voyager: `OpenNoteDeposited`
    with the pot amount; no address of the main wallet.
11. Negative checks: switch the wallet's account → private mode disconnects; reject a wallet prompt → "You
    cancelled the request"; try with too little shielded STRK → the private-balance message; reload → the
    same shadow address comes back for the same circle; a second circle gives a different shadow address.
12. Report the results (wallet name and version, each step pass/fail, transaction hashes) to the agent.

## 8. Owner actions

- Run [section 7](#7-manual-test-steps-sepolia-real-wallet) with Ready and with Xverse and report the results.
- Decide the token route if the wallets refuse mUSDC ([section 5](#5-token-support-check-can-mockusdc-be-shielded), option B needs a new factory deployment).
- Keep `NEXT_PUBLIC_PRIVATE_MODE` unset on any public deployment until the manual test passes and a second
  account has reviewed this branch (AGENTS.md: different-account review).

## 9. Tests

`app/src/lib/__tests__/strk20*.test.ts` (Vitest, mocked wallets, no network): flag matrix and pins;
nonce, commitment and live-pinned address fixtures; on-chain checks; action builders and the call guard;
shadow signer and Wallet API error mapping; Wallet Standard discovery and connection checks; panel steps;
private-claim server rules; private join, payment (incl. retry rules), confirmation and pot return through
`StarknetCircleService`; the private session end to end through the real starknet.js `WalletAccountV6`
layer with a mocked Wallet Standard wallet; warning-screen content and UI wiring.
