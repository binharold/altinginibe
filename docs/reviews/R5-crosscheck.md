# R5 independent cross-check

Reviewed each branch with a three-dot diff against `main` at `1ef5fe8`. Line numbers refer to the reviewed branch.

| Branch | Commit | Verdict | Merge condition |
| --- | --- | --- | --- |
| `ai-panel/47b5a601-1-2` | `260a614` | **merge after fix** | Preserve event-history availability and distinguish a recorded payment from a confirmed transaction. |
| `ai-panel/47b5a601-1-3` | `9b30ca4` | **merge after fix** | Tighten the check that enables trust in forwarding headers. The shared fallback is acceptable for local testing. |
| `ai-panel/47b5a601-1-4` | `ccbb051` | **merge after fix** | Limit publication to the intended workflow, check the active credential, and make pre-commit failures recoverable. Verdict covers only `scripts/enable-ci.sh`. |

## 1-2 · Circle service

**R5-C-01 · high · A missing event bound hides members waiting for approval**

`app/src/lib/chain/starknetCircleService.ts:323`. On Sepolia, a forming circle can have a confirmed join request while the organizer sees no applicant to approve. If both bounds are absent, the service supplies an empty event list. No candidate reaches the `is_pending` check at line 367. The same path reports a paid-late contribution as ordinary paid (line 435) and a settled, actually released payout as unreleased (line 414). The on-chain paid bit and amount owed remain readable. A metadata outage alone is harmless to the scan when the factory bound is configured. Conversely, even functioning metadata can lack a bound because registration preserves only an existing `fromBlock` (`app/src/lib/metadata/handlers.ts:181`).

The old RPC path mapped undefined to genesis (`app/src/lib/chain/rpc.ts:120`). Avoiding that potentially expensive or rejected query is a real improvement. Preserve the bounded scan using a verified deployment bound for the configured chain and factory (`18866511` for the deployment in `docs/DEPLOY.md:105`). When no bound is known, expose history as unavailable in the UI, including the pending list, late status and ambiguous payouts. Keep definitive values where contract views suffice. Extend the no-bound test at `app/src/lib/__tests__/r5ServiceFixes.test.ts:185` to cover each affected state and recovery with the factory bound.

**R5-C-02 · medium · A confirmed toast can carry a reverted transaction hash**

`app/src/lib/chain/starknetCircleService.ts:874`. If another device pays first and this submission receives a reverted receipt, `hasPaid` confirms the member's contribution. The service then replaces the failed event for this hash with a confirmed event. The toast explicitly says “Transaction confirmed” (`app/messages/en.json:230`). A lost receipt has the same attribution problem. The retry at line 941 can also replace a wallet rejection with confirmation if another payment landed, although the first attempt explicitly preserves user rejection. When settlement is known but release history is unavailable, line 872 also labels the entire round status unknown.

Keep the transaction outcome tied to its receipt and hash. Show a separate, translated payment outcome such as “Contribution already recorded” with no unverified hash. Show known settlement independently of unknown release, and apply the rejection rule consistently to retries. Test a reverted hash after another device pays, a missing receipt and a rejected retry. The existing same-ID toast tests alone cannot establish transaction success.

**R5-C-03 · low · The metadata timestamp can run ahead of the freshness window**

`app/src/lib/chain/starknetCircleService.ts:550`. Units agree. The default clock at line 174 produces Unix seconds, and the server accepts an absolute difference of up to 600 seconds (`app/src/lib/metadata/handlers.ts:93`, `app/src/lib/metadata/typedData.ts:13`). With synchronized frozen clocks the 602nd allocation in one second is 601 seconds ahead. A client already 600 seconds fast crosses the limit on its second allocation. Failed signatures also advance the counter, which spans all vaults and signers in the instance. The server then returns 401. Serialize writes per server replay slot and wait for the next real second when needed. Keep the server freshness and replay checks. Test the inclusive boundary and reversed completion order of concurrent writes.

## 1-3 · Paymaster

**R5-C-04 · medium · A deployment label can enable trust in unverified IP headers**

