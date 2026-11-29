# R7 — Y-1 strict SNIP-29 paymaster proxy, D-1 rate-limiter pruning

Branch: `ai-panel/e95d89ce-1-1` (from `main` at 901ef0c). `contracts/` untouched.

**Do not set PAYMASTER_API_KEY until this branch is merged and cross-reviewed by a different account.**

## Changes

- `app/src/lib/paymasterPolicy.ts`
  - New strict SNIP-29 parser (`parseSnip29Request`, internal). It accepts exactly one
    JSON-RPC 2.0 object (no batch arrays, no positional params) with `jsonrpc`, `id`, `method`
    and `params`. Only `paymaster_buildTransaction` and `paymaster_executeTransaction` are allowed.
    `params` must be `{ transaction, parameters }`. `transaction.type` must be `"invoke"`
    (`deploy` and `deploy_and_invoke` are rejected). `parameters` is `{ version: "0x1",
    fee_mode: { mode: "sponsored" }, time_bounds? }`. Unknown keys are rejected with 400
    at every level: envelope, params, transaction, invoke, parameters, fee_mode, time_bounds,
    each call, typed_data, domain, message, each typed_data call and types.
  - Build: validates `invoke.user_address` (non-zero hex address < 2^251) and
    `invoke.calls[]` (`{to, selector, calldata}`, hex `to`/`selector`, felt calldata,
    at most 128 felts per call, 1 to 3 calls).
  - Execute: parses `invoke.typed_data` as a SNIP-9 OutsideExecution, v2 (SNIP-12 revision 1)
    or v1 (revision 0), selected from `domain.version`. The message layout must match.
    It checks `primaryType === "OutsideExecution"`,
    `domain.name === "Account.execute_from_outside"`, `domain.revision === 1` (v2),
    and `domain.chainId` equal to the configured chain id (SN_SEPOLIA; SN_MAIN is always
    refused). The `types` entries must equal the canonical SNIP-9 definitions; the domain
    type entry may be omitted. `Caller` must be ANY_CALLER or a configured forwarder.
    It also checks the `Execute After`/`Execute Before` window, `calls_len`/`calldata_len`
    consistency (v1), and that `signature` is a felt array of 1..128 elements. The
    message calls (`To/Selector/Calldata`, v1 `to/selector/calldata`) then go through
    the same allowlist as build calls.
  - One allowlist, `validateSponsoredCalls(calls, deps, userAddress)`, used for both
    methods. It keeps every existing rule: the exact approve paired with
    contribute/pay_arrears on a pinned vault; the 3-call approve + contribute(r) +
    release_payout(r) bundle; a single factory `create_circle`; a single allowlisted write
    on a verified vault; no standalone token calls. New: no call may target the user's own
    account, approve `low`/`high` must each be below 2^128, and `user_address` may not be
    the factory or the token.
  - `validatePaymasterRequest` now returns `upstreamBody`. That body is a new object built
    field by field from validated values (`jsonrpc`, `id`, `method`, `params.transaction`,
    `params.parameters`). Nothing is spread from the client body. (Cross-review update:
    call and message felts are now re-emitted as canonical hex and `time_bounds` as
    numbers; the domain and the signature stay verbatim. The felt values are unchanged, so
    the SNIP-12 hash and the user's signature still match. See below.)
  - D-1: `InMemoryRateLimiter` prunes expired buckets once per window and caps tracked
    keys at 10 000, evicting the oldest first. A `size` getter was added for tests.
- `app/src/lib/paymasterHandler.ts`
  - Forwards only `JSON.stringify(validation.upstreamBody)`; `parsedBody` is never sent.
  - Policy deps now carry `chainId` (SN_SEPOLIA in every mode; devnet's default chain id
    is SN_SEPOLIA too) and `outsideExecutionCallers` from the new server-only env var
    `PAYMASTER_FORWARDER_ADDRESS` (comma-separated hex; never `NEXT_PUBLIC_`).
  - `getPaymasterClientKey(request, env)` and `handlePaymasterPost(...)` keep the same
    signatures and behaviour. Body size limit (413), per-IP and overall rate limits (429),
    the vault pin check, the exact approve amount, secret redaction, 501 without a key and
    503 when self-hosted are all unchanged.
- Tests (see below). `app/src/lib/__tests__/chainGates.test.ts` (not on my file list) got
  a minimal, unavoidable change: its request helper used the old non-standard
  `params.calls` shape, which the strict parser now rejects. It now uses the SNIP-29
  fixture. The assertions are unchanged.

## Sources (SNIP-29 shapes)

- starknet.js 10.8.0, `app/node_modules/starknet/dist/index.mjs`:
  - `PaymasterRpc.fetch` (section "src/paymaster/rpc.ts"): the body is
    `{ id, jsonrpc: "2.0", method, params }` with by-name `params`.
  - `PaymasterRpc.buildTransaction`: `params = { transaction: { type: "invoke", invoke:
    { user_address, calls: [{ to, selector: getSelectorFromName(entrypoint), calldata:
    CallData.toHex(...) }] } }, parameters: { version, fee_mode, time_bounds } }`.
    `convertFeeMode` emits `{ mode: "sponsored" }` or `{ mode: "default", gas_token }`.
    `convertTimeBounds` emits `{ execute_after: executeAfter || 1, execute_before }`
    (numbers), and `undefined` drops out of the JSON.
  - `PaymasterRpc.executeTransaction`: `invoke: { user_address, typed_data, signature:
    signatureToHexArray(...) }` with the same `parameters`.
  - `Account.buildPaymasterTransaction`: `version: "0x1"`, `type: "invoke"` unless
    `deploymentData` is given. `Account.executePaymasterTransaction` signs the typed data
    the paymaster returned (`preparePaymasterTransaction`). It checks the typed-data
    chainId and that the calls are strictly equal (`assertPaymasterTransactionSafety`),
    accepting `calls` (SNIP-9 v1) or `Calls` (SNIP-9 v2).
  - `OutsideExecutionTypesV1` / `OutsideExecutionTypesV2` and
    `outsideExecution.getTypedData` / `getDomain`: domain `name:
    "Account.execute_from_outside"`, `version` "1"/"2", v2 `revision: "1"`.
  - `paymasterSnip29.test.ts` captures the request starknet.js `PaymasterRpc` actually
    sends and asserts that it deep-equals the fixtures.
- starkzap 4.0.1, `app/node_modules/starkzap/dist/src/wallet/index.js` and `utils.js`:
  `wallet.execute` → `executeSponsored` → `account.executePaymasterTransaction(calls,
  paymasterDetails({ feeMode: { type: "paymaster" } }))`. `paymasterDetails` maps this to
  `{ mode: "sponsored" }`. An undeployed account uses `deployPaymasterWith`
  (`deploy_and_invoke`), which this proxy rejects (see Decisions). The Cartridge path
  (`wallet/cartridge.js`) also calls `walletAccount.executePaymasterTransaction`. Our app
  wires `paymaster: { nodeUrl: <origin>/api/paymaster }` in
  `app/src/lib/wallets/starkzapWallet.ts`.
- SNIP-29 spec: https://github.com/starknet-io/SNIPs/blob/main/SNIPS/snip-29.md (status
  "Review"). V2 typed data has domain `name "Account.execute_from_outside"`, `version "2"`,
  and message `Caller, Nonce, Execute After, Execute Before, Calls[{To, Selector,
  Calldata}]`. Felts are hex strings. The spec's linked JSON (`assets/snip-x/paymaster_api.json`)
  returned 404.
