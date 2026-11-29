# R6 paymaster review

Reviewed `d50330c` against R5-C-04 and R5-C-05 after merging branches 3-1 through 3-4. Finding locations below refer to the reviewed commit.

| ID | Severity | File:line | Scenario | Recommendation and resolution |
| --- | --- | --- | --- | --- |
| R6-P-01 (R5-C-05) | Medium | `app/src/lib/paymasterHandler.ts:108` | A self-hosted process with both test-runner flags and configured credentials could forward a valid sponsorship request without the server opt-in. | Removed the test exception. Policy tests now explicitly enable self-hosted sponsorship and restore the environment after each test. A regression test checks that the flags alone grant no permission. |
| R6-P-02 (R5-C-04) | Low | `app/src/lib/paymasterHandler.ts:83` | On Vercel, an empty forwarded header and a valid real-IP header selected a per-IP bucket despite the invalid primary header. | Consult the secondary header only when the primary header is absent. Regression coverage includes a present, empty primary header and a valid secondary address. |

## Checks on the merged code

- Only the exact server marker `VERCEL=1` enables IP-header trust. Missing, malformed and multiple addresses use the shared bucket. Self-hosted opt-in retains that bucket. The overall limit of 120 requests per minute applies per process alongside the 30-request client limit.
- The only self-hosted sponsorship switch is the server-side `PAYMASTER_ALLOW_SELF_HOSTED=1`. Public-prefixed variables cannot enable sponsorship or supply its credentials. GET returns a single boolean field. An otherwise valid request with sponsorship disabled receives a fixed 503 error with no configuration names or values.
- Policy validation at `app/src/lib/paymasterHandler.ts:220` precedes the paymaster fetch at line 245. Policy rejection returns immediately. The proxy matcher at `app/src/proxy.ts:12` includes the route, and the country gate returns HTTP 451 for blocked API requests.
- Traced the local wallet paths. Mock mode selects the simulated service at `app/src/lib/services.ts:21`. Devnet submits through the funded account at `app/src/lib/wallets/devnetWallet.ts:108`. Neither path calls the sponsorship route, so its default 503 does not affect local circle flows.

**Merge verdict.** Approve with both fixes in this review commit.

**Proposed deployment note.** Reserve `VERCEL=1` for Vercel ingress. Leave self-hosted sponsorship disabled by default. Public self-hosted sponsorship requires per-client limits at a trusted ingress because the application shares one bucket per process on that deployment.

**Verification.** The final full `scripts/verify.sh` run returned `RESULT: OK` with 76 contract tests and 227 app tests, including 20 paymaster tests. On the first run the Redis concurrent-write test exhausted its retry limit. It passed on a focused rerun and on the full rerun. The local wallet assessment above is based on source tracing; the optional browser/devnet suite was not run.
