# Audit 2026-12-04: findings and fixes

Scope: `main` at `6eb3454` (after PR #31). Report-only review first (14 findings, sent to the
owner in Turkish), then this fix round. PR #32 (merged into `main` while this round ran) fixed
findings 6, 9, 10, 11 and 13 its own way; this branch was merged with it and keeps `main`'s code for
those, so they are marked "PR #32" below. `contracts/` is unchanged: no finding needed a contract
change, and contract changes need a review by a different account (AGENTS.md).

No finding put funds at risk or broke a red line. They are availability and robustness issues:
an outsider or an invite holder could stop sponsored transactions, leave a new circle without its
name, block joins, or keep the keeper from reaching some circles.

| # | Severity | Finding | Status in this PR |
|---|---|---|---|
| 1 | High | The paymaster's overall per-minute cap (`PAYMASTER_OVERALL`, 120/min) was spent in the route before the request was parsed or checked, so junk POSTs from a few IPs blocked every sponsored call. | **Fixed.** The route runs only the per-IP bucket. The overall cap counts only policy-valid non-execute requests; executions are bounded by the signed per-account quotas and the shared daily budget. Test: 50 IPs of junk and unconfigured requests leave the cap untouched. |
| 2 | Medium | If the metadata `register` write failed after `create_circle` succeeded, the new circle had no name or invite gate, and pressing Create again made a second vault. | **Fixed.** `register` is retried (0 s, 2 s, 6 s; honours a Retry-After up to 30 s). If it still fails, the service keeps the setup in memory and throws `RegistrationPendingError` (`METADATA_PENDING`); the create pages show a "Finish setup" button that runs `finishPendingSetup(vault)` (register, then the organizer's join or the savings setup). Create is disabled meanwhile. A permanent 4xx refusal is shown as before. Limit: the pending setup lives in the open tab only. |
| 3 | Medium | Ten unverified claims (random undeployed addresses, renewed hourly) filled `MAX_UNVERIFIED_CLAIMS_PER_CIRCLE`, so a real member's first (unverified) claim got 429 and the join stopped. | **Fixed.** The cap answers `429` with code `UNVERIFIED_CAP`; `requestJoin` then goes on with `request_join`, and the verified re-claim that follows is not counted against that cap. A plain 429 still stops the join. |
| 4 | Medium | The per-circle claim and view buckets are counted after the invite code matched but before the signature check, so an invite holder can keep them full. | **Fixed (follow-up PR).** Claims are counted after the signature check and the on-chain link check. Verified claims and unsigned releases use separate per-(vault, account) buckets at 10/min, so cleanup cannot exhaust a member's verified claim quota. Unverified claims share the per-vault bucket; a full bucket answers 429 `UNVERIFIED_CAP`, and the join goes on as in finding 3. Views count per (vault, client). The RPC cost of junk claims stays bounded by the per-IP write limit. Tests: `r7ServerXReview.test.ts`. |
| 5 | Medium | Any account could create up to its full daily quota of sponsored circles, cheaply filling the keeper's 200-circle window and the shared budget. | **Fixed** (limit). New per-account rule `PAYMASTER_CREATE_CIRCLE_PER_ACCOUNT`: 5 sponsored `create_circle` executions per account per day, counted only after the signature and the account's own quota. The keeper now resumes from a cursor (finding 11). |
| 6 | Low-Medium | `scripts/keeper.sh` swallowed RPC errors inside `$(...)` (bash clears errexit there): a failed event scan read as "0 circles" and exited 0. | **Fixed in PR #32** (`scripts/lib/keeper-scan.sh` checks every RPC step). |
| 7 | Low | `fakeChain` answers `is_pending = 1` for everyone, which hid finding 3 from the tests. | **Partly.** The new join and create tests set `is_pending = 0` where the real flow needs it. The fake's default is unchanged (many tests rely on it). |
| 8 | Low | A comment claimed one account could never use up the paymaster budget. | **Fixed** (reworded; it now says a single account is bounded by its own quota). |
| 9 | Medium | Extra invite codes (`add_code`) cannot be revoked. | **Fixed in PR #32** (`rotate_code` replaces a selected extra link; new links expire after 30 days). |
| 10 | Medium | The per-vault organizer bucket was counted before the signature check, so anyone who knew the vault address could block the organizer's `register` (and, with finding 2, leave new circles unnamed). | **Fixed in PR #32** (same fix as this branch had: counted after a valid organizer signature). |
| 11 | Medium | The keeper always took the first 200 circles per factory, so newer circles were never processed once a factory had more. | **Fixed in PR #32** (the TypeScript keeper was removed; `keeper.sh` resumes from a saved per-factory cursor). |
| 12 | Medium (if sponsorship is on) | The nonce, account quota and daily budget were spent before the upstream call and never handed back. | **Fixed for definite refusals** (with PR #32's recovery of known submissions). On an upstream 4xx or a JSON-RPC error, the account quota, the create-circle quota and the daily budget are released (`ReleasableRateLimiter`). The nonce is never released (no replay). On a 5xx, a timeout or a malformed answer nothing is released, because the execution may have gone through. |
| 13 | Low-Medium | A `/api/stats` scan that timed out kept running and could later overwrite a newer cached result. | **Fixed in PR #32** (timed-out scans are cancelled). This branch keeps a test that a late scan never replaces a newer cache entry. |
| 14 | Low | The page CSP is report-only; invite codes sit in `localStorage`. | **Fixed (follow-up PR).** The nonce page policy is enforced by default; `CSP_SCRIPT_POLICY=report` is the rollback if a wallet flow breaks on a phone (DEPLOY.md, "Page script policy"). The Playwright page-policy test passes with the enforced policy. |

## Tests added

- `paymasterRateLimit.test.ts`: overall cap counted only for valid requests; junk cannot use it up.
- `auditG3PaymasterBudget.test.ts`: per-account create limit; refund on an upstream 4xx and on a
  JSON-RPC error; no refund on a 5xx or a malformed answer; nonce never refunded; memory and Redis
  `release`.
- `r7ClientFixes.test.ts`: join continues past `UNVERIFIED_CAP` (fails with the fix off); a plain
  429 still stops it.
- `chainService.test.ts`: register retry; pending setup finished later without a second vault;
  permanent refusal not kept pending.
- `securityAuditFixes.test.ts`: late stats scan never replaces a newer cache entry.

## Notes, not changed

- `scripts/setup.sh` pipes installer scripts from the network into `sh` without a pinned checksum.
- `displayNameKey` folds case, width and invisible characters but not homoglyphs (for example
  Cyrillic `а` for Latin `a`); short addresses stay under names as the anti-impersonation signal.
- `buildReleaseSavingsCall` does not validate the member address on the client; the vault does.

## Follow-up PR (2026-12-04, after PR #33)

- Findings 4 and 14 fixed as above.
- Full read of `app/src/lib/wallets/`, `app/src/lib/strk20/` and `app/src/lib/partner/`:
  - **Fixed:** private mode bound a circle without the vault pin check unless a savings factory was configured. Every bind now runs the full pin (class hash, factory registry, `factory()`, `token()`) and accepts rotating circles only. Other paths already checked the pin before money moved; this closes the gap at the source. Test: `strk20Session.test.ts`.
  - **Fixed:** the partner client's `calls.contribute` trusts its vault and amount. New `verifiedContribution(vault)` checks the pin and takes the round and amount from the chain; `PARTNER_SDK.md` says the plain builders do not check. Test: `partner.test.ts`.
  - **Noted, not changed:** `connectCartridge` does not close an earlier Cartridge connection when the sign-in button is pressed again while signed in (the UI hides the button then; low).
- V2 invite tickets wired into the app behind `NEXT_PUBLIC_INVITE_TICKETS` (off by default); see DECISIONS 2026-12-04 and STATUS.
- PR #34 review, two findings fixed on the same branch:
  - **Release quota:** an unsigned release counted in the same per-(vault, address) bucket as that member's verified claims, and before the releasable check, so an invite holder could use up a member's claim quota. Releases now have their own bucket (`METADATA_RELEASE_PER_ACCOUNT`), counted only when the address still holds a releasable name. Tests: `r7ServerXReview.test.ts`.
  - **Savings joins with tickets on:** `joinCallFor` looked for a V2 ticket without checking the vault type, so joining a `SavingsVault` failed with `BAD_TICKET`. Savings vaults keep `request_join`. Test: `savingsChain.test.ts`.