- AVNU paymaster: https://github.com/avnu-labs/paymaster
  - `crates/paymaster-rpc/src/lib.rs` registers `paymaster_buildTransaction` and
    `paymaster_executeTransaction` (plus health/isAvailable/executeDirectTransaction/
    getSupportedTokens). Params are a single by-name struct. The repo's
    `docs/specification/paymaster.openrpc.json` still uses the older names
    `paymaster_buildTypedData` / `paymaster_execute` and does not match the code.
  - `crates/paymaster-rpc/src/endpoint/build.rs`, `execute.rs`, `common/mod.rs`:
    `transaction` is tagged by `type` (`invoke`, `deploy`, `deploy_and_invoke`,
    `apply_action`, `invoke_and_apply_action`). `parameters` is tagged
    `version: "0x1"` with `fee_mode` (`sponsored` / `default` + `gas_token`, optional
    `tip`) and optional `time_bounds { execute_after, execute_before }` as u64.
    No `deny_unknown_fields`, so AVNU silently ignores extra fields. That is why the
    proxy must rebuild the body instead of relying on upstream strictness.
    The execute response is `{ transaction_hash, tracking_id }`.
  - `crates/paymaster-execution/src/execution/build.rs` and `mod.rs`,
    `crates/paymaster-starknet/src/transaction/mod.rs` and `time.rs`: emits SNIP-9 **v1 or
    v2** (chosen from the account), never v3. Domain name "Account.execute_from_outside",
    version 1/2, v2 revision 1. **Caller = AVNU forwarder address** (not ANY_CALLER).
    The nonce is random. The default time bounds are `execute_after = 1` and
    `execute_before = now + 3600 s`.

