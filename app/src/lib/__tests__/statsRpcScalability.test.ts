/**
 * Scalability and RPC efficiency regression tests for /api/stats incremental indexing,
 * bounded positive caches, batched vault pinning, paymaster policy checks, and
 * deployed-account signature verification.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeFelt, type ChainConfig } from "../chain/config";
import type { ChainEvent, ChainRpc, EventScan } from "../chain/rpc";
import {
  MAX_VAULT_CACHE_ENTRIES,
  readVaultContribution,
  readVaultContributionCached,
  readVaultOrganizer,
  readVaultOrganizerCached,
  verifyVaultPin,
  verifyVaultPinCached,
} from "../chain/vaultPin";
import { CONTRACT_EVENTS } from "../contract/names";
import {
  handleClaim,
  handleRegister,
  type MetadataDeps,
} from "../metadata/handlers";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import {
  MAX_DEPLOYED_ACCOUNT_CACHE,
  SignatureCheckUnavailableError,
  verifyAccountSignature,
} from "../metadata/verify";
import { createChainPolicyDeps } from "../paymasterHandler";
import { validatePaymasterRequest } from "../paymasterPolicy";
import { MemoryRateLimiter } from "../rateLimit";
import {
  ALLOWED_STATS_OK_KEYS,
  computeOnChainStats,
  handleStatsGet,
  resetStatsCacheForTests,
  STATS_CACHE_TTL_MS,
} from "../stats";
import { readSessionApprovals } from "../wallets/starkzapWallet";
import {
  CHAIN_ID,
  FACTORY,
  FakeChain,
  felt,
  installVault,
  selector,
  signTyped,
  TEST_CONFIG,
  TOKEN,
  VAULT,
  VAULT_CLASS,
} from "./fakeChain";
import { NETLIFY_ENV, netlifyEdgeHeaders } from "./fixtures/netlify";
import { buildBody } from "./fixtures/snip29";

const ORG_A = "0x0111111111111111111111111111111111111111111111111111111111111111";
const ORG_KEY = "0x5eed";
const MEMBER_1 = "0x0333333333333333333333333333333333333333333333333333333333333333";
const MEMBER_2 = "0x0444444444444444444444444444444444444444444444444444444444444444";
const SAVINGS_FACTORY = "0x5afac7";
const SAVINGS_CLASS = "0x5a51c1a55";
const SAVINGS_VAULT = "0x5a7a017";
const MASK_128 = (BigInt(1) << BigInt(128)) - BigInt(1);

const SEL_CIRCLE_CREATED = selector(CONTRACT_EVENTS.circleCreated);
const SEL_STARTED = selector(CONTRACT_EVENTS.started);
const SEL_COMPLETED = selector(CONTRACT_EVENTS.completed);
const SEL_CONTRIBUTED = selector(CONTRACT_EVENTS.contributed);
const SEL_ARREARS_PAID = selector(CONTRACT_EVENTS.arrearsPaid);
const SEL_PAYOUT_RELEASED = selector(CONTRACT_EVENTS.payoutReleased);

function vaultAddr(i: number): string {
  return normalizeFelt(`0x${(0xaa0000 + i).toString(16)}`);
}

function u256Felts(amount: bigint): [string, string] {
  return [felt(amount & MASK_128), felt(amount >> BigInt(128))];
}

function circleCreatedEvent(vault: string, blockNumber: number): ChainEvent {
  return { fromAddress: FACTORY, keys: [SEL_CIRCLE_CREATED, ORG_A, vault], data: [], blockNumber };
}

function startedEvent(vault: string, blockNumber: number): ChainEvent {
  return { fromAddress: vault, keys: [SEL_STARTED], data: [felt(1_900_000_000)], blockNumber };
}

function completedEvent(vault: string, blockNumber: number): ChainEvent {
  return { fromAddress: vault, keys: [SEL_COMPLETED], data: [], blockNumber };
}

function contributedEvent(vault: string, round: number, blockNumber: number): ChainEvent {
  return {
    fromAddress: vault,
    keys: [SEL_CONTRIBUTED, felt(round), MEMBER_1],
    data: [felt(10_000_000), "0x0"],
    blockNumber,
  };
}

function arrearsPaidEvent(vault: string, round: number, blockNumber: number): ChainEvent {
  return {
    fromAddress: vault,
    keys: [SEL_ARREARS_PAID, felt(round), MEMBER_2],
    data: [MEMBER_1, felt(10_000_000)],
    blockNumber,
  };
}

function payoutReleasedEvent(vault: string, round: number, amount: bigint, blockNumber: number): ChainEvent {
  const [low, high] = u256Felts(amount);
  return {
    fromAddress: vault,
    keys: [SEL_PAYOUT_RELEASED, felt(round)],
    data: [MEMBER_1, low, high],
    blockNumber,
  };
}

function testnetEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    NODE_ENV: "test",
    ...NETLIFY_ENV,
    NEXT_PUBLIC_WALLET_MODE: "starkzap",
    NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
    NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.example.invalid",
    NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: FACTORY,
    NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: "1",
    NEXT_PUBLIC_USDC_TOKEN_ADDRESS: TOKEN,
    NEXT_PUBLIC_VAULT_CLASS_HASH: VAULT_CLASS,
    ...overrides,
  };
}

function makeStatsRequest(ip = "203.0.113.10"): Request {
  return new Request("https://app.example.com/api/stats", {
    method: "GET",
    headers: netlifyEdgeHeaders({ ip }),
  });
}

function makeRangeAwareChain(initialEvents: ChainEvent[] = []) {
  const chain = new FakeChain();
  chain.events = [...initialEvents];
  const eventFilters: Array<{ address: string; fromBlock?: number; toBlock?: number }> = [];
  const getEvents: ChainRpc["getEvents"] = async (filter): Promise<EventScan> => {
    eventFilters.push({
      address: normalizeFelt(filter.address),
      fromBlock: filter.fromBlock,
      toBlock: filter.toBlock,
    });
    const addr = normalizeFelt(filter.address);
    const keySet = new Set(filter.keys[0]?.map(normalizeFelt) ?? []);
    const matched = chain.events.filter((e) => {
      if (normalizeFelt(e.fromAddress) !== addr) return false;
      if (keySet.size > 0 && !keySet.has(normalizeFelt(e.keys[0] ?? "0x0"))) return false;
      if (typeof e.blockNumber === "number") {
        if (filter.fromBlock !== undefined && e.blockNumber < filter.fromBlock) return false;
        if (filter.toBlock !== undefined && e.blockNumber > filter.toBlock) return false;
      }
      return true;
    });
    return { events: matched, truncated: chain.eventsTruncated };
  };
  (chain as unknown as { getEvents: ChainRpc["getEvents"] }).getEvents = getEvents;
  return { chain, eventFilters };
}

function installSavingsVault(chain: FakeChain, vault = SAVINGS_VAULT) {
  chain.classHashes.set(normalizeFelt(vault), SAVINGS_CLASS);
  chain.setView(SAVINGS_FACTORY, "is_circle", (cd) =>
    BigInt(cd[0]) === BigInt(vault) ? ["0x1"] : ["0x0"]
  );
  chain.setView(vault, "factory", [SAVINGS_FACTORY]);
  chain.setView(vault, "token", [TOKEN]);
  chain.setView(vault, "organizer", [ORG_A]);
  chain.setView(vault, "config", [ORG_A, TOKEN, felt(3), felt(10_000_000), "0x0"]);
}

describe("stats incremental checkpointing (A-6)", () => {
  beforeEach(() => {
    resetStatsCacheForTests();
  });

  it("skips all getEvents calls when chain head block is unchanged after TTL expiry", async () => {
    const v1 = vaultAddr(1);
    const v2 = vaultAddr(2);
    const { chain, eventFilters } = makeRangeAwareChain([
      circleCreatedEvent(v1, 10),
      circleCreatedEvent(v2, 12),
      startedEvent(v1, 15),
      contributedEvent(v1, 1, 20),
      payoutReleasedEvent(v1, 1, BigInt(10_000_000), 25),
    ]);
    const env = testnetEnv();
    const limiter = new MemoryRateLimiter();
    const latest = async () => ({ blockNumber: 100, timestamp: 1_900_000_000 });

    const r1 = await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 1_000,
      getLatestBlock: latest,
    });
    expect(r1.status).toBe(200);
    expect(eventFilters).toHaveLength(3); // 1 factory + 2 vaults

    eventFilters.length = 0;
    const r2 = await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 1_000 + STATS_CACHE_TTL_MS,
      getLatestBlock: async () => ({ blockNumber: 100, timestamp: 1_900_000_300 }),
    });
    expect(r2.status).toBe(200);
    expect(eventFilters).toHaveLength(0);
    expect(await r2.json()).toEqual({
      status: "ok",
      network: "sepolia",
      circlesCreated: 2,
      circlesStarted: 1,
      circlesCompleted: 0,
      paymentsMade: 1,
      contributionsCount: 1,
      arrearsPaymentsCount: 0,
      potsPaidOut: 1,
      totalPaidOutBaseUnits: "10000000",
      totalPaidOutUsdc: "10",
      asOfBlock: 100,
      asOfTimestamp: 1_900_000_300,
      partial: false,
      partialCircles: false,
      partialActivity: false,
    });
  });

  it("scans only delta blocks [asOfBlock + 1, toBlock] and preserves XST-1 payout deduplication", async () => {
    const v1 = vaultAddr(1);
    const v2 = vaultAddr(2);
    const v3 = vaultAddr(3);
    const { chain, eventFilters } = makeRangeAwareChain([
      circleCreatedEvent(v1, 10),
      circleCreatedEvent(v2, 12),
      startedEvent(v1, 15),
      contributedEvent(v1, 1, 20),
      payoutReleasedEvent(v1, 1, BigInt(10_000_000), 25),
    ]);
    const env = testnetEnv();
    const limiter = new MemoryRateLimiter();

    const first = await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 1_000,
      getLatestBlock: async () => ({ blockNumber: 100, timestamp: 1_900_000_000 }),
    });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      circlesCreated: 2,
      circlesStarted: 1,
      circlesCompleted: 0,
      paymentsMade: 1,
      contributionsCount: 1,
      arrearsPaymentsCount: 0,
      potsPaidOut: 1,
      totalPaidOutBaseUnits: "10000000",
      asOfBlock: 100,
    });

    // Advance chain: C-01 top-up on v1 round 1, arrears + complete on v1, new vault v3 with events.
    chain.events.push(
      payoutReleasedEvent(v1, 1, BigInt(5_000_000), 105),
      arrearsPaidEvent(v1, 1, 106),
      completedEvent(v1, 107),
      circleCreatedEvent(v3, 110),
      startedEvent(v3, 112),
      contributedEvent(v3, 1, 115),
      payoutReleasedEvent(v3, 1, BigInt(20_000_000), 118)
    );
    eventFilters.length = 0;

    const second = await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 1_000 + STATS_CACHE_TTL_MS,
      getLatestBlock: async () => ({ blockNumber: 120, timestamp: 1_900_000_300 }),
    });
    expect(second.status).toBe(200);

    // Every existing vault + factory must scan starting at 101, new vault v3 at 110, all ending at 120.
    const filterMap = new Map(eventFilters.map((f) => [f.address, [f.fromBlock, f.toBlock]]));
    expect(filterMap.get(normalizeFelt(FACTORY))).toEqual([101, 120]);
    expect(filterMap.get(v1)).toEqual([101, 120]);
    expect(filterMap.get(v2)).toEqual([101, 120]);
    expect(filterMap.get(v3)).toEqual([110, 120]);

    const bodyText = await second.text();
    expect(bodyText).not.toMatch(/0x[0-9a-fA-F]+/);
    const json = JSON.parse(bodyText) as Record<string, unknown>;
    expect(Object.keys(json).sort()).toEqual([...ALLOWED_STATS_OK_KEYS].sort());
    expect(json).toEqual({
      status: "ok",
      network: "sepolia",
      circlesCreated: 3,
      circlesStarted: 2,
      circlesCompleted: 1,
      paymentsMade: 3,
      contributionsCount: 2,
      arrearsPaymentsCount: 1,
      potsPaidOut: 2, // v1 round 1 top-up did NOT increment potsPaidOut
      totalPaidOutBaseUnits: "35000000",
      totalPaidOutUsdc: "35",
      asOfBlock: 120,
      asOfTimestamp: 1_900_000_300,
      partial: false,
      partialCircles: false,
      partialActivity: false,
    });
  });

  it("deduplicates replayed events if an RPC ignores fromBlock during incremental refresh", async () => {
    const v1 = vaultAddr(1);
    const chain = new FakeChain();
    chain.events = [
      circleCreatedEvent(v1, 10),
      startedEvent(v1, 15),
      contributedEvent(v1, 1, 20),
      payoutReleasedEvent(v1, 1, BigInt(10_000_000), 25),
    ];
    // FakeChain.getEvents ignores fromBlock/toBlock and returns ALL events every time!
    const env = testnetEnv();
    const limiter = new MemoryRateLimiter();

    await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 1_000,
      getLatestBlock: async () => ({ blockNumber: 50, timestamp: 1_900_000_000 }),
    });
    chain.events.push(contributedEvent(v1, 2, 55));

    const res = await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 1_000 + STATS_CACHE_TTL_MS,
      getLatestBlock: async () => ({ blockNumber: 60, timestamp: 1_900_000_300 }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      circlesCreated: 1,
      circlesStarted: 1,
      paymentsMade: 2,
      contributionsCount: 2,
      potsPaidOut: 1,
      totalPaidOutBaseUnits: "10000000",
      asOfBlock: 60,
      partial: false,
    });
  });

  it("never counts an event twice when the full scan's RPC returns events past its reported head", async () => {
    const v1 = vaultAddr(1);
    const chain = new FakeChain();
    // The head the server reports is block 50, but the RPC (e.g. a load-balanced pool whose
    // nodes are at different heights) ignores toBlock and already returns an event at block 55.
    chain.events = [
      circleCreatedEvent(v1, 10),
      startedEvent(v1, 15),
      contributedEvent(v1, 1, 20),
      contributedEvent(v1, 2, 55),
      circleCreatedEvent(vaultAddr(2), 56),
    ];
    const env = testnetEnv();
    const limiter = new MemoryRateLimiter();

    const first = await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 1_000,
      getLatestBlock: async () => ({ blockNumber: 50, timestamp: 1_900_000_000 }),
    });
    expect(await first.json()).toMatchObject({
      circlesCreated: 1,
      contributionsCount: 1,
      asOfBlock: 50,
      partial: false,
    });

    const second = await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 1_000 + STATS_CACHE_TTL_MS,
      getLatestBlock: async () => ({ blockNumber: 60, timestamp: 1_900_000_300 }),
    });
    expect(await second.json()).toMatchObject({
      circlesCreated: 2,
      circlesStarted: 1,
      contributionsCount: 2,
      paymentsMade: 2,
      asOfBlock: 60,
      partial: false,
    });
  });

  it("keeps checkpoint intact on delta failure, lagging RPC, and partial/truncated delta scans", async () => {
    const v1 = vaultAddr(1);
    const v2 = vaultAddr(2);
    const { chain, eventFilters } = makeRangeAwareChain([
      circleCreatedEvent(v1, 10),
      contributedEvent(v1, 1, 20),
    ]);
    const env = testnetEnv();
    const limiter = new MemoryRateLimiter();

    // Baseline complete checkpoint at block 50.
    expect(
      (
        await handleStatsGet(makeStatsRequest(), {
          env,
          limiter,
          rpc: chain,
          nowMs: 1_000,
          getLatestBlock: async () => ({ blockNumber: 50, timestamp: 1_900_000_000 }),
        })
      ).status
    ).toBe(200);

    // 1. Failing delta scan returns 503 and does not corrupt checkpoint at block 50.
    const chainAsRpc = chain as unknown as { getEvents: ChainRpc["getEvents"] };
    const origGetEvents = chainAsRpc.getEvents.bind(chain);
    chainAsRpc.getEvents = async (filter) => {
      if (normalizeFelt(filter.address) === v1) throw new Error("RPC boom");
      return origGetEvents(filter);
    };
    expect(
      (
        await handleStatsGet(makeStatsRequest(), {
          env,
          limiter,
          rpc: chain,
          nowMs: 1_000 + STATS_CACHE_TTL_MS,
          getLatestBlock: async () => ({ blockNumber: 60, timestamp: 1_900_000_300 }),
        })
      ).status
    ).toBe(503);

    // 2. Recovery after failure still scans from block 51 (checkpoint preserved).
    chainAsRpc.getEvents = origGetEvents;
    chain.events.push(circleCreatedEvent(v2, 55), contributedEvent(v2, 1, 56));
    chain.eventsTruncated = true;
    eventFilters.length = 0;
    const partialRes = await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 2_000 + STATS_CACHE_TTL_MS,
      getLatestBlock: async () => ({ blockNumber: 60, timestamp: 1_900_000_300 }),
    });
    expect(partialRes.status).toBe(200);
    expect(await partialRes.json()).toMatchObject({ partial: true, circlesCreated: 2, paymentsMade: 2 });
    expect(eventFilters.find((f) => f.address === normalizeFelt(FACTORY))?.fromBlock).toBe(51);

    // 3. Because delta was partial/truncated, checkpoint did NOT advance past 50.
    chain.eventsTruncated = false;
    eventFilters.length = 0;
    const fullAfterPartial = await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 2_000 + STATS_CACHE_TTL_MS * 2,
      getLatestBlock: async () => ({ blockNumber: 60, timestamp: 1_900_000_600 }),
    });
    expect(fullAfterPartial.status).toBe(200);
    expect(await fullAfterPartial.json()).toMatchObject({ partial: false, circlesCreated: 2, paymentsMade: 2 });
    expect(eventFilters.find((f) => f.address === normalizeFelt(FACTORY))?.fromBlock).toBe(51);

    // 4. Lagging RPC (toBlock < checkpoint.asOfBlock) triggers a clean full rescan from deployBlock.
    eventFilters.length = 0;
    const lagged = await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 2_000 + STATS_CACHE_TTL_MS * 3,
      getLatestBlock: async () => ({ blockNumber: 40, timestamp: 1_900_000_900 }),
    });
    expect(lagged.status).toBe(200);
    expect(eventFilters.find((f) => f.address === normalizeFelt(FACTORY))?.fromBlock).toBe(1);
    expect(await lagged.json()).toMatchObject({ circlesCreated: 1, paymentsMade: 1, asOfBlock: 40 });
  });

  it("falls back cleanly to a full scan when a delta event omits blockNumber", async () => {
    const v1 = vaultAddr(1);
    const { chain, eventFilters } = makeRangeAwareChain([
      circleCreatedEvent(v1, 10),
      contributedEvent(v1, 1, 20),
    ]);
    const env = testnetEnv();
    const limiter = new MemoryRateLimiter();

    await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 1_000,
      getLatestBlock: async () => ({ blockNumber: 50, timestamp: 1_900_000_000 }),
    });

    chain.events.push({
      fromAddress: v1,
      keys: [SEL_CONTRIBUTED, felt(2), MEMBER_1],
      data: [felt(10_000_000), "0x0"],
      // No blockNumber
    });
    eventFilters.length = 0;

    const res = await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 1_000 + STATS_CACHE_TTL_MS,
      getLatestBlock: async () => ({ blockNumber: 60, timestamp: 1_900_000_300 }),
    });
    expect(res.status).toBe(200);
    expect(eventFilters.some((f) => f.address === normalizeFelt(FACTORY) && f.fromBlock === 1)).toBe(true);
    expect(await res.json()).toMatchObject({ circlesCreated: 1, paymentsMade: 2, asOfBlock: 60 });
  });

  it("never stores checkpoint addresses in Redis (Red Line 4)", async () => {
    const v1 = vaultAddr(1);
    const { chain } = makeRangeAwareChain([
      circleCreatedEvent(v1, 10),
      startedEvent(v1, 12),
      contributedEvent(v1, 1, 15),
    ]);
    const stored: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const [cmd, , value] = JSON.parse(String(init?.body)) as [string, string, string?];
      if (cmd === "SET" && value) stored.push(value);
      return Response.json({ result: cmd === "GET" ? null : "OK" });
    });
    try {
      const res = await handleStatsGet(makeStatsRequest(), {
        env: testnetEnv({
          UPSTASH_REDIS_REST_URL: "https://cache.example.invalid",
          UPSTASH_REDIS_REST_TOKEN: "test-token",
        }),
        limiter: new MemoryRateLimiter(),
        rpc: chain,
        nowMs: 1_000,
        getLatestBlock: async () => ({ blockNumber: 20, timestamp: 1_900_000_000 }),
      });
      expect(res.status).toBe(200);
      expect(stored).toHaveLength(1);
      expect(stored[0]).not.toMatch(/0x[0-9a-fA-F]+/);
      const parsed = JSON.parse(stored[0]) as { expiresAt: number; value: Record<string, unknown> };
      expect(Object.keys(parsed.value).sort()).toEqual([...ALLOWED_STATS_OK_KEYS].sort());
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("keeps computeOnChainStats pure and accurate without mutating shared state", async () => {
    const v1 = vaultAddr(1);
    const { chain } = makeRangeAwareChain([
      circleCreatedEvent(v1, 10),
      contributedEvent(v1, 1, 20),
    ]);
    const stats = await computeOnChainStats({
      rpc: chain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 30, timestamp: 1_900_000_000 }),
    });
    expect(stats.circlesCreated).toBe(1);
    expect(stats.paymentsMade).toBe(1);
  });
});

describe("vault pin batching, coalescing, and immutable view caches", () => {
  it("verifyVaultPin batches is_circle/factory/token concurrently and preserves NOT_REGISTERED precedence", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG_A });
    const inFlight: string[] = [];
    let maxParallel = 0;
    const origCall = chain.callContract.bind(chain);
    chain.callContract = async (call) => {
      inFlight.push(call.entrypoint);
      if (inFlight.length > maxParallel) maxParallel = inFlight.length;
      await Promise.resolve();
      const res = await origCall(call);
      inFlight.splice(inFlight.indexOf(call.entrypoint), 1);
      return res;
    };

    const result = await verifyVaultPin(chain, TEST_CONFIG, VAULT);
    expect(result).toEqual({ ok: true, mode: "rotating" });
    expect(maxParallel).toBe(3);

    // Even if factory() and token() fail, NOT_REGISTERED wins when is_circle is false.
    const chain2 = new FakeChain();
    installVault(chain2, { organizer: ORG_A });
    chain2.setView(FACTORY, "is_circle", ["0x0"]);
    chain2.setView(VAULT, "factory", () => {
      throw new Error("factory read failed");
    });
    chain2.setView(VAULT, "token", () => {
      throw new Error("token read failed");
    });
    expect(await verifyVaultPin(chain2, TEST_CONFIG, VAULT)).toEqual({
      ok: false,
      reason: "NOT_REGISTERED",
    });
  });

  it("verifyVaultPin coalesces concurrent cold checks for the same vault", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG_A });
    const getClassSpy = vi.spyOn(chain, "getClassHashAt");

    const [a, b, c] = await Promise.all([
      verifyVaultPin(chain, TEST_CONFIG, VAULT),
      verifyVaultPin(chain, TEST_CONFIG, VAULT),
      verifyVaultPin(chain, TEST_CONFIG, VAULT),
    ]);
    expect([a, b, c]).toEqual([
      { ok: true, mode: "rotating" },
      { ok: true, mode: "rotating" },
      { ok: true, mode: "rotating" },
    ]);
    expect(getClassSpy).toHaveBeenCalledTimes(1);
    expect(chain.reads).toHaveLength(3); // is_circle + factory + token once
  });

  it("keeps readVaultOrganizer live while readVaultOrganizerCached caches hits, coalesces, and never caches errors", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG_A, contribution: BigInt(25_000_000) });
    const normalizedOrg = normalizeFelt(ORG_A);

    // Default readVaultOrganizer coalesces concurrent reads, then reads live on subsequent calls.
    const [o1, o2] = await Promise.all([
      readVaultOrganizer(chain, VAULT),
      readVaultOrganizer(chain, VAULT),
    ]);
    const o3 = await readVaultOrganizer(chain, VAULT);
    expect([o1, o2, o3]).toEqual([normalizedOrg, normalizedOrg, normalizedOrg]);
    expect(chain.reads.filter((r) => r.entrypoint === "organizer")).toHaveLength(2);

    // Opt-in readVaultOrganizerCached serves warm hits with 0 RPC calls.
    const [oc1, oc2] = await Promise.all([
      readVaultOrganizerCached(chain, VAULT),
      readVaultOrganizerCached(chain, VAULT),
    ]);
    const oc3 = await readVaultOrganizerCached(chain, VAULT);
    expect([oc1, oc2, oc3]).toEqual([normalizedOrg, normalizedOrg, normalizedOrg]);
    expect(chain.reads.filter((r) => r.entrypoint === "organizer")).toHaveLength(3);

    // Default readVaultContribution coalesces concurrent reads, then reads live again, so a
    // caller that must fail closed on an unreadable vault never gets a cached answer.
    const [c1, c2] = await Promise.all([
      readVaultContribution(chain, VAULT),
      readVaultContribution(chain, VAULT),
    ]);
    const c3 = await readVaultContribution(chain, VAULT);
    expect([c1, c2, c3]).toEqual([BigInt(25_000_000), BigInt(25_000_000), BigInt(25_000_000)]);
    expect(chain.reads.filter((r) => r.entrypoint === "config")).toHaveLength(2);

    // Opt-in readVaultContributionCached serves warm hits with 0 RPC calls.
    const [cc1, cc2] = await Promise.all([
      readVaultContributionCached(chain, VAULT),
      readVaultContributionCached(chain, VAULT),
    ]);
    const cc3 = await readVaultContributionCached(chain, VAULT);
    expect([cc1, cc2, cc3]).toEqual([BigInt(25_000_000), BigInt(25_000_000), BigInt(25_000_000)]);
    expect(chain.reads.filter((r) => r.entrypoint === "config")).toHaveLength(3);

    // Failures are never cached.
    const failing = new FakeChain();
    let shouldFail = true;
    installVault(failing, { organizer: ORG_A, contribution: BigInt(5_000_000) });
    const origCall = failing.callContract.bind(failing);
    failing.callContract = async (call) => {
      if (shouldFail) throw new Error("transient RPC failure");
      return origCall(call);
    };
    await expect(readVaultOrganizerCached(failing, VAULT)).rejects.toThrow("transient RPC failure");
    await expect(readVaultContributionCached(failing, VAULT)).rejects.toThrow("transient RPC failure");
    shouldFail = false;
    expect(await readVaultOrganizerCached(failing, VAULT)).toBe(normalizedOrg);
    expect(await readVaultContributionCached(failing, VAULT)).toBe(BigInt(5_000_000));
    // A warm cached contribution never masks a later failure of the live read.
    shouldFail = true;
    await expect(readVaultContribution(failing, VAULT)).rejects.toThrow("transient RPC failure");
  });

  it("verifyVaultPinCached serves warm verified vaults with 0 RPCs, isolates configs, never caches failures, and bounds LRU size", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG_A, vault: VAULT });
    const getClassSpy = vi.spyOn(chain, "getClassHashAt");

    expect(await verifyVaultPinCached(chain, TEST_CONFIG, VAULT)).toEqual({ ok: true, mode: "rotating" });
    expect(await verifyVaultPinCached(chain, TEST_CONFIG, VAULT)).toEqual({ ok: true, mode: "rotating" });
    expect(getClassSpy).toHaveBeenCalledTimes(1);
    expect(chain.reads).toHaveLength(3);

    // Different config tuple must NOT reuse a cached verification from another config.
    const altConfig: ChainConfig = { ...TEST_CONFIG, tokenAddress: "0xdead" };
    expect(await verifyVaultPinCached(chain, altConfig, VAULT)).toEqual({
      ok: false,
      reason: "TOKEN_MISMATCH",
    });
    // Failures are never cached.
    expect(await verifyVaultPinCached(chain, altConfig, VAULT)).toEqual({
      ok: false,
      reason: "TOKEN_MISMATCH",
    });
    expect(getClassSpy).toHaveBeenCalledTimes(3);

    // LRU eviction past MAX_VAULT_CACHE_ENTRIES evicts the oldest vault.
    const lruChain = new FakeChain();
    const total = MAX_VAULT_CACHE_ENTRIES + 2;
    const allVaults = Array.from({ length: total }, (_, i) => vaultAddr(i + 1));
    for (const v of allVaults) {
      installVault(lruChain, { organizer: ORG_A, vault: v });
    }
    lruChain.setView(FACTORY, "is_circle", ["0x1"]);
    const lruClassSpy = vi.spyOn(lruChain, "getClassHashAt");
    for (const v of allVaults) {
      expect(await verifyVaultPinCached(lruChain, TEST_CONFIG, v)).toEqual({ ok: true, mode: "rotating" });
    }
    expect(lruClassSpy).toHaveBeenCalledTimes(total);

    // Newest vault stays cached (0 new RPCs); oldest vault was evicted (1 new RPC).
    expect(await verifyVaultPinCached(lruChain, TEST_CONFIG, allVaults[total - 1])).toEqual({ ok: true, mode: "rotating" });
    expect(lruClassSpy).toHaveBeenCalledTimes(total);
    expect(await verifyVaultPinCached(lruChain, TEST_CONFIG, allVaults[0])).toEqual({ ok: true, mode: "rotating" });
    expect(lruClassSpy).toHaveBeenCalledTimes(total + 1);
  });

  it("verifyAccountSignature skips getClassHashAt only when cacheDeployedAccounts is enabled and keeps is_valid_signature live", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG_A });
    chain.addAccount(ORG_A, ORG_KEY);
    const getClassSpy = vi.spyOn(chain, "getClassHashAt");

    const makeTd = async (issuedAt: number) =>
      buildCircleActionTypedData({
        chainId: CHAIN_ID,
        action: "claim",
        vault: normalizeFelt(VAULT),
        fields: { displayName: "Ada", inviteCodeHash: await sha256Hex("0".repeat(32)) },
        issuedAt,
      });

    const td1 = await makeTd(1_900_000_000);
    const td2 = await makeTd(1_900_000_001);

    // Default (uncached): calls getClassHashAt every time so tests mutating classHashes stay live.
    expect(await verifyAccountSignature(chain, ORG_A, td1, signTyped(td1, ORG_A, ORG_KEY))).toBe("valid");
    expect(await verifyAccountSignature(chain, ORG_A, td2, signTyped(td2, ORG_A, ORG_KEY))).toBe("valid");
    expect(getClassSpy).toHaveBeenCalledTimes(2);

    // Opt-in cacheDeployedAccounts: warms on first call, skips getClassHashAt afterwards, still calls is_valid_signature.
    getClassSpy.mockClear();
    chain.reads.length = 0;
    const opts = { cacheDeployedAccounts: true };
    expect(await verifyAccountSignature(chain, ORG_A, td1, signTyped(td1, ORG_A, ORG_KEY), opts)).toBe("valid");
    expect(await verifyAccountSignature(chain, ORG_A, td2, signTyped(td2, ORG_A, ORG_KEY), opts)).toBe("valid");
    expect(await verifyAccountSignature(chain, ORG_A, td2, signTyped(td2, ORG_A, "0x1"), opts)).toBe("invalid");

    expect(getClassSpy).toHaveBeenCalledTimes(1);
    expect(chain.reads.filter((r) => r.entrypoint === "is_valid_signature")).toHaveLength(3);

    // Undeployed accounts and RPC errors are never cached.
    const ghost = "0x6057";
    expect(await verifyAccountSignature(chain, ghost, td1, ["0x1", "0x2"], opts)).toBe("unverifiable");
    chain.addAccount(ghost, ORG_KEY);
    expect(await verifyAccountSignature(chain, ghost, td1, signTyped(td1, ghost, ORG_KEY), opts)).toBe("valid");

    const broken = new FakeChain();
    broken.getClassHashAt = async () => {
      throw new Error("RPC down");
    };
    await expect(verifyAccountSignature(broken, ORG_A, td1, ["0x1", "0x2"], opts)).rejects.toBeInstanceOf(
      SignatureCheckUnavailableError
    );
    expect(MAX_DEPLOYED_ACCOUNT_CACHE).toBe(4_096);
  });

  it("paymaster cached policy deps cut 10x10 payment RPCs by >90% and preserve SavingsVault/amount checks", async () => {
    const chain = new FakeChain();
    const config: ChainConfig = {
      ...TEST_CONFIG,
      savingsFactoryAddress: SAVINGS_FACTORY,
      savingsVaultClassHash: SAVINGS_CLASS,
    };
    installSavingsVault(chain);
    const vaults = Array.from({ length: 10 }, (_, i) => vaultAddr(i + 1));
    for (const v of vaults) {
      installVault(chain, { vault: v, organizer: ORG_A, contribution: BigInt(5_000_000) });
    }
    chain.setView(FACTORY, "is_circle", (cd) =>
      vaults.some((v) => BigInt(v) === BigInt(cd[0])) ? ["0x1"] : ["0x0"]
    );
    const getClassSpy = vi.spyOn(chain, "getClassHashAt");

    const deps = createChainPolicyDeps(config, chain, { cacheVerifiedVaults: true });
    expect(await deps.isCircle(SAVINGS_VAULT)).toBe(false);

    // 10 vaults × 10 payments = 100 validations.
    // Uncached baseline: 100 × 5 = 500 RPC calls (getClassHashAt + is_circle + factory + token + config).
    // Cached: 10 × 5 = 50 RPC calls (90% reduction on 10x10, excluding the 1 savings rejection).
    getClassSpy.mockClear();
    chain.reads.length = 0;
    for (let round = 0; round < 10; round += 1) {
      for (const v of vaults) {
        const req = buildBody([
          { contractAddress: TOKEN, entrypoint: "approve", calldata: [v, "5000000", "0"] },
          { contractAddress: v, entrypoint: "contribute", calldata: ["1"] },
        ]);
        expect((await validatePaymasterRequest(req, deps)).allowed).toBe(true);
      }
    }
    const totalRpcs = getClassSpy.mock.calls.length + chain.reads.length;
    expect(getClassSpy).toHaveBeenCalledTimes(10);
    expect(chain.reads).toHaveLength(40);
    expect(totalRpcs).toBe(50);

    // Wrong approve amount is still rejected with 0 extra RPC calls.
    const badAmountReq = buildBody([
      { contractAddress: TOKEN, entrypoint: "approve", calldata: [vaults[0], "5000001", "0"] },
      { contractAddress: vaults[0], entrypoint: "contribute", calldata: ["1"] },
    ]);
    expect((await validatePaymasterRequest(badAmountReq, deps)).allowed).toBe(false);
    expect(getClassSpy.mock.calls.length + chain.reads.length).toBe(50);

    // Repeated session approval checks reuse the warm vault pin + contribution caches (0 extra RPCs).
    const firstApprovals = await readSessionApprovals(config, vaults.slice(0, 4), chain);
    const secondApprovals = await readSessionApprovals(config, vaults.slice(0, 4), chain);
    expect(firstApprovals).toHaveLength(4);
    expect(secondApprovals).toEqual(firstApprovals);
    expect(getClassSpy.mock.calls.length + chain.reads.length).toBe(50);
  });

  it("caps newly discovered vaults during incremental delta scan and marks partial without advancing checkpoint", async () => {
    const v1 = vaultAddr(1);
    const v2 = vaultAddr(2);
    const v3 = vaultAddr(3);
    const { chain, eventFilters } = makeRangeAwareChain([
      circleCreatedEvent(v1, 10),
      contributedEvent(v1, 1, 15),
    ]);
    const env = testnetEnv();
    const limiter = new MemoryRateLimiter();

    const r1 = await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 1_000,
      maxVaults: 2,
      getLatestBlock: async () => ({ blockNumber: 50, timestamp: 1_900_000_000 }),
    });
    expect(r1.status).toBe(200);
    expect(await r1.json()).toMatchObject({ circlesCreated: 1, paymentsMade: 1, partial: false });

    // Add 2 new vaults (total 3 > maxVaults 2).
    chain.events.push(
      circleCreatedEvent(v2, 55),
      contributedEvent(v2, 1, 56),
      circleCreatedEvent(v3, 57),
      contributedEvent(v3, 1, 58)
    );
    eventFilters.length = 0;

    const r2 = await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 1_000 + STATS_CACHE_TTL_MS,
      maxVaults: 2,
      getLatestBlock: async () => ({ blockNumber: 60, timestamp: 1_900_000_300 }),
    });
    expect(r2.status).toBe(200);
    expect(await r2.json()).toMatchObject({
      circlesCreated: 3,
      paymentsMade: 2, // v1 + v2 only
      partial: true,
    });

    // Checkpoint did NOT advance past 50 because r2 was partial.
    eventFilters.length = 0;
    await handleStatsGet(makeStatsRequest(), {
      env,
      limiter,
      rpc: chain,
      nowMs: 1_000 + STATS_CACHE_TTL_MS * 2,
      maxVaults: 2,
      getLatestBlock: async () => ({ blockNumber: 60, timestamp: 1_900_000_600 }),
    });
    expect(eventFilters.find((f) => f.address === normalizeFelt(FACTORY))?.fromBlock).toBe(51);
  });

  it("MetadataDeps cacheImmutableChainReads reuses organizer and deployed-account caches across handleRegister and handleClaim", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG_A, vault: VAULT });
    chain.addAccount(ORG_A, ORG_KEY);
    chain.setView(VAULT, "is_member", ["0x0"]);
    chain.setView(VAULT, "is_pending", ["0x1"]);
    const getClassSpy = vi.spyOn(chain, "getClassHashAt");
    const store = new MemoryMetadataStore();
    const inviteCode = "0123456789abcdef0123456789abcdef";
    const inviteCodeHash = await sha256Hex(inviteCode);
    const now = 1_900_000_000;
    const deps: MetadataDeps = {
      config: TEST_CONFIG,
      rpc: chain,
      store,
      now: () => now,
      cacheImmutableChainReads: true,
    };

    const regFields = {
      name: "Cached Circle",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash,
      organizerName: "Ada",
    };
    const regTd = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "register",
      vault: normalizeFelt(VAULT),
      fields: regFields,
      issuedAt: now,
    });
    expect(
      (
        await handleRegister(
          { vault: VAULT, ...regFields, address: ORG_A, issuedAt: now, signature: signTyped(regTd, ORG_A, ORG_KEY) },
          deps
        )
      ).status
    ).toBe(200);

    const claimAt = async (issuedAt: number) => {
      const td = buildCircleActionTypedData({
        chainId: CHAIN_ID,
        action: "claim",
        vault: normalizeFelt(VAULT),
        fields: { displayName: "Ada", inviteCodeHash },
        issuedAt,
      });
      return handleClaim(
        VAULT,
        { inviteCode, address: ORG_A, displayName: "Ada", issuedAt, signature: signTyped(td, ORG_A, ORG_KEY) },
        deps
      );
    };

    const readsBeforeClaims = chain.reads.filter((r) => r.entrypoint === "organizer").length;
    const classBeforeClaims = getClassSpy.mock.calls.length;

    expect(await claimAt(now + 1)).toEqual({ status: 200, body: { verified: true } });
    expect(await claimAt(now + 2)).toEqual({ status: 200, body: { verified: true } });

    // Both organizer() and getClassHashAt(ORG_A) were warmed by handleRegister -> 0 new calls.
    expect(chain.reads.filter((r) => r.entrypoint === "organizer")).toHaveLength(readsBeforeClaims);
    expect(getClassSpy).toHaveBeenCalledTimes(classBeforeClaims);
    // is_valid_signature still ran live for both claims.
    expect(chain.reads.filter((r) => r.entrypoint === "is_valid_signature")).toHaveLength(3);
  });
});
