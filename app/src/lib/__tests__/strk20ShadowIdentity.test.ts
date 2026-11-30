import { describe, expect, it } from "vitest";
import { hash, shortString } from "starknet";
import { normalizeFelt } from "../chain/config";
import { STRK20_SEPOLIA } from "../strk20/config";
import {
  ADDRESS_FORMULA_PROBE,
  readDeployedShadowAccount,
  SHADOW_NONCE_TAG,
  shadowAddressFromCommitment,
  shadowCommitmentFromPartial,
  shadowNonceForVault,
  Strk20InfrastructureError,
  verifyStrk20Infrastructure,
} from "../strk20/shadowIdentity";
import { FakeChain } from "./fakeChain";
import { installAnonymizer, LIVE_PROBE_ANSWER } from "./strk20Fixtures";

/**
 * Captured on 2026-11-30 from the live Sepolia ShadowAccountAnonymizer
 * (get_shadow_accounts(partial, nonce, nonce + 1, false)). The view computes the
 * address itself, so these pin the offline formula to the deployed contract.
 */
const LIVE_SEPOLIA_FIXTURES = [
  {
    partial: "0x1234",
    nonce: "0x0",
    address: "0x7b5fb3f8871fd499d8bf54571e4e95f331abf8970452d1b789962e616dc1ecc",
  },
  {
    partial: "0xabcdef0123456789",
    nonce: "0x7",
    address: "0x5e8f7959817fde99f45c20df8f5c1d845890d94ba35208e5a84b01006176b9",
  },
  {
    partial: "0x5f2e0000000000000000000000000000000000000000000000000000000001",
    nonce: "0x100000001",
    address: "0x5e502002d08d2b1918f82bbf3e4361c98388de971db48f480d8d93c3ecbc4f1",
  },
];

const VAULT_A = "0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55";
const VAULT_B = "0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a";

describe("shadow address resolution", () => {
  it.each(LIVE_SEPOLIA_FIXTURES)(
    "derives the same address as the live anonymizer for partial $partial, nonce $nonce",
    ({ partial, nonce, address }) => {
      const commitment = shadowCommitmentFromPartial(partial, nonce);
      expect(BigInt(shadowAddressFromCommitment(commitment, STRK20_SEPOLIA))).toBe(BigInt(address));
    }
  );

  it("uses the anonymizer's two-stage Poseidon commitment", () => {
    const commitment = shadowCommitmentFromPartial("0x1234", "0x0");
    expect(BigInt(commitment)).toBe(BigInt(hash.computePoseidonHashOnElements(["0x1234", "0x0"])));
  });

  it("depends on the Primer class and the anonymizer, never on the post-deploy shadow class", () => {
    const commitment = shadowCommitmentFromPartial("0x1234", "0x0");
    const canonical = shadowAddressFromCommitment(commitment, STRK20_SEPOLIA);
    const wrongClass = shadowAddressFromCommitment(commitment, {
      ...STRK20_SEPOLIA,
      primerClassHash: STRK20_SEPOLIA.shadowAccountClassHash,
    });
    const wrongDeployer = shadowAddressFromCommitment(commitment, {
      ...STRK20_SEPOLIA,
      anonymizer: STRK20_SEPOLIA.pool,
    });
    expect(wrongClass).not.toBe(canonical);
    expect(wrongDeployer).not.toBe(canonical);
  });

  it("refuses a zero commitment", () => {
    expect(() => shadowAddressFromCommitment("0x0", STRK20_SEPOLIA)).toThrow();
  });
});

describe("per-circle shadow nonce", () => {
  it("is deterministic, so any device with the same wallet finds the same shadow account", () => {
    expect(shadowNonceForVault(VAULT_A)).toBe(shadowNonceForVault(VAULT_A));
    expect(shadowNonceForVault(VAULT_A)).toBe(shadowNonceForVault(VAULT_A.toUpperCase().replace("0X", "0x")));
  });

  it("differs per circle, so one member's circles get unlinked shadow accounts", () => {
    expect(shadowNonceForVault(VAULT_A)).not.toBe(shadowNonceForVault(VAULT_B));
  });

  it("fits the anonymizer's u64 nonce views with room for nonce + 1", () => {
    for (const vault of [VAULT_A, VAULT_B, "0x1", "0x7a017"]) {
      const nonce = BigInt(shadowNonceForVault(vault));
      expect(nonce).toBeGreaterThanOrEqual(BigInt(0));
      expect(nonce).toBeLessThan(BigInt(1) << BigInt(63));
    }
  });

  it("is domain-separated poseidon(tag, vault) mod 2^63", () => {
    const tag = shortString.encodeShortString(SHADOW_NONCE_TAG);
    const expected =
      BigInt(hash.computePoseidonHashOnElements([tag, VAULT_A])) & ((BigInt(1) << BigInt(63)) - BigInt(1));
    expect(BigInt(shadowNonceForVault(VAULT_A))).toBe(expected);
  });
});

