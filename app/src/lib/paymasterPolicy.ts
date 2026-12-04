import { hash, shortString } from "starknet";
import { combineU256, MAX_U256, type ContractCall } from "./contract/callBuilder";
import {
  CONTRACT_CONSTANTS,
  ERC20_ENTRYPOINTS,
  FACTORY_ENTRYPOINTS,
  PERIOD_KIND_ENUM,
  VAULT_WRITE_ENTRYPOINTS,
} from "./contract/names";
import { SN_MAIN_CHAIN_ID, SN_SEPOLIA_CHAIN_ID } from "./contract/network";
import type { Address } from "./types";
import { MAX_ACCOUNT_SIGNATURE_FELTS, MAX_SIGNATURE_JSON_BYTES } from "./signatureLimits";

/** 8 KB for SNIP-29 envelope/calls plus room for a maximal 128-felt signature (e.g. WebAuthn). */
export const PAYMASTER_MAX_BODY_BYTES = 8_192 + MAX_SIGNATURE_JSON_BYTES;
export const PAYMASTER_MAX_CALLS_PER_TX = 3; // [approve, contribute|pay_arrears(, release_payout)] or single call
export const PAYMASTER_RATE_LIMIT_MAX_REQUESTS = 30;
export const PAYMASTER_RATE_LIMIT_WINDOW_MS = 60_000;
/** Upper bound on tracked rate-limit keys; the oldest bucket is evicted beyond it (D-1). */
export const PAYMASTER_RATE_LIMIT_MAX_KEYS = 10_000;

/** Calldata felts per call. set_payout_order needs 2 + 2 * MAX_MEMBERS (30) = 62. */
export const PAYMASTER_MAX_CALLDATA_PER_CALL = 128;
/** Signature felts: the shared account-signature limit (Stark, multi-signer, session, WebAuthn). */
export const PAYMASTER_MAX_SIGNATURE_LENGTH = MAX_ACCOUNT_SIGNATURE_FELTS;
/**
 * Latest accepted `Execute Before` / `time_bounds.execute_before`, relative to now.
 * AVNU's default validity window is 3600 s; 24 h leaves room for clock skew and
 * explicit client time bounds while refusing long-lived sponsored executions.
 */
export const PAYMASTER_MAX_EXECUTE_BEFORE_WINDOW_SECONDS = 24 * 60 * 60;

export const ALLOWED_PAYMASTER_RPC_METHODS = new Set<string>([
  "paymaster_buildTransaction",
  "paymaster_executeTransaction",
]);

/** SNIP-29 execution parameter versions accepted (starknet.js and AVNU both use "0x1"). */
export const ALLOWED_PAYMASTER_PARAMETER_VERSIONS = new Set<string>(["0x1"]);

/** SNIP-9 caller short string that lets anyone submit the outside execution. */
export const ANY_CALLER = "ANY_CALLER";
const ANY_CALLER_FELT = BigInt(shortString.encodeShortString(ANY_CALLER));

export const OUTSIDE_EXECUTION_DOMAIN_NAME = "Account.execute_from_outside";

export const ALLOWED_VAULT_SELECTORS = new Set<string>(
  Object.values(VAULT_WRITE_ENTRYPOINTS)
);

export const ALLOWED_FACTORY_SELECTORS = new Set<string>([
  FACTORY_ENTRYPOINTS.createCircle,
]);

const APPROVE_PAIRED_VAULT_SELECTORS = new Set<string>([
  VAULT_WRITE_ENTRYPOINTS.contribute,
  VAULT_WRITE_ENTRYPOINTS.payArrears,
]);

export interface PaymasterPolicyDeps {
  factoryAddress: Address;
  usdcTokenAddress: Address;
  isCircle: (vaultAddress: Address) => Promise<boolean>;
  /**
   * Exact per-round contribution of a verified vault, or null when unknown.
   * Required: an approve is never sponsored without this check (default deny).
   */
  getVaultContribution: (vaultAddress: Address) => Promise<bigint | null>;
  /** Chain id the signed typed data must name. Defaults to SN_SEPOLIA. */
  chainId?: string;
  /**
   * Accepted SNIP-9 `Caller` values besides ANY_CALLER. AVNU sets the Caller to
   * its forwarder contract, so the forwarder address must be configured here.
   */
  outsideExecutionCallers?: readonly string[];
  /** Clock override for tests. */
  nowMs?: () => number;
}

export interface PolicyValidationResult {
  allowed: boolean;
  status?: number;
  reason?: string;
  /**
   * The only body that may be sent upstream: rebuilt field by field from
   * validated values. Present only when `allowed` is true.
   */
  upstreamBody?: PaymasterUpstreamBody;
  /** True when a sponsored call is factory.create_circle (it deploys a new vault). */
  createsCircle?: boolean;
}

// ---------------------------------------------------------------- upstream body types

export interface Snip29Call {
  to: string;
  selector: string;
  calldata: string[];
}

export interface Snip29TimeBounds {
  execute_after: number;
  execute_before: number;
}

export interface Snip29Parameters {
  version: string;
  fee_mode: { mode: "sponsored" };
  time_bounds?: Snip29TimeBounds;
}

export interface Snip29TypedData {
  types: Record<string, { name: string; type: string }[]>;
  primaryType: "OutsideExecution";
  domain: Record<string, string | number>;
  message: Record<string, unknown>;
}

