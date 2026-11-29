import { typedData as snTypedData, type TypedData } from "starknet";
import { normalizeFelt } from "../chain/config";
import { isContractNotFoundError, type ChainRpc } from "../chain/rpc";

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

/**
 * Verifies a SNIP-12 signature by asking the account contract itself
 * (is_valid_signature), so any account type (OZ, Argent, Cartridge Controller)
 * works without the server knowing its key scheme.
 *
 * - "valid": the account returned 'VALID' (or legacy 1).
 * - "invalid": the account answered with anything else or reverted.
 * - "unverifiable": the RPC answered CONTRACT_NOT_FOUND (code 20): the account is not
 *   deployed yet, so no contract can answer.
 * - throws SignatureCheckUnavailableError on any other getClassHashAt failure.
 */
export async function verifyAccountSignature(
  rpc: ChainRpc,
  address: string,
  typedData: TypedData,
  signature: readonly string[]
): Promise<SignatureVerdict> {
  if (!Array.isArray(signature) || signature.length === 0 || signature.length > 64) {
    return "invalid";
  }
  let messageHash: string;
  try {
    messageHash = snTypedData.getMessageHash(typedData, address);
  } catch {
    return "invalid";
  }
  try {
    await rpc.getClassHashAt(address);
  } catch (err) {
    if (isContractNotFoundError(err)) return "unverifiable";
    throw new SignatureCheckUnavailableError();
  }
  try {
    const result = await rpc.callContract({
      contractAddress: normalizeFelt(address),
      entrypoint: "is_valid_signature",
      calldata: [
        normalizeFelt(messageHash),
        String(signature.length),
        ...signature.map((s) => normalizeFelt(s)),
      ],
    });
    const value = BigInt(result[0] ?? "0");
    return value === SRC6_VALID || value === BigInt(1) ? "valid" : "invalid";
  } catch {
    return "invalid";
  }
}
