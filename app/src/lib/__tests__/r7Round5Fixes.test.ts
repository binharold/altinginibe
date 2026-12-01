/**
 * R7 round 5 client fixes (docs/reviews/R7-xreview-client-fixes.md):
 * - XCF-2: a circle read never asks for a signature (no load-time name re-claim).
 * - XCF-6: join resolves with the chain result; the name re-claim is detached and caught.
 * - XCF-4: the re-claim is bound to the account that started the join.
 * - XCF-5: only tagged transport failures, 429 and 500-599 are retried.
 * - XR4-2: a repeated continuation token stops the scan instead of replaying a page.
 */
import type { RpcProvider } from "starknet";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createChainRpc } from "../chain/rpc";
import { computeOnChainStats } from "../stats";
import { normalizeFelt } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import {
  isRetryableClaimError,
  MemoryDisplayNameStore,
  StarknetCircleService,
  type DisplayNameStore,
} from "../chain/starknetCircleService";
import type { CircleSigner } from "../chain/signer";
import { HttpMetadataClient } from "../metadata/client";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import {
  MetadataError,
  MetadataTransportError,
  type CircleMetadataClient,
  type ClaimBody,
} from "../metadata/types";
import {
  CHAIN_ID,
  FakeChain,
  FakeSigner,
  installVault,
  signTyped,
  FACTORY,
  felt,
  selector,
  TEST_CONFIG,
  VAULT,
} from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x1111";
const BOB = "0xb0b";
const BOB_KEY = "0x2222";
const CAROL = "0xca201";
const CAROL_KEY = "0x3333";
const NOW = 1_900_000_000;
const INVITE = "f00dfacecafebeef0123456789abcdef";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type ClaimFn = (vault: string, body: ClaimBody) => Promise<{ verified: boolean }>;

function stubMetadata(claim: ClaimFn) {
  return {
    register: async () => {
      throw new Error("not used");
    },
    view: async () => null,
    addInviteCode: async () => {
      throw new Error("not used");
    },
    claim: vi.fn(claim),
  } as unknown as CircleMetadataClient & { claim: ReturnType<typeof vi.fn> };
}

function joinSetup(opts: {
  claim: ClaimFn;
  sleep?: (ms: number) => Promise<void>;
  warn?: (m: string) => void;
  displayNames?: DisplayNameStore;
}) {
  const chain = new FakeChain();
  installVault(chain, { organizer: ORG, roster: [ORG] });
  chain.addAccount(ORG, ORG_KEY);
  const bob = new FakeSigner(BOB, chain, BOB_KEY, () => chain.addAccount(BOB, BOB_KEY));
  const carol = new FakeSigner(CAROL, chain, CAROL_KEY);
  const current: { signer: CircleSigner | null } = { signer: bob };
  const keyring = new MemoryInviteKeyring();
  keyring.set(VAULT, INVITE);
  const metadata = stubMetadata(opts.claim);
  const service = new StarknetCircleService({
    config: TEST_CONFIG,
    rpc: chain,
    getSigner: () => current.signer,
    metadata,
    keyring,
    now: () => NOW,
    sleep: opts.sleep ?? (async () => undefined),
    displayNames: opts.displayNames ?? new MemoryDisplayNameStore(),
    warn: opts.warn ?? (() => undefined),
  });
  return { chain, bob, carol, current, metadata, service };
}

// ------------------------------------------------------------------ XCF-2

