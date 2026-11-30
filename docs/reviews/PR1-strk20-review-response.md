# PR #1 (STRK20 private mode, beta): review response

**Review:** "PR #1 Kod İnceleme Raporu" (Turkish PDF, 30 Nov 2026, read-only code review of branch
`claude/strk20-private-mode`, shared by the owner). Its verdict: keep the PR as a draft; fix A1 and A4
before merging, then run the manual real-wallet test; A2 and A3 at least need documentation and UI
warnings.

**Response (30 Nov 2026):** every finding below is addressed on the same branch. No contract changed
(`contracts/` untouched), nothing was deployed, no new dependency. `scripts/verify.sh` must pass before
the push (see `docs/STATUS.md`). The PR stays a draft: the manual Ready / Xverse test
(`docs/STRK20_PRIVATE_MODE.md`, section 7) and a review by a different account are still open.

Status values: **Fixed** (code + tests), **Fixed (docs)**, **Partly agreed** (what was wrong in the
finding is stated, and what was changed anyway).

## Security findings

| ID | Finding (short) | Assessment | Status and fix | Tests |
| --- | --- | --- | --- | --- |
| A1 (High) | Unsigned private name claim can be taken by anyone with the invite link before the member's own claim, and is then write-once | Agreed | **Fixed.** Join-bound claim proof (`app/src/lib/strk20/claimProof.ts`): the join bundle carries `token.transfer(poseidon(tag, secret) mod 2^250, 0)`; the secret stays on the device (`pendingClaims.ts`) until the name is stored. The server (`handlePrivateClaim`) requires a SUCCEEDED join receipt with the vault's `JoinRequested(member = address)` and exactly one zero-value `Transfer` from that address to the secret's target (a second marker, possible only via `transfer_from(address, x, 0)` in the same transaction, makes the proof ambiguous and is refused). Watching the chain is no longer enough. Recovery: **Save my name** (no new transaction), the join transaction is found by its proof if unknown, a second **Join privately** never joins twice, a refused or reverted join reuses the secret. Option (b)/(c) of the review were not needed. | `strk20PrivateClaim.test.ts`, `strk20ClaimProof.test.ts`, `strk20PrivateService.test.ts`, `strk20Actions.test.ts` |
| A2 (Medium) | The display name can undo the privacy (name ↔ shadow address visible to invite holders and the server) | Agreed | **Fixed.** Nickname hint and **Suggest a nickname** on the join step (`suggestPrivateNickname`); warning item rewritten ("Use a nickname; it cannot be verified", visible to invite holders and the server, cannot be changed later); acknowledgement key bumped to `v2` so the changed warning is shown again; "what is public" list in the design doc updated. | `strk20Flow.test.ts`, `strk20Ui.test.ts`, `strk20Session.test.ts` |
| A3 (Medium) | Wallet discovery: first registration wins, a look-alike wallet hides the real one | Agreed (impact limited: a malicious extension can already script the page) | **Fixed.** Only the same wallet object registering twice is ignored; same-name wallets are all listed. Each wallet gets a per-page id (`walletOptions.ts`, never derived from the name) and the app connects by id. Same-name wallets show a warning plus the Wallet API id and version each reports (sanitised). | `strk20Wallet.test.ts`, `strk20Session.test.ts`, `strk20Ui.test.ts`, browser check with two same-name mock wallets |
| A4 (Medium) | Call guard allows every vault write, organizer functions included | Agreed on least privilege. Partly disagree that refused calls "create paid transactions": a call the contract refuses fails during proving, so the wallet sends nothing; and the UI never offered these calls | **Fixed.** `SHADOW_VAULT_ENTRYPOINTS` = `request_join`, `confirm_order`, `leave`, `contribute`, `pay_arrears`, `release_payout`, `settle_round`; organizer writes are refused before the wallet is asked. Token calls: one bounded `approve(vault, 0 < amount ≤ u128)` and one zero-value claim-proof `transfer` per bundle; nothing else. | `strk20Actions.test.ts`, `strk20ShadowSigner.test.ts` |
| A5 (Low) | Infrastructure check runs once per page; the Primer class hash is not checked on chain | Agreed | **Fixed.** The check now also asks the anonymizer's `get_shadow_accounts` view for a fixed, meaningless probe (`0x1234`, nonce 0) and requires the app's own derivation (pinned Primer class + formula); repeated at most every 10 minutes; re-run before every action that moves funds (see S4). | `strk20ShadowIdentity.test.ts`, `strk20Session.test.ts` |
| A6 (Low) | Private claims share the signed claims' rate-limit bucket | Partly agreed: the bucket was shared, but this was not a new risk (the signed route also spends the bucket before its signature check) | **Fixed.** Own, stricter per-vault bucket `circles:privclaim:vault` (20/min, counted after the invite code matched). | `rateLimit.test.ts`, `strk20PrivateClaim.test.ts` |

