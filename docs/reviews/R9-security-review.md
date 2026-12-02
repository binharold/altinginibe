# R9: full security review (2026-11-30)

**Scope.** The whole repository on `main` at `a3c359b`, which includes PR #4 (date-locked `SavingsVault`), PRs #3, #5, #6 and #7 (languages, white-label, paymaster quota, e2e fixes) and the earlier STRK20 and audit follow-ups.

The review covered:
- `contracts/` (rotating and savings vaults, factory, mocks);
- `app/src` on the server side: API routes, metadata handlers, paymaster proxy and policy, rate limits, country gate, Netlify edge gate, security headers, stats;
- `app/src` on the client side: transaction building, wallet session policies, browser storage, DOM sinks, links;
- `scripts/` and the CI workflow;
- production npm dependencies;
- a search for committed secrets.

**Reviewer.** Claude (session `01HAjyFJKhrGMrKXVDDLr3NR`). This session wrote PRs #3 to #7, so this is **not** the independent different-account review that AGENTS.md requires for `contracts/`.

**Method:**
- Reading the code paths that touch money, signatures or trust boundaries.
- Targeted searches for dangerous sinks: `dangerouslySetInnerHTML`, `innerHTML`, `eval`, navigation sinks, `postMessage`, `Math.random`.
- `npm audit --omit=dev`, and a secret-pattern scan with `git grep`.
- A full `scripts/verify.sh` and `scripts/verify.sh e2e` run, including the savings devnet smoke and Playwright Chromium.
- For `SavingsVault`, the mutation check recorded in STATUS: 17 of 18 deliberate bugs were caught, and the 18th cannot be observed.

## Summary

| ID | Severity | Area | Finding | Status |
|---|---|---|---|---|
| R9-1 | **Medium** (testnet); must be fixed before mainnet | Passkey session policy | The Cartridge session pre-authorizes `token.approve` by method name only, so the session key can sign *any* spender and *any* amount without a passkey prompt. Cartridge 0.13.16 marks this policy form deprecated. | **Fixed in code** (see "Fix"); confirm on a phone |
| R9-2 | **Medium** (testnet) | Passkey session policy | The session also pre-authorizes `leave` (irreversible: the rotating vault forfeits the slot and keeps what was paid) and `confirm_order` (consent) without a passkey prompt. | **Fixed in code** for `leave`; `confirm_order` kept on purpose (see "Fix") |
| R9-3 | Low (known as A-5) | Headers | The script CSP is report-only and allows `'unsafe-inline'`. There is no nonce. It gives no defence in depth if an injection ever appears, and an injection is the precondition for R9-1 and R9-2. | Fixed behind a flag (2026-12-02): every page response carries a script policy with a fresh nonce and `'strict-dynamic'`, without `'unsafe-inline'`. It stays report-only until `CSP_SCRIPT_POLICY=enforce` is set after the phone test (DEPLOY.md, "Page script policy"). |
| R9-4 | Info | Headers | `X-Powered-By: Next.js` was sent. | **Fixed** (`poweredByHeader: false`) |
| R9-5 | Info (process) | Contracts | PR #4 (`SavingsVault`) was merged into `main` on 2026-11-30 without a recorded different-account review on GitHub. The class is **not deployed** anywhere, so no funds are at risk. | **Open**: independent review before any deployment |
| R9-6 | Info (known) | Dependencies | `npm audit --omit=dev`: 13 high findings, all from one root (`zod`) under `@cartridge/controller` → WalletConnect/Reown. They are browser-only, no server code imports them, and there is no upstream fix yet. | Open (upstream) |

There is no Critical or High finding in the code that holds or moves money. Contracts, server routes and client transaction building are unchanged in their safety properties (details below).

## R9-1: session `approve` is unbounded