describe("XCF-2: circle reads never request a signature", () => {
  async function registeredCircle() {
    const chain = new FakeChain();
    chain.addAccount(ORG, ORG_KEY);
    installVault(chain, { organizer: ORG, roster: [ORG, BOB] });
    const store = new MemoryMetadataStore();
    const metadata = () =>
      new InProcessMetadataClient({ config: TEST_CONFIG, rpc: chain, store, now: () => NOW });
    const fields = {
      name: "Read Circle",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(INVITE),
      organizerName: "Alice",
    };
    const td = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "register",
      vault: VAULT,
      fields,
      issuedAt: NOW - 5,
    });
    await metadata().register({
      vault: VAULT,
      ...fields,
      address: normalizeFelt(ORG),
      issuedAt: NOW - 5,
      signature: signTyped(td, ORG, ORG_KEY),
    });
    return { chain, store, metadata };
  }

  it("repeated reads and a fresh service instance (reload) sign 0 times for a deployed account with an unverified claim", async () => {
    const { chain, store, metadata } = await registeredCircle();
    const bob = new FakeSigner(BOB, chain, BOB_KEY);
    const names = new MemoryDisplayNameStore();
    const makeService = () => {
      const keyring = new MemoryInviteKeyring();
      keyring.set(VAULT, INVITE);
      return new StarknetCircleService({
        config: TEST_CONFIG,
        rpc: chain,
        getSigner: () => bob,
        metadata: metadata(),
        keyring,
        now: () => NOW,
        sleep: async () => undefined,
        displayNames: names,
        warn: () => undefined,
      });
    };
    const first = makeService();
    // Counterfactual claim: stored unverified, name remembered on this device.
    expect(await first.claimName(VAULT, "Bob")).toEqual({ verified: false });
    chain.addAccount(BOB, BOB_KEY); // deployed afterwards
    const sign = vi.spyOn(bob, "signTypedData");

    for (const service of [first, makeService()]) {
      await service.getCircle(VAULT);
      await service.getCircle(VAULT);
      await service.getCircleByInvite(VAULT, INVITE);
      await service.getDefaultCircle();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sign).toHaveBeenCalledTimes(0);
    const claim = (await store.get(VAULT))?.claims[normalizeFelt(BOB)];
    expect(claim).toMatchObject({ displayName: "Bob", verified: false });
  });
});

// ------------------------------------------------------------------ XCF-6