export type PaymasterUpstreamBody =
  | {
      jsonrpc: "2.0";
      id: number | string;
      method: "paymaster_buildTransaction";
      params: {
        transaction: { type: "invoke"; invoke: { user_address: string; calls: Snip29Call[] } };
        parameters: Snip29Parameters;
      };
    }
  | {
      jsonrpc: "2.0";
      id: number | string;
      method: "paymaster_executeTransaction";
      params: {
        transaction: {
          type: "invoke";
          invoke: { user_address: string; typed_data: Snip29TypedData; signature: string[] };
        };
        parameters: Snip29Parameters;
      };
    };

// ---------------------------------------------------------------- SNIP-9 canonical types

type TypeList = readonly { name: string; type: string }[];

/** Mirrors starknet.js OutsideExecutionTypesV1 (SNIP-9 v1, SNIP-12 revision 0). */
const OUTSIDE_EXECUTION_TYPES_V1: Record<string, TypeList> = {
  StarkNetDomain: [
    { name: "name", type: "felt" },
    { name: "version", type: "felt" },
    { name: "chainId", type: "felt" },
  ],
  OutsideExecution: [
    { name: "caller", type: "felt" },
    { name: "nonce", type: "felt" },
    { name: "execute_after", type: "felt" },
    { name: "execute_before", type: "felt" },
    { name: "calls_len", type: "felt" },
    { name: "calls", type: "OutsideCall*" },
  ],
  OutsideCall: [
    { name: "to", type: "felt" },
    { name: "selector", type: "felt" },
    { name: "calldata_len", type: "felt" },
    { name: "calldata", type: "felt*" },
  ],
};

/** Mirrors starknet.js OutsideExecutionTypesV2 (SNIP-9 v2, SNIP-12 revision 1). */
const OUTSIDE_EXECUTION_TYPES_V2: Record<string, TypeList> = {
  StarknetDomain: [
    { name: "name", type: "shortstring" },
    { name: "version", type: "shortstring" },
    { name: "chainId", type: "shortstring" },
    { name: "revision", type: "shortstring" },
  ],
  OutsideExecution: [
    { name: "Caller", type: "ContractAddress" },
    { name: "Nonce", type: "felt" },
    { name: "Execute After", type: "u128" },
    { name: "Execute Before", type: "u128" },
    { name: "Calls", type: "Call*" },
  ],
  Call: [
    { name: "To", type: "ContractAddress" },
    { name: "Selector", type: "selector" },
    { name: "Calldata", type: "felt*" },
  ],
};

interface OutsideExecutionLayout {
  version: 1 | 2;
  domainType: string;
  callType: string;
  types: Record<string, TypeList>;
  domainKeys: readonly string[];
  messageKeys: readonly string[];
  callKeys: readonly string[];
}

const LAYOUT_V1: OutsideExecutionLayout = {
  version: 1,
  domainType: "StarkNetDomain",
  callType: "OutsideCall",
  types: OUTSIDE_EXECUTION_TYPES_V1,
  domainKeys: ["name", "version", "chainId"],
  messageKeys: ["caller", "nonce", "execute_after", "execute_before", "calls_len", "calls"],
  callKeys: ["to", "selector", "calldata_len", "calldata"],
};

const LAYOUT_V2: OutsideExecutionLayout = {
  version: 2,
  domainType: "StarknetDomain",
  callType: "Call",
  types: OUTSIDE_EXECUTION_TYPES_V2,
  domainKeys: ["name", "version", "chainId", "revision"],
  messageKeys: ["Caller", "Nonce", "Execute After", "Execute Before", "Calls"],
  callKeys: ["To", "Selector", "Calldata"],
};

// ---------------------------------------------------------------- primitive validation

/** Starknet field prime: 2^251 + 17 * 2^192 + 1. */
const FIELD_PRIME = (BigInt(1) << BigInt(251)) + BigInt(17) * (BigInt(1) << BigInt(192)) + BigInt(1);
/** Contract addresses are below 2^251. */
const ADDRESS_BOUND = BigInt(1) << BigInt(251);
const U128_BOUND = BigInt(1) << BigInt(128);

const HEX_FELT = /^0x[0-9a-fA-F]{1,64}$/;
const DEC_FELT = /^[0-9]{1,78}$/;

class PolicyError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

function bad(message: string): never {
  throw new PolicyError(400, message);
}

function deny(message: string): never {
  throw new PolicyError(403, message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Requires a plain object whose keys are all known and whose required keys are present. */
function strictObject(
  value: unknown,
  path: string,
  required: readonly string[],
  optional: readonly string[] = []
): Record<string, unknown> {
  if (!isPlainObject(value)) bad(`${path} must be an object.`);
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) bad(`Unknown field "${key}" in ${path}.`);
  }
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) bad(`${path}.${key} is required.`);
  }
  return value;
}

/** Felt as a hex or decimal string, or a non-negative safe integer. Returns its value. */
function feltValue(value: unknown, path: string, bound = FIELD_PRIME): bigint {
  let parsed: bigint;
  if (typeof value === "string" && (HEX_FELT.test(value) || DEC_FELT.test(value))) {
    parsed = BigInt(value);
  } else if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    parsed = BigInt(value);
  } else {
    bad(`${path} must be a felt.`);
  }
  if (parsed >= bound) bad(`${path} is out of range.`);
  return parsed;
}

/** Felt that must arrive as a string (hex or decimal); copied upstream verbatim. */
function feltString(value: unknown, path: string, bound = FIELD_PRIME): string {
  if (typeof value !== "string") bad(`${path} must be a felt string.`);
  feltValue(value, path, bound);
  return value;
}

