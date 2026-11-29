import { hash } from "starknet";
import { combineU256, MAX_U256, type ContractCall } from "./contract/callBuilder";
import {
  ERC20_ENTRYPOINTS,
  FACTORY_ENTRYPOINTS,
  VAULT_WRITE_ENTRYPOINTS,
} from "./contract/names";
import type { Address } from "./types";

export const PAYMASTER_MAX_BODY_BYTES = 8_192; // 8 KB
export const PAYMASTER_MAX_CALLS_PER_TX = 3; // [approve, contribute|pay_arrears(, release_payout)] or single call
export const PAYMASTER_RATE_LIMIT_MAX_REQUESTS = 30;
export const PAYMASTER_RATE_LIMIT_WINDOW_MS = 60_000;

export const ALLOWED_PAYMASTER_RPC_METHODS = new Set<string>([
  "paymaster_buildTransaction",
  "paymaster_executeTransaction",
]);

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
  getVaultContribution?: (vaultAddress: Address) => Promise<bigint | null>;
}

export interface PolicyValidationResult {
  allowed: boolean;
  status?: number;
  reason?: string;
}

function sameAddress(a: string, b: string): boolean {
  const norm = (v: string) => {
    const trimmed = v.trim().toLowerCase();
    if (!trimmed.startsWith("0x")) return trimmed;
    return `0x${trimmed.slice(2).replace(/^0+/, "") || "0"}`;
  };
  return norm(a) === norm(b);
}

function sameFelt(a: string, b: string): boolean {
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return false;
  }
}

function isValidHexAddress(value: unknown): value is string {
  return typeof value === "string" && /^0x[0-9a-fA-F]+$/.test(value.trim());
}

/**
 * Validates a JSON-RPC paymaster request body against strict server-side policy:
 * 1. JSON-RPC method allowlist only.
 * 2. Call count bounded (1..PAYMASTER_MAX_CALLS_PER_TX).
 * 3. Factory calls: configured factory only, selector create_circle only.
 * 4. Vault calls: only verified circles (factory.is_circle(addr) === true) and
 *    allowlisted lifecycle write selectors.
 * 5. Token calls: configured testnet USDC only, selector approve only (never transfer / transfer_from),
 *    only when paired as [approve(vault, exactContribution), contribute|pay_arrears] targeting that same verified vault.
 */
export async function validatePaymasterRequest(
  payload: unknown,
  deps: PaymasterPolicyDeps
): Promise<PolicyValidationResult> {
  if (!payload || typeof payload !== "object") {
    return { allowed: false, status: 400, reason: "Invalid JSON-RPC request." };
  }

  const record = payload as Record<string, unknown>;
  const method = record.method;
  if (typeof method !== "string" || !ALLOWED_PAYMASTER_RPC_METHODS.has(method)) {
    return {
      allowed: false,
      status: 400,
      reason: "Unsupported paymaster RPC method.",
    };
  }

  const calls = extractCallsFromRpcPayload(record);
  if (!calls || calls.length === 0) {
    return {
      allowed: false,
      status: 400,
      reason: "Paymaster request must include at least one call.",
    };
  }

  if (calls.length > PAYMASTER_MAX_CALLS_PER_TX) {
    return {
      allowed: false,
      status: 400,
      reason: "Too many calls in a single sponsored transaction.",
    };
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
        reason:
          "Three-call bundles must be approve, contribute(r), release_payout(r) on one vault.",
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

    const vaultAddress = second.contractAddress;
    const verified = await deps.isCircle(vaultAddress);
    if (!verified) {
      return {
        allowed: false,
        status: 403,
        reason: "Target vault is not registered by the circle factory.",
      };
    }

    if (first.calldata.length !== 3) {
      return {
        allowed: false,
        status: 400,
        reason: "Malformed approve calldata.",
      };
    }

    const [spender, low, high] = first.calldata;
    if (!isValidHexAddress(spender) || !sameAddress(spender, vaultAddress)) {
      return {
        allowed: false,
        status: 403,
        reason: "Approve spender must match the target verified vault.",
      };
    }

    let approvedAmount: bigint;
    try {
      approvedAmount = combineU256(low, high);
    } catch {
      return {
        allowed: false,
        status: 400,
        reason: "Invalid approve amount encoding.",
      };
    }

    if (approvedAmount <= BigInt(0) || approvedAmount >= MAX_U256) {
      return {
        allowed: false,
        status: 403,
        reason: "Approve amount must be a bounded positive contribution.",
      };
    }

    if (deps.getVaultContribution) {
      const expected = await deps.getVaultContribution(vaultAddress);
      if (expected === null || approvedAmount !== expected) {
        return {
          allowed: false,
          status: 403,
          reason: "Approve amount must equal the vault contribution exactly.",
        };
      }
    }

    return { allowed: true };
  }

  // Case 2: Single call
  const [single] = calls;

  // Reject any standalone ERC-20 call (including approve, transfer, transfer_from)
  if (sameAddress(single.contractAddress, deps.usdcTokenAddress)) {
    return {
      allowed: false,
      status: 403,
      reason: "Standalone token calls are not sponsored.",
    };
  }

  // Factory call
  if (sameAddress(single.contractAddress, deps.factoryAddress)) {
    if (!ALLOWED_FACTORY_SELECTORS.has(single.entrypoint)) {
      return {
        allowed: false,
        status: 403,
        reason: "Factory entrypoint is not allowlisted.",
      };
    }
    return { allowed: true };
  }

  // Verified vault call
  if (!ALLOWED_VAULT_SELECTORS.has(single.entrypoint)) {
    return {
      allowed: false,
      status: 403,
      reason: "Vault entrypoint is not allowlisted.",
    };
  }

  const verified = await deps.isCircle(single.contractAddress);
  if (!verified) {
    return {
      allowed: false,
      status: 403,
      reason: "Target contract is not a verified circle vault.",
    };
  }

  return { allowed: true };
}

