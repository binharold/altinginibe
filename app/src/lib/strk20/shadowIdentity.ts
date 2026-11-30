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
  if (!sameFelt(boundPool[0], infra.pool)) {
    throw new Strk20InfrastructureError("The STRK20 anonymizer is bound to another pool.");
  }
  // Span<ShadowAccountInfo> = [length, nonce, address, is_deployed].
  const expected = shadowAddressFromCommitment(
    shadowCommitmentFromPartial(ADDRESS_FORMULA_PROBE.partial, ADDRESS_FORMULA_PROBE.nonce),
    infra
  );
  if (probe.length < 4 || !sameFelt(probe[0], "0x1") || !sameFelt(probe[2], expected)) {
    throw new Strk20InfrastructureError("The STRK20 anonymizer derives shadow addresses differently.");
  }
}

/**
 * The deployed shadow account stored by the anonymizer for `commitment`, or null when it
 * has not been deployed yet. Only the anonymizer writes this registry, so a match proves
 * the address belongs to the canonical STRK20 shadow-account infrastructure.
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
  const value = BigInt(result[0] ?? "0");
  return value === BigInt(0) ? null : normalizeFelt(value);
}