## Tests

- New `app/src/lib/__tests__/paymasterSnip29.test.ts` (23 tests) and fixtures
  `app/src/lib/__tests__/fixtures/snip29.ts`:
  - The fixtures equal the bodies captured from starknet.js `PaymasterRpc.buildTransaction`
    (with and without time bounds) and `executeTransaction`.
  - Build and execute (SNIP-9 v2 and v1) are accepted for approve+contribute,
    approve+contribute+release_payout, and single create_circle. A `fetch` spy
    asserts that the forwarded body deep-equals the rebuilt `upstreamBody` and has no
    extra key paths.
  - ANY_CALLER and AVNU-style hex-encoded domain fields are accepted.
  - Bypass: a `params.calls` decoy plus an evil `transaction.invoke.calls` → 400 and
    nothing forwarded. The old `params.transaction.calls` decoy → 400. The evil call alone → 403.
  - Unknown keys at every level → 400 (16 mutations, build and execute).
  - Batch arrays, positional params, wrong `jsonrpc`/`id`, other methods, `deploy`,
    `deploy_and_invoke`, `fee_mode: default`, `version: "0x2"`, 0 or 4 calls, and named
    (non-hex) selectors → 400.
  - typed_data containing a token transfer, a standalone approve, an unlimited approve or
    a wrong spender → 403.
  - A wrong or mainnet chain id (hex or `"SN_MAIN"`) → 403.
  - A wrong primaryType, domain name, revision or type definition, a foreign Caller, an
    expired `Execute Before` or one beyond the window → 403. Lying `calls_len` /
    `calldata_len`, and a version mismatch between domain and message → 400.
  - A bad signature (empty, over 128 felts, non-felt) or bad `user_address` → 400. A call
    to the user's own account → 403. `user_address` equal to the factory → 403.
  - Build `time_bounds` in the past or beyond 24 h → 403; inside the window → 200.
  - A `__proto__` key → 400. Reordered client keys still produce the canonical rebuilt body.
  - `PAYMASTER_FORWARDER_ADDRESS` parsing, the SN_SEPOLIA pin, and the rule that without a
    configured forwarder only ANY_CALLER passes.
- `paymaster.test.ts`: every body is now a real SNIP-29 body. The invalid-call cases run
  three ways (build, execute v2, execute v1). The approve+contribute and final-payer
  bundles are accepted. 501, 413, method allowlist, 429 and redaction are unchanged.
- `paymasterRateLimit.test.ts`: uses the SNIP-29 fixture. New D-1 tests: expired buckets
  are pruned (500 keys → 1 after a window), the key cap evicts the oldest bucket first,
  and the limit still applies within a window and renews after it.
- `chainGates.test.ts`: request helper switched to the SNIP-29 fixture (same assertions).

## Decisions