/** Hex-only address string (what starknet.js sends). */
function hexAddress(value: unknown, path: string): string {
  if (typeof value !== "string" || !HEX_FELT.test(value)) bad(`${path} must be a hex address.`);
  if (BigInt(value) === BigInt(0) || BigInt(value) >= ADDRESS_BOUND) bad(`${path} is not a valid address.`);
  return value;
}

/** Felt from a shortstring-typed domain field: numeric felt or ASCII short string. */
function shortStringFelt(value: unknown, path: string): bigint {
  if (typeof value === "number" || (typeof value === "string" && (HEX_FELT.test(value) || DEC_FELT.test(value)))) {
    return feltValue(value, path);
  }
  if (typeof value === "string" && /^[\x20-\x7e]{1,31}$/.test(value)) {
    return BigInt(shortString.encodeShortString(value));
  }
  bad(`${path} must be a short string.`);
}

function feltArray(value: unknown, path: string, maxLength: number, minLength = 0): string[] {
  if (!Array.isArray(value)) bad(`${path} must be an array.`);
  if (value.length < minLength || value.length > maxLength) bad(`${path} has an invalid length.`);
  return value.map((item, i) => feltString(item, `${path}[${i}]`));
}

function canonicalHex(value: bigint): string {
  return `0x${value.toString(16)}`;
}

function sameAddress(a: string, b: string): boolean {
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return false;
  }
}

function sameFelt(a: string, b: string): boolean {
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- selector names

const KNOWN_ENTRYPOINTS = [
  ...Object.values(VAULT_WRITE_ENTRYPOINTS),
  ...Object.values(FACTORY_ENTRYPOINTS),
  ...Object.values(ERC20_ENTRYPOINTS),
];
const NAME_BY_SELECTOR = new Map(
  KNOWN_ENTRYPOINTS.map((name) => [BigInt(hash.getSelectorFromName(name)), name])
);

/** Known selectors map back to entrypoint names; unknown ones stay hex and fail the allowlist. */
function entrypointForSelector(selector: bigint): string {
  return NAME_BY_SELECTOR.get(selector) ?? canonicalHex(selector);
}

/**
 * Call for the allowlist: entrypoint name from the selector and canonical hex
 * calldata. The (validated hex) address stays as sent, because vault lookups
 * (mock store, pin cache) key on the address string the app produced.
 */
function toPolicyCall(to: string, selector: string, calldata: readonly string[]): ContractCall {
  return {
    contractAddress: to,
    entrypoint: entrypointForSelector(BigInt(selector)),
    calldata: calldata.map((felt) => canonicalHex(BigInt(felt))),
  };
}

// ---------------------------------------------------------------- request parsing

interface ParsedRequest {
  method: "paymaster_buildTransaction" | "paymaster_executeTransaction";
  userAddress: string;
  /** Normalized calls the allowlist evaluates. */
  policyCalls: ContractCall[];
  upstreamBody: PaymasterUpstreamBody;
}

function parseId(value: unknown): number | string {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value)) return value;
  bad("JSON-RPC id must be a non-negative integer or a short string.");
}

function parseCallCount(length: number): void {
  if (length === 0) bad("Paymaster request must include at least one call.");
  if (length > PAYMASTER_MAX_CALLS_PER_TX) bad("Too many calls in a single sponsored transaction.");
}

function checkTimeWindow(after: bigint, before: bigint, nowSeconds: number, path: string): void {
  const now = BigInt(Math.floor(nowSeconds));
  if (before <= now) deny(`${path}: execute_before is in the past.`);
  if (before > now + BigInt(PAYMASTER_MAX_EXECUTE_BEFORE_WINDOW_SECONDS)) {
    deny(`${path}: execute_before is too far in the future.`);
  }
  if (after >= before) bad(`${path}: execute_after must be before execute_before.`);
}

function parseParameters(value: unknown, nowSeconds: number): Snip29Parameters {
  const parameters = strictObject(value, "params.parameters", ["version", "fee_mode"], ["time_bounds"]);
  if (typeof parameters.version !== "string" || !ALLOWED_PAYMASTER_PARAMETER_VERSIONS.has(parameters.version)) {
    bad("Unsupported paymaster parameters.version.");
  }
  const feeMode = strictObject(parameters.fee_mode, "params.parameters.fee_mode", ["mode"]);
  if (feeMode.mode !== "sponsored") bad("Only sponsored fee mode is accepted.");

  const rebuilt: Snip29Parameters = {
    version: parameters.version,
    fee_mode: { mode: "sponsored" },
  };
  if (parameters.time_bounds !== undefined) {
    const bounds = strictObject(parameters.time_bounds, "params.parameters.time_bounds", [
      "execute_after",
      "execute_before",
    ]);
    const after = feltValue(bounds.execute_after, "time_bounds.execute_after", BigInt(2) ** BigInt(64));
    const before = feltValue(bounds.execute_before, "time_bounds.execute_before", BigInt(2) ** BigInt(64));
    checkTimeWindow(after, before, nowSeconds, "time_bounds");
    // AVNU deserializes time_bounds as u64 JSON numbers; the window check above
    // keeps both values far below 2^53, so Number() is exact.
    rebuilt.time_bounds = {
      execute_after: Number(after),
      execute_before: Number(before),
    };
  }
  return rebuilt;
}

function parseBuildCall(value: unknown, path: string): Snip29Call {
  const call = strictObject(value, path, ["to", "selector", "calldata"]);
  return {
    to: hexAddress(call.to, `${path}.to`),
    selector: hexFelt(call.selector, `${path}.selector`),
    calldata: feltArray(call.calldata, `${path}.calldata`, PAYMASTER_MAX_CALLDATA_PER_CALL),
  };
}