`app/src/lib/paymasterHandler.ts:39`. A self-hosted process with `VERCEL=0` or a copied `VERCEL_ENV=preview` trusts incoming IP headers even if no edge proxy rewrites them. On ordinary Vercel ingress the documented value is a platform-supplied public IP, so taking the first entry works for the documented single-IP case. The docs give no general guarantee about the leftmost entry in an arbitrary proxy chain. Trusted Proxy changes the deployment assumptions. Require the exact platform marker `VERCEL === "1"` as the country gate does, reserve it for deployments behind that ingress, and validate a single platform-provided IP. Fall back on missing or ambiguous values. Test the negative marker, environment label alone and multi-value input. [Vercel request headers](https://vercel.com/docs/headers/request-headers#x-forwarded-for) · [Vercel system environment variables](https://vercel.com/docs/environment-variables/system-environment-variables#vercel)

**R5-C-05 · medium · Self-hosted sponsorship shares one process-wide quota**

`app/src/lib/paymasterHandler.ts:54`. All clients reaching the handler off Vercel share 30 requests per 60 seconds per process. The limiter runs at line 163 before JSON parsing and policy validation. One client's traffic can therefore cause an unrelated member's valid gasless request to receive 429 on that instance. The branch test confirms cross-client contention. This fallback is reasonable for local devnet and protects sponsor capacity. Before enabling public self-hosted sponsorship, enforce per-client limits at a trusted ingress with a verified peer identity and retain a separate overall sponsor cap. Keep sponsorship disabled on public hosts without such an ingress.

The normal `/api/paymaster` route matches `app/src/proxy.ts:12`. The country gate returns 451 for blocked API requests before the handler. Policy rejection at `app/src/lib/paymasterHandler.ts:180` also precedes the upstream fetch at line 198. The sponsorship key and URL come from server-only variables at lines 20–27. Across the reviewed diffs, the vault authority, custody model, invitation rules, payout order and fee rules remain intact.

## 1-4 · CI enablement script

**R5-C-06 · high · Enabling CI also publishes unrelated local commits**

`scripts/enable-ci.sh:118`. A clean local main may already contain an unpublished feature or draft. Line 76 counts those commits and continues. The ordinary fast-forward push then publishes all of them alongside the workflow. Start from the fetched remote tip or require local and remote tips to match. For retry after a rejected push, allow a local lead only after confirming it consists solely of the intended workflow change. The script uses a normal push and makes no GitHub repository settings calls.

**R5-C-07 · medium · A failed commit can prevent a clean rerun**

`scripts/enable-ci.sh:116`. If a commit hook or commit signing fails, the copied workflow stays staged. The next invocation stops at the clean-tree check on line 59. Cleanup at line 103 handles only verification failure for a newly created destination. An interrupt after copying or a verify failure after overwriting a locally tracked workflow can also leave changes behind. Isolate preparation in a temporary worktree or install bounded pre-commit cleanup that restores the original destination and index on failure or interruption. Preserve a successfully created workflow commit after a rejected push so it can be retried safely.

**R5-C-08 · medium · Scope detection can use an inactive account**

`scripts/enable-ci.sh:48`. Installed gh 2.106.0 uses quoted scope names in human-readable output, so the pattern matches the ordinary classic-token format. However, status without `--active` includes other accounts. An inactive account's workflow scope can satisfy the check while the active credential lacks it. An inactive account error can also fail the login check at line 81. Fine-grained or environment-provided tokens may have workflow write permission without a classic scope list or an interactive refresh path. Query the active account's structured status, check its authentication state, and match whole scopes for classic OAuth. Treat absent scope metadata as undetermined and let the normal push report actual permission failures. Only offer refresh for a refreshable credential. Git transport can use credentials separate from gh. [GitHub CLI auth status](https://cli.github.com/manual/gh_auth_status)

**R5-C-09 · low · An existing workflow path can produce false success**

`scripts/enable-ci.sh:65`. If remote main already contains a different workflow at the same path, the script reports CI enabled and exits successfully. The unfiltered run list at line 42 can even show a successful run from an unrelated workflow. Compare the remote blob with the intended template, report a mismatch for owner review, and filter status to this workflow and main. An identical remote file should remain a safe no-op.

## Verification

Targeted tests on isolated snapshots passed on both reviewed app tips (38 on 1-2 and 24 on 1-3). The CI script passed Bash syntax checking and was reviewed statically. The live publication path was not exercised. On the review branch based on `1ef5fe8`, `scripts/verify.sh` passed all seven checks, including 76 contract tests and 183 app tests.
