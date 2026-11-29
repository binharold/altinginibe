# F2-REV: independent review of the Phase 2 app

- Reviewer branch: `ai-panel/16786e4e-2-2`, started from `main` at `b85b80e`, then `git merge ai-panel/16786e4e-1-1` (app wiring) and `git merge ai-panel/16786e4e-1-2` (devnet and demo scripts). Both merges were clean.
- Author of the reviewed code: a different account (F2-A / F2-B). The reviewer edited only `app/**` and this file.
- Sources: `docs/CONTRACT_INTERFACE.md`, `docs/archive/notes/f2-app.md`, AGENTS.md red lines and trust boundary.
- Date: 2026-11-29.

## Summary

| Severity | Found | Fixed in this branch | Left (documented) |
|---|---|---|---|
| important | 4 | 4 | 0 |
| minor | 12 | 4 | 8 |
| ok | 9 checklist items had no defect beyond the rows below | n/a | n/a |

The 4 important findings and 4 of the minor ones are fixed. Each fix has at least one test in `app/src/lib/__tests__/f2ReviewFixes.test.ts`. Where on-chain behaviour matters, the fix is also covered in `circleFlow.devnet.test.ts`.

## Findings

| ID | Checklist item | Severity | Finding | Evidence (before fix) | Status |
|---|---|---|---|---|---|
| F2R-01 | 2 | important | The app never checked the RPC's `starknet_chainId`. The devnet wallet was gated only by the env flag plus `devnet_getConfig`. A devnet node started with `--chain-id MAINNET` was accepted, and a `sepolia` build pointed at a mainnet RPC would have read and written mainnet state. | `app/src/lib/wallets/devnetWallet.ts:44-52` (no chain id), `app/src/lib/services.ts:39`, `app/src/lib/metadata/server.ts:39` and `app/src/lib/paymasterHandler.ts:75` used an unguarded `createChainRpc` | **fixed** |
| F2R-02 | 4 | important | The metadata store lost updates. `handleClaim` and `handleRegister` did `get`, then changed the record, then `put` the whole record. The queue serialised only the `put`. Two concurrent claims each wrote their own copy, so one member's name was silently dropped. The 64-claim cap could also be overshot. | `app/src/lib/metadata/handlers.ts` (claim: `record.claims[address] = …; await deps.store.put(record)`), `app/src/lib/metadata/store.ts:52-63` | **fixed** |
| F2R-03 | 7 | important | Last-payment fallback. After any failure of the `[approve, contribute, release_payout]` bundle, the service resent `[approve, contribute]` without first asking the chain. Two cases went wrong. (a) The receipt wait failed after the bundle was included: the retry reverted with `ALREADY_PAID` and the UI showed an error for a payment that had succeeded. (b) Genuine `ALREADY_PAID` or `INSUFFICIENT_BALANCE` failures caused a pointless second wallet prompt. There was no double charge, because each bundle is atomic and `contribute` refuses a second payment, but the UI state was wrong. | `app/src/lib/chain/starknetCircleService.ts` `payContribution` catch block | **fixed** |
| F2R-04 | 9 | important | Deadlines appeared under the label "Due in your local time" but were rendered in the circle's home timezone. The payout month in the summary line also used the home zone. For a member in another zone the shown time and the date the contract enforces could differ by hours, or even by a day or month at month ends, which can lead to late payments. This also contradicted DECISIONS line 27 ("rendered in the user's local timezone"). | `app/src/components/HomeDashboard.tsx:121,129,133,157,501`, `app/src/components/FormingConfirmationPanel.tsx:213`, `app/messages/en.json` `home.deadlineLabel` | **fixed** |
| F2R-05 | 4 | minor | There was no replay guard beyond the ±10-minute freshness window. Within the window, the same signed register or claim could be submitted again, and an older register could roll back a newer one, for example an invite code change. | `handlers.ts` `checkFreshness` only | **fixed** |
| F2R-06 | 12 | minor | Invite codes are bound to one device. On a second device the organizer cannot share an invite and sees no names. | `app/src/components/InviteView.tsx:47` | **fixed** (see design below) |
| F2R-07 | 4 | minor | A counterfactual account (for example a first-time Cartridge user) signs its claim before `request_join` deploys it. The claim is then stored as "unverified" for good, and anyone with the invite code can overwrite it. | `starknetCircleService.ts` `requestJoin` | **fixed**: the claim is signed again after the join transaction |
| F2R-08 | 3 | minor | `generateInviteCode()` fell back to `Math.random()` when `crypto.getRandomValues` was missing. The invite code is the only secret behind invite-only access. | `app/src/lib/mock.ts:55-63` | **fixed**: now throws |
| F2R-09 | 1 | minor | The paymaster rate limiter is keyed on the first `x-forwarded-for` value, which a client can set when the app does not run behind Vercel. | `app/src/lib/paymasterHandler.ts:30-36` | left: only matters once sponsorship is on and the app runs off Vercel; there the platform sets the header |
| F2R-10 | 3 | minor | `decodeURIComponent(vault)` in the three `[vault]` routes throws `URIError` on a malformed `%` sequence. The result is a generic 500 that leaks nothing. | `app/src/app/api/circles/[vault]/*/route.ts` | left: cosmetic |
| F2R-11 | 3 | minor | `loadWithCode` returns early for an unknown vault before hashing the code. The timing difference could in theory show whether a vault has metadata. Vault existence is public on-chain anyway, and the code itself is compared in constant time. | `handlers.ts` `loadWithCode` | left: negligible |
| F2R-12 | 4 | minor | `JsonFileMetadataStore` serialises writes inside one Node process only. Several server processes sharing the file would race. It does not persist on Vercel. | `store.ts` | left: already a morning item in `docs/archive/notes/f2-app.md` (persistent free store before Vercel) |
| F2R-13 | 8 | minor | `payoutReleased` is derived as `settled && payoutOwed == 0 && total > 0`. When C-01 netting moved the whole pot to earlier rounds, the round shows "released" although nothing went out to its recipient. | `starknetCircleService.ts` `readDetails` | left: read `PayoutReleased` events in Phase 3 |
| F2R-14 | 3 | minor | Anyone with the invite code can set an "unverified" display name for any undeployed address. The UI tags such names as unverified and the organizer approves by on-chain address. | `handlers.ts` `handleClaim` | left: inherent to counterfactual accounts; F2R-07 makes real members verified |
| F2R-15 | 2 | minor | In a build where `NEXT_PUBLIC_STARKNET_NETWORK` is **unset** (mock default), the bundler cannot drop the devnet branch. The devnet wallet module is emitted but never runs, because the runtime check returns `null`. In a Sepolia build it is removed (measured, see below). | `app/src/lib/wallets/session.ts` `loadDevnetModule` | left: unreachable; no keys are bundled in any build |
| F2R-16 | 7 | minor | Spec tension already reported by the author. CONTRACT_INTERFACE predicate 6 says to keep release in a separate transaction, while AGENTS.md says the last payment releases the pot in the same bundle. The app bundles only when the release cannot revert for netting reasons, and falls back without release. | `docs/archive/notes/f2-app.md` finding 1 | resolved by F2-INT clarification of CONTRACT_INTERFACE predicate 6 |

