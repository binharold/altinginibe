import { typedData as snTypedData, type TypedData } from "starknet";
import { normalizeFelt } from "../chain/config";
import { isContractNotFoundError, isContractRejectionError, type ChainRpc } from "../chain/rpc";
import { MAX_ACCOUNT_SIGNATURE_FELTS } from "../signatureLimits";
import { FELT_PRIME } from "./privateClaimChecks";

export type SignatureVerdict = "valid" | "invalid" | "unverifiable";

/**
 * The chain could not tell whether the account exists (RPC outage, timeout, wrong chain,
 * unexpected error). Handlers answer 503 and store nothing: an outage must never turn a
 * claim into an "unverifiable" one (R7 O-1, fail closed).
 */
export class SignatureCheckUnavailableError extends Error {
  constructor() {
    super("Signature check temporarily unavailable.");
    this.name = "SignatureCheckUnavailableError";
  }
}

/** SRC-6 magic value: the short string 'VALID'. */
const SRC6_VALID = BigInt("0x56414c4944");
const FELT_LITERAL = /^(?:0x[0-9a-fA-F]{1,64}|\d{1,77})$/;

function normalizeSignatureFelt(value: unknown): string | null {
  if (typeof value !== "string" || !FELT_LITERAL.test(value)) return null;
  const big = BigInt(value);
  if (big < BigInt(0) || big >= FELT_PRIME) return null;
  return normalizeFelt(big);
}

/**
 * Verifies a SNIP-12 signature by asking the account contract itself
 * (is_valid_signature), so any account type (OZ, Argent, Cartridge Controller)
 * works without the server knowing its key scheme.
 *
 * - "valid": the account returned 'VALID' (or legacy 1).
 * - "invalid": the account answered with anything else, reverted (RPC CONTRACT_ERROR, 40)
 *   or has no is_valid_signature (ENTRYPOINT_NOT_FOUND, 21).
 * - "unverifiable": the RPC answered CONTRACT_NOT_FOUND (code 20): the account is not
 *   deployed yet, so no contract can answer.
 * - throws SignatureCheckUnavailableError on any other getClassHashAt failure and on any
 *   is_valid_signature failure that is not the account's own answer (network error,
 *   timeout, 5xx, other RPC errors; R8 A-4), so an outage is a 503, never a 401.
 */
/** Maximum deployed account addresses cached per ChainRpc (oldest evicted first). */
export const MAX_DEPLOYED_ACCOUNT_CACHE = 4_096;

const deployedAccounts = new WeakMap<ChainRpc, Set<string>>();

function deployedSetFor(rpc: ChainRpc): Set<string> {
  let set = deployedAccounts.get(rpc);
  if (!set) {
    set = new Set();
    deployedAccounts.set(rpc, set);
  }
  return set;
}

function rememberDeployed(set: Set<string>, address: string): void {
  set.delete(address);
  set.add(address);
  while (set.size > MAX_DEPLOYED_ACCOUNT_CACHE) {
    const oldest = set.values().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
}

export async function verifyAccountSignature(
  rpc: ChainRpc,
  address: string,
  typedData: TypedData,
  signature: readonly string[],
  options: { cacheDeployedAccounts?: boolean } = {}
): Promise<SignatureVerdict> {
  if (!Array.isArray(signature) || signature.length === 0 || signature.length > MAX_ACCOUNT_SIGNATURE_FELTS) {
    return "invalid";
  }
  const normalizedSignature: string[] = [];
  for (const felt of signature) {
    const norm = normalizeSignatureFelt(felt);
    if (norm === null) return "invalid";
    normalizedSignature.push(norm);
  }
  let normalizedAddress: string;
  let normalizedHash: string;
  try {
    normalizedAddress = normalizeFelt(address);
    normalizedHash = normalizeFelt(snTypedData.getMessageHash(typedData, normalizedAddress));
  } catch {
    return "invalid";
  }
  const useCache = options.cacheDeployedAccounts === true;
  const deployed = useCache ? deployedSetFor(rpc) : null;
  if (deployed?.has(normalizedAddress)) {
    rememberDeployed(deployed, normalizedAddress);
  } else {
    try {
      await rpc.getClassHashAt(normalizedAddress);
      if (deployed) rememberDeployed(deployed, normalizedAddress);
    } catch (err) {
      if (isContractNotFoundError(err)) return "unverifiable";
      throw new SignatureCheckUnavailableError();
    }
  }
  let result: string[];
  try {
    result = await rpc.callContract({
      contractAddress: normalizedAddress,
      entrypoint: "is_valid_signature",
      calldata: [normalizedHash, String(normalizedSignature.length), ...normalizedSignature],
    });
  } catch (err) {
    if (isContractRejectionError(err)) return "invalid";
    throw new SignatureCheckUnavailableError();
  }
  // The account answered: anything that is not VALID (including a malformed felt) is invalid.
  try {
    const value = BigInt(result[0] ?? "0");
    return value === SRC6_VALID || value === BigInt(1) ? "valid" : "invalid";
  } catch {
    return "invalid";
  }
}