- R7 Y-1: The paymaster proxy forwards only a body rebuilt from validated fields; the client JSON is never forwarded (AVNU ignores unknown fields, so upstream cannot be relied on to be strict).
- R7 Y-1: The proxy accepts only by-name params, `transaction.type = "invoke"`, `parameters.version = "0x1"` and `fee_mode = { mode: "sponsored" }` with no `tip`, exactly what starknet.js 10.x sends; any other key is a 400.
- R7 Y-1: `deploy` and `deploy_and_invoke` are not sponsored: an undeployed non-Cartridge account cannot use AVNU sponsorship through our proxy until a deployment allowlist (pinned account class hash) is designed.
- R7 Y-1: Execute typed data must be SNIP-9 v1 or v2 OutsideExecution on SN_SEPOLIA (AVNU never emits v3); SN_MAIN is always refused.
- R7 Y-1: SNIP-9 Caller must be ANY_CALLER or an address listed in the server-only env var `PAYMASTER_FORWARDER_ADDRESS` (AVNU sets Caller to its forwarder); with no value set, AVNU execute requests are refused (fail closed).
- R7 Y-1: `Execute Before` / `time_bounds.execute_before` must be in the future and at most 24 h ahead (AVNU default is now + 3600 s).
- R7 Y-1: Calldata is capped at 128 felts per call (set_payout_order needs 62 at 30 members) and signatures at 1..128 felts.
- R7 Y-1: No sponsored call may target the user's own account, and `user_address` may not be our factory or token.
- R7 D-1: InMemoryRateLimiter prunes expired buckets once per window and caps keys at 10 000 (oldest evicted first).

## Finding status

| ID | Status | Notes |
| --- | --- | --- |
| Y-1 | **Fixed** | Reproduced at 901ef0c: the old code accepted `params.calls` (decoy) and forwarded the raw body. A legitimate execute could never pass because its calls are inside `typed_data`. Both are fixed. The decoy now gets 400 and the typed_data calls go through the same allowlist. Tests are in `paymasterSnip29.test.ts`. |
| D-1 | **Fixed** | Confirmed: `InMemoryRateLimiter` never deleted expired buckets. It now prunes once per window and caps the number of keys. Tests are in `paymasterRateLimit.test.ts`. |
| Y-1 follow-up | **Owner action** | Before turning on AVNU sponsorship: (1) merge this branch after a cross-review by a different account; (2) copy the AVNU Sepolia forwarder address from AVNU's official docs or dashboard into the server-only env var `PAYMASTER_FORWARDER_ADDRESS`. I did not fill it in because I could not verify the address from an official source. (3) Only then set `PAYMASTER_API_KEY` / `PAYMASTER_URL`. |
| Y-1 follow-up | **Deferred** | Sponsored account deployment (`deploy_and_invoke`) stays refused until it has its own allowlist. The Cartridge path hands execution to the Controller's own `executePaymasterTransaction` (starkzap `wallet/cartridge.js`; `starkzapWallet.ts` notes that Cartridge's policy sponsorship is used there), so the passkey flow should not depend on our proxy for deployment. This is not verified on a device: confirm it in the owner's phone passkey test. |

## Notes for DECISIONS.md / STATUS.md / MORNING.md (not edited by this worker)

- STATUS: "R7 Y-1 strict SNIP-29 paymaster proxy + D-1 limiter pruning: done, verify.sh green (see docs/archive/notes/r7-paymaster.md)."
- MORNING (TR): "Paymaster artık sadece doğrulanmış alanlardan yeni bir istek kuruyor; imzalı typed_data içindeki çağrılar da aynı izin listesinden geçiyor. PAYMASTER_API_KEY'i bu dal başka bir hesapça incelenip birleştirilmeden girmeyin. Ayrıca AVNU'nun Sepolia forwarder adresini resmi AVNU dokümanından alıp PAYMASTER_FORWARDER_ADDRESS olarak (sunucu tarafı, NEXT_PUBLIC değil) eklemeniz gerekiyor."
- New server-only env var for `.env.example` / docs/DEPLOY.md: `PAYMASTER_FORWARDER_ADDRESS` (comma-separated hex).

## Cross-review update (R7 round 2, reviewer branch `ai-panel/e95d89ce-2-1`)

Full review: `docs/reviews/R7-xreview-paymaster.md`. Changes on top of 065e9c4:

- `getVaultContribution` is now required, and the policy denies by default when any
  dependency is missing (factory, token, `isCircle`, `getVaultContribution`) or a lookup
  throws. Before, an approve of any bounded amount passed when the contribution lookup was absent.