## Bugs and robustness

| ID | Finding (short) | Assessment | Status and fix | Tests |
| --- | --- | --- | --- | --- |
| S1 | 503 on the private route says "Signature check …" although there is no signature | Agreed | **Fixed.** "On-chain check temporarily unavailable. Try again shortly." | `strk20PrivateClaim.test.ts` |
| S2 | A second bind while one is running is silently dropped | Agreed | **Fixed.** Queued; the latest circle wins. | `strk20Session.test.ts` |
| S3 | Two quick connect taps run two connections; the first one's listener stays open | Agreed | **Fixed.** A connect while `connecting` is ignored. | `strk20Session.test.ts` |
| S4 | The undeployed shadow address is not checked before funds move | Partly agreed: true that no explicit check existed; not true that a wrong address gets written by `request_join` (the vault always records the real calling shadow account) | **Fixed.** `beforeFundsMove` guard in the shadow signer: before every withdraw to the shadow account and every pot collection, same wallet and circle, infrastructure check (TTL), and the anonymizer registry must map the commitment to exactly this deployed address. Fails closed with nothing sent. | `strk20Session.test.ts`, `strk20ShadowSigner.test.ts`, `strk20PrivateService.test.ts` |
| S5 | `readPrivateBalances`: config error outside `try`; unreadable balance shown as 0 | Partly agreed: the user saw a generic message, not a raw error; the "0" part was right | **Fixed.** Everything inside `try` with mapped errors; an unreadable value is `null` and shown as "could not read". Moved to `privateTools.ts`. | `strk20Session.test.ts` |
| S6 | Redundant `amount >= MAX_U256` check next to `> MAX_U128` | Agreed | **Fixed.** Removed; amounts are parsed strictly (malformed calldata is refused, not guessed). | `strk20Actions.test.ts` |

## Optimisations

| ID | Finding (short) | Status and fix | Tests |
| --- | --- | --- | --- |
| O1 | `returnPotToPrivate` reads every round (N+1) | **Fixed.** Reads the fixed payout order (`proposed_schedule`, frozen after start) and only the member's own round(s). | `strk20PrivateService.test.ts` |
| O2 | Shadow balance re-read on every details poll | **Fixed.** Effect keyed on `shadowBalanceKey` (phase, membership, contributions, round settlement and payouts) plus an explicit refresh after **Return to private balance**. | `strk20Flow.test.ts`, `strk20Ui.test.ts` |
| O3 | Large files; private code in the main bundle when the flag is off | **Fixed.** Pages import `LazyPrivateModePanel` (`next/dynamic`, `ssr: false`, rendered only when private mode is available); panel split into `PrivateWalletChooser`, `PrivateNameClaim`, `PrivateTestnetTools`; session split into `walletOptions.ts` and `privateTools.ts`; the header's sign-out no longer imports the private session. | `strk20Ui.test.ts` |
| O4 | Fixed wait before the first claim attempt | **Fixed.** First attempt right after the join receipt, then 2, 5, 12 and 25 s. | `strk20PrivateService.test.ts` |
| O5 | Server repeats infrastructure and registry reads | **Fixed.** Server caches per RPC object: infrastructure check 10 minutes (concurrent requests share one check), registry hits 60 s (misses are never cached), bounded. | `strk20ClaimProof.test.ts` |

## Finding the review missed

The review's "done well" list says commitments and shadow addresses are kept in memory only. That was
not fully true: the earlier private join also wrote the chosen name next to the shadow address into the
device name store (localStorage). **Fixed:** the private join no longer writes there. The only device
copy is now the pending name claim (circle, shadow address, name, claim secret, join transaction hash),
deleted as soon as the server stored the name; `docs/STRK20_PRIVATE_MODE.md` section 2.3 says so.

## Still open (not code)

- Manual test with a real Ready and Xverse wallet (design doc, section 7), now including the
  zero-value claim-proof transfer in the join and **Save my name**.
- Review of this branch by an account other than its author (AGENTS.md).