/**
 * Upstream form of a validated call: every felt as canonical hex, so the
 * paymaster cannot read a decimal string as hex (or the reverse) and execute a
 * value the allowlist never saw. Same felts, so the SNIP-12 hash is unchanged.
 */
function canonicalCall(call: Snip29Call): Snip29Call {
  return {
    to: canonicalHex(BigInt(call.to)),
    selector: canonicalHex(BigInt(call.selector)),
    calldata: call.calldata.map((felt) => canonicalHex(BigInt(felt))),
  };
}

function hexFelt(value: unknown, path: string): string {
  if (typeof value !== "string" || !HEX_FELT.test(value)) bad(`${path} must be a hex felt.`);
  feltValue(value, path);
  return value;
}

function sameTypeList(given: unknown, expected: TypeList, path: string): boolean {
  if (!Array.isArray(given) || given.length !== expected.length) return false;
  return given.every((raw, i) => {
    // Unknown keys in a type entry are a malformed request (400), like everywhere else.
    const entry = strictObject(raw, `${path}[${i}]`, ["name", "type"]);
    return entry.name === expected[i].name && entry.type === expected[i].type;
  });
}

function parseTypes(value: unknown, layout: OutsideExecutionLayout): Snip29TypedData["types"] {
  // The domain type may be omitted (some encoders derive it from the revision); always emit
  // the canonical domain type in the rebuilt object so SNIP-12 hashing (getMessageHash) succeeds.
  const types = strictObject(value, "typed_data.types", ["OutsideExecution", layout.callType], [layout.domainType]);
  for (const [name, list] of Object.entries(types)) {
    if (!sameTypeList(list, layout.types[name], `typed_data.types.${name}`)) deny(`typed_data.types.${name} is not the SNIP-9 v${layout.version} definition.`);
  }
  const rebuilt: Snip29TypedData["types"] = {};
  for (const name of [layout.domainType, "OutsideExecution", layout.callType]) {
    rebuilt[name] = layout.types[name].map((entry) => ({ name: entry.name, type: entry.type }));
  }
  return rebuilt;
}

function copyDomainScalar(value: unknown, path: string): string | number {
  if (typeof value === "string" && value.length <= 80) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  bad(`${path} must be a string or integer.`);
}

interface ParsedTypedData {
  typedData: Snip29TypedData;
  calls: { to: string; selector: string; calldata: string[] }[];
}

function parseTypedData(
  value: unknown,
  deps: PaymasterPolicyDeps,
  nowSeconds: number
): ParsedTypedData {
  const typed = strictObject(value, "typed_data", ["types", "primaryType", "domain", "message"]);
  if (typed.primaryType !== "OutsideExecution") deny("typed_data.primaryType must be OutsideExecution.");

  // Version comes from the domain; the message layout must agree with it.
  const rawDomain = isPlainObject(typed.domain) ? typed.domain : bad("typed_data.domain must be an object.");
  const domainVersion = shortStringFelt(rawDomain.version, "typed_data.domain.version");
  let layout: OutsideExecutionLayout;
  if (domainVersion === BigInt(2)) layout = LAYOUT_V2;
  else if (domainVersion === BigInt(1)) layout = LAYOUT_V1;
  else deny("Unsupported SNIP-9 outside execution version.");

  const domain = strictObject(typed.domain, "typed_data.domain", layout.domainKeys);
  if (shortStringFelt(domain.name, "typed_data.domain.name") !== BigInt(shortString.encodeShortString(OUTSIDE_EXECUTION_DOMAIN_NAME))) {
    deny("typed_data.domain.name must be Account.execute_from_outside.");
  }
  const chainId = shortStringFelt(domain.chainId, "typed_data.domain.chainId");
  const expectedChainId = BigInt(deps.chainId ?? SN_SEPOLIA_CHAIN_ID);
  if (chainId === BigInt(SN_MAIN_CHAIN_ID) || chainId !== expectedChainId) {
    deny("typed_data.domain.chainId does not match the configured network.");
  }
  if (layout.version === 2 && shortStringFelt(domain.revision, "typed_data.domain.revision") !== BigInt(1)) {
    deny("typed_data.domain.revision must be 1 for SNIP-9 v2.");
  }
  const rebuiltDomain: Record<string, string | number> = {};
  for (const key of layout.domainKeys) {
    rebuiltDomain[key] = copyDomainScalar(domain[key], `typed_data.domain.${key}`);
  }

  const types = parseTypes(typed.types, layout);

  const [kCaller, kNonce, kAfter, kBefore] = layout.messageKeys;
  const kCalls = layout.version === 2 ? "Calls" : "calls";
  const message = strictObject(typed.message, "typed_data.message", layout.messageKeys);

  const caller = shortStringFelt(message[kCaller], `typed_data.message.${kCaller}`);
  const allowedCallers = (deps.outsideExecutionCallers ?? []).map((c) => BigInt(c));
  if (caller !== ANY_CALLER_FELT && !allowedCallers.includes(caller)) {
    deny("Outside execution Caller must be ANY_CALLER or the configured paymaster forwarder.");
  }
  const nonce = feltValue(message[kNonce], `typed_data.message.${kNonce}`);
  const timeBound = layout.version === 2 ? U128_BOUND : FIELD_PRIME;
  const after = feltValue(message[kAfter], `typed_data.message.${kAfter}`, timeBound);
  const before = feltValue(message[kBefore], `typed_data.message.${kBefore}`, timeBound);
  checkTimeWindow(after, before, nowSeconds, "typed_data.message");

  const rawCalls = message[kCalls];
  if (!Array.isArray(rawCalls)) bad(`typed_data.message.${kCalls} must be an array.`);
  parseCallCount(rawCalls.length);
  if (layout.version === 1 && feltValue(message.calls_len, "typed_data.message.calls_len") !== BigInt(rawCalls.length)) {
    bad("typed_data.message.calls_len does not match calls.");
  }

  const [kTo, kSelector] = layout.callKeys;
  const kCalldata = layout.version === 2 ? "Calldata" : "calldata";
  const calls: ParsedTypedData["calls"] = [];
  const rebuiltCalls: Record<string, unknown>[] = [];
  rawCalls.forEach((raw, i) => {
    const path = `typed_data.message.${kCalls}[${i}]`;
    const call = strictObject(raw, path, layout.callKeys);
    const to = hexAddress(call[kTo], `${path}.${kTo}`);
    const selector = hexFelt(call[kSelector], `${path}.${kSelector}`);
    const calldata = feltArray(call[kCalldata], `${path}.${kCalldata}`, PAYMASTER_MAX_CALLDATA_PER_CALL);
    calls.push({ to, selector, calldata });
    const upstream = canonicalCall({ to, selector, calldata });
    if (layout.version === 2) {
      rebuiltCalls.push({ To: upstream.to, Selector: upstream.selector, Calldata: upstream.calldata });
    } else {
      if (feltValue(call.calldata_len, `${path}.calldata_len`) !== BigInt(calldata.length)) {
        bad(`${path}.calldata_len does not match calldata.`);
      }
      rebuiltCalls.push({
        to: upstream.to,
        selector: upstream.selector,
        calldata_len: canonicalHex(BigInt(calldata.length)),
        calldata: upstream.calldata,
      });
    }
  });

  // Message felts go upstream as canonical hex (the form AVNU itself emits). The
  // values are the ones checked above, so the signed SNIP-12 hash is unchanged.
  const rebuiltMessage: Record<string, unknown> = {
    [kCaller]: canonicalHex(caller),
    [kNonce]: canonicalHex(nonce),
    [kAfter]: canonicalHex(after),
    [kBefore]: canonicalHex(before),
  };
  if (layout.version === 1) {
    rebuiltMessage.calls_len = canonicalHex(BigInt(rawCalls.length));
  }
  rebuiltMessage[kCalls] = rebuiltCalls;

  return {
    typedData: {
      types,
      primaryType: "OutsideExecution",
      domain: rebuiltDomain,
      message: rebuiltMessage,
    },
    calls,
  };
}

