# R12 deep audit: response

[R12-deep-audit.md](R12-deep-audit.md) came with PR #14, which also implemented its fixes.

PR #14 was based on `main` before PRs #12, #13 and #15. Those PRs already fix most of the same
findings with their own code, so PR #14 conflicts with `main` and would have added a second copy of
the same features. It was therefore **not merged as-is**. The fixes no merged PR covered were ported
onto `main`, with new tests in `app/src/lib/__tests__/r12PortedFixes.test.ts`.

The R12 file refers to `deepAuditFixes.test.ts`; that test file belongs to PR #14 and is not on
`main`.

| ID | Where it is fixed on `main` |
|---|---|
| F-01 signature length and body size | PR #12, Bulgu 2: `MAX_ACCOUNT_SIGNATURE_FELTS = 128`, metadata body cap 4 KB plus a maximal signature. PR #15: the paymaster body cap, and signature felts below the field prime. |
| F-02 address bounds; RPC failures as 503 | Ported: `isHexAddress` accepts only non-zero addresses below 2^251. `register`, `add_code` and `claim` answer 503 when the chain cannot be read. PR #15: the paymaster forwarder and approve checks. |
| F-03 re-joining after a rejection | PR #12 (G1): a re-application replaces its own stale verified claim, and stale names are released. The in-place claims mutation needs no fix: both stores hand the mutation a copy. |
| F-04 paymaster gate before RPC; `MAX_DEADLINE` | PR #12 (Bulgu 8) and PR #15: local checks run before any RPC read. Ported: sponsored deadlines stay at or below the vault's `MAX_DEADLINE`. |
| F-05 account-switch races; `/create` retry | PR #12 (`ensureOrganizerJoined`, G2). PR #13 and PR #15: the account is bound across prompts, and the old signer is dropped at once. |
| F-06 STRK20 wallet list and private name box | PR #15: look-alike wallet names, the icon size cap and closing a late connection. PR #12 (Bulgu 3): stale names in the private pre-check. Ported: at most 32 wallets per page, wallet names cleaned and cut at 80 characters, and the "Save my name" box hides once the name is stored. |
| F-07 codec, IPv6 buckets, stats cache, metadata client | PR #15: `FeltReader` u128 bounds, IPv6 canonical buckets, strict `totalPaidOutBaseUnits`. Ported: 60 s clock-skew tolerance and total checks for the shared stats cache; a 15 s metadata request timeout, with Retry-After kept on every error. |
| F-08 bidi characters, geo `no-store`, dates, `InviteView` | PR #12 (Bulgu 4 and 10): bidi and invisible characters refused, `<bdi>`, dates in the active locale. PR #15: `no-store` on blocked responses, a cached `Intl` formatter, `InviteView` load errors. Ported: C1 control characters in names. |

**Also fixed while porting.** Three test files held literal invisible and text-direction characters.
One of them, `auditB4Bidi.test.ts` from PR #12, was mine. They are now written as `\u` escapes. A new
test keeps `app/src` free of such characters, because they can make code read differently from how
it runs.