### Checklist verdicts

| # | Item | Verdict |
|---|---|---|
| 1 | Trust boundary | **ok**. No route signs for users. `/api/paymaster` only forwards policy-approved requests (`paymasterHandler.ts:157-176`). The metadata routes only verify signatures. `PAYMASTER_API_KEY` and `PAYMASTER_URL` are read only in `paymasterHandler.ts:20-28`, which has no `NEXT_PUBLIC_` alias. Measured: a Sepolia build with canary values `PAYMASTER_API_KEY=CANARYKEY_f2rev_9d1e` and `PAYMASTER_URL=https://canary-paymaster.invalid/f2rev` had 0 files in `.next/static` matching `CANARYKEY_f2rev`, `canary-paymaster`, `PAYMASTER_API_KEY`, `PAYMASTER_URL`, `private_key`, `devnet_getPredeployedAccounts` or `devnet_getConfig`. Long hex values in the bundle are library constants and our fixture addresses (`…cafe`, `…dead`). Minor: F2R-09. |
| 2 | Devnet wallet only on devnet | **important → fixed** (F2R-01). Now: build flag `devnet` **and** `devnet_getConfig` **and** `starknet_chainId != SN_MAIN`. Every app, server and paymaster read goes through `withChainGuard`, which refuses SN_MAIN everywhere and requires SN_SEPOLIA for `sepolia`. Keys are fetched at runtime and kept in memory, never bundled. Measured: a devnet build contains the devnet wallet module (1 file); the Sepolia build contains none (0 files). Mainnet as a network name is still refused at config time (`network.ts` `resolveSupportedNetwork`). |
| 3 | Invite-only | **ok**. `GET` on `/api/circles`, `/view`, `/claims` and the new `/codes` returns 405. The store has no list or search method. The code travels in the URL fragment (`#t=`) and in the POST body, never in a query string. It is compared as SHA-256 with `timingSafeEqual`. The only `console.*` calls are the paymaster upstream errors (redacted), the seed-file loader and country-list warnings; none logs a code. A wrong code and an unknown vault both return `404 {"error":"Not found."}`. Measured over HTTP: wrong-code view returned 404 `Not found.` Minor: F2R-08 (fixed), F2R-10, F2R-11, F2R-14. |
| 4 | Metadata API | **important → fixed** (F2R-02). The SNIP-12 domain has name, version, `chainId` from the RPC and revision 1. The message binds action, vault, a payload hash of the exact fields, and `issued_at`. The signer must equal `vault.organizer()` for organizer writes. Bodies are capped at 4 096 bytes, names at 40 or less with filtered content, signatures at 64 felts or fewer, and claims at 64 per circle. There is no path traversal: the file path comes only from env and record keys are normalised hex felts. Minor: F2R-05 and F2R-07 (fixed), F2R-12. |
| 5 | Country blocking | **ok**. The default is `IN,GH,ZA` (`countryBlock.ts:1`), configurable through `BLOCKED_COUNTRIES`. The proxy matcher covers all pages and `/api/**`; `chainGates.test.ts` discovers every route, and the new `/codes` route passes it. The geo header is trusted only when `VERCEL=1`. A missing header in production means **block** unless `GEO_MISSING_POLICY=allow` (documented in `countryGate.ts:10-14`). Measured: without Vercel, a spoofed `x-vercel-ip-country: IN` was ignored, as designed. Direct RPC or contract access cannot be geo-blocked by an app; that is out of scope. |
| 6 | F1-03 | **ok**. `is_pending` is read only inside `if (phase === "Forming")` (`starknetCircleService.ts`, `readDetails`). The unit test asserts that it is not called in Active. `NOT_IMPLEMENTED` appears in `app/` only in the drift test that asserts it is absent. |
| 7 | Last-payment flow | **important → fixed** (F2R-03). The approve is exactly one contribution, built immediately before `contribute` or `pay_arrears` (`callBuilder`). `release_payout` is appended only for the last payer of the head round with a positive predicted net (C-01). `settle_round` is not needed in the bundle: a filling `contribute` closes the head round itself (predicate 5). After a failure: `has_paid` is checked first, so an existing payment is shown as paid; contribution-side errors are not retried; release-side errors are retried once without release. Release stays retryable through the "Release payout" button, which anyone can use. |
| 8 | Amounts | **ok**. Values are parsed and formatted as strings and bigint (`dates.ts` `parseUsdcAmount` / `formatUsdcAmount`, with no float and trailing zeros trimmed, never rounded). The u256 low/high split is `& (2^128-1)` and `>> 128`. Pot = `required_payers × c`, or `payout_owed` after settlement. Minor: F2R-13. |
| 9 | Time zones | **important → fixed** (F2R-04). Instants come from the contract (`round_info`, `proposed_schedule`). Rendering only formats them through `Intl.DateTimeFormat` and does no date arithmetic. The viewer's zone is primary and the home-zone time is added when it differs. Month-end cases are tested. |
| 10 | Email login | **ok**. A disabled "Email sign-in (coming soon)" button is shown in chain modes, because no email signer was confirmed in which neither we nor a third party can sign. Mock mode is labelled "Simulated". |
| 11 | Red lines | **ok**. The only `%` wording is "never a percentage of the pot". The only randomness is the invite code; the payout order comes from the organizer's proposal plus on-chain confirmations. There is no bid, yield or listing UI, and no admin, rescue or sweep call in `callBuilder` or the UI. `securityBoundaries.test.ts` test 22 still passes with the new strings. |
| 12 | Device-bound invite codes | **minor → fixed** (F2R-06), design below. |