/**
 * Strict SNIP-29 parser (R7 Y-1). Accepts exactly the shape starknet.js
 * `PaymasterRpc` sends (one JSON-RPC 2.0 object, by-name params, invoke only,
 * sponsored fee mode), rejects unknown keys at every level, and returns the
 * calls to evaluate plus a freshly built upstream body.
 */
function parseSnip29Request(payload: unknown, deps: PaymasterPolicyDeps): ParsedRequest {
  if (Array.isArray(payload)) bad("Batch JSON-RPC requests are not accepted.");
  if (!isPlainObject(payload)) bad("Invalid JSON-RPC request.");
  if (typeof payload.method !== "string" || !ALLOWED_PAYMASTER_RPC_METHODS.has(payload.method)) {
    bad("Unsupported paymaster RPC method.");
  }
  const envelope = strictObject(payload, "request", ["jsonrpc", "id", "method", "params"]);
  if (envelope.jsonrpc !== "2.0") bad("jsonrpc must be \"2.0\".");
  const id = parseId(envelope.id);
  const method = envelope.method as ParsedRequest["method"];
  const nowSeconds = (deps.nowMs ? deps.nowMs() : Date.now()) / 1000;

  const params = strictObject(envelope.params, "params", ["transaction", "parameters"]);
  const rawTransaction = isPlainObject(params.transaction) ? params.transaction : bad("params.transaction must be an object.");
  if (rawTransaction.type !== "invoke") bad("Only invoke transactions are sponsored.");
  const transaction = strictObject(rawTransaction, "params.transaction", ["type", "invoke"]);
  const parameters = parseParameters(params.parameters, nowSeconds);

  if (method === "paymaster_buildTransaction") {
    const invoke = strictObject(transaction.invoke, "params.transaction.invoke", ["user_address", "calls"]);
    const userAddress = hexAddress(invoke.user_address, "invoke.user_address");
    if (!Array.isArray(invoke.calls)) bad("invoke.calls must be an array.");
    parseCallCount(invoke.calls.length);
    const calls = invoke.calls.map((call, i) => parseBuildCall(call, `invoke.calls[${i}]`));
    return {
      method,
      userAddress,
      policyCalls: calls.map((c) => toPolicyCall(c.to, c.selector, c.calldata)),
      upstreamBody: {
        jsonrpc: "2.0",
        id,
        method,
        params: {
          transaction: {
            type: "invoke",
            invoke: { user_address: canonicalHex(BigInt(userAddress)), calls: calls.map(canonicalCall) },
          },
          parameters,
        },
      },
    };
  }

  const invoke = strictObject(transaction.invoke, "params.transaction.invoke", [
    "user_address",
    "typed_data",
    "signature",
  ]);
  const userAddress = hexAddress(invoke.user_address, "invoke.user_address");
  const signature = feltArray(invoke.signature, "invoke.signature", PAYMASTER_MAX_SIGNATURE_LENGTH, 1);
  const { typedData, calls } = parseTypedData(invoke.typed_data, deps, nowSeconds);
  return {
    method,
    userAddress,
    policyCalls: calls.map((c) => toPolicyCall(c.to, c.selector, c.calldata)),
    upstreamBody: {
      jsonrpc: "2.0",
      id,
      method,
      params: {
        transaction: {
          type: "invoke",
          // The signature goes upstream exactly as the client sent it.
          invoke: { user_address: canonicalHex(BigInt(userAddress)), typed_data: typedData, signature },
        },
        parameters,
      },
    },
  };
}