describe("XCF-6: join resolves with the chain result regardless of the name re-claim", () => {
  it("a never-settling re-claim signature does not block the join", async () => {
    const { bob, service, metadata } = joinSetup({ claim: async () => ({ verified: false }) });
    const realSign = bob.signTypedData.bind(bob);
    let signs = 0;
    vi.spyOn(bob, "signTypedData").mockImplementation((td) => {
      signs += 1;
      return signs === 1 ? realSign(td) : new Promise(() => undefined);
    });
    const execute = vi.spyOn(bob, "execute");
    const result = await service.requestJoin(VAULT, { address: BOB, displayName: "Bob" });
    expect(result.circle.vaultAddress).toBe(normalizeFelt(VAULT));
    expect(execute).toHaveBeenCalledTimes(1);
    // Let the detached re-claim reach its hanging prompt; it stays at one extra prompt.
    await vi.waitFor(() => expect(signs).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(signs).toBe(2);
    expect(metadata.claim).toHaveBeenCalledTimes(1);
  });

  it("a rejected sleep does not reject the join", async () => {
    const { bob, service } = joinSetup({
      claim: async () => ({ verified: false }),
      sleep: () => Promise.reject(new Error("timer broke")),
    });
    const execute = vi.spyOn(bob, "execute");
    const result = await service.requestJoin(VAULT, { address: BOB, displayName: "Bob" });
    expect(result.circle.vaultAddress).toBe(normalizeFelt(VAULT));
    expect(execute).toHaveBeenCalledTimes(1);
    await expect(service.pendingNameReclaimForTests()).resolves.toMatchObject({
      status: "failed",
    });
  });

  it("a throwing logger does not reject the join", async () => {
    let calls = 0;
    const { bob, service, metadata } = joinSetup({
      claim: async () => {
        calls += 1;
        if (calls === 1) return { verified: false };
        throw new MetadataError(400, "Bad request");
      },
      warn: () => {
        throw new Error("logger broke");
      },
    });
    const execute = vi.spyOn(bob, "execute");
    const result = await service.requestJoin(VAULT, { address: BOB, displayName: "Bob" });
    expect(result.circle.vaultAddress).toBe(normalizeFelt(VAULT));
    expect(execute).toHaveBeenCalledTimes(1);
    await expect(service.pendingNameReclaimForTests()).resolves.toMatchObject({
      status: "failed",
      reason: "http",
    });
    expect(metadata.claim).toHaveBeenCalledTimes(2);
  });
});

// ------------------------------------------------------------------ XCF-4

describe("XCF-4: the re-claim is bound to the account that started the join", () => {
  it("an account switch during the retry wait gives zero writes and zero signatures for account B", async () => {
    let releaseSleep: () => void = () => undefined;
    const names = new MemoryDisplayNameStore();
    const setSpy = vi.spyOn(names, "set");
    let sleeping = false;
    const { carol, bob, current, service, metadata } = joinSetup({
      claim: async () => ({ verified: false }),
      displayNames: names,
      sleep: () =>
        new Promise<void>((resolve) => {
          sleeping = true;
          releaseSleep = resolve;
        }),
    });
    const carolSign = vi.spyOn(carol, "signTypedData");
    const bobSign = vi.spyOn(bob, "signTypedData");
    await service.requestJoin(VAULT, { address: BOB, displayName: "Bob" });
    await vi.waitFor(() => expect(sleeping).toBe(true));
    // Only the initial claim (account A) so far.
    expect(bobSign).toHaveBeenCalledTimes(1);
    expect(metadata.claim).toHaveBeenCalledTimes(1);

    current.signer = carol; // the user switches to account B while the retry waits
    releaseSleep();
    const outcome = await service.pendingNameReclaimForTests();
    expect(outcome).toMatchObject({ status: "failed", reason: "other" });
    expect(carolSign).not.toHaveBeenCalled();
    expect(bobSign).toHaveBeenCalledTimes(1);
    expect(metadata.claim).toHaveBeenCalledTimes(1);
    expect(setSpy.mock.calls.every(([, account]) => normalizeFelt(account) === normalizeFelt(BOB))).toBe(true);
    expect(names.get(VAULT, CAROL)).toBeNull();
  });

  it("discards the metadata signature if the account changes during the wallet prompt", async () => {
    const { bob, carol, current, service, metadata } = joinSetup({
      claim: async () => ({ verified: true }),
    });
    const sign = bob.signTypedData.bind(bob);
    vi.spyOn(bob, "signTypedData").mockImplementation(async (typedData) => {
      const signature = await sign(typedData);
      current.signer = carol;
      return signature;
    });

    await expect(service.claimName(VAULT, "Bob", BOB)).rejects.toMatchObject({
      key: "WRONG_ACCOUNT",
    });
    expect(metadata.claim).not.toHaveBeenCalled();
  });

  it("a switch after the store write but before signing aborts the signature", async () => {
    const holder: { onSet?: () => void } = {};
    class SwitchingStore extends MemoryDisplayNameStore {
      set(vault: string, account: string, name: string): void {
        super.set(vault, account, name);
        holder.onSet?.();
      }
    }
    const { carol, bob, current, service, metadata } = joinSetup({
      claim: async () => ({ verified: true }),
      displayNames: new SwitchingStore(),
    });
    holder.onSet = () => {
      current.signer = carol;
    };
    const carolSign = vi.spyOn(carol, "signTypedData");
    const bobSign = vi.spyOn(bob, "signTypedData");
    await expect(service.claimName(VAULT, "Bob", BOB)).rejects.toMatchObject({
      key: "WRONG_ACCOUNT",
    });
    expect(carolSign).not.toHaveBeenCalled();
    expect(bobSign).not.toHaveBeenCalled();
    expect(metadata.claim).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------ XCF-5

describe("XCF-5: retry only transport failures, 429 and 500-599", () => {
  it.each([
    [429, true],
    [499, false],
    [500, true],
    [599, true],
    [600, false],
  ])("HTTP %i retryable = %s", (status, expected) => {
    expect(isRetryableClaimError(new MetadataError(status, "x"))).toBe(expected);
  });

  it("a TypeError thrown by the signer is not retried", async () => {
    const { bob, service, metadata } = joinSetup({ claim: async () => ({ verified: true }) });
    const sign = vi.spyOn(bob, "signTypedData").mockRejectedValue(new TypeError("bad felt"));
    const outcome = await service.reclaimVerifiedName(VAULT, "Bob");
    expect(outcome).toEqual({ status: "failed", attempts: 1, reason: "other" });
    expect(sign).toHaveBeenCalledTimes(1);
    expect(metadata.claim).not.toHaveBeenCalled();
    expect(isRetryableClaimError(new TypeError("Failed to fetch"))).toBe(false);
  });

  it("a rejected fetch is tagged at the metadata client boundary and retried", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ verified: true }), { status: 200 })
      );
    vi.stubGlobal("fetch", fetchMock);
    const client = new HttpMetadataClient("https://app.example");
    const body = {} as ClaimBody;
    await expect(client.claim(VAULT, body)).rejects.toBeInstanceOf(MetadataTransportError);
    await expect(client.claim(VAULT, body)).resolves.toEqual({ verified: true });

    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValue(new Response(JSON.stringify({ verified: true }), { status: 200 }))
    );
    const chain = new FakeChain();
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, INVITE);
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => new FakeSigner(BOB, chain, BOB_KEY),
      metadata: new HttpMetadataClient("https://app.example"),
      keyring,
      now: () => NOW,
      sleep: async () => undefined,
      displayNames: new MemoryDisplayNameStore(),
      warn: () => undefined,
    });
    expect(await service.reclaimVerifiedName(VAULT, "Bob")).toEqual({
      status: "verified",
      attempts: 2,
    });
  });
});

