# R7 owner audit: finding status

Response to the owner's audit `docs/reviews/R7-owner-audit.tr.md` (Turkish, base `901ef0c`, 2026-11-29).

- **Tree checked:** round-3 integrated tree (`a2358a9` = `ai-panel/e95d89ce-3-4` `fc94049` + `ai-panel/e95d89ce-3-1` `d9dc2af` + `ai-panel/e95d89ce-3-2` `e124b4a`, on top of `main` `901ef0c` and round-2 branches `ai-panel/e95d89ce-2-1` … `2-5`). File:line references below are verified against this tree.
- **How "Fixed" was checked:** every Fixed row was re-read in the code on this tree, and the named test was found. `scripts/verify.sh` passes on this tree (`RESULT: OK`).
- **Contracts are frozen.** `contracts/` is not changed in R7. The Sepolia contracts and the round-2 Sepolia test (2026-11-30 to 2026-12-08) depend on them. Every finding that needs a contract change is **Deferred** and needs a separate reviewed change.
- **Status words:** Fixed · Not reproduced · Deferred (reason) · Owner action · In progress.
- **Not tested on a phone.** No R7 item was tested on a real device or against live AVNU. Fixed means "fixed in code and unit-tested".

Round-1 commits: `065e9c4` (1-1 paymaster), `bc8d799` (1-2 rate limits, verify, names), `5a9cb68` (1-3 passkey session, test USDC), `d52736e` (1-4 forming UI), `c012afd` (1-5 headers, D-2, LICENSE, D-7).
Round-2 commits: `673a625` (2-1 paymaster xreview), `95ac1ba` (2-2 server/headers xreview), `681ca30` (2-3 passkey xreview), `63b31b6` (2-4 forming xreview + reminders), `22a0751` (2-5 D-4, D-5).
Round-3 commits: `d9dc2af` (3-1 public `/stats` page and `/api/stats`), `e124b4a` (3-2 X-7 retry + load re-claim, D-8 `circleRules.ts` + scan test, X-3 per-instance IPv6 /64 bucket), `fc94049` (3-4 initial audit response, GRANT_DRAFT, LEGAL_QUESTIONS, DECISIONS).

## 1. Security findings

### Y-1 Paymaster policy bypass (High, dormant) — **Fixed**

- **Evidence:** the handler sends only `validation.upstreamBody`, never the client JSON (`app/src/lib/paymasterHandler.ts:300`, `:332`). `parseSnip29Request` (`app/src/lib/paymasterPolicy.ts:598`) accepts only `paymaster_buildTransaction` / `paymaster_executeTransaction`, by-name params, `transaction.type = "invoke"`, sponsored fee mode, and rejects unknown keys at every level. It rebuilds the body at `:626`. Execute parses the signed SNIP-9 OutsideExecution in `typed_data` (`:462`, `:490`, `:584`) and runs its calls through the same allowlist as build. The 2-1 xreview added default deny when a dependency is missing or throws, and exact ABI arity/range per entrypoint (`checkCallArguments`). It also re-emits felts as canonical hex.
- **Tests:** `app/src/lib/__tests__/paymasterSnip29.test.ts`: "bypass: a decoy params.calls next to evil transaction.invoke.calls is rejected and never forwarded" (`:193`), "bypass: unknown keys at every level are rejected with 400" (`:212`), "execute: a typed_data token transfer is refused with 403 even when build calls were valid" (`:277`), and fixture-equality tests for both methods (`:100`, `:120`). Fixtures in `__tests__/fixtures/snip29.ts` follow starknet.js 10.8 and the AVNU paymaster source (sources listed in `docs/notes/r7-paymaster.md`). Hardening tests in `paymasterXreview.test.ts`.
- **Verified by:** reading the handler send path and the parser, and checking that the decoy test asserts the upstream mock was not called.
- **Still open:** not tested against live AVNU Sepolia JSON (paymaster xreview XP-11). That needs `PAYMASTER_API_KEY`. **Owner action:** do not set `PAYMASTER_API_KEY` until (1) R7 is merged and (2) `PAYMASTER_FORWARDER_ADDRESS` holds the AVNU Sepolia forwarder address taken from AVNU. Until then execute requests are refused (fail closed, XP-10).