describe("on-chain checks", () => {
  function anonymizerChain(probeAnswer?: string[]) {
    const chain = new FakeChain();
    installAnonymizer(chain, STRK20_SEPOLIA, probeAnswer);
    return chain;
  }

  it("accepts the pinned anonymizer class, pool binding and address formula", async () => {
    const chain = anonymizerChain();
    await expect(verifyStrk20Infrastructure(chain, STRK20_SEPOLIA)).resolves.toBeUndefined();
    // PR1 review A5: the formula probe is a fixed, meaningless partial commitment.
    expect(chain.reads.find((r) => r.entrypoint === "get_shadow_accounts")?.calldata).toEqual([
      ADDRESS_FORMULA_PROBE.partial,
      ADDRESS_FORMULA_PROBE.nonce,
      "0x1",
      "0x0",
    ]);
  });

  it("fails closed when the anonymizer derives addresses differently (Primer class or formula changed)", async () => {
    const changed = [...LIVE_PROBE_ANSWER];
    changed[2] = "0x123";
    await expect(verifyStrk20Infrastructure(anonymizerChain(changed), STRK20_SEPOLIA)).rejects.toThrow(
      /derives shadow addresses differently/
    );
    await expect(verifyStrk20Infrastructure(anonymizerChain(["0x0"]), STRK20_SEPOLIA)).rejects.toBeInstanceOf(
      Strk20InfrastructureError
    );
    // The app pins the Primer class: a different pinned value no longer matches the chain.
    await expect(
      verifyStrk20Infrastructure(anonymizerChain(), {
        ...STRK20_SEPOLIA,
        primerClassHash: STRK20_SEPOLIA.shadowAccountClassHash,
      })
    ).rejects.toBeInstanceOf(Strk20InfrastructureError);
  });

  it("fails closed when the anonymizer was replaced or rebound", async () => {
    const replaced = anonymizerChain();
    replaced.classHashes.set(normalizeFelt(STRK20_SEPOLIA.anonymizer), "0xdead");
    await expect(verifyStrk20Infrastructure(replaced, STRK20_SEPOLIA)).rejects.toBeInstanceOf(
      Strk20InfrastructureError
    );
    const rebound = anonymizerChain();
    rebound.setView(STRK20_SEPOLIA.anonymizer, "get_privacy_contract", ["0xbad"]);
    await expect(verifyStrk20Infrastructure(rebound, STRK20_SEPOLIA)).rejects.toBeInstanceOf(
      Strk20InfrastructureError
    );
  });

  it("rejects a pool with a changed class even when the anonymizer still points at it", async () => {
    const chain = anonymizerChain();
    chain.classHashes.set(normalizeFelt(STRK20_SEPOLIA.pool), "0xdead");
    await expect(verifyStrk20Infrastructure(chain, STRK20_SEPOLIA)).rejects.toThrow(
      "The STRK20 privacy pool class changed."
    );
  });

  it("reads the anonymizer registry for a full commitment (zero = not deployed)", async () => {
    const chain = anonymizerChain();
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", (cd) =>
      BigInt(cd[0]) === BigInt(0x99) ? ["0x0abc"] : ["0x0"]
    );
    expect(await readDeployedShadowAccount(chain, STRK20_SEPOLIA, "0x99")).toBe("0xabc");
    expect(await readDeployedShadowAccount(chain, STRK20_SEPOLIA, "0x98")).toBeNull();
    expect(chain.reads.at(-1)).toMatchObject({ entrypoint: "get_shadow_account", calldata: ["0x98"] });
  });
});
