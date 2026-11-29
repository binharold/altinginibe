# R7 cross-review: Y-1 strict SNIP-29 paymaster proxy

- **Reviewer:** Claude Opus 5.5 agent, AI-panel account `claude-d4eef2d6`, branch `ai-panel/e95d89ce-2-1`.
  This is a different account from the author.
- **Reviewed:** branch `ai-panel/e95d89ce-1-1`, commit `065e9c4` (author account: claudebenler),
  merged with the other R7 round-1 branches (`1-2` … `1-5`) on top of `main` 901ef0c.
- **Scope:** `app/src/lib/paymasterPolicy.ts`, `app/src/lib/paymasterHandler.ts`, the paymaster
  tests and fixtures, and `docs/archive/notes/r7-paymaster.md`. `contracts/` was read only.
- **Sources compared:** the installed starknet.js `10.8.0`
  (`app/node_modules/starknet/dist/index.mjs`, section `src/paymaster/rpc.ts`) and its
  SNIP-29 types `@starknet-io/types-js@0.10.4`
  (`app/node_modules/@starknet-io/starknet-types-0104/dist/types/snip-29/components.d.ts`,
  `methods.d.ts`, `wallet-api/typedData.d.ts`). Also AVNU's paymaster at commit
  `e0f6ea71469fd44bf2f1ab8cd0800a87e80428c6` (https://github.com/avnu-labs/paymaster):
  `crates/paymaster-rpc/src/endpoint/{build,execute}.rs` and `endpoint/common/mod.rs`,
  `crates/paymaster-execution/src/execution/{build,mod}.rs`, and
  `crates/paymaster-starknet/src/transaction/mod.rs` and `constants.rs`.

Line numbers below refer to this branch after the reviewer's fixes.

## Shape check against starknet.js and AVNU

| Item | starknet.js 10.8.0 / types-js 0.10.4 | AVNU `e0f6ea7` | Proxy |
| --- | --- | --- | --- |
| Build invoke | `USER_INVOKE {user_address, calls: CALL[]}`, `CALL {to, selector, calldata}` | `Invoke { invoke: {user_address, calls} }` tagged by `type` | Same keys only (`paymasterPolicy.ts:616-639`) |
| Execute invoke | `EXECUTABLE_USER_INVOKE {user_address, typed_data, signature}` | `ExecutableInvokeParameters {user_address, typed_data, signature}` | Same keys only (`paymasterPolicy.ts:641-666`) |
| Parameters | `EXECUTION_PARAMETERS_V1 {version: '0x1', fee_mode, time_bounds?}` | `#[serde(tag="version")] "0x1" => V1 {fee_mode, time_bounds: Option}` | `version` must be `"0x1"`, fee_mode must be `{mode:"sponsored"}` (`paymasterPolicy.ts:393-421`) |
| time_bounds | `{execute_after, execute_before}` (numbers) | `TimeBounds {execute_after: u64, execute_before: u64}`, default now+3600 s | Rebuilt as numbers (`paymasterPolicy.ts:413-419`) |
| Typed data v1/v2 | `OutsideExecutionTypesV1/V2` | `to_typed_data` v1 (rev 0, domain version 1) / v2 (rev 1, version 2), same field names | Canonical definitions (`paymasterPolicy.ts:143-215`) |
| Sponsored extra call | n/a | sponsored mode adds **no** call; non-sponsored adds a gas-token transfer to the forwarder | Only sponsored mode is accepted |
| Caller | n/a | `caller: self.forwarder` | ANY_CALLER or configured `PAYMASTER_FORWARDER_ADDRESS` (`paymasterPolicy.ts:523-527`) |
| Unknown fields | n/a | no `deny_unknown_fields`, so unknown fields are silently ignored | Rebuilt body, unknown keys → 400 |

The key names and the version value `"0x1"` match exactly. There is one difference, and it is
expected: the AVNU `FeeMode` has an optional `tip`, and the proxy rejects it because
starknet.js never sends one.

## Owner requirements

| Requirement | Status | Evidence |
| --- | --- | --- |
| Never send the raw body upstream | Met | `paymasterHandler.ts:322` sends only `JSON.stringify(validation.upstreamBody)`. Test: `paymasterXreview.test.ts:138` (no shared object or array; mutating the client JSON afterwards changes nothing) |
| Build a new body from validated fields only | Met | `paymasterPolicy.ts:598-667` and `:437-447` (`canonicalCall`), `:570-581` (message rebuilt from parsed values) |
| Reject unknown fields at every level | Met | `strictObject` `paymasterPolicy.ts:252`, applied to the envelope, params, transaction, invoke, parameters, fee_mode, time_bounds, each call, typed_data, domain, types, each type entry (`:451`), message and each message call. Tests: `paymasterXreview.test.ts:201,210` (`extra`, `__proto__`, `constructor`, `prototype` at every level, v1 and v2), `paymasterSnip29.test.ts:212` |
| Reject batches and `__proto__`/`constructor` | Met | `paymasterPolicy.ts:599`. Tests: `paymasterXreview.test.ts:222`, `:201-220` |
| Same allowlist for build calls and typed_data calls (v1 and v2) | Met | `validateSponsoredCalls` `paymasterPolicy.ts:797` is called once from `validatePaymasterRequest` (`:954`) with `policyCalls` from either path (`:625`, `:652`). Test: `paymasterXreview.test.ts:289` (same verdict for build, v1 and v2 over 11 call lists) |
| Approve spender = verified vault, amount = exact contribution | Met (after fix) | `paymasterPolicy.ts:835-910`. Default deny without the contribution source: `:896` |
| create_circle arguments bounded | Met (after fix) | `checkCallArguments` `paymasterPolicy.ts:707`. Tests: `paymasterXreview.test.ts:348,399` |
| Missing dependencies → deny | Met (after fix) | `hasPolicyDeps` `:769`, `isVerifiedVault` `:780`. Tests: `paymasterXreview.test.ts:304,312,328` |
| SNIP-29 format checked against starknet.js and AVNU | Met | Table above. The fixtures are captured from the real `PaymasterRpc` (`paymasterSnip29.test.ts:85-130`) |
| Real SNIP-29 bodies in tests | Met | `fixtures/snip29.ts` (starknet.js `convertCalls` and `outsideExecution.getTypedData`) |
| params.calls decoy bypass test | Met | `paymasterSnip29.test.ts:193` (build), `paymasterXreview.test.ts:227` (execute, plus `invoke.calls` next to `typed_data`) |
| Signature integrity (hash of rebuilt = hash of original, v1 and v2; signature unchanged) | Met | `paymasterXreview.test.ts:90` (6 cases) and `:104` |
| Rejections: user_address mismatch, calls_len, SN_MAIN, foreign Caller, extra typed_data keys | Met | `paymasterXreview.test.ts:111,265,244,254,210` |
| AVNU Sepolia forwarder from an official source | Not met (not found) | See "Owner information" |
| No personal paths in `docs/archive/notes/r7-paymaster.md` | Met | a grep for absolute home-directory and `file:` URL paths finds nothing |

## Findings

| # | Severity | Location | Finding | Status |
| --- | --- | --- | --- | --- |
| X-1 | Medium | `paymasterPolicy.ts:896` (was `if (deps.getVaultContribution) {…}`) | `getVaultContribution` was optional. Without it, any approve amount below 2^256-1 was sponsored. That breaks the owner's "default deny" rule, and any future or third caller of the policy that leaves it out would sponsor unlimited approvals. | **Fixed** in this branch's commit: the field is required in the type, a missing or throwing lookup denies, and `hasPolicyDeps` refuses everything when factory, token, `isCircle` or `getVaultContribution` is missing. Tests at `paymasterXreview.test.ts:304-340` |
| X-2 | Medium | `paymasterPolicy.ts:707` (`checkCallArguments`) | `create_circle` arguments were not checked at all. Any calldata up to 128 felts got sponsored gas, for example capacity 1000 or contribution 0. The factory would revert, but our sponsor budget pays for the reverted transaction. | **Fixed**: exactly 3 arguments, capacity 2..30, contribution 1..2^128-1, period 0 or 1. Tests at `:348,399` |
| X-3 | Low | `paymasterPolicy.ts:707` | Vault writes had no arity or range check. A one-call `contribute` with 128 felts, round 0 or round 31 was sponsored, and only the three-call bundle checked `calldata.length === 1`. | **Fixed**: each entrypoint gets its exact ABI shape and range from `docs/CONTRACT_INTERFACE.md`. Test at `:364` |
| X-4 | Low | `paymasterPolicy.ts:437`, `:570` | Felts were forwarded as the client wrote them, and decimal strings were allowed. The allowlist reads `"100"` as decimal. AVNU's `UfeHex` and typed-data decoders are not guaranteed to read it the same way. So the value that executes could differ from the value we checked. | **Fixed**: call and message felts go upstream as canonical hex. The SNIP-12 hash is unchanged, which is proven by `getMessageHash` equality for v1 and v2. Tests at `:90,151` |
| X-5 | Low | `paymasterPolicy.ts:780` | If `isCircle` or `getVaultContribution` threw (mock store or a future dependency), the error escaped `validatePaymasterRequest`. The proxy then returned an unhandled 500 instead of a deny. | **Fixed**: a throwing lookup counts as "not verified". Test at `:328` |
| X-6 | Info | `paymasterPolicy.ts:451` | An unknown key inside a `types` entry returned 403 instead of 400. It was still rejected. | **Fixed** for consistency |
| X-7 | Info | `paymasterPolicy.ts:462` | The domain type entry in `types` may be omitted. | **Not an issue**: the account recomputes the hash from the struct on-chain, so a missing domain type can only make the upstream hash or signature check fail. It cannot change which calls run |
| X-8 | Info | proxy | The proxy cannot detect a signature made for another `user_address`. | **Not an issue**: the SNIP-12 hash includes the account address, and the account rejects a foreign signature. The proxy never rewrites `user_address`, and a `user_address` equal to a call target, the factory or the token is refused. Test at `:111` |
| X-9 | Info | `fixtures/snip29.ts:24` | The fixture `FORWARDER` is the unlabeled AVNU docs address, which is probably mainnet. | **Fixed**: the comment now says it is test data only and must never go into configuration |
| X-10 | Owner | env | Real AVNU execute requests carry `Caller = forwarder`, so they are refused until `PAYMASTER_FORWARDER_ADDRESS` is set. This is fail-closed by design. | **Owner action** (see below) |
| X-11 | Deferred | — | The proxy has not been tested against live AVNU Sepolia JSON (the exact serialization of `revision`, whether the domain type is present, number or string forms). That test needs `PAYMASTER_API_KEY`, which this task forbids. | **Deferred**: run a first sponsored build and execute on Sepolia after the owner sets the key and the forwarder, and keep the 403/400 logs |
| X-12 | Info | `chainGates.test.ts` | The author edited a file outside their list, but only to switch its request helper to the SNIP-29 fixture. The assertions are unchanged. | **Not an issue** |

`InMemoryRateLimiter` pruning and the key cap (D-1) were reviewed, and no issues were found.

## Owner information

- **AVNU Sepolia forwarder: not found in an official source.**
  https://docs.avnu.fi/resources/contracts.md lists one unlabeled "Forwarder"
  `0x0127021a1b5a52d3174c2ab077c2b043c80369250d29428cee956d76ee51584f` in the Swap table, next
  to the mainnet Exchange address. The page also says "Sepolia contract addresses may differ
  from mainnet". The AVNU repo (`crates/paymaster-starknet/src/constants.rs`) has only the
  forwarder **class hash**. Nothing is hardcoded and no env value is set.
- Before you set `PAYMASTER_API_KEY`: get the Sepolia forwarder address from AVNU (dashboard or
  support), check it on Voyager Sepolia, and put it in the server-only
  `PAYMASTER_FORWARDER_ADDRESS`. Then run one sponsored contribution on Sepolia (X-11).

## Verification

`scripts/verify.sh`: all 8 checks PASS (contracts fmt/build/snforge 76 tests, app lint/typecheck/test/build, enable-ci incl. interrupt-HUP). `scripts/verify.sh e2e`: all 5 PASS (devnet smoke, deploy-testnet, demo-seed, devnet integration, Playwright). The Playwright screenshot change was reverted. Both
were run in the foreground on this branch.