### O-1 Metadata API: no rate limit, fail-open verify, 64-claim fill (Medium) — **Fixed** (one part deferred)

- **Rate limit:** `app/src/lib/rateLimit.ts`: Redis Lua `EVAL` limiter (`:231`, `:242`), with in-memory fallback (`:162`). IPv6 is bucketed per /64 (`clientBucketId`, `:142`). Each POST route calls `limitMetadataRequest` before any RPC or store work: `app/src/app/api/circles/route.ts:21`, `[vault]/claims/route.ts:25`, `[vault]/codes/route.ts:25`, `[vault]/view/route.ts:25`. `/api/paymaster` has the shared per-IP and overall limits in `app/src/app/api/paymaster/route.ts:30`. Per-vault buckets are counted only after the invite code matched (2-2 xreview XS-1).
- **Fail-closed verify:** `app/src/lib/metadata/verify.ts:51` returns `"unverifiable"` only for JSON-RPC code 20 (contract not found). Any other failure throws `SignatureCheckUnavailableError` (`:12`), the route answers 503, and nothing is stored.
- **Lower cap for unverified claims:** `MAX_UNVERIFIED_CLAIMS_PER_CIRCLE = 10` and a 1 h TTL (`app/src/lib/metadata/handlers.ts:72`, `:77`). Expired claims are pruned. Verified claims never expire.
- **Tests:** `rateLimit.test.ts` ("puts the shared limiter in front of every POST route before any other work" `:275`, "X-2 …" `:87`/`:147`, "X-3 …" `:243`, Redis failure fallback `:162`); `verifySignature.test.ts` ("accepts only JSON-RPC code 20" `:45`, "throws on an RPC outage, timeout, other RPC error or wrong chain" `:100`, "claim: outage -> 503 and no unverified claim is stored" `:164`); `metadataApi.test.ts` ("caps live unverified claims lower than the total cap" `:274`, "expires unverified claims …" `:288`); `r7ServerXReview.test.ts`.
- **Verified by:** reading each route file, and the `isContractNotFoundError` branch in `verify.ts`.
- **Invite-code revocation** (the audit's fourth suggestion): **Deferred.** It needs a new signed organizer action, a migration of the primary invite-code hash (it can only be added to today) and a UI. Same for single-use invites (see O-2). Until then the TTL, the unverified cap and the post-invite-check vault buckets limit the damage. **Owner action:** configure Redis (`UPSTASH_REDIS_REST_*` or `KV_REST_API_*`) on the host. Without it, each serverless instance keeps its own in-memory limit.

### O-2 Impersonating another member's name (Medium) — **Fixed** (server and UI); single-use invites **Deferred**

- **Server:** names are compared after NFKC normalization, trimming, whitespace collapse and lower-casing, with invisible characters removed (`displayNameKey`, `app/src/lib/metadata/handlers.ts:96`). On a clash the API answers 409 `NAME_TAKEN` (`:88`). The organizer's own name is reserved.
- **UI:** `MemberIdentityBadge` shows the name, a Verified/Unverified badge and the short address `0x1234…abcd` on approval and order rows (`app/src/components/FormingConfirmationPanel.tsx:367`, `:490`). The phone-check warning is shown before approval and before confirmation (`app/messages/en.json:135-136`). The join page shows the `NAME_TAKEN` message (`app/src/app/join/[id]/page.tsx:169`).
- **Tests:** `metadataApi.test.ts` "rejects a second claim of a taken name with 409 NAME_TAKEN, first claim wins" (`:228`), "reserves the organizer's registered name" (`:239`); `r7ServerXReview.test.ts` X-5 (invisible characters); `formingPanel.test.ts` "O-2 / T-2: short address, verification badges and warning conditions" (`:338`).
- **Single-use / SRC-6 organizer-signed invites:** **Deferred.** This needs per-invite nonces issued by the organizer; enforcing it on-chain needs a contract change.

### O-3 Missing browser security headers; invite codes in plain localStorage (Medium-Low) — headers **Fixed**; localStorage **Deferred**

- **Evidence:** `app/src/lib/securityHeaders.ts:7-30`: `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, HSTS, and a `Permissions-Policy` that delegates WebAuthn to `https://x.cartridge.gg`. The enforced CSP has only `frame-ancestors 'none'; base-uri 'self'; object-src 'none'`. The full CSP is `Content-Security-Policy-Report-Only` until the phone passkey test. The headers come from the Next.js catch-all rule (`app/next.config.ts:8`), from one Netlify `[[headers]]` rule (`netlify.toml:30-39`) and from the country-gate responses.
- **Tests:** `r7HeadersXReview.test.ts` ("keeps the full CSP report-only; only frame-ancestors/base-uri/object-src are enforced", `:110`, toml/`securityHeaders()` parity); `countryBlock.test.ts`.
- **Invite codes in plain `localStorage`:** **Deferred.** An XSS would also be able to read an encrypted copy, so the useful fix is the enforced CSP. That waits for the phone test (Owner action).

### Low findings

| ID | Status | Evidence | How verified |
|---|---|---|---|
| D-1 paymaster limit per instance, no pruning | **Fixed** | Shared Redis per-IP 30/min and overall 120/min in `app/src/app/api/paymaster/route.ts:30`; `InMemoryRateLimiter` prunes and caps keys (`paymasterPolicy.ts:997`). The handler's per-instance limiter now also keys IPv6 per /64 via `clientBucketId` (`app/src/lib/paymasterHandler.ts:278`). Tests: `rateLimit.test.ts`, `paymasterRateLimit.test.ts`, `r7ClientFixes.test.ts:603`. | Read `route.ts`, `paymasterHandler.ts` and the limiter |
| D-2 country gate exempts all of `/_next` | **Fixed** | `app/src/lib/countryBlock.ts:121-123` exempts only `/_next/static/`, exactly `/_next/image`, and `/icons/`. Test: `countryBlock.test.ts:76` (`/_next/data/x`, `/_nextish`, `/_next/staticity`, `/_next/image-extra` are gated). The Next.js middleware matcher in `app/src/proxy.ts:12` is still unanchored (SH-4 / H-4): **In progress (round 4)**. | Read the function and the test cases |
| D-3 13 high `npm audit` findings via `@cartridge/controller` → `zod` | **Deferred** (no upstream fix; browser-only) | `docs/DECISIONS.md` deps line (2026-11-29). Re-check on each Cartridge release. | Not re-run in this round |
| D-4 native mainnet USDC not on the deny list | **Fixed** | `app/src/lib/contract/network.ts:12-14` lists bridged USDC.e and native USDC `0x0330…35fb` (Circle registry and StarkWare CCTP config, see `docs/notes/r7-d4-d5.md`). Test: `r7Network.test.ts`. | Read the set and its use in `isForbiddenMainnetToken` (`:46`) |
| D-5 Actions pinned by tag | **Fixed** | `.github/workflows/ci.yml` and `scripts/ci/github-ci.yml`: all 7 `uses:` are 40-hex SHAs with a release comment. Test: `scripts/tests/enable-ci.test.sh` "workflow parity and action pins". | Read the `uses:` lines |
| D-6 public `request_join` spam; client stops at 25,000 events silently | **In progress (round 4)** | Confirmed: `app/src/lib/chain/rpc.ts:131` reads at most 50 pages × 500 events and drops the rest without warning; client warning is in progress in round 4. The on-chain part (organizer-signed invites) needs a contract change: **Deferred**. | Read `getEvents` |
| D-7 personal Mac paths in docs | **Fixed** | `git grep "/Users/"` finds only the owner's audit file, whose only match is a user-name placeholder, not a real name. Old commits still carry author metadata: **Owner action** (removing it needs a history rewrite and force-push, which agents may not do). | Ran the grep on this tree |
| D-8 production code imports from `mock.ts` | **In progress** (partly fixed, round 4) | Real helpers moved to `app/src/lib/circleRules.ts` (`mock.ts:19`, `:49-67` re-exports them); `starknetCircleService.ts:28` imports from `../circleRules`; `paymasterHandler.ts:33` loads `./mock` lazily only in mock mode. Source-scan test in `app/src/lib/__tests__/r7ClientFixes.test.ts:476` forbids production `mock.ts` imports; 6 `PENDING_IMPORTERS` (`:467`) remain and are being finished in round 4. | Read `circleRules.ts`, `paymasterHandler.ts` and scan test |

## 2. Contract and design risks

| ID | Status | Notes |
|---|---|---|
| T-1 exiting member loses what they paid | **Deferred** (contract rule; legal question) | Rule D8 is unchanged. The app shows the amount before exit. Added to `docs/GRANT_DRAFT.md` section 9 and `docs/LEGAL_QUESTIONS.md` section 5. Alternatives (move-to-end exit, organizer-approved substitute) need a contract change. |
| T-2 organizer puts sock-puppets first | **Fixed** (UI mitigation) | Unverified badge plus short address on every order row. A warning when slot 1 is unverified, for the organizer while proposing and for members while confirming (`en.json:137-138`). A tip that suggests the organizer take a later slot. "Do you know everyone in this order?" before confirming. Test: `formingPanel.test.ts:363` "triggers approval, confirm, slot-1 unverified, and organizer-first warnings accurately". The contract cannot prove identity; social trust remains. |
| T-3 recipient runs | **Deferred** (accepted MVP risk) | Social trust, as the RFP allows. Later options must not be debt- or interest-like (refundable security deposit returned in the final round, subject to counsel). In GRANT_DRAFT section 9. |
| T-4 funds stuck forever (issuer blocklist; lost device or passkey) | **Deferred** (red line 1 consequence); **Owner action** to document Cartridge recovery | Disclosed before joining (C-04). Added to GRANT_DRAFT section 9 and `LEGAL_QUESTIONS.md` section 5. |
| T-5 24 h start rule; `set_payout_order` does not check the first date | Countdown UI **Fixed**; contract check **Deferred** | Confirmed: `validate_schedule` (`contracts/src/circle_vault.cairo:376`) checks only count, order and spacing; only `start` (`:606-609`) compares with `now`. UI: `validateProposalDeadlines` rejects a first deadline under 24 h and warns with a countdown when less than 12 h remain before the start cutoff. Test: `formingPanel.test.ts:117` "enforces the 24-hour minimum lead time rule (T-5) and warns when close". A contract-side check is deferred: contracts are frozen. |
| T-6 no on-chain privacy | **Deferred** (STRK20 later) | Added to GRANT_DRAFT section 9. The user-facing disclosure text is still open. |
| T-7 someone must close partial rounds | **Deferred** | `settle_round`/`release_payout` stay permissionless. A keeper job needs no contract change, but it raises a legal question (`LEGAL_QUESTIONS.md` cross-cutting 8). Not built in R7. |

## 3. Function and product findings

| ID | Status | Evidence | How verified |
|---|---|---|---|
| Ü-1 (U-1) passkey session opened without vault policies | **Fixed** (code); **Owner action** phone test | `connectCartridge(extra)` merges every vault the device knows for this network and factory (`app/src/lib/wallets/session.ts:211`, `:223`), so `WalletBar.tsx:125` and `HomeDashboard.tsx:290` now get all known vaults. The join page passes the new vault (`join/[id]/page.tsx:149`). After `create_circle` the service refreshes the session for the new vault (`starknetCircleService.ts:886`). If the refresh needs a new user gesture, the create page shows a retry button (`app/src/app/create/page.tsx:215`). Every other vault write calls `ensureSessionCovers(vault)` first (`starknetCircleService.ts:970`, `:1069`, `:1104`, `:1119`, `:1265`, `:1306`). **Deviation:** a session holds at most `MAX_SESSION_VAULTS = 4` vaults (`starkzapWallet.ts:38`) to keep the Cartridge iframe URL bounded. A fifth circle is rotated in on use. Tests: `r7Session.test.ts:179` "connectCartridge merges every known vault …", `:267` "with 5+ vaults …", `:306` create flow, `:694` "ensureSessionCovers runs before every vault write …". | Read `session.ts` and the service write paths |
| Ü-2 (U-2) no order/date editing or cancel in chain mode | **Fixed** | `OrderScheduleEditor` (up/down, home-timezone date pickers, re-propose) at `FormingConfirmationPanel.tsx:266`; `CancelCircleDialog` (organizer, Forming only) at `:584`. Tests: `formingPanel.test.ts:69` reorder, `:86-328` deadlines and DST, `:445` "shows Cancel ONLY to the organizer during the Forming phase". | Read the panel wiring |

### Product gaps table

| Gap | Status |
|---|---|
| Payment reminders (email, `.ics`, WhatsApp) | `.ics` and WhatsApp **Fixed**: `app/src/lib/reminders.ts`, `PaymentReminderCard` on the home screen (`HomeDashboard.tsx:527-528`). Tests: `reminders.test.ts` (RFC 5545 output, folding, UTC, DST, wa.me encoding, no invite fragment or member list). Email **Deferred** (no server-side email store; would need a provider and consent). |
| Email sign-in | **Deferred**: still disabled (`en.json:271`) until an operator-proof non-custodial option exists (DECISIONS signer lines). |
| On/off-ramp; "Get test USDC" on testnet | Test USDC **Fixed**: `WalletBar.tsx:17` `shouldShowTestUsdcButton`, `:61` `mintTestUsdc`. Hidden for `SN_MAIN`, mainnet, the forbidden USDC addresses, fixture and unconfigured tokens. Tests: `r7Session.test.ts:441`, `:605`, `:674`. Real ramps **Deferred** (research only, `docs/RAMPS.md`). |
| UI languages (ur, tl, es, ar) | **Deferred**: only `app/messages/en.json`; i18n is ready. Needs reviewed translations. |
| Date-locked savings mode | **Deferred**: needs a new contract. |
| STRK20 privacy | **Deferred** (later version). |
| Public stats page (on-chain totals) | **Fixed** (cross-review in progress, round 4). `app/src/lib/stats.ts` (`computeOnChainStats` `:154`, `ALLOWED_STATS_OK_KEYS` `:58`, `MAX_STATS_VAULTS = 200` `:35`, `RPC_EVENT_SCAN_CAP = 25_000` `:41`), `app/src/app/stats/page.tsx` (`partial` shown as `"at least N"`, `:69-70`, `:134`), `app/src/app/api/stats/route.ts` (`cache-control: no-store`, rate-limited, 503 with no numbers on RPC/SN_MAIN error, testnet-only notice in mock mode). Red line 4 argument: L2 events are already public on-chain (T-6), while the app never acts as a directory — only flat scalar aggregate totals are returned, with no circle or member list. Tests: `app/src/lib/__tests__/stats.test.ts` (Red Line 4 privacy test `:462` asserting exact key allowlist and zero `0x`-hex strings; `partial` cap `:259`; fail-closed 503 `:288`, `:306`; mock/unconfigured `:342`). |

## 4. RFP table (section 5): Partial / No rows

| RFP item | Status |
|---|---|
| Vault the organizer controls ("different interpretation") | **Owner action** (counsel). Explained in `docs/GRANT_DRAFT.md` section 3.1 "Rules-governed vault"; question in `LEGAL_QUESTIONS.md` section 5. No code change: red line 1 stays. |
| Automatic payout ("largely") | **Deferred**: partial rounds still need a permissionless call (T-7). |
| Date-locked mode ("No") | **Deferred** (contract change). |
| Email or passkey, gasless ("Partial") | Passkey session fixed (Ü-1); email **Deferred**; gasless on a phone is an **Owner action** (phone test). |
| Licensed ramps and KYC ("No") | **Deferred** (research only). |
| First corridors UK-PK, GCC-PH ("No") | **Deferred** (languages and ramps). |
| STRK20 privacy ("No") | **Deferred**. |
| White-label rail ("No") | **Deferred**: long-term; contracts are MIT-licensed now. |
| Platform does not pick order (UI "Partial") | **Fixed** by Ü-2. |
| Invite-only (on-chain "Partial") | UI and server parts **Fixed** (O-2). On-chain `request_join` stays public: **Deferred** (contract change). |
| Country blocking (app-level only) | **Owner action** (counsel). IP-based, bypassable by VPN or direct contract calls. Question in `LEGAL_QUESTIONS.md` section 5. |

## 5. Gemini-table items that add a finding

| Item | Status |
|---|---|
| `set_payout_order` does not check the first date | **Deferred** (contract frozen). Confirmed in code, see T-5. UI mitigation: client-side 24 h validation and countdown. |
| A rejected requester can apply again | **Deferred** (contract frozen). Confirmed: `reject_request` (`circle_vault.cairo:526`) only clears `requests[member]`, and `request_join` (`:500`) then passes again. Effect: nuisance only, because the organizer must approve. The organizer can reject again; roster and consent are not touched. No UI mitigation beyond the identity badges. |
| `start()` 24 h lock | See T-5. |
| 13 npm audit highs | See D-3. |
| "Repo can be made public safely" | **Partial**: secrets clean, LICENSE (MIT) added, personal paths removed; commit author metadata remains (**Owner action**, see D-7). |
| Gemini scores ("9.2/10", "%93/%98", "200+ projects") | **Not reproduced**: no basis; not used anywhere. |

## 6. Grant file notes

| ID | Status | Evidence |
|---|---|---|
| H-1 "independent review" wording | **Fixed** | `docs/GRANT_DRAFT.md`: every occurrence now reads "cross-reviews by different AI agent accounts; no external human audit yet". |
| H-2 stale numbers (245 tests / 24 files) | **Fixed** (pre-round-3 tree) | GRANT_DRAFT section 4 shows 76 snforge tests and 480 app tests in 37 files (measured 2026-11-29 on the pre-round-3 tree, commands in an HTML comment); marked in an HTML comment to be refreshed in round 5 after the final merge. |
| H-3 blockers: live demo link, public repo, license, video | LICENSE **Fixed** (MIT, root `LICENSE`). Live link, repo visibility and video: **Owner action** (listed in GRANT_DRAFT section 13). |

## 7. Round-2 cross-review findings

Prefixes are added here so that IDs from different reports do not clash: **XP** = `docs/reviews/R7-xreview-paymaster.md` (X-n), **XS** = `docs/reviews/R7-xreview-server-headers.md` server table (X-n), **SH** = the same file's header table (H-n, not the owner's H-1..H-3), **XR-P** = `docs/reviews/R7-xreview-passkey.md`, **XF** = `docs/reviews/R7-xreview-forming.md`.