- **Where:** `app/src/lib/wallets/starkzapWallet.ts:120-139` (`buildSessionPolicies`), policy `{ target: token, method: "approve" }` at line 128. It is passed to `sdk.connectCartridge({ policies })` (line 218) and `controller.updateSession(...)` (line 254).
- **Problem:** Cartridge session policies are checked per contract and method; for `approve` they accept an optional `spender` and `amount` (`ApprovalPolicy { target, spender, amount }` in `@cartridge/controller-wasm`). Without them, the session key signs `approve(spender, amount)` for any values, and session-covered calls run without a passkey prompt. Code running in the app's origin could approve an attacker and then `transfer_from` the member's whole token balance with no user interaction. That code could come from a future XSS, a compromised npm dependency or a malicious browser extension with page access. The app itself always approves exactly one contribution to the vault (`callBuilder.ts`, `assertExactApproveCall`), so normal use is safe. The weakness is what a compromised page could do.
- **Forward compatibility:** `@cartridge/controller` 0.13.16 logs `[DEPRECATED] Approve method without spender and amount fields will be rejected in future versions` for this exact policy. A future Cartridge upgrade could therefore break payments.
- **Why not fixed here:**
  - Starkzap 4.0.1 `connectCartridge` accepts only `Array<{ target, method }>`. Cartridge's array converter (`toSessionPolicies`) drops `spender` and `amount`, so the bounded form cannot be passed at connect time through Starkzap.
  - The object form (`{ contracts: { [token]: { methods: [{ entrypoint: "approve", spender, amount }] } } }`) can be passed to `controller.updateSession`, which the app already calls.
  - The passkey flow has never been tested on a real phone. Changing it blind risks breaking sign-in or gasless payment.
