# Audit 2026-12-20: server, data privacy and transaction reliability

Scope: `main` at `bc58414`. Server side (`app/src/app/api/**`, `src/proxy.ts`, `countryGate.ts`,
`countryBlock.ts`, `netlifyEdgeGate.ts`, `rateLimit.ts`, `requestBody.ts`, `securityHeaders.ts`, the
metadata store files, `partner/`, `ramps/`), what the server stores and logs, and the client write
paths (`chain/starknetCircleService.ts`, `chain/rpc.ts`, `txErrorUi.ts`, `homeActions.ts`,
`wallet.ts`). Earlier rounds (R7 to R13, the 2026-12-01 and 2026-12-04 audits) were read first so
fixed findings are not reported again. `contracts/` and the STRK20 files are out of scope.

Files owned by open PRs were read but not changed: #52 (`metadata/handlers.ts`, `metadata/server.ts`,
`metadata/verify.ts`, `paymasterHandler.ts`, `stats.ts`, `chain/vaultPin.ts`,
`wallets/starkzapWallet.ts`, `strk20/privateSession.ts`), #51 (create, join and invite pages) and
#54 (`chain/errors.ts`). `handlers.ts` and `paymasterHandler.ts` were read for logging and error
text only, not line by line.

No finding puts funds at risk. Every fix has a test in
`app/src/lib/__tests__/audit20261220.test.ts` that fails on the old code.

| # | Severity | Finding | Where | Status |
|---|---|---|---|---|
| S-1 | Medium | `create_circle` is the only write that does not revert when sent twice: it deploys another vault. When the receipt wait failed after the wallet had returned a hash (starknet.js `waitForTransaction timed-out`, node unreachable), the create page showed "The network is not reachable. Try again." and Create sent a second `create_circle`. If the first one had landed, it was left without a name, an invite code or the organizer's join, and the second vault used one more of the account's 5 sponsored creates per day. Same for savings circles. | `starknetCircleService.ts` `createCircle` (main: line 1377), `createSavingsCircle` (main: line 2570) | **Fixed.** `sendCreate` keeps the hash of a create whose receipt wait failed (keyed by organizer, factory and calldata; in memory for the open tab). The next create with the same parameters first asks the node about it: final and SUCCEEDED, its receipt is used and nothing is sent; final and REVERTED, or unknown to the node, a new create is sent; known but not final (pre-confirmed), or the lookup fails, NETWORK again and nothing is sent. `ChainReceipt` now carries the node's `finality_status`. |
| S-2 | Low | `payArrears` had no read-back after a failure, unlike `payContribution` (X-03, R5-C-02). A late payment whose receipt was lost showed "network" and kept the debt on screen; paying again failed with `ALREADY_PAID`. | `starknetCircleService.ts` `payArrears` (main: line 2494) | **Fixed.** After any failure except a wallet rejection or a wrong account, `has_paid` is read; if the chain shows the payment, the result is `alreadyOnChain` and the toast shows "already recorded" (no hash). Otherwise the original error is thrown. |
| S-3 | Low-Medium | A malformed `BLOCKED_COUNTRIES` entry was dropped and the rest of the list used as written, so a typo such as `IN,GH;ZA` blocked only `IN` (red line 7). The warning was also logged on every request. | `countryBlock.ts` `parseBlockedCountries` (main: lines 40-51) | **Fixed.** A list with any malformed entry adds its valid entries to `IN,GH,ZA`; a fully valid list is still used as written (the list stays configurable). The warning is logged once per configured value. DEPLOY.md says so. The existing `countryBlock.test.ts` expectation for `"IND, India, GB, 12"` changed from `["GB"]` to `["GB","IN","GH","ZA"]` (stricter). |
| N-1 | Low | `setPayoutOrder` and `setSavingsSchedule` sent again after a lost receipt make a new order version, so members who already confirmed must confirm again. No funds risk: the contract checks the version. | `starknetCircleService.ts` | Not changed. A fix would read `order_version` back before sending again; noted for a later round. |
| N-2 | Info | Limits of S-1: a hash the node still does not know after the long receipt wait is treated as not landed (Starknet nodes see a transaction only once it is in a block, and the wait already polled about 100 s). A wallet or paymaster call that fails before returning a hash leaves nothing to look up. The kept hash is lost on reload, as for `pendingSetups`. | `starknetCircleService.ts` | Documented. |
| N-3 | Info (owner) | Circle metadata in Redis (circle name, display names, member addresses, invite-code hashes) has no expiry, also after a circle completes or is cancelled. Retention is open in [LEGAL_QUESTIONS.md](../LEGAL_QUESTIONS.md) question 8. | `metadata/redisStore.ts` | Not changed: the retention period is a legal and product decision. |
| N-4 | Info | Country codes that are well-formed but not countries (`XX`, `ZZ`, `EU`, `AP`) count as allowed countries, not as missing geo. Netlify documents `context.geo.country.code` as an ISO 3166 code; what it sends for unknown locations could not be checked here. | `countryBlock.ts` | Not changed. |

## Checked, no change needed

- Request gate: off Netlify, production without trusted geo blocks every request (fail closed);
  only Netlify's own edge-bound meta header is trusted, and the edge function strips client copies.
  Blocked responses are `no-store`. The proxy removes the meta header before page rendering.
- Rate limits: bucket ids are hashed (no raw IPs in Redis); Redis failures fall back to per-instance
  limits; exact-once nonce buckets survive window boundaries.
- Request bodies are bounded by bytes and time, including chunked bodies, and decoded as strict UTF-8.
- Logs: the server and client log lines name vaults, counts and HTTP statuses only; no names, invite
  codes, claim secrets, IPs or tokens. Store errors never carry the Redis URL or token.
- Invite codes travel in the URL fragment and in POST bodies only (never in a query string), are
  128-bit random, and are compared as SHA-256 hashes in constant time.
- The private-claim proof (#52's `handlers.ts`) may read a pre-confirmed join receipt, but the claim
  is stored only after the on-chain link check, which reads the latest accepted state.

## Tests

`app/src/lib/__tests__/audit20261220.test.ts` (14 tests): S-1 reuse of a landed create (with a
confirmed toast for the earlier hash), no send while pre-confirmed or while the lookup fails, a new
send after a revert or an unseen hash, other parameters are a new create, the savings path,
`finality_status` parsing; S-2 read-back, original error kept, wallet rejection kept; S-3 typo keeps
the defaults, a valid list is used as written, one warning per value. With the service and
`countryBlock.ts` fixes reverted, 7 of the 14 fail (4 for S-1, 1 for S-2, 2 for S-3); the other 7 pin
behaviour that was already right (a revert or other parameters still send a new create, a wallet
rejection stays a rejection, a valid list is used as written).