## What was fixed, and the test for each fix

| Fix | Code | Tests |
|---|---|---|
| F2R-01 chain-id guard | `contract/network.ts` `assertChainIdAllowed`; `chain/rpc.ts` `withChainGuard` and `createGuardedChainRpc`, used by `services.ts`, `metadata/server.ts` and `paymasterHandler.ts`; `wallets/devnetWallet.ts` `isDevnetAvailable` checks `starknet_chainId`; `wallets/session.ts` loads the devnet module only through a dynamic import behind the literal `devnet` flag | `f2ReviewFixes.test.ts` "F2R-01" (7 tests: mainnet and sepolia rules; zero reads on mainnet; single check; metadata fails closed; devnet node with the MAINNET id refused; sepolia build refused; no static import of the devnet module). The devnet integration test now runs on `createGuardedChainRpc` and asserts that the node's chain id is not mainnet. |
| F2R-02 atomic store | `metadata/store.ts` `update()` with `SerialQueue` (memory and JSON file); register, claim and add-code use it | "F2R-02": 12 simultaneous claims kept in the memory and JSON file stores; an organizer update racing a claim keeps both |
| F2R-03 payment fallback | `starknetCircleService.ts` `payContribution`, `alreadyPaidResult`, `CONTRIBUTION_FATAL_ERRORS`; `circleService.ts` `alreadyOnChain` | "F2R-03" (5 tests: receipt lost after inclusion means paid and 1 tx; `ALREADY_PAID` means paid and 0 retries; `INSUFFICIENT_BALANCE` not retried; `TOKEN_FAILED` retried once without release with approve = 1 000 000; a failed retry surfaces the error). Devnet: a raw second `contribute` still reverts with `ALREADY_PAID`; `payContribution` returns `alreadyOnChain` and the balance is unchanged. |
| F2R-04 viewer time zone | `dates.ts` `formatDeadlineForViewer` and `resolveViewerTimeZone`; HomeDashboard and FormingConfirmationPanel; `home.circleTimeLabel` | "F2R-04": Istanbul 00:30 on 1 Mar is New York 16:30 on 28 Feb; month mapping at a UTC month boundary; source guard against home-zone rendering under the "local" label |
| F2R-05 replay guard | `handlers.ts` `isReplay`, `organizerIssuedAt`, per-claim `issuedAt` | "F2R-05": the same register twice gives 409; an older one after a newer gives 409; a replayed claim gives 409 and a newer claim gives 200 |
| F2R-06 second-device code | `POST /api/circles/[vault]/codes` → `handleAddInviteCode`; `StarknetCircleService.addDeviceInviteCode`; InviteView "Create an invite link on this device" | "F2R-06" (4 tests: new and old codes both work; claim through the new code; non-organizer 403; forged 401; replay 409; cap 429; unregistered 404; service keeps the code only in the local keyring; GET 405). Devnet: a second-device service with an empty keyring is refused for a non-organizer and succeeds for the organizer, and both codes then work against the real vault. |
| F2R-07 re-verify claim | `requestJoin` signs again after `request_join` when the first claim was unverified | "F2R-07": the account is deployed by the join transaction and the claim ends up `verified: true, source: "signature"` |
| F2R-08 CSPRNG only | `mock.ts` `generateInviteCode` | "F2R-08": throws without `crypto` and never calls `Math.random` |

