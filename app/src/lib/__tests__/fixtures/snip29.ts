/**
 * Realistic SNIP-29 paymaster request bodies for tests.
 *
 * The builders below reproduce exactly what starknet.js 10.x `PaymasterRpc`
 * sends (see `buildTransaction` / `executeTransaction` in
 * node_modules/starknet/dist/index.mjs, "src/paymaster/rpc.ts"):
 *   { id, jsonrpc: "2.0", method, params: { transaction, parameters } }
 * with `transaction = { type: "invoke", invoke: {...} }` and
 * `parameters = { version: "0x1", fee_mode: { mode: "sponsored" }, time_bounds? }`.
 * paymasterSnip29.test.ts asserts byte equality with a captured PaymasterRpc request.
 *
 * Execute typed data is SNIP-9 OutsideExecution built with starknet.js
 * `outsideExecution.getTypedData` (v2 = SNIP-12 revision 1, v1 = revision 0).
 */
import { CallData, hash, outsideExecution, shortString, type Call } from "starknet";
import { FIXTURE_FACTORY_ADDRESS, FIXTURE_MOCK_USDC_ADDRESS, SN_SEPOLIA_CHAIN_ID } from "../../contract/network";
import { DEFAULT_VAULT_ADDRESS } from "../../mock";

export const USER = "0x5a11e5b0b0c0ffee1234";
export const VAULT = DEFAULT_VAULT_ADDRESS;
export const TOKEN = FIXTURE_MOCK_USDC_ADDRESS;
export const FACTORY = FIXTURE_FACTORY_ADDRESS;
/**
 * Test-only stand-in for PAYMASTER_FORWARDER_ADDRESS. It is the unlabeled "Forwarder" from
 * docs.avnu.fi/resources/contracts.md (listed next to the mainnet Exchange), so it is NOT a
 * verified Sepolia forwarder; never copy it into configuration.
 */
export const FORWARDER = "0x0127021a1b5a52d3174c2ab077c2b043c80369250d29428cee956d76ee51584f";
export const CONTRIBUTION = "100000000";

export const approveCall = (spender = VAULT, low = CONTRIBUTION, high = "0", token = TOKEN): Call => ({
  contractAddress: token,
  entrypoint: "approve",
  calldata: [spender, low, high],
});
export const contributeCall = (round = "2", vault = VAULT): Call => ({
  contractAddress: vault,
  entrypoint: "contribute",
  calldata: [round],
});
export const releaseCall = (round = "2", vault = VAULT): Call => ({
  contractAddress: vault,
  entrypoint: "release_payout",
  calldata: [round],
});
export const createCircleCall = (): Call => ({
  contractAddress: FACTORY,
  entrypoint: "create_circle",
  calldata: ["5", CONTRIBUTION, "1"],
});
export const transferCall = (to = USER): Call => ({
  contractAddress: TOKEN,
  entrypoint: "transfer",
  calldata: [to, CONTRIBUTION, "0"],
});

export const CONTRIBUTE_BUNDLE = (): Call[] => [approveCall(), contributeCall()];
export const FINAL_PAYER_BUNDLE = (): Call[] => [approveCall(), contributeCall("3"), releaseCall("3")];
export const CREATE_CIRCLE = (): Call[] => [createCircleCall()];

/** starknet.js `convertCalls`: { to, selector: hex, calldata: hex[] }. */
export function snip29Calls(calls: Call[]) {
  return calls.map((call) => ({
    to: call.contractAddress,
    selector: hash.getSelectorFromName(call.entrypoint),
    calldata: CallData.toHex(call.calldata),
  }));
}

export function sponsoredParameters(timeBounds?: { executeAfter?: number; executeBefore: number }) {
  return {
    version: "0x1",
    fee_mode: { mode: "sponsored" },
    ...(timeBounds && {
      time_bounds: {
        execute_after: timeBounds.executeAfter || 1,
        execute_before: timeBounds.executeBefore,
      },
    }),
  };
}

/** Body of starknet.js `PaymasterRpc.buildTransaction` for an invoke. */
export function buildBody(
  calls: Call[],
  opts: { user?: string; id?: number; timeBounds?: { executeAfter?: number; executeBefore: number } } = {}
) {
  return {
    id: opts.id ?? 1,
    jsonrpc: "2.0",
    method: "paymaster_buildTransaction",
    params: {
      transaction: {
        type: "invoke",
        invoke: { user_address: opts.user ?? USER, calls: snip29Calls(calls) },
      },
      parameters: sponsoredParameters(opts.timeBounds),
    },
  };
}