// ---------------------------------------------------------------- call argument bounds

const U64_BOUND = BigInt(1) << BigInt(64);
const U32_BOUND = BigInt(1) << BigInt(32);

const ZERO_ARG_VAULT_ENTRYPOINTS = new Set<string>([
  VAULT_WRITE_ENTRYPOINTS.requestJoin,
  VAULT_WRITE_ENTRYPOINTS.start,
  VAULT_WRITE_ENTRYPOINTS.leave,
  VAULT_WRITE_ENTRYPOINTS.cancel,
]);
const MEMBER_ARG_VAULT_ENTRYPOINTS = new Set<string>([
  VAULT_WRITE_ENTRYPOINTS.approveMember,
  VAULT_WRITE_ENTRYPOINTS.rejectRequest,
  VAULT_WRITE_ENTRYPOINTS.removeMember,
]);
const ROUND_ARG_VAULT_ENTRYPOINTS = new Set<string>([
  VAULT_WRITE_ENTRYPOINTS.contribute,
  VAULT_WRITE_ENTRYPOINTS.settleRound,
  VAULT_WRITE_ENTRYPOINTS.releasePayout,
  VAULT_WRITE_ENTRYPOINTS.payArrears,
]);

function inRange(felt: string, min: bigint, maxExclusive: bigint): boolean {
  try {
    const value = BigInt(felt);
    return value >= min && value < maxExclusive;
  } catch {
    return false;
  }
}

/**
 * Exact ABI shape and value bounds for every sponsored write (docs/CONTRACT_INTERFACE.md).
 * The contracts check these too; refusing early stops sponsored gas on calls that
 * can only revert, and keeps create_circle inside the factory's own limits.
 * Returns null when the arguments are acceptable, otherwise a reason.
 */
export function checkCallArguments(call: ContractCall): string | null {
  const args = call.calldata;
  const maxMembers = BigInt(CONTRACT_CONSTANTS.MAX_MEMBERS);
  switch (true) {
    case call.entrypoint === FACTORY_ENTRYPOINTS.createCircle: {
      // create_circle(member_capacity: u16, contribution: u128, period_kind: PeriodKind)
      const periods = Object.values(PERIOD_KIND_ENUM).map((v) => BigInt(v));
      if (
        args.length !== 3 ||
        !inRange(args[0], BigInt(CONTRACT_CONSTANTS.MIN_MEMBERS), maxMembers + BigInt(1)) ||
        !inRange(args[1], BigInt(1), U128_BOUND) ||
        !periods.some((p) => inRange(args[2], p, p + BigInt(1)))
      ) {
        return "create_circle arguments are out of bounds.";
      }
      return null;
    }
    case ZERO_ARG_VAULT_ENTRYPOINTS.has(call.entrypoint):
      return args.length === 0 ? null : `${call.entrypoint} takes no arguments.`;
    case MEMBER_ARG_VAULT_ENTRYPOINTS.has(call.entrypoint):
      return args.length === 1 && inRange(args[0], BigInt(1), ADDRESS_BOUND)
        ? null
        : `${call.entrypoint} takes one member address.`;
    case ROUND_ARG_VAULT_ENTRYPOINTS.has(call.entrypoint):
      return args.length === 1 && inRange(args[0], BigInt(1), maxMembers + BigInt(1))
        ? null
        : `${call.entrypoint} takes one round between 1 and ${CONTRACT_CONSTANTS.MAX_MEMBERS}.`;
    case call.entrypoint === VAULT_WRITE_ENTRYPOINTS.confirmOrder:
      return args.length === 1 && inRange(args[0], BigInt(1), U32_BOUND)
        ? null
        : "confirm_order takes one order version.";
    case call.entrypoint === VAULT_WRITE_ENTRYPOINTS.setPayoutOrder: {
      // set_payout_order(order: Span<ContractAddress>, deadlines: Span<u64>)
      if (
        args.length < 2 ||
        !inRange(args[0], BigInt(CONTRACT_CONSTANTS.MIN_MEMBERS), maxMembers + BigInt(1))
      ) {
        return "set_payout_order order length is out of bounds.";
      }
      const n = Number(BigInt(args[0]));
      if (args.length !== 2 + 2 * n || !inRange(args[1 + n], BigInt(n), BigInt(n + 1))) {
        return "set_payout_order needs one deadline per member.";
      }
      const order = args.slice(1, 1 + n);
      const deadlines = args.slice(2 + n);
      const seen = new Set<bigint>();
      for (const a of order) {
        if (!inRange(a, BigInt(1), ADDRESS_BOUND)) {
          return "set_payout_order order holds an invalid address.";
        }
        const value = BigInt(a);
        if (seen.has(value)) {
          return "set_payout_order order contains duplicate addresses.";
        }
        seen.add(value);
      }
      // CircleVault's MAX_DEADLINE is u64::MAX - GRACE_SECONDS, so deadline + grace never
      // overflows; anything above it would revert, so it is not sponsored (R12 F-04, from PR #14).
      if (!deadlines.every((d) => inRange(d, BigInt(1), U64_BOUND - BigInt(CONTRACT_CONSTANTS.GRACE_SECONDS)))) {
        return "set_payout_order deadlines must be u64 timestamps within the vault's bounds.";
      }
      return null;
    }
    default:
      return `${call.entrypoint} is not allowlisted.`;
  }
}