// ------------------------------------------------------------------ XR4-2

describe("XR4-2: a repeated continuation token never replays a page", () => {
  const ORGANIZER = "0x0111111111111111111111111111111111111111111111111111111111111111";
  const MEMBER = "0x0333333333333333333333333333333333333333333333333333333333333333";

  function loopingProvider() {
    const requests: Array<{ address: string; continuation_token?: string }> = [];
    const provider = {
      async getEvents(req: { address: string; continuation_token?: string }) {
        requests.push(req);
        const isFactory = BigInt(req.address) === BigInt(FACTORY);
        const events = isFactory
          ? [
              {
                from_address: FACTORY,
                keys: [selector("CircleCreated"), ORGANIZER, VAULT],
                data: [],
                block_number: 10,
              },
            ]
          : [
              {
                from_address: VAULT,
                keys: [selector("Contributed"), felt(1), MEMBER],
                data: ["0x1", "0x0"],
                block_number: 11,
              },
              {
                from_address: VAULT,
                keys: [selector("PayoutReleased"), felt(1)],
                data: [MEMBER, felt(5_000_000), "0x0"],
                block_number: 12,
              },
            ];
        return { events, continuation_token: "same" };
      },
      async getChainId() {
        return "0x534e5f5345504f4c4941";
      },
    };
    return { rpc: createChainRpc(provider as unknown as RpcProvider), requests };
  }

  it("stops after the repeated token with no duplicate events and truncated=true", async () => {
    const { rpc, requests } = loopingProvider();
    const scan = await rpc.getEvents({ address: VAULT, keys: [] });
    expect(requests).toHaveLength(2);
    expect(scan.events).toHaveLength(2);
    expect(scan.truncated).toBe(true);
  });

  it("stats count each event once and flag the scan as partial", async () => {
    const { rpc } = loopingProvider();
    const stats = await computeOnChainStats({
      rpc,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 20, timestamp: 1_900_000_000 }),
    });
    expect(stats.circlesCreated).toBe(1);
    expect(stats.contributionsCount).toBe(1);
    expect(stats.potsPaidOut).toBe(1);
    expect(stats.totalPaidOutBaseUnits).toBe("5000000");
    expect(stats.partial).toBe(true);
  });
});