export interface TypedDataOptions {
  version?: "1" | "2";
  caller?: string;
  chainId?: string;
  executeAfter?: number;
  executeBefore?: number;
  nonce?: string;
}

let fixtureNonce = 0x5eed;

/** A fresh nonce per signed execution, as a wallet picks one (the proxy counts each nonce once). */
export function nextNonce(): string {
  fixtureNonce += 1;
  return `0x${fixtureNonce.toString(16)}`;
}

export function outsideExecutionTypedData(calls: Call[], opts: TypedDataOptions = {}) {
  const now = Math.floor(Date.now() / 1000);
  return outsideExecution.getTypedData(
    opts.chainId ?? SN_SEPOLIA_CHAIN_ID,
    {
      caller: opts.caller ?? FORWARDER,
      execute_after: opts.executeAfter ?? 1,
      execute_before: opts.executeBefore ?? now + 3600,
    },
    opts.nonce ?? nextNonce(),
    calls,
    opts.version ?? "2"
  );
}

/** Body of starknet.js `PaymasterRpc.executeTransaction` for an invoke. */
export function executeBody(
  calls: Call[],
  opts: TypedDataOptions & { user?: string; id?: number; signature?: string[]; typedData?: unknown } = {}
) {
  return {
    id: opts.id ?? 2,
    jsonrpc: "2.0",
    method: "paymaster_executeTransaction",
    params: {
      transaction: {
        type: "invoke",
        invoke: {
          user_address: opts.user ?? USER,
          typed_data: opts.typedData ?? outsideExecutionTypedData(calls, opts),
          signature: opts.signature ?? ["0x1a2b", "0x3c4d"],
        },
      },
      parameters: sponsoredParameters(),
    },
  };
}

export const ANY_CALLER_HEX = shortString.encodeShortString("ANY_CALLER");

/** Deep clone so tests can mutate a body freely. */
export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const hex = (v: unknown): string =>
  `0x${BigInt(typeof v === "string" && !/^(0x)?[0-9a-fA-F]+$/.test(v) ? shortString.encodeShortString(v) : (v as string | number)).toString(16)}`;

/**
 * The body the proxy is expected to forward for a client body (R7 Y-1 cross-review):
 * the same fields and the same felt values, with every call / message felt as
 * canonical hex and time_bounds as numbers. The domain and signature stay verbatim.
 * Written independently of paymasterPolicy.ts so the test does not reuse the code it checks.
 */
export function expectedUpstream(body: any): any {
  const out = clone(body);
  out.params.transaction.invoke.user_address = hex(out.params.transaction.invoke.user_address);
  const tb = out.params.parameters.time_bounds;
  if (tb) out.params.parameters.time_bounds = { execute_after: Number(tb.execute_after), execute_before: Number(tb.execute_before) };
  const invoke = out.params.transaction.invoke;
  if (invoke.calls) {
    invoke.calls = invoke.calls.map((c: any) => ({ to: hex(c.to), selector: hex(c.selector), calldata: c.calldata.map(hex) }));
    return out;
  }
  const m = invoke.typed_data.message;
  if ("Calls" in m) {
    invoke.typed_data.message = {
      Caller: hex(m.Caller),
      Nonce: hex(m.Nonce),
      "Execute After": hex(m["Execute After"]),
      "Execute Before": hex(m["Execute Before"]),
      Calls: m.Calls.map((c: any) => ({ To: hex(c.To), Selector: hex(c.Selector), Calldata: c.Calldata.map(hex) })),
    };
  } else {
    invoke.typed_data.message = {
      caller: hex(m.caller),
      nonce: hex(m.nonce),
      execute_after: hex(m.execute_after),
      execute_before: hex(m.execute_before),
      calls_len: hex(m.calls_len),
      calls: m.calls.map((c: any) => ({
        to: hex(c.to),
        selector: hex(c.selector),
        calldata_len: hex(c.calldata_len),
        calldata: c.calldata.map(hex),
      })),
    };
  }
  return out;
}
