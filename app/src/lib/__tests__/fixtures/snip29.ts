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
/** Stand-in for the AVNU forwarder address configured via PAYMASTER_FORWARDER_ADDRESS. */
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

export function outsideExecutionTypedData(calls: Call[], opts: TypedDataOptions = {}) {
  const now = Math.floor(Date.now() / 1000);
  return outsideExecution.getTypedData(
    opts.chainId ?? SN_SEPOLIA_CHAIN_ID,
    {
      caller: opts.caller ?? FORWARDER,
      execute_after: opts.executeAfter ?? 1,
      execute_before: opts.executeBefore ?? now + 3600,
    },
    opts.nonce ?? "0x5eed",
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