### Device-bound invites: design used (item 12)

- The server still stores only SHA-256 hashes and never a code, so no "recover my code" path exists.
- The organizer, on any device, signs SNIP-12 `CircleAction{action:"add_code", vault, payload=keccak({inviteCodeHash}), issued_at}`. The server checks the vault pin, `signer == vault.organizer()`, the signature, freshness and replay. It then appends the hash to `extraInviteCodeHashes` (at most 4). The code itself stays in that device's local keyring.
- Old links keep working, so members are not cut off. Invite-only is unchanged: only the on-chain organizer can add a code, there is still no listing, and every code is a fresh 128-bit CSPRNG value.
- Future, not built: revoking a leaked code. This needs an organizer-signed `remove_code`, plus a way for members who used that code to re-enter a new one.

## Real command results (2026-11-29, this branch)

| Command | Result copied from output |
|---|---|
| `cd app && npx vitest run` | `Test Files 14 passed (14)`, `Tests 136 passed (136)` |
| `scripts/verify.sh` (before the F2R-08 commit) | `PASS` contracts fmt, build, snforge (`Tests: 74 passed, 0 failed, 0 ignored, 0 filtered out`); `PASS` app lint, typecheck, `npm test` (`Tests 135 passed (135)`), build; `RESULT: OK` |
| `scripts/verify.sh e2e` | `PASS e2e: scripts/devnet-smoke.sh`, `PASS e2e: deploy-testnet.sh`, `PASS e2e: scripts/demo-seed.sh`, `PASS e2e: app devnet integration` (`Test Files 1 passed \| 1 skipped (2)`, `Tests 3 passed \| 1 skipped (4)`); `RESULT: OK` |
| Own devnet on port 5093, `DEVNET_PORT=5093 scripts/deploy-testnet.sh`, then `npm run test:devnet` with the devnet `NEXT_PUBLIC_*` values | `Tests 3 passed \| 1 skipped (4)` |
| Same, with a devnet build, `next start -p 3093` and `APP_BASE_URL=http://127.0.0.1:3093` | `Test Files 2 passed (2)`, `Tests 4 passed (4)`; `POST /api/circles/0x1/codes` (bad signature) → 401; wrong-code view → 404 `Not found.`; 0 server log lines containing "error"; the store file was mode `-rw-------` with 0 `inviteCode"` keys |
| Sepolia build with canary paymaster values | `exit=0`; 0 matches for the canaries, the paymaster env names, `private_key` and the devnet RPC method names in `.next/static` |

