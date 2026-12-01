# Codex review (2026-12-01): response

The owner passed on three findings from a Codex review of `main` at `e0f3917`. Each one was verified in the code, reproduced with a test that fails on the old code, and fixed on branch `claude/codex-findings`.

| # | Finding | Verified | Fix | Tests |
|---|---|---|---|---|
| 1 | A rejected applicant keeps reserving a display name and a slot under `MAX_CLAIMS_PER_CIRCLE` (64). A full record blocks new joins in the app. | **Yes.** A claim is verified when the address is pending on-chain (`isLinkedOnChain`) and verified claims never expire. `reject_request`, a Forming `remove_member` or a Forming `leave` clears the on-chain link but not the claim. | When a write is blocked by a name conflict, or by a full record when the writer needs a slot, the server re-checks the blocking chain-linked holders on-chain. It releases each one that is no longer a member or pending. See below. | `codexStaleClaims.test.ts` (5). The 2 release tests fail on the old code; the 3 "keeps" tests pass on both. |
| 2 | A late Cartridge connection can replace the active wallet. The same race exists in session refresh and sign-out. | **Yes.** `connectCartridge`, `connectDevnet` and the `ensureSessionCovers` fallback wrote the signer after their awaits, with no check. Sign-out cleared state only after its own awaits. In private mode this could switch the active identity under the user; transactions would then fail the account check (`WRONG_ACCOUNT`). No unauthorized transfer was found. | An identity generation in `app/src/lib/wallets/session.ts`, described below. | `codexSessionRace.test.ts` (5). 4 fail on the old code; the 5th, an undisturbed sign-in, passes on both. |
| 3 | Without Redis, or when Redis fails, the sponsorship quota is counted per server instance, so the total spend can exceed the daily budget. | **Yes.** `RedisRateLimiter.consume` fell back to memory on store errors. Without Redis the limiter was memory-only, and the per-account quota used it. | `RedisRateLimiter.consumeShared` counts in Redis only and throws on store errors; `isSharedRateLimiter` detects it. The quota is described below. | `paymasterAccountQuota.test.ts`: 4 new tests (Netlify without Redis gives 503, Redis down gives 503, Redis up enforces 100/day, memory allowed only for the self-hosted single process). |

## Finding 1: how claims are released

- Candidates are bounded to `MAX_REVALIDATIONS_PER_WRITE = 16` per write.
- Several holders are never released:
  - the organizer;
  - seed claims;
  - unverified claims, which keep their own rules: they expire after 1 hour and verified writers displace them.
- An RPC failure releases nothing, so the original 409 or 429 stands.
- A holder confirmed as still linked is cached for 30 s per RPC client, so repeated blocked writes cannot multiply RPC calls. Repeated attempts move on to holders not checked yet. A release after a rejection can therefore take up to 30 s.
- A claim is deleted only if it is still the one that was checked: same `claimedAt`, name and source.
- This applies to signed claims, private claims and the organizer's own name at registration.

## Finding 2: how the identity generation works

- Every choice of identity starts a new generation:
  - a passkey sign-in;
  - the local test wallet;
  - a private identity;
  - clearing a private identity;
  - signing out.
- A connect or refresh that started under an older generation writes nothing. It closes the connection it opened, unless the newer choice is another passkey sign-in, which must not be logged out.
- A session refresh only applies to the connection and generation it started with; otherwise it throws `SessionRefreshError`.
- Sign-out drops the signer at once, before its awaits.

## Finding 3: when sponsorship pauses

- The per-account quota uses `consumeShared` only. With no shared limiter, or on any limiter error, sponsored executions answer **503** ("Sponsored transactions are paused…") and nothing goes upstream.
- Memory counting is allowed only for an explicitly self-hosted single process: `PAYMASTER_ALLOW_SELF_HOSTED=1`, and not on Netlify or Vercel.
- The other abuse limits (per IP, overall, metadata) keep their memory fallback, so the app stays available.

## Verification

- `scripts/verify.sh app`: see the PR.
- The new tests were also run against the old code from `origin/main`. They fail there for findings 1 and 2. Finding 3's tests need the new export, and they assert a 503 that the old code never returned.