- **Recommended fix** (do it together with the phone passkey test):
  1. Connect without the generic `approve` policy.
  2. Add one approval policy per covered vault through `updateSession` with the object form: spender = vault, amount = that vault's `config().contribution`. Read the amount from the chain, not from metadata.
  3. Check on Sepolia that a contribution still runs gaslessly and without an extra prompt.
  4. Update `r9SecurityReview.test.ts` (it pins today's shape on purpose) and `r7Session.test.ts`.
  - Alternatively, connect through `@cartridge/controller` directly instead of Starkzap.

## R9-2: irreversible vault writes need no confirmation

- **Where:** same function, lines 134-137: every one of the 13 vault write entrypoints is in the session for up to 4 known vaults.
- **Problem:** `leave` during Active forfeits the member's payout slot, and contributions already paid are not refunded (by design, `docs/CONTRACT_INTERFACE.md` predicate 3). `confirm_order` records consent to a payout order. With the session, both run without a passkey prompt; only the app's own dialogs ask. Under the same precondition as R9-1, a compromised page could make a member leave silently.
- **Recommended fix:** drop `leave` (and consider `confirm_order`) from the session policies, so these calls always show Cartridge's confirmation.
- **Must check on Sepolia:** whether Cartridge still sponsors gas for a call outside the session policies. If it does not, these calls would need STRK.

## R9-3: CSP report-only (known A-5)

No injection point was found:
- React escapes all user data.
- The only `dangerouslySetInnerHTML` is the white-label palette CSS, built from a validated `#rrggbb` value.
- There are no navigation or `postMessage` sinks.
- Share links use fixed `https://wa.me`, `https://t.me` and `sms:` schemes with encoded text.

Enforcing a nonce-based script CSP remains the planned hardening after the phone test (A-5).

## R9-5: savings vault review

`SavingsVault` was written and self-tested in this session. Against the AGENTS.md checklist, no issue was found:
- no admin, sweep, redirect or early withdrawal;
- tokens leave only through `release_savings(member)`, to that member, for their own total, from `unlock_at` on;
- the reentrancy guard is on every write;
- balance deltas are checked exactly;
- the unlock date is bounded;
- 30 snforge tests pass, and the mutation check and the devnet end-to-end run both pass.

This does not replace the independent review. Do not deploy a savings factory before that review.

## Checked, no issue found

**Contracts**
- `CircleVault` and `CircleFactory` are byte-identical to the reviewed versions (F1, F3, R7, R8).
- `SavingsVault` is covered above.
- The factory token is fixed at deploy.
- `MockUSDC`'s public mint is testnet-only, and the UI gates it from mainnet.

**Metadata API**
- SNIP-12 signatures are verified by the account itself (`is_valid_signature`), with a freshness window, a replay guard per slot, and a fail-closed 503 on RPC errors.
- Invite codes are compared in constant time. Unknown vaults and wrong codes give the same 404.
- Verified names require an on-chain link (organizer, member or pending).
- Caps apply to claims and unverified claims.
- There is a 4 KB body limit, per-IP and per-vault limits, and `no-store`.
- There is no listing route.

**Paymaster**
- The SNIP-29 body is rebuilt from validated fields only, with a selector and vault allowlist and exact approve amounts.
- The upstream call has a timeout and secrets are redacted in logs.
- Per-IP and overall limits apply, plus the authenticated per-account quota (PR #6).
- It stays passive: no `PAYMASTER_API_KEY`.

**Country gate**
- The Netlify edge function strips client copies of its meta header and binds it to `x-nf-request-id`.
- The proxy fails closed without geo in production.
- Static exclusions are narrow.
- The live header-spoof test (N-2) is still an owner action.

**Client**
- The approve amount comes from the vault's on-chain `config()`.
- Vaults are accepted only after the pin check: class hash, factory registry, `factory()` and `token()`.
- Invite codes come from `crypto.getRandomValues`.
- Calendar text is escaped.
- Browser storage holds invite codes, display names and private-claim secrets, but no private keys. Cartridge keys stay in Cartridge's origin.
- Devnet keys are only reachable in devnet builds.

**New code from 2026-11-30**
- The locale is resolved only to supported values before the dynamic message import, and the `Accept-Language` length is capped.
- Brand name and colour are validated.
- The manifest route is static.
- Quota counting happens after signature verification.

**Infrastructure**
- CI has `permissions: contents: read`, all actions are pinned to commit SHAs, and there is no `pull_request_target`.
- Scripts use `umask 077` and keep keys under `~/.altinginibe-secrets/`.
- No secrets, `.env` files or personal paths are committed; only `app/.env.example`, with empty secret values.

## Fix (2026-11-30, on the owner's request)

The owner asked for R9-1 and R9-2 to be fixed in code now, before the phone test.

**R9-1: bounded approvals.** `buildSessionPolicies` no longer contains a method-level `approve`. In its place, `toControllerSessionPolicies` (in `app/src/lib/wallets/starkzapWallet.ts`) adds one `{ entrypoint: "approve", spender: <vault>, amount: <contribution> }` per covered vault, using Cartridge's object form of the session policies. Cartridge turns each entry into an `ApprovalPolicy` limited to that vault and that amount.
- The amount is the vault's on-chain `config().contribution`.
- An approval is added only after the vault passes the full pin check: class hash, factory registry, `factory()` and `token()`.
- A vault that fails the check, or cannot be read within 4 s, gets no approval. Paying into it then asks for the passkey.
- Starkzap 4.0.1 only forwards policies when `policies.length > 0`, and Cartridge's converter returns any non-array value unchanged. The object therefore carries a non-enumerable `length`: it passes Starkzap, reaches the Controller as is, and is never serialized.
- `Controller.updateSession` gets the same object.
- `r9SecurityReview.test.ts` pins this against the installed Starkzap 4.0.1 and Cartridge 0.13.16. It runs the real `toSessionPolicies`, `parsePolicies` and `toWasmPolicies` and checks three things: bounded ApprovalPolicies come out, there is no method-level `approve`, and there is no `leave`.

**R9-2: `leave` always asks.** `leave` is removed from the session (`SESSION_VAULT_METHODS`, 12 of the 13 vault writes), so Cartridge shows its confirmation for every exit.

`confirm_order` stays in the session on purpose:
- It is on every member's path to start, so removing it could cost gasless onboarding for everyone.
- It moves no money.
- The order it confirms comes from the circle's organizer, and the app shows that order before confirming.

**Keychain URL size.** Four vaults now give about 7.4 KB (it was about 6.8 KB), still under the 8 KB limit noted for `MAX_SESSION_VAULTS`.

**Still to confirm on a real phone** (Sepolia):
1. Sign-in works and the Cartridge session sheet lists the bounded approvals.
2. A contribution still runs gaslessly with no extra prompt.
3. `leave` now shows the Cartridge confirmation. If Cartridge does not sponsor a call outside the session, leaving needs a little test STRK; note the result.

## Next steps

1. Phone passkey test on Sepolia, including the three checks under "Fix" for R9-1 and R9-2.
2. Independent review of `SavingsVault` by a different account before any savings deployment (R9-5).
3. A-5 nonce CSP after the phone test (R9-3).
4. External human audit before mainnet (unchanged).