const KNOWN_ENTRYPOINTS = [
  ...Object.values(VAULT_WRITE_ENTRYPOINTS),
  ...Object.values(FACTORY_ENTRYPOINTS),
  ...Object.values(ERC20_ENTRYPOINTS),
];
const NAME_BY_SELECTOR = new Map(
  KNOWN_ENTRYPOINTS.map((name) => [BigInt(hash.getSelectorFromName(name)), name])
);

/**
 * SNIP-29 paymaster requests may carry hex selectors instead of entrypoint
 * names. Known selectors map back to their names; unknown ones stay as-is and
 * are rejected by the allowlist.
 */
function resolveEntrypointName(entrypoint: string): string {
  if (/^0x[0-9a-fA-F]+$/.test(entrypoint)) {
    return NAME_BY_SELECTOR.get(BigInt(entrypoint)) ?? entrypoint;
  }
  return entrypoint;
}

function normalizeCall(raw: unknown): ContractCall | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const contractAddress = obj.contractAddress ?? obj.to;
  const entrypoint = obj.entrypoint ?? obj.selector;
  const calldata = obj.calldata;

  if (!isValidHexAddress(contractAddress)) return null;
  if (typeof entrypoint !== "string" || entrypoint.trim().length === 0) return null;
  const resolvedEntrypoint = resolveEntrypointName(entrypoint.trim());
  if (!Array.isArray(calldata)) return null;

  const stringCalldata: string[] = [];
  for (const item of calldata) {
    if (typeof item !== "string" && typeof item !== "number") return null;
    stringCalldata.push(String(item));
  }

  return {
    contractAddress: contractAddress.trim(),
    entrypoint: resolvedEntrypoint,
    calldata: stringCalldata,
  };
}

function extractCallsFromRpcPayload(
  record: Record<string, unknown>
): ContractCall[] | null {
  const params = record.params;
  if (!params || typeof params !== "object") return null;

  let rawCalls: unknown;
  if (Array.isArray(params)) {
    const first = params[0] as Record<string, unknown> | undefined;
    rawCalls =
      first?.calls ??
      (first?.transaction as Record<string, unknown> | undefined)?.invoke;
    if (rawCalls && typeof rawCalls === "object" && !Array.isArray(rawCalls)) {
      rawCalls = (rawCalls as Record<string, unknown>).calls;
    }
  } else {
    const p = params as Record<string, unknown>;
    rawCalls =
      p.calls ??
      (p.transaction as Record<string, unknown> | undefined)?.calls ??
      ((p.transaction as Record<string, unknown> | undefined)?.invoke as
        | Record<string, unknown>
        | undefined)?.calls;
  }

  if (!Array.isArray(rawCalls)) return null;
  const normalized: ContractCall[] = [];
  for (const item of rawCalls) {
    const parsed = normalizeCall(item);
    if (!parsed) return null;
    normalized.push(parsed);
  }
  return normalized;
}

/**
 * Redacts secret strings (API keys, upstream URLs) before logging.
 */
export function redactSecrets(
  text: string,
  secrets: readonly (string | null | undefined)[]
): string {
  let output = text;
  for (const secret of secrets) {
    if (secret && secret.trim().length > 0) {
      output = output.split(secret).join("[REDACTED]");
    }
  }
  return output;
}

/**
 * Simple in-memory fixed-window rate limiter keyed by IP or account.
 */
export class InMemoryRateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly maxRequests = PAYMASTER_RATE_LIMIT_MAX_REQUESTS,
    private readonly windowMs = PAYMASTER_RATE_LIMIT_WINDOW_MS
  ) {}

  check(key: string, nowMs = Date.now()): boolean {
    const existing = this.buckets.get(key);
    if (!existing || nowMs >= existing.resetAt) {
      this.buckets.set(key, { count: 1, resetAt: nowMs + this.windowMs });
      return true;
    }
    if (existing.count >= this.maxRequests) {
      return false;
    }
    existing.count += 1;
    return true;
  }

  reset(): void {
    this.buckets.clear();
  }
}
