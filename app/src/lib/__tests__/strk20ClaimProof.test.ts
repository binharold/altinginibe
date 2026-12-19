/**
 * PR1 review A1 / O5: the join-bound claim proof, the device's pending-claim store and the
 * server's cached on-chain checks (STRK20 private mode, beta).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { hash, shortString } from "starknet";
import { normalizeFelt } from "../chain/config";
import {
  cachedShadowAccount,
  ensureServerInfra,
  isNonZeroFeltHex,
  REGISTRY_CACHE_MAX,
  REGISTRY_CACHE_TTL_MS,
  SERVER_INFRA_TTL_MS,
} from "../metadata/privateClaimChecks";
import { assertShadowCallsAllowed } from "../strk20/actions";
import {
  buildClaimProofCall,
  checkClaimProof,
  CLAIM_PROOF_TAG,
  claimProofTarget,
  generateClaimSecret,
} from "../strk20/claimProof";
import { STRK20_SEPOLIA } from "../strk20/config";
import {
  LocalStoragePrivateClaimStore,
  MAX_PENDING_CLAIMS,
  MemoryPrivateClaimStore,
  parsePendingClaim,
  PENDING_CLAIM_MAX_AGE_SECONDS,
  type PendingPrivateClaim,
} from "../strk20/pendingClaims";
import { buildRequestJoinCall } from "../contract/callBuilder";
import { FakeChain, TOKEN, VAULT } from "./fakeChain";
import { installAnonymizer, joinReceipt } from "./strk20Fixtures";

const SHADOW = "0x5ad0";
const SECRET = "0x5ec2e7c0de";

describe("claim proof", () => {
  it("draws a nonzero 248-bit secret and never returns zero", () => {
    let calls = 0;
    const secret = generateClaimSecret((bytes) => {
      calls += 1;
      // First draw all zero (must be redrawn), then 0xff…
      bytes.fill(calls === 1 ? 0 : 0xff);
      return bytes;
    });
    expect(calls).toBe(2);
    expect(BigInt(secret)).toBe((BigInt(1) << BigInt(248)) - BigInt(1));
    const real = BigInt(generateClaimSecret());
    expect(real).toBeGreaterThan(BigInt(0));
    expect(real).toBeLessThan(BigInt(1) << BigInt(248));
  });

  it("targets poseidon(tag, secret) below 2^250: public, one-way, different per secret", () => {
    const tag = shortString.encodeShortString(CLAIM_PROOF_TAG);
    const expected = BigInt(hash.computePoseidonHashOnElements([tag, SECRET])) & ((BigInt(1) << BigInt(250)) - BigInt(1));
    expect(BigInt(claimProofTarget(SECRET))).toBe(expected);
    expect(claimProofTarget(SECRET)).toBe(claimProofTarget(SECRET));
    expect(claimProofTarget(SECRET)).not.toBe(claimProofTarget("0x5ec2e7c0df"));
    expect(BigInt(claimProofTarget(SECRET))).not.toBe(BigInt(SECRET));
  });

  it("is a zero-value transfer of the circle token to the target", () => {
    const target = claimProofTarget(SECRET);
    expect(buildClaimProofCall(TOKEN, target)).toEqual({
      contractAddress: normalizeFelt(TOKEN),
      entrypoint: "transfer",
      calldata: [normalizeFelt(target), "0", "0"],
    });
  });

  it("is allowed in the join bundle of the shadow account, once, and moves no funds", () => {
    const target = claimProofTarget(SECRET);
    const calls = [buildRequestJoinCall(VAULT), buildClaimProofCall(TOKEN, target)];
    expect(assertShadowCallsAllowed(calls, { vault: VAULT, token: TOKEN })).toEqual({ fundAmount: BigInt(0) });
    expect(() =>
      assertShadowCallsAllowed([...calls, buildClaimProofCall(TOKEN, "0x1234")], { vault: VAULT, token: TOKEN })
    ).toThrow(/At most one claim-proof marker/);
  });

  it("checks one receipt: success, the address's own JoinRequested, exactly one zero marker to the target", () => {
    const target = claimProofTarget(SECRET);
    const input = { vault: VAULT, token: TOKEN, address: SHADOW, secret: SECRET };
    const ok = joinReceipt({ hash: "0x1", vault: VAULT, token: TOKEN, member: SHADOW, markers: [{ to: target }] });
    expect(checkClaimProof(ok, input)).toBe("ok");
    expect(checkClaimProof({ ...ok, executionStatus: "REVERTED" }, input)).toBe("reverted");
    expect(checkClaimProof({ ...ok, executionStatus: "UNKNOWN" }, input)).toBe("reverted");
    expect(checkClaimProof(joinReceipt({ hash: "0x1", vault: VAULT, token: TOKEN, member: "0xb0b", markers: [{ from: SHADOW, to: target }] }), input)).toBe("noJoin");
    expect(checkClaimProof(joinReceipt({ hash: "0x1", vault: VAULT, token: TOKEN, member: SHADOW }), input)).toBe("noProof");
    expect(checkClaimProof(ok, { ...input, secret: "0x1" })).toBe("noProof");
    const twoMarkers = joinReceipt({ hash: "0x1", vault: VAULT, token: TOKEN, member: SHADOW, markers: [{ to: target }, { to: "0x77" }] });
    expect(checkClaimProof(twoMarkers, input)).toBe("noProof");
    const shortData = { ...ok, events: ok.events.map((e, i) => (i === 1 ? { ...e, data: ["0x0"] } : e)) };
    expect(checkClaimProof(shortData, input)).toBe("noProof");
  });
});

function entry(overrides: Partial<PendingPrivateClaim> = {}): PendingPrivateClaim {
  return {
    vault: VAULT,
    address: SHADOW,
    displayName: "Calm Otter 42",
    claimSecret: SECRET,
    joinTx: null,
    createdAt: 1_900_000_000,
    ...overrides,
  };
}

describe("pending private claims on the device", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubStorage() {
    const storage = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        get length() { return storage.size; },
        key: (i: number) => [...storage.keys()][i] ?? null,
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
        removeItem: (k: string) => void storage.delete(k),
      },
    });
    return storage;
  }

  it("keeps one entry per circle and shadow address, as a copy", () => {
    const store = new MemoryPrivateClaimStore();
    store.put(entry());
    const got = store.get(VAULT.toUpperCase().replace("0X", "0x"), SHADOW);
    expect(got).toEqual({ ...entry(), vault: normalizeFelt(VAULT), address: normalizeFelt(SHADOW), claimSecret: normalizeFelt(SECRET) });
    got!.displayName = "changed";
    expect(store.get(VAULT, SHADOW)?.displayName).toBe("Calm Otter 42");
    expect(store.get(VAULT, "0x5ad1")).toBeNull();
    store.delete(VAULT, SHADOW);
    expect(store.get(VAULT, SHADOW)).toBeNull();
  });

  it("refuses malformed entries", () => {
    const store = new MemoryPrivateClaimStore();
    expect(() => store.put(entry({ claimSecret: "0x0" }))).toThrow();
    expect(() => store.put(entry({ displayName: "see https://x.io" }))).toThrow();
    expect(parsePendingClaim({ ...entry(), createdAt: "yesterday" })).toBeNull();
    expect(parsePendingClaim({ ...entry(), joinTx: 5 })).toMatchObject({ joinTx: null });
    expect(parsePendingClaim(null)).toBeNull();
  });

  it("persists only the secret, name, join transaction and addresses, namespaced, and survives a reload", () => {
    const storage = stubStorage();
    const store = new LocalStoragePrivateClaimStore("sepolia:0xfac7", 1_900_000_100);
    store.put(entry({ joinTx: "0x10a1" }));
    const key = `altinginibe:private-claims:v1:sepolia:0xfac7:entry:${normalizeFelt(VAULT)}|${normalizeFelt(SHADOW)}`;
    const saved = JSON.parse(storage.get(key) ?? "{}") as Record<string, unknown>;
    expect(Object.keys(saved).sort()).toEqual(["address", "claimSecret", "createdAt", "displayName", "joinTx", "vault"]);
    expect(new LocalStoragePrivateClaimStore("sepolia:0xfac7", 1_900_000_100).get(VAULT, SHADOW)?.joinTx).toBe("0x10a1");
    expect(new LocalStoragePrivateClaimStore("devnet:0xfac7", 1_900_000_100).get(VAULT, SHADOW)).toBeNull();
    store.delete(VAULT, SHADOW);
    expect(storage.has(key)).toBe(false);
  });

  it("drops old and malformed entries on load and stays bounded", () => {
    const storage = stubStorage();
    const key = "altinginibe:private-claims:v1:ns";
    storage.set(
      key,
      JSON.stringify([
        entry({ vault: "0x1", createdAt: 1_000 }),
        { junk: true },
        entry({ vault: "0x2", createdAt: 1_900_000_000 }),
      ])
    );
    const store = new LocalStoragePrivateClaimStore("ns", 1_000 + PENDING_CLAIM_MAX_AGE_SECONDS + 1);
    expect(store.get("0x1", SHADOW)).toBeNull();
    expect(store.get("0x2", SHADOW)).not.toBeNull();
    const reloaded = () => new LocalStoragePrivateClaimStore("ns", 1_000 + PENDING_CLAIM_MAX_AGE_SECONDS + 1);
    expect(reloaded().get("0x2", SHADOW)?.vault).toBe("0x2");
    for (let i = 0; i < MAX_PENDING_CLAIMS + 5; i += 1) store.put(entry({ vault: `0x${(0x100 + i).toString(16)}` }));
    expect([...storage].filter(([name, value]) => name.startsWith(`${key}:entry:`) && value !== "null")).toHaveLength(MAX_PENDING_CLAIMS);
    expect(reloaded().get("0x2", SHADOW)).toBeNull();
  });

  it("keeps two tabs' separate entries and deletes only the selected proof", () => {
    stubStorage();
    const make = () => new LocalStoragePrivateClaimStore("tabs", 1_900_000_100);
    const tabA = make();
    const tabB = make();
    tabA.put(entry({ joinTx: "0x10a1" }));
    tabB.put(entry({ vault: "0x123", joinTx: "0x10a2" }));
    expect(make().get(VAULT, SHADOW)?.joinTx).toBe("0x10a1");
    tabA.delete(VAULT, SHADOW);
    expect(make().get(VAULT, SHADOW)).toBeNull();
    expect(make().get("0x123", SHADOW)?.joinTx).toBe("0x10a2");
  });

  it("keeps a legacy proof removed when another tab deletes it again", () => {
    const storage = stubStorage();
    const key = "altinginibe:private-claims:v1:legacy-tabs";
    storage.set(key, JSON.stringify([entry()]));
    const openTab = () => new LocalStoragePrivateClaimStore("legacy-tabs", 1_900_000_100);
    const original = openTab();
    expect(original.get(VAULT, SHADOW)).not.toBeNull();
    openTab().delete(VAULT, SHADOW);
    expect(storage.has(key)).toBe(false);
    openTab().delete(VAULT, SHADOW);
    expect(original.get(VAULT, SHADOW)).toBeNull();
  });

  it("starts empty when storage is unreadable", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new Error("blocked");
        },
        setItem: () => {
          throw new Error("blocked");
        },
        removeItem: () => undefined,
      },
    });
    const store = new LocalStoragePrivateClaimStore("ns");
    expect(store.get(VAULT, SHADOW)).toBeNull();
    store.put(entry());
    expect(store.get(VAULT, SHADOW)).not.toBeNull();
  });
});

describe("server checks of the private-claim route (review O5)", () => {
  it("accepts only nonzero felts in hex", () => {
    expect(isNonZeroFeltHex("0x1")).toBe(true);
    expect(isNonZeroFeltHex("0x0")).toBe(false);
    expect(isNonZeroFeltHex("1")).toBe(false);
    expect(isNonZeroFeltHex(`0x${"f".repeat(64)}`)).toBe(false);
    expect(isNonZeroFeltHex(`0x8${"0".repeat(62)}`)).toBe(true);
    expect(isNonZeroFeltHex(7)).toBe(false);
  });

  it("checks the infrastructure once per TTL and shares a running check", async () => {
    const chain = new FakeChain();
    installAnonymizer(chain);
    const poolReads = () => chain.reads.filter((r) => r.entrypoint === "get_privacy_contract").length;
    await Promise.all([ensureServerInfra(chain, STRK20_SEPOLIA, 0), ensureServerInfra(chain, STRK20_SEPOLIA, 0)]);
    expect(poolReads()).toBe(1);
    await ensureServerInfra(chain, STRK20_SEPOLIA, SERVER_INFRA_TTL_MS - 1);
    expect(poolReads()).toBe(1);
    chain.classHashes.set(normalizeFelt(STRK20_SEPOLIA.anonymizer), "0xdead");
    await expect(ensureServerInfra(chain, STRK20_SEPOLIA, SERVER_INFRA_TTL_MS)).rejects.toThrow();
    // A failed check is not cached: the next request checks again.
    await expect(ensureServerInfra(chain, STRK20_SEPOLIA, SERVER_INFRA_TTL_MS + 1)).rejects.toThrow();
    expect(poolReads()).toBe(3);
  });

  it("caches registry hits for a minute, never misses, per RPC object and bounded", async () => {
    const chain = new FakeChain();
    let deployed = false;
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", (cd) =>
      deployed || BigInt(cd[0]) !== BigInt(0xc0ffee) ? [`0x${(BigInt(cd[0]) + BigInt(1)).toString(16)}`] : ["0x0"]
    );
    const registryReads = () => chain.reads.filter((r) => r.entrypoint === "get_shadow_account").length;
    expect(await cachedShadowAccount(chain, STRK20_SEPOLIA, "0xc0ffee", 0)).toBeNull();
    deployed = true;
    expect(await cachedShadowAccount(chain, STRK20_SEPOLIA, "0xc0ffee", 1)).toBe("0xc0ffef");
    expect(await cachedShadowAccount(chain, STRK20_SEPOLIA, "0xC0FFEE", REGISTRY_CACHE_TTL_MS)).toBe("0xc0ffef");
    expect(registryReads()).toBe(2);
    expect(await cachedShadowAccount(chain, STRK20_SEPOLIA, "0xc0ffee", REGISTRY_CACHE_TTL_MS + 1)).toBe("0xc0ffef");
    expect(registryReads()).toBe(3);
    // Another RPC object (another deployment or test) never sees this cache.
    const other = new FakeChain();
    other.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", ["0x0"]);
    expect(await cachedShadowAccount(other, STRK20_SEPOLIA, "0xc0ffee", 2)).toBeNull();
    for (let i = 1; i <= REGISTRY_CACHE_MAX + 1; i += 1) {
      await cachedShadowAccount(chain, STRK20_SEPOLIA, `0x${i.toString(16)}`, REGISTRY_CACHE_TTL_MS + 2);
    }
    const before = registryReads();
    // The oldest entry was evicted to respect the bound, so it is read again.
    await cachedShadowAccount(chain, STRK20_SEPOLIA, "0xc0ffee", REGISTRY_CACHE_TTL_MS + 3);
    expect(registryReads()).toBe(before + 1);
  });
});