// ---------------------------------------------------------------- call allowlist

function isNonZeroHex(value: unknown): boolean {
  return typeof value === "string" && HEX_FELT.test(value) && BigInt(value) !== BigInt(0);
}

/** Default deny: every dependency the allowlist reads must be present (R7 Y-1). */
function hasPolicyDeps(deps: PaymasterPolicyDeps | undefined): deps is PaymasterPolicyDeps {
  return Boolean(
    deps &&
      isNonZeroHex(deps.factoryAddress) &&
      isNonZeroHex(deps.usdcTokenAddress) &&
      typeof deps.isCircle === "function" &&
      typeof deps.getVaultContribution === "function"
  );
}

/** A failing vault lookup counts as "not a verified vault". */
async function isVerifiedVault(deps: PaymasterPolicyDeps, vault: Address): Promise<boolean> {
  try {
    return (await deps.isCircle(vault)) === true;
  } catch {
    return false;
  }
}

/**
 * The one allowlist for every sponsored call list (build calls and signed
 * typed_data calls alike):
 * 1. 3 calls: [approve(vault, exact), contribute(r), release_payout(r)] on one verified vault.
 * 2. 2 calls: [approve(vault, exact), contribute|pay_arrears] on that verified vault.
 * 3. 1 call: factory.create_circle, or one allowlisted write on a verified vault.
 * Token calls are only ever the paired exact approve (never transfer / transfer_from,
 * never standalone). Calls to the user's own account are never allowed.
 */
export async function validateSponsoredCalls(
  calls: readonly ContractCall[],
  deps: PaymasterPolicyDeps,
  userAddress?: string
): Promise<PolicyValidationResult> {
  if (!hasPolicyDeps(deps)) {
    return { allowed: false, status: 403, reason: "Paymaster policy is not configured." };
  }
  if (calls.length === 0) {
    return { allowed: false, status: 400, reason: "Paymaster request must include at least one call." };
  }
  if (calls.length > PAYMASTER_MAX_CALLS_PER_TX) {
    return { allowed: false, status: 400, reason: "Too many calls in a single sponsored transaction." };
  }
  if (userAddress && calls.some((c) => sameAddress(c.contractAddress, userAddress))) {
    return { allowed: false, status: 403, reason: "Calls to the user account are not sponsored." };
  }

  // Case 0: 3-call bundle MUST be the final payer's
  // [approve(vault, exact), contribute(r), release_payout(r)] on one verified vault.
  if (calls.length === 3) {
    const [, second, third] = calls;
    if (
      second.entrypoint !== VAULT_WRITE_ENTRYPOINTS.contribute ||
      third.entrypoint !== VAULT_WRITE_ENTRYPOINTS.releasePayout ||
      !sameAddress(second.contractAddress, third.contractAddress) ||
      second.calldata.length !== 1 ||
      third.calldata.length !== 1 ||
      !sameFelt(second.calldata[0], third.calldata[0])
    ) {
      return {
        allowed: false,
        status: 403,
        reason: "Three-call bundles must be approve, contribute(r), release_payout(r) on one vault.",
      };
    }
  }

  // Case 1: multicall MUST start with [token.approve(vault, exact), vault.contribute|pay_arrears]
  if (calls.length >= 2) {
    const [first, second] = calls;
    if (
      !sameAddress(first.contractAddress, deps.usdcTokenAddress) ||
      first.entrypoint !== ERC20_ENTRYPOINTS.approve
    ) {
      return {
        allowed: false,
        status: 403,
        reason: "Two-call multicalls must start with an exact token approve.",
      };
    }

    if (!APPROVE_PAIRED_VAULT_SELECTORS.has(second.entrypoint)) {
      return {
        allowed: false,
        status: 403,
        reason: "Approve may only be paired with contribute or pay_arrears.",
      };
    }

    // Run every pure local shape/range check before any RPC read (isVerifiedVault / contribution)
    // so malformed multicalls cannot amplify RPC load against the node.
    if (first.calldata.length !== 3) {
      return { allowed: false, status: 400, reason: "Malformed approve calldata." };
    }

    const vaultAddress = second.contractAddress;
    const [spender, low, high] = first.calldata;
    if (!sameAddress(spender, vaultAddress)) {
      return {
        allowed: false,
        status: 403,
        reason: "Approve spender must match the target verified vault.",
      };
    }

    let approvedAmount: bigint;
    try {
      if (BigInt(low) >= U128_BOUND || BigInt(high) >= U128_BOUND) throw new RangeError("u128");
      approvedAmount = combineU256(low, high);
    } catch {
      return { allowed: false, status: 400, reason: "Invalid approve amount encoding." };
    }

    if (approvedAmount <= BigInt(0) || approvedAmount >= MAX_U256) {
      return {
        allowed: false,
        status: 403,
        reason: "Approve amount must be a bounded positive contribution.",
      };
    }

    for (const call of calls.slice(1)) {
      const argumentError = checkCallArguments(call);
      if (argumentError) return { allowed: false, status: 403, reason: argumentError };
    }

    const verified = await isVerifiedVault(deps, vaultAddress);
    if (!verified) {
      return {
        allowed: false,
        status: 403,
        reason: "Target vault is not registered by the circle factory.",
      };
    }

    // Default deny: without a contribution source no approve is sponsored.
    const expected =
      typeof deps.getVaultContribution === "function"
        ? await deps.getVaultContribution(vaultAddress).catch(() => null)
        : null;
    if (expected === null || approvedAmount !== expected) {
      return {
        allowed: false,
        status: 403,
        reason: "Approve amount must equal the vault contribution exactly.",
      };
    }

    return { allowed: true };
  }

  // Case 2: Single call
  const [single] = calls;

  // Reject any standalone ERC-20 call (including approve, transfer, transfer_from)
  if (sameAddress(single.contractAddress, deps.usdcTokenAddress)) {
    return { allowed: false, status: 403, reason: "Standalone token calls are not sponsored." };
  }

  // Factory call
  if (sameAddress(single.contractAddress, deps.factoryAddress)) {
    if (!ALLOWED_FACTORY_SELECTORS.has(single.entrypoint)) {
      return { allowed: false, status: 403, reason: "Factory entrypoint is not allowlisted." };
    }
    const argumentError = checkCallArguments(single);
    if (argumentError) return { allowed: false, status: 403, reason: argumentError };
    return { allowed: true };
  }

  // Verified vault call
  if (!ALLOWED_VAULT_SELECTORS.has(single.entrypoint)) {
    return { allowed: false, status: 403, reason: "Vault entrypoint is not allowlisted." };
  }
  const argumentError = checkCallArguments(single);
  if (argumentError) return { allowed: false, status: 403, reason: argumentError };

  const verified = await isVerifiedVault(deps, single.contractAddress);
  if (!verified) {
    return { allowed: false, status: 403, reason: "Target contract is not a verified circle vault." };
  }

  return { allowed: true };
}

