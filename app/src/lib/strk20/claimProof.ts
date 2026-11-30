/**
 * Private mode (beta), review fix A1: binds a private member's name claim to their own
 * join transaction, so nobody who merely watches the chain can claim a name for them.
 *
 * Before request_join the client draws a random secret and adds a zero-value transfer of
 * the circle token from the shadow account to `claimProofTarget(secret)` to the same
 * STRK20 transaction. The receipt then shows, from the shadow account, both JoinRequested
 * and Transfer(to = target, value = 0). Only the joining client knows the secret, and the
 * target (a Poseidon hash) does not reveal it. The server accepts the unsigned name claim
 * only with a secret whose target appears in that join receipt. No funds move, no name or
 * personal data goes on-chain. Shared by the browser and the metadata server.
 */
import { hash, shortString } from "starknet";
import { normalizeFelt, sameFelt } from "../chain/config";
import type { ChainReceipt } from "../chain/rpc";
import { selectorOf } from "../chain/rpc";
import type { ContractCall } from "../contract/callBuilder";
import { CONTRACT_EVENTS, ERC20_ENTRYPOINTS } from "../contract/names";

/** Domain tag of the claim proof (Cairo short string, <= 31 chars). */
export const CLAIM_PROOF_TAG = "altinginibe:claim-proof:v1";

/** Targets stay below 2^250, inside the ContractAddress range (< 2^251). */
const TARGET_MASK = (BigInt(1) << BigInt(250)) - BigInt(1);

const SEL_JOIN_REQUESTED = selectorOf(CONTRACT_EVENTS.joinRequested);
const SEL_TRANSFER = selectorOf("Transfer");

/** Random 248-bit claim secret as a felt (never zero). */
export function generateClaimSecret(
  random: (bytes: Uint8Array) => Uint8Array = (b) => globalThis.crypto.getRandomValues(b)
): string {
  for (;;) {
    const bytes = random(new Uint8Array(31));
    const value = BigInt(`0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`);
    if (value !== BigInt(0)) return normalizeFelt(value);
  }
}

/** Public, one-way target address of a claim secret. */
export function claimProofTarget(secret: string): string {
  const tag = shortString.encodeShortString(CLAIM_PROOF_TAG);
  const digest = BigInt(hash.computePoseidonHashOnElements([tag, normalizeFelt(secret)]));
  const target = digest & TARGET_MASK;
  if (target === BigInt(0)) throw new Error("Claim proof target is zero; draw another secret.");
  return normalizeFelt(target);
}

/** Zero-value marker call for the join bundle: token.transfer(target, 0). */
export function buildClaimProofCall(token: string, target: string): ContractCall {
  return {
    contractAddress: normalizeFelt(token),
    entrypoint: ERC20_ENTRYPOINTS.transfer,
    calldata: [normalizeFelt(target), "0", "0"],
  };
}

/** u256 [low, high] both zero; anything unreadable is not zero. */
function isZeroAmount(data: readonly string[]): boolean {
  if (data.length < 2) return false;
  try {
    return BigInt(data[0]) === BigInt(0) && BigInt(data[1]) === BigInt(0);
  } catch {
    return false;
  }
}

export type ClaimProofVerdict =
  | "ok"
  | "reverted"
  | "noJoin"
  | "noProof";

/**
 * Checks one join receipt: SUCCEEDED, the vault emitted JoinRequested(member = address),
 * and the circle token emitted exactly ONE zero-value Transfer from `address`, to
 * claimProofTarget(secret).
 * - JoinRequested(member = address) is emitted only when `address` itself calls
 *   request_join, so the receipt is the member's own join transaction.
 * - "Exactly one": a zero-value Transfer can also be emitted by anyone through
 *   transfer_from(address, target, 0) (a zero allowance suffices). Such a call can only
 *   share the receipt if it ran in the same transaction; a second marker makes the proof
 *   ambiguous and it is refused (fail closed) rather than trusting either one.
 */
export function checkClaimProof(
  receipt: ChainReceipt,
  input: { vault: string; token: string; address: string; secret: string }
): ClaimProofVerdict {
  if (receipt.executionStatus !== "SUCCEEDED") return "reverted";
  const joined = receipt.events.some(
    (e) =>
      sameFelt(e.fromAddress, input.vault) &&
      sameFelt(e.keys[0], SEL_JOIN_REQUESTED) &&
      sameFelt(e.keys[1], input.address)
  );
  if (!joined) return "noJoin";
  let target: string;
  try {
    target = claimProofTarget(input.secret);
  } catch {
    return "noProof";
  }
  const markers = receipt.events.filter(
    (e) =>
      sameFelt(e.fromAddress, input.token) &&
      sameFelt(e.keys[0], SEL_TRANSFER) &&
      sameFelt(e.keys[1], input.address) &&
      isZeroAmount(e.data)
  );
  return markers.length === 1 && sameFelt(markers[0].keys[2], target) ? "ok" : "noProof";
}
