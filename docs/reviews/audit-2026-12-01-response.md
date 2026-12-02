# Audit reports (2026-12-01): response

The owner passed on three PDF reports on 2026-12-01:

- **aq1** and **aq3** (the same text): a security and StarkWare Idea 13 fit report on `main` at
  `0db8ebf`, with findings G1 to G6 and an operations note.
- **aq2**: a full security audit of `main` at `e0f3917` plus PR #10, with findings Bulgu 1 to 12, an
  RFP table and product suggestions.

Each finding was checked against the code on `main` at `0db8ebf`. The fixes were merged into
`main` as `3500a83` ([PR #12](https://github.com/binharold/altinginibe/pull/12)). `contracts/` is unchanged.

Status words: **Fixed** (code and tests), **Partly** (what is left is stated), **Deferred** (reason
given), **Owner** (needs the owner, a device or a legal answer).

## aq1 / aq3

| ID | Finding | Verified in code | Status | Tests |
|---|---|---|---|---|
| G1 | A rejected applicant cannot apply again with the same account; stale names stay readable for invite holders. | Yes. The app claims the name before `request_join`, so the claim is unverified. `handleClaim` answered 409 "A verified name already exists" because the account's own old verified claim was still stored. The 409 has no `NAME_TAKEN` code, so `requestJoin` threw before sending `request_join`. The release added by PR #10 skips the writer's own claim. | **Fixed.** A valid signature from an address the chain no longer links replaces its own stale verified claim; the re-claim after `request_join` verifies it again. After a reject, a remove or a Forming leave, the app calls the new route `POST /api/circles/[vault]/claims/release` (3 tries). The server drops the name only after checking on-chain that the address is neither member nor pending. The organizer's, seed and unverified names are never touched. Product rule in [DECISIONS.md](../DECISIONS.md). | `auditG1Reapply.test.ts` (10). 4 fail with the old 409 rule. |
| G2 | Choosing a private wallet does not start a new identity generation when no wallet kind is set yet. | Yes. `connectPrivateWalletById` signed out only when `kind !== null`. A passkey sign-in still connecting has `kind: null`, so its late result could become the active signer while private mode connected. | **Fixed.** `beginPrivateWalletSelection()` starts a "private" generation at the click and signs the passkey or local wallet out at once. Late results are closed. | `auditG2PrivateSelection.test.ts` (3). The race test fails on the old code. Device test in both directions: **Owner**. |
| G3 | The total sponsor budget is per process; memory counting is allowed without proof of a single process. | Partly. The route's per-IP and per-minute overall limits already use Redis (memory fallback on errors), and the handler adds per-instance limits. There was no fail-closed total budget, and `PAYMASTER_ALLOW_SELF_HOSTED=1` allowed memory counting in a production build. | **Fixed.** A deployment-wide daily budget, `PAYMASTER_DAILY_EXECUTION_BUDGET` (default 500 per UTC day, 0 pauses), is counted in Redis only and only after the account's own quota passed. Memory counting is a local trial only (not a production build, never Netlify or Vercel). The provider's spend cap: **Owner**. | `auditG3PaymasterBudget.test.ts` (5 for G3). |
| G4 | Invites cannot be revoked and do not expire. | Yes. Only `add_code` exists; old codes stay valid. | **Deferred.** The invite code also lets existing members read names, so revoking it would cut them off. This needs a product decision: member access by signature, or a reviewed V2 contract with organizer-signed invite tickets. See [DECISIONS.md](../DECISIONS.md). | — |
| G5 | Script CSP is report-only; one Zod advisory in dependencies. | Yes (known as A-5, R9-3 and R9-6). | **Partly.** The CSP now has one source (Bulgu 6). The nonce-based page policy is in place (2026-12-02), report-only until `CSP_SCRIPT_POLICY=enforce` after the phone passkey test. Zod has no upstream fix yet. | `securityHeaders.test.ts`, `cspNonce.test.ts` |
| G6 | Region blocking depends on the web layer; token issuer powers; legal questions. | Not code. | **Owner** (live Netlify checks, token policy, counsel). | — |
| Ops | Paymaster: stop before RPC reads when passive. Metadata: combine and bound repeated re-checks. | Yes. | **Fixed.** A passive or disabled proxy answers 501 or 503 before the policy check. Concurrent link checks of the same holder share one pair of reads (single flight); blocked writes check holders one at a time. Not measured under load yet. | `auditG3PaymasterBudget.test.ts` (3 for the early exit). |
| Docs | The README still said "English UI today". | Yes. | **Fixed** (README). | — |

## aq2

| Bulgu | Finding | Verified in code | Status | Tests |
|---|---|---|---|---|
| 1 | The background name re-claim after `request_join` can stop on a phone; an unverified name disappears after an hour. | Partly. The re-claim signs in the background. The Cartridge session holds no message policy (`messages: []`), so Cartridge asks with its own prompt, which a phone may only show after a tap. Wallet errors are not retried. Not reproduced on a phone (none here). | **Partly.** A one-tap **Verify my name** button on the forming screen and, after start, on the circle dashboard (`VerifyMyName.tsx`, texts in English, Urdu and Tagalog). Not done without a phone test: a CircleAction message policy in the session (the keychain URL is already about 7.4 KB of about 8 KB with 4 vaults, and on-chain acceptance of session-signed messages is unverified) and reordering `request_join` (a signature after a transaction still has no tap). | `auditB1VerifyName.test.ts` (5) |
| 2 | Signature length: the paymaster accepts 128 felts, the account check and the metadata routes only 64. | Yes (`verify.ts:42`, `handlers.ts:177`, `paymasterPolicy.ts:23`). | **Fixed.** One constant, `MAX_ACCOUNT_SIGNATURE_FELTS = 128` (`signatureLimits.ts`). The metadata body cap is 4 KB plus room for a maximal signature. | `auditB2Signature.test.ts` (3) |
| 3 | The private-mode pre-check refuses names that the server would release. | Yes. `assertNameFreeForPrivateClaim` blocked on any verified or private holder, before the join. | **Fixed.** Holders the chain no longer links do not block. The organizer's and seed names, and an unreadable chain, still block. | `strk20PrivateService.test.ts` (+2) |
| 4 | U+202E and other direction controls are accepted in names; no `<bdi>` or `dir="ltr"` in the Urdu layout. | Yes. The validators removed only C0 controls. | **Fixed.** Both name validators refuse every direction control and the other invisible format characters, keeping ZWNJ, ZWJ, variation selectors and emoji tags. Reminder texts and calendar files strip them from older names. Names are in `<bdi>`; addresses and amounts are `dir="ltr"`. | `auditB4Bidi.test.ts` (5); `r7ServerXReview.test.ts` updated (a zero-width look-alike is now refused as an invalid name, 400) |
| 5 | The create-page recovery button is not idempotent (`BAD_MEMBER`). | Yes. A second `request_join` reverts with `BAD_MEMBER` (`circle_vault.cairo:504-507`). The button also asked for an extra name signature. | **Fixed.** `ensureOrganizerJoined` reads `is_member` and `is_pending` and sends only what is missing, with no name claim. Root cause of R8-BUG-02a on the create page. | `auditB5OrganizerJoin.test.ts` (5) |
| 6 | The CSP is defined twice (`netlify.toml` and `next.config.ts`); once enforced, the copies would block a custom RPC. | Yes. `netlify.toml` held a fixed report-only copy with `connect-src ... api.zan.top`. | **Fixed.** The report-only CSP has one source (`securityHeaders.ts`). `netlify.toml` keeps the static-safe headers and the RPC-free enforced CSP. | `securityHeaders.test.ts` updated |
| 7 | The Starkzap pass-through (non-enumerable `length`) is fragile. | Yes; this is by design (R9). | **Fixed (pinned).** Exact versions in `package.json` (Starkzap 4.0.1, Cartridge 0.13.16). The new test also checks the lockfile; `r9SecurityReview.test.ts` checks the installed code. Direct Controller integration waits for the phone test. | `auditB7Pins.test.ts` (1) |
| 8 | A passive paymaster still makes up to 5 RPC reads per POST. | Yes. | **Fixed** (see Ops above). | `auditG3PaymasterBudget.test.ts`; `paymaster.test.ts` Test 3 updated |
| 9 | After `reject_request` the same address can send `request_join` again (contract). | Yes (there is no `rejected` map). | **Deferred.** There is no funds risk, and any contract change needs a different-account review. A V2 invite ticket is noted (see G4). The app now handles re-application cleanly (G1). | — |
| 10 | Urdu and Tagalog screens show English dates. | Yes (hard-coded `en-US`). | **Fixed.** Every screen passes the active locale (`useLocale()`). Reminder texts stay English on purpose, with English dates. | `auditB10B11.test.ts` (2) |
| 11 | The keyring's code map is never pruned; HMAC on the edge meta header suggested. | Yes / suggestion. | **Fixed / Deferred.** At most 64 codes, least recently used first; the last-used and recent circles are never dropped. The HMAC is not added; reason in [DECISIONS.md](../DECISIONS.md). | `auditB10B11.test.ts` (2) |
| 12 | Old counts in STATUS, GRANT_DRAFT and README; no `SECURITY.md`. | Yes. | **Fixed.** STATUS is current, with the old merge log moved verbatim to [archive/STATUS-history.md](../archive/STATUS-history.md). README and GRANT_DRAFT are updated, and a root `SECURITY.md` is added. | — |

The aq2 product suggestions are not part of this change:

- the savings-vault UI;
- a USDC.e warning;
- e-mail sign-in;
- a keeper;
- a factory bound to Circle's Sepolia USDC;
- QR invites;
- V2 holdback or deposit models.

They are listed for the owner in [MORNING.md](../MORNING.md).

## Verification

- `scripts/verify.sh`: see [STATUS.md](../STATUS.md#latest-verified-results-main).
- The new G1 and G2 tests were also run with the fix switched off: they fail there.
