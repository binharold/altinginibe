# STRK20 private mode (beta)

**Status (2026-11-30):** beta, **Starknet Sepolia only**, off by default. Turn it on with
`NEXT_PUBLIC_PRIVATE_MODE=1` (exact value; also needs `NEXT_PUBLIC_WALLET_MODE=starkzap` and
`NEXT_PUBLIC_STARKNET_NETWORK=sepolia`). Member-only: organizers keep using a signing account.
The Cartridge passkey flow stays the default and is unchanged. **No contract changed**
(`contracts/` untouched) and nothing was deployed. **Not yet tested with a real Ready or Xverse
wallet** (only with mocked wallets in unit tests): see [Manual test steps](#7-manual-test-steps-sepolia-real-wallet).
The findings of the first code review (A1–A6, S1–S6, O1–O5) are fixed; see
[docs/reviews/PR1-strk20-review-response.md](reviews/PR1-strk20-review-response.md).
**Re-verified 2026-12-20** against the STRK20 docs and the Wallet API 0.10.4 types; see
[6.1](#61-re-verification-2026-12-20). Still not tested with a real Ready or Xverse wallet.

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
  wallets whose four Starknet features expose the methods starknet.js calls (`request`, `connect`, `on`,
  `disconnect`) are listed, and a wallet that lists its chains without Sepolia is left out (a wallet
  with no chain list stays; the network is checked on connect). These checks read only what the wallet
  published when it registered: no wallet request, nothing about the member. Legacy
  `window.starknet_*` injection is not scanned (shadow accounts need Wallet API 0.10.4, which only
  recent wallet-standard wallets expose).
- **Look-alike wallets (review A3):** wallet names are not unique, so a second wallet with the same
  name is never hidden. Every wallet object gets its own id for the page (`walletOptions.ts`, never
  derived from the name) and the app connects by that id. When two wallets share a name, the chooser
  shows a warning and the Wallet API id and version each one reports.
- Connect: the click re-checks the features and the chain list **before** a passkey or local wallet
  is signed out; a wallet that fails is refused with `PRIVATE_WALLET_UNSUPPORTED` and the current
  sign-in stays. Then `wallet_supportedWalletApi` must answer a list of strings that includes a version
  >= 0.10.4 (an answer in another form, or a failure that is not a Wallet API error, is
  `PRIVATE_WALLET_UNSUPPORTED`), `wallet_requestChainId` must be `SN_SEPOLIA`, then
  `WalletAccountV6.connect({ nodeUrl }, wallet)`. A wallet that reports 0.10.4 but does not implement
  the STRK20 methods is only found when the first STRK20 request fails. `strk20Balances` is never
  used as a probe (it asks the user to reveal balances); it only runs on the explicit
  "Check my private balance" tap.
- **Balance-read window (2026-12-19):** starknet.js 10.8.0 `strk20Balances(tokens)` sends no
  `valid_until`, so the wallet would pick its own authorization window. On the connected account only,
  the app sends `wallet_strk20Balances` itself with `valid_until` = now + 10 minutes
  (`BALANCE_READ_WINDOW_SECONDS`), so a tap does not leave a long-lived read permission behind. The
  account object stays the same; the request goes to the wallet's own `starknet:walletApi` feature.
- **Wallet API errors (2026-12-19):** every 0.10.4 error the STRK20 methods can return has its own
  message: `USER_REFUSED_OP` (113) "You cancelled the request"; `NOT_REGISTERED` (118);
  `INSUFFICIENT_PRIVATE_BALANCE` (119); `PRIVACY_LEAK` (120); `INVALID_REQUEST_PAYLOAD` (114)
  `PRIVATE_WALLET_BAD_REQUEST` ("could not process this private request, so nothing was sent");
  `NOT_ERC20` (111) `PRIVATE_TOKEN_UNSUPPORTED` (the wallet does not accept the circle token);
  `UNLISTED_NETWORK` (112) `PRIVATE_WRONG_NETWORK`; `API_VERSION_NOT_SUPPORTED` (162),
  `CHAIN_ID_NOT_SUPPORTED` (117) and the JSON-RPC code -32601 (method not found: a wallet that reports
  0.10.4 without the method) `PRIVATE_WALLET_UNSUPPORTED`. Codes are read from `code`, `data.code` or
  `cause.code`, or the exact `(NAME)` form; -32601 by code only. `UNKNOWN_ERROR` (163) keeps the contract
  and network mapping, because proof generation runs the calls and its message can carry a vault revert.
  All of these count as "not submitted" (no join retry, no release-free payment retry). Before this,
  114, 111 and -32601 showed "Something went wrong" and 112 showed a connection error.
- One identity at a time: connecting private mode ends a passkey or devnet session; signing in with
  the passkey or signing out ends private mode. An account or network switch in the wallet drops every
  private identity. A second tap on "Connect" while a connection is pending is ignored (review S3).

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
- **Checks before use (fail closed):** the anonymizer's class hash and pool binding must match the pins,
  and the anonymizer's own `get_shadow_accounts` view must derive the same address as this app for a
  fixed, meaningless probe (`partial = 0x1234`, `nonce = 0`): this checks the pinned Primer class and the
  formula on chain without revealing anything about any member (review A5). When the anonymizer registry
  already holds the commitment (`get_shadow_account`), it must equal the derived address. Any mismatch
  stops private mode before anything is sent. The infrastructure check is repeated at most every
  10 minutes (`INFRA_CHECK_TTL_MS`), not once per page.
- **No funding before deployment (review S4):** the join transaction deploys the shadow account (no funds
  move). Before **every** action that moves funds (a withdraw to the shadow account for a payment, or the
  pot collection) the session runs `beforeFundsMove`: same wallet and circle as when bound, the
  infrastructure check (TTL above), and the anonymizer registry must map this circle's commitment to
  exactly this derived, deployed address. Otherwise nothing is sent.
- **Bind requests are never dropped (review S2):** a bind that arrives while another one runs is queued;
  the latest circle wins.
- **One identity per circle within a connection (2026-12-19):** the session remembers, in memory and
  only for the current wallet connection, which full commitment each circle got. If the wallet returns
  a full commitment (compared as felts, so `0x04c0ffee` equals `0x4c0ffee`) or a shadow address that
  another circle of the same connection already uses, the bind stops before the commitment is recorded,
  before the anonymizer registry is queried with it and before a signer is published. Private mode then
  ends with `PRIVATE_IDENTITY_MISMATCH` through the normal teardown: the earlier and the new signer stop
  working, a queued bind is dropped, `binding` ends, and the local identity is cleared even if the
  wallet's disconnect fails. Nothing falls back to the public wallet. Rebinding the same circle (in any
  hex spelling) reuses its identity; A → B → A brings A's identity back. A late wallet answer for an
  older connection is ignored and never closes a newer one. The wallet account is checked again just
  before the signer is published. The nonce, `dapp_name`, derivation and pins are unchanged.
- **What is stored where:** the session keeps commitments and shadow addresses in memory only; after a
  reload the wallet is asked again. The only device copy is a **pending private name claim**
  (`pendingClaims.ts`, localStorage, namespaced per network and factory): circle, shadow address, chosen
  name, the random claim secret and the join transaction hash. It exists from just before the join until
  the server stored the name, normally a few seconds. It never holds the main wallet address, the
  commitment or the invite code. Correction to the first version of this document: the earlier code also
  wrote the private name next to the shadow address into the device name store; it no longer does.

### 2.4 Actions (`actions.ts`, `shadowSigner.ts`)

A `CircleSigner` implementation (`createShadowSigner`) wraps the existing call builders, so the
existing screens and `StarknetCircleService` flows work unchanged with `address = shadow address`.

| Member action | STRK20 actions sent to the wallet (`strk20InvokeTransaction`) |
|---|---|
| Join | `shadow_account_invoke([vault.request_join(), mUSDC.transfer(claim_proof_target, 0)])` (the zero-value transfer is the name-claim proof, section 2.5) |
| Confirm order / leave / release a payout | `shadow_account_invoke([vault.<call>])` |
| Pay a contribution | `withdraw(mUSDC, exactly one contribution, shadow)`, then `shadow_account_invoke([approve(vault, c), contribute(r)])` |
| Last payer of a round | same, with `release_payout(r)` appended (retried without it if proving fails, as for Cartridge) |
| Pay arrears | `withdraw(c)`, then `shadow_account_invoke([approve(vault, c), pay_arrears(r)])` |
| Return to private balance | `transfer(mUSDC, "OPEN", member's own account)`, then `shadow_account_invoke([release_payout(r) for owed rounds, or a zero self-transfer])` with `collect_policy: all` |
| Testnet: shield | `deposit(mUSDC, amount)` (from the member's main account, public) |

All invokes use `collect_policy: { type: "exact", amount: "0x0" }` when no open note is created. The
wallet adds its own fee action (a withdrawal of shielded STRK to its relayer).

**Call guard (least privilege, review A4):** a shadow signer refuses, before the wallet is asked, any
call except:

- the member's own writes to *its own* circle's vault: `request_join`, `confirm_order`, `leave`,
  `contribute`, `pay_arrears` and the permissionless `release_payout` / `settle_round`. Organizer
  writes (`approve_member`, `reject_request`, `remove_member`, `set_payout_order`, `start`, `cancel`) are
  refused even though the contract would refuse them too;
- `token.approve(its vault, amount)` with exactly three calldata felts and 0 < amount ≤ u128 (malformed
  amounts are refused, never guessed; review S6), at most once per bundle;
- `token.transfer(recipient ≠ 0, 0)`, the zero-value claim-proof marker, at most once per bundle.

So a shadow identity can never touch another circle (which would link circles on-chain), never move
tokens anywhere except into its own vault, never approve an unbounded amount. Organizer actions are not
offered either (the create page refuses private mode).

### 2.5 Display names: "Private member"

A shadow account has no keys (its class exposes only `execute`, `initialize`, `owner`, `upgrade`; no
`is_valid_signature`), so it cannot sign the SNIP-12 name claim. Signing with the main wallet is
**not** done, because it would hand the main-wallet ↔ shadow link to our server. Instead:

**Join-bound claim proof (review A1).** The shadow address, its commitment and the join transaction
are public once the account joined, so anyone holding the invite link could otherwise claim a
(write-once) name for the member before the member's own claim arrives. The claim is therefore bound to
a secret only the joining device knows (`claimProof.ts`):

1. Before the wallet prompt the client draws a random 248-bit `secret` and stores it with the chosen
   name in the pending-claim store.
2. The join bundle carries `mUSDC.transfer(target, 0)` with
   `target = poseidon(short_string("altinginibe:claim-proof:v1"), secret) mod 2^250`. No funds move and
   no name or personal data goes on-chain; the target does not reveal the secret.
3. Right after the SUCCEEDED receipt (first attempt at once, then 2, 5, 12 and 25 s; review O4) the
   client honors `Retry-After` on rate limits and posts `{ address, commitment, inviteCode, displayName, joinTx, claimSecret }` to
   `POST /api/circles/[vault]/private-claims`. It never fails the join.
4. The server (`handlePrivateClaim`) accepts it only when: private mode is on (else 404); the invite
   code matches; its own per-vault bucket `circles:privclaim:vault` (40/min) allows it after basic payload validation (review A6); the
   pinned STRK20 infrastructure still matches the chain; the anonymizer registry maps `commitment` to
   `address`; the receipt of `joinTx` is SUCCEEDED, contains the vault's `JoinRequested(member =
   address)` (only `address` itself can cause that event) and **exactly one** zero-value `Transfer` from
   `address`, whose recipient is the target of `claimSecret` (a second zero-value transfer, which anyone
   could add with `transfer_from(address, x, 0)` only inside the same transaction, makes the proof
   ambiguous and it is refused); and the address is still pending or a member. Answers: 403 while the
   join is not visible yet (the client retries), 422 for a proof that can never match, 503 "On-chain
   check temporarily unavailable" for any RPC failure (review S1; nothing is stored). The infrastructure
   check and positive registry answers are cached per server for 10 min / 60 s (review O5; a registry
   entry never changes once written, misses are not cached).
5. Stored as source `private`, `verified: false`, never expiring, with the proof transaction
   (`proofTx`, not part of the view). **Write-once**: nobody can rename a private member, the signed route
   cannot overwrite it, and the same proven claim sent again answers 200. Chain-linked like a verified
   claim, so it displaces unverified squatters on its name but never a verified, seed or private holder
   (409 `NAME_TAKEN`). The client checks the name list before sending the join.
6. **If the claim does not get through** (server down, page closed), the pending claim stays on the
   device. The panel then shows **Save my name** (no new transaction, no wallet prompt; after
   `NAME_TAKEN` another name can be entered). If the device does not know the join transaction yet, it
   finds it from the vault's `JoinRequested` events by checking the proof in their receipts. Pressing
   **Join privately** again after a closed page does not join twice: it only sends the claim. A failed or
   refused join keeps the same secret for the next attempt, so whichever join lands can be proven. If the
   pending claim is lost before the name is stored (storage cleared, another device), the member stays a
   Private member without a name. The panel shows the member's circle address so they can identify
   themselves to the organizer through a trusted channel. The browser removes pending claims older than
   30 days when the store opens.

**Names and privacy (review A2):** the name is shown next to the shadow address to everyone with the
invite link and to this app's server, so a real name, or one the member uses elsewhere, can undo the
unlinkability. The join step shows a nickname hint and a **Suggest a nickname** button (random
"Calm Otter 42" style names), and the warning screen says it.

UI: a violet **Private member** badge with the explanation that the name cannot be signature-verified.
Slot-1 warnings treat it as unverified. The organizer approves the request like any other matched
request and should confirm the person outside the app.

### 2.6 Warning screen

Shown before the first private connection on a device (versioned key
`altinginibe:private-mode-ack:v2`; v2 because the name item changed, so it is shown again), and on
request via "What stays public?". It needs a tick and covers: viewing-key backup (Ready: Settings →
account → Export viewing key; Xverse: Settings → Advanced → Export private viewing key), circle amounts
being public, fixed amounts and dates weakening privacy, **use a nickname** (unverified, cannot be changed
later, visible to invite holders and our server), who can still observe (wallet, prover, relayer, RPC,
our server), and testnet beta.

After the warning, the backup guidance stays on the panel while a privacy wallet is connected
(`PrivateViewingKeyBackup`, 2026-12-19; STRK20 docs: "Make backup guidance discoverable"): the same
Ready and Xverse export paths and a link to StarkWare's guide
(https://strk20.starknet.io/docs/viewing-keys). It has no input field; the app never asks for the key.
"Not a member of this circle" now says that each wallet account has its own private identity, so a
member who joined with another account in the same wallet knows to switch back.

**Shield amount (2026-12-19):** the testnet "Shield test USDC" tool asks for a second tap when the amount
is an exact multiple (1 to 30) of this circle's contribution (`shieldAmountMatchesContribution`). The
deposit leg is public, and a deposit of exactly N contributions shortly before a payment is the
"distinctive amount" pattern of the STRK20 privacy limits. The warning explains this; a second tap on the
same amount shields anyway.

### 2.7 Code map

| File | Role |
|---|---|
| `app/src/lib/strk20/config.ts` | flag, pinned Sepolia infrastructure, dapp name |
| `app/src/lib/strk20/shadowIdentity.ts` | nonce, commitment, address, on-chain checks (incl. the formula probe) |
| `app/src/lib/strk20/actions.ts` | STRK20 action builders and the least-privilege call guard (pure) |
| `app/src/lib/strk20/claimProof.ts` | claim secret, target, marker call and receipt check (browser and server) |
| `app/src/lib/strk20/pendingClaims.ts` | device store of pending private name claims |
| `app/src/lib/strk20/shadowSigner.ts` | `CircleSigner` for a shadow account (with the `beforeFundsMove` guard) |
| `app/src/lib/strk20/walletErrors.ts` | Wallet API error codes → `txErrors` keys |
| `app/src/lib/strk20/discovery.ts`, `walletOptions.ts`, `privateWallet.ts` | Wallet Standard discovery, wallet ids and duplicates, WalletAccountV6 connect |
| `app/src/lib/strk20/privateSession.ts`, `usePrivateSession.ts` | client session (connect, bind queue, funds guard) |
| `app/src/lib/strk20/privateTools.ts` | testnet tools (mint, shield, private balance read) |
| `app/src/lib/strk20/privateFlow.ts` | pure view model (panel steps, circle actions, balance key, nickname) |
| `app/src/components/private/LazyPrivateModePanel.tsx` | loads the panel chunk only when private mode is available (review O3) |
| `app/src/components/private/*` | panel, wallet chooser, Save my name, testnet tools, warning screen |
| `app/src/lib/metadata/handlers.ts` (`handlePrivateClaim`), `privateClaimChecks.ts`, `app/src/app/api/circles/[vault]/private-claims/route.ts` | private claim and its cached on-chain checks |
| `app/src/lib/chain/starknetCircleService.ts` | private join with proof, pending claim and retry, `returnPotToPrivate`, `readTokenBalance` |

**Loading and refresh (reviews O2, O3):** pages import only `LazyPrivateModePanel`, which renders nothing
and never fetches the private-mode chunk unless private mode is available. The header's sign-out uses the
general wallet session, not the private session module. The panel re-reads the shadow balance only when a
value that can change it changes (`shadowBalanceKey`: phase, membership, contributions, round
settlement and payouts) or after **Return to private balance**, not on every poll. **Return to private
balance** reads the fixed payout order (`proposed_schedule`) and only the member's own round(s), not every
round (review O1).

## 3. What is hidden and what is not

| Hidden from public chain observers | Public on-chain |
|---|---|
| The link between the member's main wallet and the shadow account in the circle | The shadow address, its deployment and its token balance |
| Which shielded notes funded a contribution | Every vault call of the shadow account: join, confirmation, contributions, arrears, exit |
| The main wallet as transaction sender | Amounts (the fixed contribution, the pot, the open-note amount when the pot returns) |
| Who owns the open note that receives the pot | Timing of every action, the payout order and the dates |
| The member's viewing key and note state | The main wallet's own public actions: minting test tokens, shielding (deposit amount, time), unshielding |
| The claim secret (only its one-way target is on-chain) | The zero-value claim-proof transfer in the join transaction |

Also **not hidden from**: the privacy wallet (it builds every action), its prover and relayer, the
deposit screening service (Elliptic screens depositors; with the `Delegated` policy the shadow address is
screened when the pot returns to an open note), the RPC provider (sees which addresses the browser
reads), and this app's server (sees the private claim, including the join transaction and the claim
secret, and the IP; it never receives the main wallet address). The display name is visible next to
the shadow address to everyone with the invite link and to our server (use a nickname). Shadow
accounts give unlinkability against chain observers, not anonymity.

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
  only be caught by the organizer checking outside the app (as for unverified names today). A private name
  cannot be changed after it is stored, and it is lost for good if the pending claim is lost first.
- **Claim-proof marker untested with wallets.** The join bundle's zero-value `transfer` to a hash-derived
  address has only been tested with mocked wallets. If a wallet refuses it (for example with
  `PRIVACY_LEAK`), the private join fails with that message; nothing is sent. This is part of the manual
  test (section 7).
- **Organizer, create circle, invite codes** stay on signing accounts. A private member who is also the
  organizer is out of scope.
- **Infrastructure changes.** If StarkWare replaces the anonymizer (it is replaceable) or moves the pool,
  the pinned checks stop private mode until the pins are updated and reviewed.
- **Discovery.** Wallets that only inject a legacy `window.starknet_*` object are not listed.
- **Shield-amount warning covers the app's tool only.** A member who shields in Ready or Xverse directly
  gets no warning from this app; the warning screen's amount-and-timing item is the only guidance there.
- **Repeated identities are caught only within one connection.** The check compares circles bound in
  the same wallet connection. A wallet that gave two circles the same identity in different sessions,
  tabs, devices or after a reload is not detected: on purpose, nothing is stored that could follow a
  member across sessions. The repeat has only been simulated with a mocked wallet; it was not observed
  in Ready or Xverse.
- **The leave screen** works for shadow accounts (same calls), but its exact-debt display is the existing
  A-1 logic; nothing private-specific was added there. Checked in the browser on 2026-12-20
  (`offPath.private.ts`): leaving in Forming withdraws the request, and leaving after start shows $0
  forfeited, $0 returned, the lost slot and the unpaid round, which the left member can still pay.
- **Leave, navigate, join again.** After a private member leaves while Forming, the page releases the old
  name on the server in the background (about 1 s later, retried). If the member leaves the page before
  that, the old name stays stored. Since 2026-12-20 a new private join from the same identity first asks
  the server to drop that earlier name (before `request_join`, while the chain links the identity to
  nothing; the server checks this on-chain itself), so the new join's claim stores the new name. If that
  release request fails, the join still goes ahead and the member keeps the first name, as before. Checked
  in the browser (`offPath.private.ts`, the background release blocked) and in
  `strk20PrivateService.test.ts`.
- **"Send pot" on the member's own round** (dashboard button, permissionless `release_payout`) puts the pot
  on the public shadow account and costs a private fee; **Return to private balance** then costs a second
  one. Return alone releases and collects in one transaction, so it is the cheaper path for one's own round.

### 4.1 Disclosure: what a member can show

The STRK20 pool has its own auditor key. **It is not ours**: this app cannot open shielded balances or
transfers for anybody, and we cannot answer a request for them. What this app offers instead is a record
that the **member** chooses to make and share (2026-12-22, `app/src/lib/disclosure/`, format and partner
check in [PARTNER_SDK.md](PARTNER_SDK.md#member-records)).

- **It links the member to the shadow address.** The file holds the circle's private (shadow) address,
  because that is the only address the vault knows. Whoever gets the file, and knows who sent it, can tie
  that person to everything the address did and will do in the circle. This cannot be undone. Private mode
  therefore asks for a separate tick that says so in plain words, before anything is read. The tick is
  asked again each time and is not stored.
- **The main wallet address is never in the file,** with or without the tick; the code that makes the file
  is not given it. The commitment, the nonce, the claim secret, the private name and the viewing key are
  not in it either.
- **One circle only.** Other circles use other shadow addresses, and the record does not mention them.
- **It shows the public side only:** what the vault recorded for the shadow address. It does not show how
  the payments were funded, the shielded balance, or what happened to the pot after it returned to the
  private balance.
- **The holder cannot prove control by a signature.** The shadow account has no `is_valid_signature`
  (section 2.5), so the usual "sign this message" check is not possible. This app offers no replacement.
  A company has to settle ownership in its own way or not rely on the record.
- **Voluntary.** It depends on the member. It is not a way for a company or an authority to obtain data
  without them, and we do not claim that it meets any legal or regulatory requirement.
- **Tested** with unit tests and, for normal accounts, on a local devnet. The private-mode path has not been
  run with a real Ready or Xverse wallet.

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
- Live Sepolia reads (ZAN RPC): pinned pool class `0x6d163f2b…cf83`, `get_version` "2.1", not paused,
  `proof_validity_blocks` 450, `get_fee_amount` 2·10^18; anonymizer class as pinned,
  `get_privacy_contract` = pool, `get_shadow_account_class_hash` as pinned, pool screening policy for the
  anonymizer = 2 (`Delegated`); the three address fixtures in
  `app/src/lib/__tests__/strk20ShadowIdentity.test.ts`; pool event tallies of section 5.

The client checks the deployed shadow account's class immediately before withdrawals or
pot collection. The cached infrastructure check also verifies the privacy pool class.
A class change pauses the affected private operation until the new implementation is reviewed.

### 6.1 Re-verification (2026-12-20)

Re-read: https://strk20.starknet.io/llms.txt, https://strk20.starknet.io/docs/llms-full.txt (Deployed Contract
Addresses, Starknet Wallet API, Shadow Accounts, Viewing Keys & Backups, Compliance & Auditing) and the
`@starknet-io/starknet-types-0104` 0.10.4 wallet-api types installed with starknet.js 10.8.0. Checked against the code:

| Item | Result | How |
|---|---|---|
| Sepolia pool and `ShadowAccountAnonymizer` addresses | match the contract-addresses page (checked there 29 Sep 2026) | docs; `strk20Config.test.ts` now pins every field of `STRK20_SEPOLIA` literally |
| Pool, anonymizer, Primer and shadow-account class hashes, STRK token | unchanged since 2026-11-30 in code; **not re-read live** (no Sepolia RPC reachable from the verification machine) | literal pin test; the app still checks the classes on-chain before use |
| `dapp_name` `altinginibe`, nonce tag and formula, address derivation | unchanged | literal nonce fixtures added to `strk20ShadowIdentity.test.ts` (the old test re-derived the nonce with the same constants: a narrower mask went unnoticed for one of the two fixture vaults; it now fails); address fixtures from the live anonymizer unchanged |
| Only the full commitment is requested | yes: one call site, always with the circle nonce | `strk20Session.test.ts` (every commitment request carries a nonce) |
| Wallet API error codes 111–120, 162, 163 | match `wallet-api/errors.d.ts` 0.10.4; every error each STRK20 method may return (per `methods.d.ts`) has its own message, except 163 `UNKNOWN_ERROR`, which on purpose goes through the contract and network mapping | `strk20WalletCompat.test.ts`, `strk20Wallet.test.ts` |
| Network checks | wallet chain checked on connect, on every bind, before every submit and after a balance read; Sepolia only | `strk20Wallet.test.ts` ("refuses any network but Sepolia", chain list and short-string forms), `strk20Session.test.ts` (silent network switch during the commitment, the registry lookup, the amount check and before a confirm or join) |
| No fallback to the normal wallet; never signs for the user | teardown clears the signer to none, never to the passkey; choosing the privacy wallet signs the passkey out first; a shadow signer cannot sign | `auditG2PrivateSelection.test.ts`, `strk20ShadowSigner.test.ts` ("cannot sign SNIP-12 messages"); browser `journey.private.ts` (refused prompt: no `wallet_addInvokeTransaction`), `walletCompat.private.ts` |
| Leaks: logs, URLs, analytics, error texts, storage | no analytics; no private value in a URL; UI shows translated keys only; client warnings carry a short vault address, counts and a reason enum; no app server code logs a claim field; private mode adds only the warning ack and the short-lived pending claim to localStorage (no main address, commitment or invite code) | code review; `strk20ClaimProof.test.ts` (stored fields); browser `journey.private.ts` (pending secret removed, main address in no store) |
| Viewing-key export paths (Ready, Xverse) | still match StarkWare's guide as read on 2026-12-20 | `strk20WalletCompat.test.ts` ("shows both wallets' export paths…") |

Everything that needs a real wallet stays open in [7.1](#71-open-points-only-a-real-ready-or-xverse-can-settle).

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
6. Enter a nickname (or tap **Suggest a nickname**) and **Join privately**. Expect one wallet approval and a
   long proof (tens of seconds). Record whether the wallet shows and accepts the two calls (`request_join`
   and a 0 mUSDC transfer: the claim proof). On Voyager: the join transaction is from the relayer, the
   vault's `JoinRequested` member is the shadow address, there is a `Transfer` of 0 mUSDC from the shadow
   address, and the main wallet does not appear. The name appears with a **Private member** badge within
   seconds.
   Optional: block `/api/circles/*/private-claims` in the browser's devtools before joining; after the
   join, unblock it and tap **Save my name** (no wallet prompt).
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
    same shadow address comes back for the same circle; a second circle gives a different shadow address;
    with two wallet extensions installed, both are listed (a warning appears only if they share a name).
    With two circles in one connection: bind circle A, then circle B, then A again; expect two different
    shadow addresses and A's address back at the end. If the wallet ever shows B the same shadow address
    as A, private mode must stop with "Your private identity for this circle could not be confirmed on-chain. Nothing was sent." and no wallet prompt.
12. Viewing-key backup and amounts (2026-12-19): after the warning, open **Back up your viewing key first.**
    on the panel, follow the path for your wallet and record whether the menu labels still match; the
    guide link opens StarkWare's page. In Testnet tools, shield exactly two contributions: a warning appears
    and nothing is sent until **Shield anyway**.
13. Report the results (wallet name and version, each step pass/fail, transaction hashes) to the agent.

### 7.1 Open points only a real Ready or Xverse can settle

Checked with mocked wallets and the local test wallet only; each needs the manual test above:

- **Balance-read window:** whether the wallet honours `valid_until` (10 minutes) or applies its own window,
  and whether a second tap within the window prompts again.
- **Error shapes:** which codes the wallets really return, and in which field (`code`, `data.code`,
  `cause.code`), for a refusal, an unreadable request (114), a token it will not shield (111), a missing
  method (-32601) and the wrong network (112 / 117).
- **mUSDC:** whether the wallets accept a dapp `deposit` of mUSDC and show its shielded balance (section 5);
  a refusal should now read "does not accept this circle's test USDC".
- **Shadow-account steps:** the zero-value claim-proof transfer in the join bundle, `exact 0x0` and `all`
  collect policies, and the wallet's own fee action.
- **Change events:** a multi-account or multi-chain wallet (Xverse also holds Bitcoin accounts) must not
  emit a "change" whose first account is not the connected Starknet account; if it does, private mode
  disconnects (safe, but annoying).
- **Viewing-key export paths:** the menu labels in the warning and the backup panel follow StarkWare's
  guide as read on 2026-12-19; wallets may move them.
- **Off-path money flows (2026-12-20, `offPath.private.ts`):** whether the wallet answers
  `INSUFFICIENT_PRIVATE_BALANCE` before proving when shielded mUSDC or the STRK fee is short; `pay_arrears`
  and `leave` through a real shadow account; `transfer OPEN` + `release_payout` with `collect_policy: all`
  in one transaction; a second `request_join` by an already deployed shadow account after a Forming leave;
  a late payment proven shortly before `closes_at` and included after it (expected: the vault reverts
  `WRONG_ROUND` and nothing is paid).
- **Wallet API version pinning:** the app accepts any reported version >= 0.10.4 and sends no
  `api_version` (starknet.js 10.8.0 does not). A wallet whose default is a newer version with other
  request shapes could refuse the request, for example with `INVALID_REQUEST_PAYLOAD`, which now has its
  own message.

## 8. Owner actions

- Run [section 7](#7-manual-test-steps-sepolia-real-wallet) with Ready and with Xverse and report the results.
- Decide the token route if the wallets refuse mUSDC ([section 5](#5-token-support-check-can-mockusdc-be-shielded), option B needs a new factory deployment).
- Keep `NEXT_PUBLIC_PRIVATE_MODE` unset on any public deployment until the manual test passes and a second
  account has reviewed this branch (AGENTS.md: different-account review).

## 9. Tests

`app/src/lib/__tests__/strk20*.test.ts` (Vitest, mocked wallets, no network): flag matrix and pins (every
`STRK20_SEPOLIA` field and two per-circle nonces as literals, 2026-12-20);
nonce, commitment and live-pinned address fixtures; on-chain checks including the live formula probe;
action builders and the least-privilege call guard; shadow signer, its funds guard and Wallet API error
mapping; Wallet Standard discovery (same-name wallets), wallet ids and connection checks; panel steps,
balance key and nickname; claim proof, pending-claim store and the server's cached checks
(`strk20ClaimProof.test.ts`); private-claim server rules (proof, 403/422/503, own rate-limit bucket,
idempotency, write-once); private join with proof, retry, Save my name, NAME_TAKEN, no double join,
payment (incl. retry rules), confirmation and pot return (own round only) through `StarknetCircleService`;
the private session end to end through the real starknet.js `WalletAccountV6` layer with a mocked Wallet
Standard wallet (TTL re-check, undeployed account, bind queue, double connect, balances that cannot be
read; one identity per circle: A → B → A, the same circle in another hex spelling, a repeated full
commitment sequentially, queued and in an equivalent hex spelling, a failing wallet disconnect, a late
answer after reconnecting, a fresh connection, an account switch while the commitment is pending);
warning-screen content, wallet chooser, Save my name and lazy-loading wiring.

`app/e2e/private/journey.private.ts` (Playwright, Chromium, `scripts/verify.sh browser`): the whole member
journey in the real app against the real circle contracts on a local devnet, with synthetic values only.
Invite link → warning → wallet → this circle's private identity → testnet mint and shield → join with a
nickname (join-bound claim proof) → after a reload, reconnect to the same identity → confirm order and
dates → receive the first pot (released by the last payer's transaction) → return it to the private balance
→ a refused wallet prompt (nothing paid, no fallback to the normal wallet) → pay round 2 with the exact
amount. It also checks that the main wallet address is in no vault event, no shadow-account call and not
in this app's metadata store, that the pending claim secret leaves the device once the name is stored, and
that the app never asks for private balances on its own.

`app/e2e/private/offPath.private.ts` (same set-up, 2026-12-20): the private member's money paths off
the happy path. (1) Late and arrears: round 1 is closed by a keeper with the private member unpaid; the
arrears button asks the wallet for `withdraw(exactly one contribution)` + `[approve, pay_arrears(1)]`;
with only 1 test mUSDC shielded the wallet answers `INSUFFICIENT_PRIVATE_BALANCE` (119), the page says
"Not enough private balance", nothing reaches the vault or the shadow account, there is one wallet
request and no fallback; after shielding more, the same button pays exactly one contribution to round 1's
recipient. (2) Round 2 (the private member's pot) closed by a keeper but not released: **Return to
private balance** sends `transfer OPEN` + `[release_payout(2)]` with `collect_policy: all`, the pot ends in
the private balance and nothing stays on the shadow account. (3) The other member's later arrears for
round 2 go straight to the shadow account; **Refresh circle** shows them and the return collects them
(this failed before the 2026-12-20 fix of `shadowBalanceKey`, which did not change when an existing
contribution flipped to paid). (4) A late contribution (after the deadline, within the grace period) that is
the last payment of the final round: `[approve, contribute, release_payout]`, late flag on-chain, circle
Completed. (5) Exit: a refused leave prompt sends nothing; leaving in Forming withdraws the request; the
stale name is released and the same identity joins again with a new nickname; after start the member leaves
with round 1 unpaid (A-1 terms shown), its slot is forfeited, round 2 is no longer owed, and the left
member still pays round 1 (last payer, releasing the organizer's pot). Both tests check that the main
account appears in no vault event, shadow-account call or server record.

`app/e2e/private/walletCompat.private.ts` (same set-up, 2026-12-19): the viewing-key backup panel after the
warning (both export paths, StarkWare link, no input field); a shield of exactly two contributions waits
for a second tap and sends nothing before it, a non-multiple shields at once; the balance read happens only
on the tap and carries `valid_until` within 10 minutes; a wallet that answers the join with
`INVALID_REQUEST_PAYLOAD` shows "could not process this private request", nothing reaches the vault, the
normal wallet is never used, and the next tap joins. Unit tests for the same points:
`app/src/lib/__tests__/strk20WalletCompat.test.ts`.

How it runs without the real STRK20 contracts (`app/e2e/private/strk20Proxy.mjs`, `testWallet.ts`):
devnet runs with the Sepolia chain id; a local JSON-RPC front answers only the pinned infrastructure reads
(anonymizer, pool and shadow-account class hashes, `get_privacy_contract`, the address-formula probe and
`get_shadow_account`) and maps the derived shadow address to a devnet stand-in account in reads. Because
the payout order is shown with the shadow address, the front answers the vault's `order_hash` for the
order as shown, and only when devnet's stored hash matches devnet's own `proposed_schedule` (the app's
proposal check stays unchanged). A test wallet in the page speaks the Wallet API (`wallet_strk20ShadowAccountCommitment`,
`wallet_strk20InvokeTransaction`, …) and runs each private action as the stand-in on devnet: a withdraw is
a mint of the exact amount in the same transaction, an open note is the calls followed by a sweep, and the
shielded balance is a ledger. What it does not prove: the real pool, proofs, fees, screening, the real
shadow-account class or Ready and Xverse themselves (section 7 stays the manual test).