/**
 * Validates a SNIP-29 paymaster request and, when it is allowed, returns the
 * rebuilt upstream body. Callers must forward `upstreamBody` and nothing else.
 */
export async function validatePaymasterRequest(
  payload: unknown,
  deps: PaymasterPolicyDeps
): Promise<PolicyValidationResult> {
  let parsed: ParsedRequest;
  try {
    parsed = parseSnip29Request(payload, deps);
  } catch (err) {
    if (err instanceof PolicyError) return { allowed: false, status: err.status, reason: err.message };
    return { allowed: false, status: 400, reason: "Invalid paymaster request." };
  }
  if (
    sameAddress(parsed.userAddress, deps.factoryAddress) ||
    sameAddress(parsed.userAddress, deps.usdcTokenAddress)
  ) {
    return { allowed: false, status: 403, reason: "user_address must be a user account." };
  }
  const verdict = await validateSponsoredCalls(parsed.policyCalls, deps, parsed.userAddress);
  if (!verdict.allowed) return verdict;
  return {
    allowed: true,
    upstreamBody: parsed.upstreamBody,
    createsCircle: parsed.policyCalls.some((c) => c.entrypoint === FACTORY_ENTRYPOINTS.createCircle),
  };
}

/**
 * Redacts secret strings (API keys, upstream URLs) from text the proxy returns or logs,
 * including their URL-encoded forms.
 */
export function redactSecrets(
  text: string,
  secrets: readonly (string | null | undefined)[]
): string {
  let output = text;
  for (const secret of secrets) {
    if (!secret) continue;
    const trimmed = secret.trim();
    if (trimmed.length === 0) continue;
    const candidates = new Set<string>([secret, trimmed]);
    try {
      const encoded = encodeURIComponent(trimmed);
      if (encoded !== trimmed) candidates.add(encoded);
    } catch {
      // ignore malformed surrogates
    }
    for (const candidate of candidates) {
      output = output.split(candidate).join("[REDACTED]");
    }
  }
  return output;
}

/**
 * Simple in-memory fixed-window rate limiter keyed by IP or account.
 * Expired buckets are pruned once per window, and the number of tracked keys is
 * capped (least recently used evicted first), so the map stays bounded (R7 D-1).
 */
export class InMemoryRateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();
  private nextPruneAt = 0;

  constructor(
    private readonly maxRequests = PAYMASTER_RATE_LIMIT_MAX_REQUESTS,
    private readonly windowMs = PAYMASTER_RATE_LIMIT_WINDOW_MS,
    private readonly maxKeys = PAYMASTER_RATE_LIMIT_MAX_KEYS
  ) {}

  check(key: string, nowMs = Date.now()): boolean {
    this.prune(nowMs);
    const existing = this.buckets.get(key);
    if (!existing || nowMs >= existing.resetAt) {
      // Re-insert so Map order tracks bucket recency for eviction.
      this.buckets.delete(key);
      while (this.buckets.size >= this.maxKeys) {
        const oldest = this.buckets.keys().next().value;
        if (oldest === undefined) break;
        this.buckets.delete(oldest);
      }
      this.buckets.set(key, { count: 1, resetAt: nowMs + this.windowMs });
      return true;
    }
    // Refresh LRU order on every hit (including refused hits) so an attacker flooding
    // unique keys cannot evict and reset an already-limited bucket.
    this.buckets.delete(key);
    this.buckets.set(key, existing);
    if (existing.count >= this.maxRequests) {
      return false;
    }
    existing.count += 1;
    return true;
  }

  /** Number of tracked keys (for tests and monitoring). */
  get size(): number {
    return this.buckets.size;
  }

  reset(): void {
    this.buckets.clear();
    this.nextPruneAt = 0;
  }

  private prune(nowMs: number): void {
    if (nowMs < this.nextPruneAt) return;
    for (const [key, bucket] of this.buckets) {
      if (nowMs >= bucket.resetAt) this.buckets.delete(key);
    }
    this.nextPruneAt = nowMs + this.windowMs;
  }
}