Final runs on the last commit (all fixes and this file): `scripts/verify.sh` gave `PASS` for all 7 steps (snforge `Tests: 74 passed, 0 failed, 0 ignored, 0 filtered out`, app `Tests 136 passed (136)`), `RESULT: OK`. `scripts/verify.sh e2e` gave `PASS` for all 4 e2e steps (app devnet integration `Tests 3 passed | 1 skipped (4)`), `RESULT: OK`.

Sepolia: no end-to-end run in this task. Deployment and funding belong to the scripts worker, and the reviewer only touched `app/**`.

## Left open, and why

- F2R-09 to F2R-16 above. Each is minor, has its reason in the table, and none is a red-line or custody issue.
- No Playwright or browser run of the new InviteView button. It is covered by service and devnet tests; the UI wiring is a thin call to `addDeviceInviteCode`.
- Cartridge passkey on Sepolia is still untested in a real browser (morning item in `docs/archive/notes/f2-app.md`).

## Proposed DECISIONS lines

```
- 2026-11-29 | app | F2-REV: every chain read goes through withChainGuard: SN_MAIN is refused on any network, "sepolia" requires SN_SEPOLIA; the devnet test wallet additionally needs devnet_getConfig and a non-mainnet chain id, and is only dynamically imported in builds whose NEXT_PUBLIC_STARKNET_NETWORK is literally "devnet".
- 2026-11-29 | app | F2-REV: metadata writes are atomic read-modify-write (MetadataStore.update) and each signed write must carry an issued_at strictly newer than the last accepted one for the same slot (replay guard on top of the 10-minute window).
- 2026-11-29 | app | F2-REV: device-bound invites are solved by organizer-signed add_code (SNIP-12, signer == vault.organizer(), max 4 extra code hashes); old links keep working; the server still never stores a code.
- 2026-11-29 | app | F2-REV: after a failed contribution bundle the app checks has_paid before any retry and shows an existing payment as paid; only release-side errors (WRONG_ROUND, NOTHING_OWED, TOKEN_FAILED, unknown) get the one release-free retry.
- 2026-11-29 | app | F2-REV: contract deadlines are displayed in the viewer's own time zone; the circle's home-zone time is shown as a second line when it differs. Supersedes the F2-A home-zone rendering.
- 2026-11-29 | spec | F2-REV proposal for the spec owner: predicate 6 should allow the final payer's bundled release_payout as an optimisation, provided the client falls back to contribute-only on revert; the independent-transaction release stays the guaranteed path.
```
