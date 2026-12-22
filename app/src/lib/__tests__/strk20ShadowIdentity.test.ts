import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hash, shortString } from "starknet";
import { normalizeFelt } from "../chain/config";
import { STRK20_SEPOLIA } from "../strk20/config";
import { REQUIRED_STARKNET_FEATURES } from "../strk20/discovery";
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
import { installAnonymizer, installPinnedRotatingVaults, LIVE_PROBE_ANSWER } from "./strk20Fixtures";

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

  it("keeps the literal nonces of existing circles (a change would move every member's shadow account)", () => {
    // Computed on 2026-12-20 with the formula above; literal so that a change to the tag, the
    // hash, the mask or the vault normalization fails here and not only on a real wallet.
    expect(shadowNonceForVault(VAULT_A)).toBe("0xf8168951fceb8e2");
    expect(shadowNonceForVault(VAULT_B)).toBe("0x75c474948104e7b9");
    // Same circle in another hex spelling: same nonce.
    expect(shadowNonceForVault("0x057D2DFA181D1A798259710DB34351AE740453DBB5ACD871387FE9955CEFEF55")).toBe(
      "0xf8168951fceb8e2"
    );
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

  it("rejects missing, ambiguous or out-of-range registry data instead of treating it as zero", async () => {
    const chain = anonymizerChain();
    const tooLarge = (BigInt(1) << BigInt(251)).toString();
    for (const response of [[], [""], [" "], ["0x0", "0x1"], ["-1"], ["hello"], [tooLarge]]) {
      chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", response);
      await expect(readDeployedShadowAccount(chain, STRK20_SEPOLIA, "0x99"))
        .rejects.toBeInstanceOf(Strk20InfrastructureError);
    }
  });

  it("requires the full fixed probe tuple, including the test nonce and a boolean flag", async () => {
    const chain = anonymizerChain();
    for (const reply of [
      [...LIVE_PROBE_ANSWER, "0x0"],
      ["0x1", "0x2", LIVE_PROBE_ANSWER[2], "0x0"],
      ["0x1", "0x0", LIVE_PROBE_ANSWER[2], "0x2"],
    ]) {
      chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_accounts", reply);
      await expect(verifyStrk20Infrastructure(chain, STRK20_SEPOLIA))
        .rejects.toBeInstanceOf(Strk20InfrastructureError);
    }
  });

  /** 2^251: the first value outside the ContractAddress range (still a valid felt). */
  const ADDRESS_LIMIT = BigInt(1) << BigInt(251);
  /** The felt prime itself: not a felt. */
  const FELT_PRIME_HEX = `0x${(ADDRESS_LIMIT + BigInt(17) * (BigInt(1) << BigInt(192)) + BigInt(1)).toString(16)}`;

  it("treats only one explicit zero as 'not deployed' and normalizes one valid address", async () => {
    const chain = anonymizerChain();
    for (const zero of [["0x0"], ["0x0000"], ["0"]]) {
      chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", zero);
      expect(await readDeployedShadowAccount(chain, STRK20_SEPOLIA, "0x99")).toBeNull();
    }
    const highest = ADDRESS_LIMIT - BigInt(1);
    for (const [reply, expected] of [
      [["0x000abc"], "0xabc"],
      [["2748"], "0xabc"],
      [[`0x${highest.toString(16)}`], normalizeFelt(highest)],
    ] as const) {
      chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", [...reply]);
      expect(await readDeployedShadowAccount(chain, STRK20_SEPOLIA, "0x99")).toBe(expected);
    }
  });

  it("rejects non-list, non-string, prime-sized and over-long registry answers", async () => {
    const chain = anonymizerChain();
    const answers: unknown[] = [
      null,
      "0x0",
      [0],
      [null],
      [FELT_PRIME_HEX],
      [`0x${"0".repeat(65)}`],
      ["0x0", ""],
    ];
    for (const answer of answers) {
      chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", () => answer as string[]);
      await expect(readDeployedShadowAccount(chain, STRK20_SEPOLIA, "0x99")).rejects.toThrow(
        new Strk20InfrastructureError("Invalid shadow account registry response.")
      );
    }
  });

  it("keeps an RPC failure a network error instead of reporting 'not deployed'", async () => {
    const chain = anonymizerChain();
    const outage = new TypeError("fetch failed");
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", () => {
      throw outage;
    });
    await expect(readDeployedShadowAccount(chain, STRK20_SEPOLIA, "0x99")).rejects.toBe(outage);
  });

  it("requires exactly one valid pool address from get_privacy_contract", async () => {
    const pool = STRK20_SEPOLIA.pool;
    for (const reply of [[], [pool, "0x0"], ["-1"], ["hello"], [ADDRESS_LIMIT.toString()], [FELT_PRIME_HEX]]) {
      const chain = anonymizerChain();
      chain.setView(STRK20_SEPOLIA.anonymizer, "get_privacy_contract", reply);
      await expect(verifyStrk20Infrastructure(chain, STRK20_SEPOLIA)).rejects.toThrow(
        "The STRK20 anonymizer is bound to another pool."
      );
    }
    const padded = anonymizerChain();
    padded.setView(STRK20_SEPOLIA.anonymizer, "get_privacy_contract", [
      `0x${BigInt(pool).toString(16).padStart(64, "0")}`,
    ]);
    await expect(verifyStrk20Infrastructure(padded, STRK20_SEPOLIA)).resolves.toBeUndefined();
  });

  it("checks every field of the probe entry: count, nonce, address range and bool", async () => {
    const [, nonce, address, deployed] = LIVE_PROBE_ANSWER;
    for (const reply of [
      [],
      ["0x2", nonce, address, deployed],
      ["0x1", "-0x0", address, deployed],
      ["0x1", nonce, `0x${ADDRESS_LIMIT.toString(16)}`, deployed],
      ["0x1", nonce, address, ""],
    ]) {
      await expect(verifyStrk20Infrastructure(anonymizerChain(reply), STRK20_SEPOLIA)).rejects.toThrow(
        "The STRK20 anonymizer derives shadow addresses differently."
      );
    }
    // is_deployed is reported, not required: true is as valid as false.
    await expect(
      verifyStrk20Infrastructure(anonymizerChain(["0x1", nonce, address, "0x1"]), STRK20_SEPOLIA)
    ).resolves.toBeUndefined();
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

/**
 * The first private bind reads the registry before the shadow account becomes the signer. A
 * malformed answer must not look like "not deployed yet", which would hand out a new signer.
 * Synthetic values only; mocked Wallet Standard privacy wallet and FakeChain.
 */
describe("first private bind with a malformed registry answer", () => {
  const VAULT = "0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55";
  const TOKEN = "0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0";
  const MAIN = "0x0123456789abcdef";
  const COMMITMENT = "0x4c0ffee";
  const SHADOW = shadowAddressFromCommitment(COMMITMENT, STRK20_SEPOLIA);
  const ENV = {
    NEXT_PUBLIC_PRIVATE_MODE: "1",
    NEXT_PUBLIC_WALLET_MODE: "starkzap",
    NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
    NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.invalid/rpc/v0_10",
    NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: "0xfac7",
    NEXT_PUBLIC_USDC_TOKEN_ADDRESS: TOKEN,
    NEXT_PUBLIC_VAULT_CLASS_HASH: "0xc1a55",
  };
  let target: EventTarget;

  beforeEach(() => {
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
    const storage = new Map<string, string>();
    target = new EventTarget();
    vi.stubGlobal("window", target);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  /** Wallet API 0.10.4 wallet that answers only what a bind needs. */
  function privacyWallet() {
    const requests: string[] = [];
    const answers: Record<string, unknown> = {
      wallet_supportedWalletApi: ["0.10.4"],
      wallet_requestChainId: STRK20_SEPOLIA.chainId,
      wallet_strk20ShadowAccountCommitment: COMMITMENT,
    };
    const features: Record<string, unknown> = Object.fromEntries(
      REQUIRED_STARKNET_FEATURES.map((f) => [f, { version: "1.0.0" }])
    );
    features["standard:connect"] = {
      version: "1.0.0",
      connect: async () => ({
        accounts: [{ address: MAIN, publicKey: new Uint8Array(), chains: ["starknet:SN_SEPOLIA"], features: [] }],
      }),
    };
    features["standard:disconnect"] = { version: "1.0.0", disconnect: vi.fn(async () => undefined) };
    features["standard:events"] = { version: "1.0.0", on: () => () => undefined };
    features["starknet:walletApi"] = {
      version: "1.0.0",
      id: "mock",
      walletVersion: "1.0.0",
      request: async (req: { type: string }) => {
        requests.push(req.type);
        if (!(req.type in answers)) throw new Error(`unexpected wallet request ${req.type}`);
        return answers[req.type];
      },
    };
    const wallet = {
      version: "1.0.0",
      name: "Mock Ready",
      icon: "data:image/svg+xml;base64,AA",
      chains: ["starknet:SN_SEPOLIA"],
      accounts: [],
      features,
    };
    return { wallet, requests };
  }

  async function firstBind(registry: (calldata: string[]) => unknown) {
    vi.resetModules();
    const session = await import("../wallets/session");
    const priv = await import("../strk20/privateSession");
    const chain = new FakeChain();
    installAnonymizer(chain);
    installPinnedRotatingVaults(chain, [VAULT], { token: TOKEN });
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", (cd) => registry(cd) as string[]);
    const mock = privacyWallet();
    priv.setPrivateSessionRpcForTests(chain);
    priv.initPrivateSession();
    target.dispatchEvent(
      new CustomEvent("wallet-standard:register-wallet", {
        detail: (api: { register: (w: unknown) => void }) => api.register(mock.wallet),
      })
    );
    priv.acknowledgePrivateWarning();
    const option = priv.getPrivateSessionSnapshot().wallets.find((w) => w.name === "Mock Ready");
    if (!option) throw new Error("mock wallet not discovered");
    await priv.connectPrivateWalletById(option.id);
    expect(priv.getPrivateSessionSnapshot().connection).toBe("connected");
    await priv.bindPrivateCircle(VAULT);
    return { session, priv, chain, mock };
  }

  it.each([
    ["empty", []],
    ["two felts long", ["0x0", "0x1"]],
    ["negative", ["-1"]],
    ["not a felt", ["hello"]],
    ["outside the address range", [(BigInt(1) << BigInt(251)).toString()]],
  ])("gives no signer when the registry answer is %s", async (_label, answer) => {
    const { session, priv, chain, mock } = await firstBind(() => answer);
    expect(chain.reads.some((r) => r.entrypoint === "get_shadow_account")).toBe(true);
    expect(session.getActiveSigner()).toBeNull();
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({
      boundVault: null,
      shadowAddress: null,
      errorKey: "PRIVATE_INFRA_CHANGED",
    });
    expect(mock.requests).not.toContain("wallet_strk20InvokeTransaction");
  });

  it("gives no signer when the registry read fails on the network", async () => {
    const { session, priv } = await firstBind(() => {
      throw new TypeError("fetch failed");
    });
    expect(session.getActiveSigner()).toBeNull();
    const { boundVault, errorKey } = priv.getPrivateSessionSnapshot();
    expect(boundVault).toBeNull();
    expect(errorKey).toBe("NETWORK");
  });

  it("binds an undeployed shadow account only for an explicit zero", async () => {
    const { session, priv } = await firstBind(() => ["0x0"]);
    expect(session.getActiveSigner()?.address).toBe(SHADOW);
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({
      boundVault: normalizeFelt(VAULT),
      shadowDeployed: false,
      errorKey: null,
    });
  });
});
