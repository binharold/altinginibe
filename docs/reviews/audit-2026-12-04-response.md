# Audit 2026-12-04: findings and fixes

Scope: `main` at `6eb3454` (after PR #31). Report-only review first (14 findings, sent to the
owner in Turkish), then this fix round. `contracts/` is unchanged: no finding needed a contract
change, and contract changes need a review by a different account (AGENTS.md).

No finding put funds at risk or broke a red line. They are availability and robustness issues:
an outsider or an invite holder could stop sponsored transactions, leave a new circle without its
name, block joins, or keep the keeper from reaching some circles.

| # | Severity | Finding | Status in this PR |
|---|---|---|---|
| 1 | High | The paymaster's overall per-minute cap (`PAYMASTER_OVERALL`, 120/min) was spent in the route before the request was parsed or checked, so junk POSTs from a few IPs blocked every sponsored call. | **Fixed.** The route runs only the per-IP bucket. The overall cap counts only policy-valid non-execute requests; executions are bounded by the signed per-account quotas and the shared daily budget. Test: 50 IPs of junk and unconfigured requests leave the cap untouched. |
| 2 | Medium | If the metadata `register` write failed after `create_circle` succeeded, the new circle had no name or invite gate, and pressing Create again made a second vault. | **Fixed.** `register` is retried (0 s, 2 s, 6 s; honours a Retry-After up to 30 s). If it still fails, the service keeps the setup in memory and throws `RegistrationPendingError` (`METADATA_PENDING`); the create pages show a "Finish setup" button that runs `finishPendingSetup(vault)` (register, then the organizer's join or the savings setup). Create is disabled meanwhile. A permanent 4xx refusal is shown as before. Limit: the pending setup lives in the open tab only. |
| 3 | Medium | Ten unverified claims (random undeployed addresses, renewed hourly) filled `MAX_UNVERIFIED_CLAIMS_PER_CIRCLE`, so a real member's first (unverified) claim got 429 and the join stopped. | **Fixed.** The cap answers `429` with code `UNVERIFIED_CAP`; `requestJoin` then goes on with `request_join`, and the verified re-claim that follows is not counted against that cap. A plain 429 still stops the join. |
| 4 | Medium | The per-circle claim and view buckets are counted after the invite code matched but before the signature check, so an invite holder can keep them full. | **Not changed.** Needs the invite code (an insider). Moving the bucket after the signature check would not help: undeployed addresses are accepted as unverified without a checkable signature, and the current order protects the RPC. Recommended next step: count the claim bucket per (vault, address) as well, or let the join continue past a rate-limited first claim. |
| 5 | Medium | Any account could create up to its full daily quota of sponsored circles, cheaply filling the keeper's 200-circle window and the shared budget. | **Fixed** (limit). New per-account rule `PAYMASTER_CREATE_CIRCLE_PER_ACCOUNT`: 5 sponsored `create_circle` executions per account per day, counted only after the signature and the account's own quota. The keeper window now rotates (finding 11). |
| 6 | Low-Medium | `scripts/keeper.sh` swallowed RPC errors inside `$(...)` (bash clears errexit there): a failed event scan read as "0 circles" and exited 0. | **Fixed.** `circles_of` checks the RPC call and the event page and returns non-zero; the caller stops with an error before any call. |
| 7 | Low | `fakeChain` answers `is_pending = 1` for everyone, which hid finding 3 from the tests. | **Partly.** The new join and create tests set `is_pending = 0` where the real flow needs it. The fake's default is unchanged (many tests rely on it). |
| 8 | Low | A comment claimed one account could never use up the paymaster budget. | **Fixed** (reworded; it now says a single account is bounded by its own quota). |
| 9 | Medium | Extra invite codes (`add_code`) cannot be revoked. | **Not changed.** By design old codes keep working so members are not cut off, and there is no rotate-code feature today; the V2 contract proposal (PR #28) adds revocable invites. |
| 10 | Medium | The per-vault organizer bucket was counted before the signature check, so anyone who knew the vault address could block the organizer's `register` (and, with finding 2, leave new circles unnamed). | **Fixed.** Counted only after a valid organizer signature, for `register` and `add_code`. The per-IP write bucket still bounds junk RPC work. |
| 11 | Medium | The keeper (TypeScript and bash) always took the first 200 circles per factory, so newer circles were never processed once a factory had more. | **Fixed.** `discoverVaults(rpc, config, { windowStart })` and `keeper.sh` take a 200-circle window that wraps around; `keeper.sh` moves it every hour (`(now / 3600 * 200) % total`). |
| 12 | Medium (if sponsorship is on) | The nonce, account quota and daily budget were spent before the upstream call and never handed back. | **Fixed for definite refusals.** On a non-OK HTTP answer or a JSON-RPC error from the upstream, the account quota, the create-circle quota and the daily budget are released (`ReleasableRateLimiter`). The nonce is never released (no replay). On a timeout or malformed answer nothing is released, because the execution may have gone through. |
| 13 | Low-Medium | A `/api/stats` scan that timed out kept running and could later overwrite a newer cached result. | **Fixed** (the overwrite). A late scan never replaces a fresher cache entry. A timed-out scan still runs to its end; each scan is bounded by the RPC timeouts. |
| 14 | Low | The page CSP is report-only; invite codes sit in `localStorage`. | **Not changed** (known R9-3; switching `CSP_SCRIPT_POLICY` to `enforce` waits for the phone test). |

## Tests added

- `paymasterRateLimit.test.ts`: overall cap counted only for valid requests; junk cannot use it up.
- `auditG3PaymasterBudget.test.ts`: per-account create limit; refund on HTTP 502 and on a JSON-RPC
  error; nonce never refunded; no refund on a malformed answer; memory and Redis `release`.
- `r7ClientFixes.test.ts`: join continues past `UNVERIFIED_CAP` (fails with the fix off); a plain
  429 still stops it.
- `chainService.test.ts`: register retry; pending setup finished later without a second vault;
  permanent refusal not kept pending.
- `r7ServerXReview.test.ts`: junk register and add-code signatures never touch the organizer bucket.
- `securityAuditFixes.test.ts`: rotating keeper window; late stats scan (fails on the old code).

## Notes, not changed

- `scripts/setup.sh` pipes installer scripts from the network into `sh` without a pinned checksum.
- `displayNameKey` folds case, width and invisible characters but not homoglyphs (for example
  Cyrillic `а` for Latin `a`); short addresses stay under names as the anti-impersonation signal.
- `buildReleaseSavingsCall` does not validate the member address on the client; the vault does.