- New `checkCallArguments`: `create_circle` must be exactly `(capacity 2..30,
  contribution 1..2^128-1, period 0|1)`, and every vault write has its exact ABI arity and range
  (round 1..30, member address non-zero, `confirm_order` version >= 1, `set_payout_order`
  with equal-length order/deadlines, 1..30 entries, u64 deadlines).
- Upstream felts in calls and the typed_data message are canonical hex. Before, decimal
  strings were forwarded verbatim, and the allowlist read them as decimal while AVNU's `UfeHex` / typed-data
  decoders may read them differently. `time_bounds` are sent as u64 numbers, which is what AVNU's
  `TimeBounds { execute_after: u64, execute_before: u64 }` expects.
- Unknown keys inside a `types` entry are now 400, like every other level.
- New tests: `app/src/lib/__tests__/paymasterXreview.test.ts`.

### Sources checked by the reviewer

- Installed starknet.js `10.8.0` (`app/node_modules/starknet/dist/index.mjs`, section
  `src/paymaster/rpc.ts`) and its SNIP-29 types `@starknet-io/types-js@0.10.4`
  (`app/node_modules/@starknet-io/starknet-types-0104/dist/types/snip-29/components.d.ts`
  and `methods.d.ts`; `wallet-api/typedData.d.ts`): `USER_INVOKE {user_address, calls}`,
  `CALL {to, selector, calldata}`, `EXECUTABLE_USER_INVOKE {user_address, typed_data,
  signature}`, `EXECUTION_PARAMETERS_V1 {version: '0x1', fee_mode, time_bounds?}`,
  `SPONSORED_TRANSACTION {mode: 'sponsored'}`, `TIME_BOUNDS {execute_after, execute_before}`.
- AVNU paymaster at commit `e0f6ea71469fd44bf2f1ab8cd0800a87e80428c6`
  (https://github.com/avnu-labs/paymaster): `crates/paymaster-rpc/src/endpoint/execute.rs`
  (`ExecutableInvokeParameters {user_address, typed_data, signature}`, no
  `deny_unknown_fields`), `crates/paymaster-rpc/src/endpoint/common/mod.rs` (`version = "0x1"`,
  `TimeBounds` u64, default validity 3600 s), `crates/paymaster-execution/src/execution/build.rs`
  (sponsored mode adds **no** extra call; `caller: self.forwarder`),
  `crates/paymaster-starknet/src/transaction/mod.rs` (v1/v2 types, domain and message
  field names match starknet.js `OutsideExecutionTypesV1/V2`).

### AVNU Sepolia forwarder (owner information)

The reviewer did **not** find an AVNU Sepolia forwarder address in an official source.
https://docs.avnu.fi/resources/contracts.md lists one unlabeled "Forwarder"
`0x0127021a1b5a52d3174c2ab077c2b043c80369250d29428cee956d76ee51584f` in its Swap table,
next to the mainnet Exchange address, and says "Sepolia contract addresses may differ from mainnet".
`crates/paymaster-starknet/src/constants.rs` in the AVNU repo holds only the forwarder **class
hash** (`0x06ef1e3f…37f1`), not an address. Nothing is hardcoded and no env value is set.
The owner should get the Sepolia forwarder from AVNU (dashboard or support) and check it on
Voyager Sepolia.

### Changes needed outside my files

- `.env.example` / `docs/DEPLOY.md`: document the server-only `PAYMASTER_FORWARDER_ADDRESS`.
- None needed in `app/src/app/api/paymaster/route.ts`.

### DECISIONS lines

- R7 Y-1 xreview: The paymaster policy denies by default when any dependency (factory, token, isCircle, getVaultContribution) is missing or a lookup throws.
- R7 Y-1 xreview: Sponsored calls must match the exact ABI arity and value bounds of their entrypoint; create_circle is limited to capacity 2-30, contribution 1..2^128-1 and period Weekly|Monthly.
- R7 Y-1 xreview: The proxy re-emits call and OutsideExecution message felts as canonical hex, so upstream executes the exact values the allowlist checked; the domain and signature are forwarded verbatim.