| ID | Status | Note |
|---|---|---|
| XP-1 default deny when `getVaultContribution` is missing | Fixed | `paymasterXreview.test.ts` |
| XP-2 `create_circle` arguments unchecked | Fixed | capacity 2-30, contribution 1..2^128-1, period 0/1 |
| XP-3 vault writes: no arity/range check | Fixed | per-entrypoint ABI shape |
| XP-4 decimal felts forwarded as-is | Fixed | canonical hex upstream |
| XP-5 throwing lookup gave a 500 | Fixed | counts as not verified |
| XP-6 unknown key in a `types` entry gave 403 | Fixed | now 400 |
| XP-7 domain type entry may be omitted | Not an issue | the account recomputes the hash on-chain |
| XP-8 proxy cannot detect foreign signature | Not an issue | SNIP-12 hash binds the account |
| XP-9 fixture forwarder address | Fixed | marked test-only |
| XP-10 AVNU execute refused without `PAYMASTER_FORWARDER_ADDRESS` | Owner action | fail closed by design. Env docs: **In progress (round 4)** |
| XP-11 no live AVNU test | Deferred | needs `PAYMASTER_API_KEY` |
| XP-12 author edited `chainGates.test.ts` | Not an issue | |
| XS-1 vault buckets usable without invite code | Fixed | counted after the invite check |
| XS-2 refused requests still consumed later buckets | Fixed | stop at first refusal |
| XS-3 IPv6 per /128 | Fixed | shared limits (`rateLimit.ts:142`) and paymaster per-instance limiter (`app/src/lib/paymasterHandler.ts:278`); tests `rateLimit.test.ts:243`, `r7ClientFixes.test.ts:603` |
| XS-4 Redis pipeline + `EXPIRE NX` | Fixed | one Lua `EVAL` per bucket |
| XS-5 invisible characters bypass unique names | Fixed | |
| XS-6 full-map prune on every request | Fixed | prune to 90 % |
| XS-7 (= "X-7") verified re-claim tried once, errors swallowed | **Fixed** (retry + re-claim on load; cross-review in progress, round 4) | Evidence: `docs/notes/r7-client-fixes.md`, checked in `app/src/lib/chain/starknetCircleService.ts`: `reclaimVerifiedName` (`:990`, called after `request_join` at `:979`) retries up to 3× (`VERIFIED_RECLAIM_DELAYS_MS` `:175`, ~1/3/9 s) on retryable errors (`isRetryableClaimError` `:190`), logs without invite code (`logReclaimFailure` `:1021`), and `reclaimOnLoad` (`:1040`, using device-only `LocalStorageDisplayNameStore` `:137`) re-claims once per circle per load when deployed and missing/unverified. Tests: `r7ClientFixes.test.ts:130`, `:263`. |
| XS-8 unverified name not evicted by verified claim | Not an issue (decision) | prevents verified impersonation |
| XS-9 RPC outage during `is_valid_signature` gives 401/500 | Not an issue (fail closed); UX later | |
| XS-10 ≥ 4 IPs can use a circle's claim budget | Deferred | needs revoke or single-use invites |
| XS-11 invite revoke / single-use invites | Deferred | interface-level change |
| SH-1 possible double headers on Netlify | Mitigated; **Owner action** `curl -sI` check after deploy | |
| SH-2 `static.cartridge.gg` missing from report-only CSP | Fixed | |
| SH-3 `/icons` prefix too wide | Fixed | |
| SH-4 (= "H-4") unanchored middleware matcher | **In progress (round 4)** | `app/src/proxy.ts:12` |
| SH-5 Permissions-Policy disables `payment`/`geolocation` | Not an issue | |
| SH-6 no CSP report endpoint | Not an issue for now; owner checks console on phone | |
| SH-7 LICENSE text | OK | |
| XR-P1 `ensureSessionCovers` missing on 12 of 13 writes | Fixed | `r7Session.test.ts:694` |
| XR-P2 stale state after failed reconnect | Fixed | `r7Session.test.ts:253` |
| XR-P3 test-USDC gates on chain id / tokens | Fixed | `r7Session.test.ts:605`, `:674` |
| XR-P4 cast on `MetadataError.code` | Fixed | |
| XR-P5 create button enabled during session retry | Fixed | |
| XR-P6 factory address not normalized in keyring namespace | Fixed | |
| XR-P7 counterfactual re-claim | Not an issue per 2-3; see XS-7 for the missing retry | |
| XR-P outside-file note: `HomeDashboard` should show `SessionRefreshError` clearly | Deferred | not assigned this round |
| XF-01 re-propose banner disappeared | Fixed | |
| XF-02 DST and spacing-bound tests | Fixed | `formingPanel.test.ts:191`, `:260` |
| XF-03 unhandled rejection in reset dates | Fixed | |
| XF-04 accessibility gaps | Fixed | |
| XF-05 personal paths | Not an issue | |

## 8. Owner actions (summary)

1. Phone test on Sepolia (iOS Safari and Android Chrome): passkey sign-in, create, join, pay, Get test USDC, fifth-circle rotation (checklist in `docs/reviews/R7-xreview-passkey.md`). Watch the console for CSP report-only messages before the CSP is enforced.
2. Before `PAYMASTER_API_KEY`: get the AVNU Sepolia forwarder address from AVNU and set `PAYMASTER_FORWARDER_ADDRESS` (server-only). Then run one sponsored contribution (XP-11).
3. Configure Redis on the host. After the first Netlify deploy, check with `curl -sI` that every security header appears once.
4. Counsel: T-1, country-block adequacy, control framing, T-4 (`docs/LEGAL_QUESTIONS.md` section 5).
5. External human security audit before mainnet.
6. Grant: live demo link, repo visibility decision, video link; decide on old commit author metadata before going public.
