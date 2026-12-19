/**
 * Shadow account identity: per-circle nonce, address derivation and on-chain checks.
 *
 * Formula (ShadowAccountAnonymizer, starkware-libs/starknet-privacy @ 11664fb):
 *   commitment = poseidon(partial_commitment, nonce)
 *   address    = deploy address of PRIMER_CLASS_HASH with salt = commitment,
 *                empty constructor calldata, deployer = anonymizer
 * The wallet returns the full commitment for (dapp name, nonce); the partial commitment
 * (which would let anyone holding it enumerate all of a member's circles) is never
 * requested by this app. The derivation was checked against the live Sepolia
 * get_shadow_accounts view (src/lib/__tests__/strk20ShadowIdentity.test.ts fixtures).
 */
import { hash, shortString } from "starknet";
import { FeltReader } from "../chain/codec";
import { normalizeFelt, sameFelt } from "../chain/config";
import type { ChainRpc } from "../chain/rpc";
import type { Strk20Infrastructure } from "./config";

/** Domain tag for the per-circle nonce (Cairo short string, <= 31 chars). */
export const SHADOW_NONCE_TAG = "altinginibe:circle-nonce:v1";

/** Nonces stay below 2^63 so they fit the anonymizer's u64 nonce views with room for +1. */
const NONCE_MASK = (BigInt(1) << BigInt(63)) - BigInt(1);

/**
 * Deterministic shadow nonce for one circle: poseidon(tag, vault) mod 2^63.
 * - Same circle, same wallet: same shadow account on every device (recovery needs no
 *   local state).
 * - Different circles: different shadow accounts, so a member's circles are not linked
 *   on-chain. Knowing the nonce does not reveal the address: the address also depends on
 *   the member's private identity key inside the wallet.
 */
export function shadowNonceForVault(vault: string): string {
  const tag = shortString.encodeShortString(SHADOW_NONCE_TAG);
  const digest = BigInt(hash.computePoseidonHashOnElements([tag, normalizeFelt(vault)]));
  return normalizeFelt(digest & NONCE_MASK);
}

/** commitment = poseidon(partial, nonce): the same two-stage hash as the anonymizer. */
export function shadowCommitmentFromPartial(partialCommitment: string, nonce: string): string {
  return normalizeFelt(
    hash.computePoseidonHashOnElements([normalizeFelt(partialCommitment), normalizeFelt(nonce)])
  );
}

/** Deterministic shadow account address for a full commitment (deployed or not). */
export function shadowAddressFromCommitment(
  commitment: string,
  infra: Pick<Strk20Infrastructure, "anonymizer" | "primerClassHash">
): string {
  const c = BigInt(commitment);
  if (c === BigInt(0)) throw new Error("A shadow commitment cannot be zero.");
  return normalizeFelt(
    hash.calculateContractAddressFromHash(
      normalizeFelt(c),
      normalizeFelt(infra.primerClassHash),
      [],
      normalizeFelt(infra.anonymizer)
    )
  );
}

/**
 * Raised when the pinned STRK20 infrastructure does not match the chain (wrong network,
 * replaced anonymizer, rebound pool). Private mode refuses to act in that case.
 */
export class Strk20InfrastructureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Strk20InfrastructureError";
  }
}

/**
 * User-independent probe for the address formula (PR1 review A5): the anonymizer's own
 * get_shadow_accounts view must derive the same address as this app for a fixed,
 * meaningless partial commitment. This checks the Primer class hash and the formula on
 * chain without revealing anything about any member.
 */
export const ADDRESS_FORMULA_PROBE = { partial: "0x1234", nonce: "0x0" } as const;

/**
 * Checks the pool and anonymizer classes, the pool binding and the address formula against the
 * pinned values. Reads only public, user-independent data, so it reveals nothing about the
 * member.
 */
export async function verifyStrk20Infrastructure(
  rpc: Pick<ChainRpc, "getClassHashAt" | "callContract">,
  infra: Strk20Infrastructure
): Promise<void> {
  const [classHash, poolClassHash, boundPool, probe] = await Promise.all([
    rpc.getClassHashAt(infra.anonymizer),
    rpc.getClassHashAt(infra.pool),
    rpc.callContract({ contractAddress: infra.anonymizer, entrypoint: "get_privacy_contract" }),
    rpc.callContract({
      contractAddress: infra.anonymizer,
      entrypoint: "get_shadow_accounts",
      calldata: [ADDRESS_FORMULA_PROBE.partial, ADDRESS_FORMULA_PROBE.nonce, "0x1", "0x0"],
    }),
  ]);
  if (!sameFelt(classHash, infra.anonymizerClassHash)) {
    throw new Strk20InfrastructureError("The STRK20 shadow-account anonymizer class changed.");
  }
  if (!sameFelt(poolClassHash, infra.poolClassHash)) {
    throw new Strk20InfrastructureError("The STRK20 privacy pool class changed.");
  }
  // get_privacy_contract() -> ContractAddress: exactly one felt.
  if (!sameFelt(singleAddress(boundPool), infra.pool)) {
    throw new Strk20InfrastructureError("The STRK20 anonymizer is bound to another pool.");
  }
  // get_shadow_accounts(partial, 0, 1, false) -> Span<ShadowAccountInfo> with exactly one
  // entry: [length = 1, nonce: u64 = probe nonce, address: ContractAddress, is_deployed: bool].
  const expected = shadowAddressFromCommitment(
    shadowCommitmentFromPartial(ADDRESS_FORMULA_PROBE.partial, ADDRESS_FORMULA_PROBE.nonce),
    infra
  );
  try {
    if (!Array.isArray(probe) || probe.length !== 4) throw new Error("Unexpected probe length.");
    const reader = new FeltReader(probe);
    if (
      reader.int("length") !== 1 ||
      !sameFelt(reader.felt("nonce"), ADDRESS_FORMULA_PROBE.nonce) ||
      !sameFelt(reader.address("shadow account"), expected)
    ) {
      throw new Error("Unexpected probe entry.");
    }
    reader.bool("deployed");
  } catch {
    throw new Strk20InfrastructureError("The STRK20 anonymizer derives shadow addresses differently.");
  }
}

/**
 * The deployed shadow account stored by the anonymizer for `commitment`, or null when it
 * has not been deployed yet. Only the anonymizer writes this registry, so a match proves
 * the address belongs to the canonical STRK20 shadow-account infrastructure. Throws
 * Strk20InfrastructureError for an answer that is not exactly one valid address felt.
 */
export async function readDeployedShadowAccount(
  rpc: Pick<ChainRpc, "callContract">,
  infra: Pick<Strk20Infrastructure, "anonymizer">,
  commitment: string
): Promise<string | null> {
  const result = await rpc.callContract({
    contractAddress: infra.anonymizer,
    entrypoint: "get_shadow_account",
    calldata: [normalizeFelt(commitment)],
  });
  // get_shadow_account(commitment) -> ContractAddress. Only an explicit zero means "not
  // deployed"; an empty, longer or unreadable answer is never read as zero. A failed RPC
  // call is not caught here: it stays a network error, never "not deployed".
  const address = singleAddress(result);
  if (address === null) throw new Strk20InfrastructureError("Invalid shadow account registry response.");
  return address === "0x0" ? null : address;
}

/**
 * The one ContractAddress a view returns, normalized, or null when the answer is not exactly
 * one felt below 2^251 (empty, extra elements, negative, not a felt, out of range).
 */
function singleAddress(result: unknown): string | null {
  if (!Array.isArray(result) || result.length !== 1) return null;
  try {
    return new FeltReader(result).address("address");
  } catch {
    return null;
  }
}
