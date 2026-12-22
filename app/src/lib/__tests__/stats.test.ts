import { beforeEach, describe, expect, it, vi } from "vitest";
import { isExemptFromCountryBlock } from "../countryBlock";
import { CONTRACT_EVENTS } from "../contract/names";
import { SN_MAIN_CHAIN_ID } from "../contract/network";
import { MemoryRateLimiter } from "../rateLimit";
import {
  ALLOWED_STATS_OK_KEYS,
  ALLOWED_STATS_UNAVAILABLE_KEYS,
  computeOnChainStats,
  handleStatsGet,
  resetStatsCacheForTests,
  STATS_CACHE_TTL_MS,
  STATS_PER_IP,
} from "../stats";
import {
  FACTORY,
  FakeChain,
  felt,
  selector,
  TEST_CONFIG,
  TOKEN,
  VAULT_CLASS,
} from "./fakeChain";
import type { ChainEvent, ChainRpc, EventScan } from "../chain/rpc";
import { NETLIFY_ENV, netlifyEdgeHeaders } from "./fixtures/netlify";

const ORG_A = "0x0111111111111111111111111111111111111111111111111111111111111111";
const ORG_B = "0x0222222222222222222222222222222222222222222222222222222222222222";
const VAULT_1 = "0x0aaaa11111111111111111111111111111111111111111111111111111111111";
const VAULT_2 = "0x0bbbb22222222222222222222222222222222222222222222222222222222222";
const FOREIGN_FACTORY = "0x0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f";
const FOREIGN_VAULT = "0x0deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";
const MEMBER_1 = "0x0333333333333333333333333333333333333333333333333333333333333333";
const MEMBER_2 = "0x0444444444444444444444444444444444444444444444444444444444444444";

const SEL_CIRCLE_CREATED = selector(CONTRACT_EVENTS.circleCreated);
const SEL_STARTED = selector(CONTRACT_EVENTS.started);
const SEL_COMPLETED = selector(CONTRACT_EVENTS.completed);
const SEL_CONTRIBUTED = selector(CONTRACT_EVENTS.contributed);
const SEL_ARREARS_PAID = selector(CONTRACT_EVENTS.arrearsPaid);
const SEL_PAYOUT_RELEASED = selector(CONTRACT_EVENTS.payoutReleased);

const MASK_128 = (BigInt(1) << BigInt(128)) - BigInt(1);

function u256Felts(amount: bigint): [string, string] {
  const low = amount & MASK_128;
  const high = amount >> BigInt(128);
  return [felt(low), felt(high)];
}

function circleCreatedEvent(
  factory: string,
  organizer: string,
  vault: string,
  blockNumber = 100
): ChainEvent {
  return {
    fromAddress: factory,
    keys: [SEL_CIRCLE_CREATED, organizer, vault],
    data: [],
    blockNumber,
  };
}

function startedEvent(vault: string, startedAt = 1_900_000_000, blockNumber = 110): ChainEvent {
  return {
    fromAddress: vault,
    keys: [SEL_STARTED],
    data: [felt(startedAt)],
    blockNumber,
  };
}

function completedEvent(vault: string, blockNumber = 150): ChainEvent {
  return {
    fromAddress: vault,
    keys: [SEL_COMPLETED],
    data: [],
    blockNumber,
  };
}

function contributedEvent(
  vault: string,
  round: number,
  member: string,
  amount: bigint,
  late = false,
  blockNumber = 120
): ChainEvent {
  return {
    fromAddress: vault,
    keys: [SEL_CONTRIBUTED, felt(round), member],
    data: [felt(amount), late ? "0x1" : "0x0"],
    blockNumber,
  };
}

function arrearsPaidEvent(
  vault: string,
  round: number,
  member: string,
  recipient: string,
  amount: bigint,
  blockNumber = 130
): ChainEvent {
  return {
    fromAddress: vault,
    keys: [SEL_ARREARS_PAID, felt(round), member],
    data: [recipient, felt(amount)],
    blockNumber,
  };
}

function payoutReleasedEvent(
  vault: string,
  round: number,
  recipient: string,
  amount: bigint,
  blockNumber = 140
): ChainEvent {
  const [low, high] = u256Felts(amount);
  return {
    fromAddress: vault,
    keys: [SEL_PAYOUT_RELEASED, felt(round)],
    data: [recipient, low, high],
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

function makeRequest(ip = "203.0.113.10"): Request {
  return new Request("https://app.example.com/api/stats", {
    method: "GET",
    headers: netlifyEdgeHeaders({ ip }),
  });
}

describe("on-chain aggregate stats (R7 8c)", () => {
  beforeEach(() => {
    resetStatsCacheForTests();
  });

  it("counts circles, payments (Contributed + ArrearsPaid), pots and exact USDC totals from FakeChain", async () => {
    const chain = new FakeChain();
    chain.events = [
      circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 100),
      // Duplicate CircleCreated for VAULT_1 must not double-count
      circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 100),
      circleCreatedEvent(FACTORY, ORG_B, VAULT_2, 105),
      startedEvent(VAULT_1, 1_900_000_000, 110),
      contributedEvent(VAULT_1, 1, MEMBER_1, BigInt(100_000_000), false, 120),
      contributedEvent(VAULT_1, 1, MEMBER_2, BigInt(100_000_000), true, 121),
      arrearsPaidEvent(VAULT_1, 1, ORG_A, MEMBER_1, BigInt(100_000_000), 130),
      payoutReleasedEvent(VAULT_1, 1, MEMBER_1, BigInt(200_000_000), 140),
      completedEvent(VAULT_1, 150),
      startedEvent(VAULT_2, 1_900_001_000, 155),
      contributedEvent(VAULT_2, 1, MEMBER_2, BigInt(50_500_000), false, 160),
      payoutReleasedEvent(VAULT_2, 1, ORG_B, BigInt(50_500_000), 165),
    ];

    const stats = await computeOnChainStats({
      rpc: chain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 200, timestamp: 1_900_002_000 }),
    });

    expect(stats).toEqual({
      status: "ok",
      network: "devnet",
      circlesCreated: 2,
      circlesStarted: 2,
      circlesCompleted: 1,
      paymentsMade: 4,
      contributionsCount: 3,
      arrearsPaymentsCount: 1,
      potsPaidOut: 2,
      totalPaidOutBaseUnits: "250500000",
      totalPaidOutUsdc: "250.5",
      asOfBlock: 200,
      asOfTimestamp: 1_900_002_000,
      partial: false,
      partialCircles: false,
      partialActivity: false,
    });
  });

  it("ignores events from lookalike factories and foreign vaults emitting the same selectors", async () => {
    const chain = new FakeChain();
    chain.events = [
      circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 100),
      // Lookalike factory registering a foreign vault
      circleCreatedEvent(FOREIGN_FACTORY, ORG_B, FOREIGN_VAULT, 101),
      // Real vault events
      startedEvent(VAULT_1, 1_900_000_000, 110),
      contributedEvent(VAULT_1, 1, MEMBER_1, BigInt(10_000_000), false, 115),
      payoutReleasedEvent(VAULT_1, 1, MEMBER_1, BigInt(10_000_000), 120),
      // Foreign contract emitting every single vault selector
      startedEvent(FOREIGN_VAULT, 1_900_000_000, 111),
      completedEvent(FOREIGN_VAULT, 112),
      contributedEvent(FOREIGN_VAULT, 1, MEMBER_2, BigInt(999_000_000), false, 116),
      arrearsPaidEvent(FOREIGN_VAULT, 1, MEMBER_2, ORG_B, BigInt(999_000_000), 117),
      payoutReleasedEvent(FOREIGN_VAULT, 1, ORG_B, BigInt(999_000_000), 121),
    ];

    const stats = await computeOnChainStats({
      rpc: chain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 150, timestamp: 1_900_005_000 }),
    });

    expect(stats.circlesCreated).toBe(1);
    expect(stats.circlesStarted).toBe(1);
    expect(stats.circlesCompleted).toBe(0);
    expect(stats.paymentsMade).toBe(1);
    expect(stats.contributionsCount).toBe(1);
    expect(stats.arrearsPaymentsCount).toBe(0);
    expect(stats.potsPaidOut).toBe(1);
    expect(stats.totalPaidOutBaseUnits).toBe("10000000");
    expect(stats.totalPaidOutUsdc).toBe("10");
  });

  it("sums u256 PayoutReleased amounts with exact bigint math, including values above 2^128", async () => {
    const chain = new FakeChain();
    // (3 * 2^128) + 750_000 — strictly above 2^128
    const huge = (BigInt(3) << BigInt(128)) + BigInt(750_000);
    const second = BigInt(500_000);
    const expectedSum = huge + second;

    chain.events = [
      circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 100),
      payoutReleasedEvent(VAULT_1, 1, MEMBER_1, huge, 120),
      payoutReleasedEvent(VAULT_1, 2, MEMBER_2, second, 130),
    ];

    const stats = await computeOnChainStats({
      rpc: chain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 135, timestamp: 1_900_000_500 }),
    });

    expect(stats.potsPaidOut).toBe(2);
    expect(stats.totalPaidOutBaseUnits).toBe(expectedSum.toString());
    // 3 * 2^128 + 1_250_000 = 1020847100762815390390123822295305884368
    expect(stats.totalPaidOutUsdc).toBe("1020847100762815390390123822295305.884368");
  });

  it("marks partial=true when vault cap is hit or an event scan is truncated (D-6)", async () => {
    const chain = new FakeChain();
    chain.events = [
      circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 100),
      circleCreatedEvent(FACTORY, ORG_B, VAULT_2, 101),
      contributedEvent(VAULT_1, 1, MEMBER_1, BigInt(1_000_000), false, 110),
      contributedEvent(VAULT_2, 1, MEMBER_2, BigInt(1_000_000), false, 111),
    ];

    const cappedByVaults = await computeOnChainStats({
      rpc: chain,
      config: TEST_CONFIG,
      maxVaults: 1,
      getLatestBlock: async () => ({ blockNumber: 120, timestamp: 1_900_000_000 }),
    });
    expect(cappedByVaults.partial).toBe(true);
    expect(cappedByVaults.circlesCreated).toBe(2);
    expect(cappedByVaults.paymentsMade).toBe(1);

    const complete = await computeOnChainStats({
      rpc: chain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 120, timestamp: 1_900_000_000 }),
    });
    expect(complete.partial).toBe(false);

    // D-6: the explicit truncation flag from ChainRpc.getEvents sets partial.
    chain.eventsTruncated = true;
    const truncated = await computeOnChainStats({
      rpc: chain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 120, timestamp: 1_900_000_000 }),
    });
    expect(truncated.partial).toBe(true);
    expect(truncated.circlesCreated).toBe(2);
  });

  it("uses one block ceiling across the factory and vault scans", async () => {
    const chain = new FakeChain();
    chain.events = [circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 120)];
    const rpc: ChainRpc = chain;
    const getEvents = vi.spyOn(rpc, "getEvents");
    await computeOnChainStats({
      rpc: chain,
      config: { ...TEST_CONFIG, network: "sepolia", deployBlock: 100 },
      getLatestBlock: async () => ({ blockNumber: 125, timestamp: chain.timestamp }),
    });
    expect(getEvents.mock.calls.map(([filter]) => [filter.fromBlock, filter.toBlock])).toEqual([
      [100, 125], [120, 125],
    ]);
  });

  it("returns 503 without scanning from genesis for an unbound Sepolia factory", async () => {
    const chain = new FakeChain();
    const rpc: ChainRpc = chain;
    const getEvents = vi.spyOn(rpc, "getEvents");
    const response = await handleStatsGet(makeRequest(), {
      env: testnetEnv({ NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: undefined }),
      limiter: new MemoryRateLimiter(),
      rpc: chain,
    });
    expect(response.status).toBe(503);
    expect(getEvents).not.toHaveBeenCalled();
  });

  it("rejects SN_MAIN via chain guard and returns 503 with no numbers", async () => {
    const chain = new FakeChain();
    chain.getChainId = async () => SN_MAIN_CHAIN_ID;
    const getEventsSpy = vi.spyOn(chain, "getEvents");

    const response = await handleStatsGet(makeRequest(), {
      env: testnetEnv(),
      limiter: new MemoryRateLimiter(),
      rpc: chain,
    });

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const raw = await response.text();
    expect(raw).not.toMatch(/\d/);
    expect(getEventsSpy).not.toHaveBeenCalled();
  });

  it("returns 503 with no numbers on RPC failure and does not cache the failure", async () => {
    const chain = new FakeChain();
    let shouldFail = true;
    chain.getEvents = async () => {
      if (shouldFail) throw new Error("upstream RPC timeout");
      return { events: [circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 100)], truncated: false };
    };

    const limiter = new MemoryRateLimiter();
    const failed = await handleStatsGet(makeRequest(), {
      env: testnetEnv(),
      limiter,
      rpc: chain,
      nowMs: 1_000,
    });

    expect(failed.status).toBe(503);
    expect(failed.headers.get("cache-control")).toBe("no-store");
    const failedBody = await failed.text();
    expect(failedBody).not.toMatch(/\d/);
    expect(failedBody).not.toContain("upstream RPC timeout");

    // Recovery: next request must retry rather than serving a cached failure.
    shouldFail = false;
    const recovered = await handleStatsGet(makeRequest(), {
      env: testnetEnv(),
      limiter,
      rpc: chain,
      nowMs: 2_000,
      getLatestBlock: async () => ({ blockNumber: 105, timestamp: 1_900_000_100 }),
    });
    expect(recovered.status).toBe(200);
    const recoveredJson = await recovered.json();
    expect(recoveredJson.circlesCreated).toBe(1);
  });

  it("returns testnet-only unavailable response in mock mode or when unconfigured, without calling RPC", async () => {
    const chain = new FakeChain();
    const getEventsSpy = vi.spyOn(chain, "getEvents");
    const limiter = new MemoryRateLimiter();

    const mockRes = await handleStatsGet(makeRequest(), {
      env: testnetEnv({ NEXT_PUBLIC_WALLET_MODE: "mock" }),
      limiter,
      rpc: chain,
    });
    expect(mockRes.status).toBe(200);
    const mockJson = await mockRes.json();
    expect(Object.keys(mockJson).sort()).toEqual([...ALLOWED_STATS_UNAVAILABLE_KEYS].sort());
    expect(mockJson).toEqual({ status: "unavailable", reason: "testnet_only" });

    const unconfiguredRes = await handleStatsGet(makeRequest(), {
      env: testnetEnv({ NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: "" }),
      limiter,
      rpc: chain,
    });
    expect(unconfiguredRes.status).toBe(200);
    const unconfiguredJson = await unconfiguredRes.json();
    expect(unconfiguredJson).toEqual({ status: "unavailable", reason: "testnet_only" });
    expect(getEventsSpy).not.toHaveBeenCalled();
  });

  it("shares validated stats across instances and ignores malformed cache entries", async () => {
    const chain = new FakeChain();
    chain.events = [circleCreatedEvent(FACTORY, ORG_A, VAULT_1)];
    const env = testnetEnv({ UPSTASH_REDIS_REST_URL: "https://cache.example.invalid", UPSTASH_REDIS_REST_TOKEN: "test-token" });
    const options = { env, limiter: new MemoryRateLimiter(), rpc: chain, nowMs: 1_000 };
    let redisValue: string | null = null;
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, request) => {
      const [command, , value] = JSON.parse(String(request?.body));
      if (command === "SET") redisValue = value;
      return new Response(JSON.stringify({ result: command === "GET" ? redisValue : "OK" }));
    });
    const getEvents = vi.spyOn(chain, "getEvents");
    try {
      expect((await handleStatsGet(makeRequest(), options)).status).toBe(200);
      expect(getEvents).toHaveBeenCalledTimes(2);
      expect(redisValue).not.toBeNull();
      expect(redisValue!).not.toMatch(/0x[0-9a-fA-F]+/);
      const writtenEnvelope = JSON.parse(redisValue!) as { value: Record<string, unknown>; expiresAt: number };
      expect(Object.keys(writtenEnvelope).sort()).toEqual(["expiresAt", "value"]);
      expect(Object.keys(writtenEnvelope.value).sort()).toEqual([...ALLOWED_STATS_OK_KEYS].sort());

      resetStatsCacheForTests();
      expect(await (await handleStatsGet(makeRequest(), options)).json()).toMatchObject({ circlesCreated: 1 });
      expect(getEvents).toHaveBeenCalledTimes(2);

      const misleadingMutations: Array<(entry: Record<string, unknown>) => void> = [
        (entry) => {
          (entry.value as Record<string, unknown>).memberAddresses = ["0x123"];
        },
        (entry) => {
          (entry.value as Record<string, unknown>).vaults = [VAULT_1];
        },
        (entry) => {
          (entry.value as Record<string, unknown>).inviteCode = "invite-secret";
        },
        (entry) => {
          (entry.value as Record<string, unknown>).perMemberAmounts = { [MEMBER_1]: "100" };
        },
        (entry) => {
          (entry.value as Record<string, unknown>).totalPaidOutUsdc = "999";
        },
        (entry) => {
          entry.extraEnvelopeField = [VAULT_1];
        },
      ];
      let expectedCalls = 2;
      for (const mutate of misleadingMutations) {
        resetStatsCacheForTests();
        const record = JSON.parse(redisValue!) as Record<string, unknown>;
        mutate(record);
        redisValue = JSON.stringify(record);
        const recovered = (await (await handleStatsGet(makeRequest(), options)).json()) as Record<string, unknown>;
        expectedCalls += 2;
        expect(Object.keys(recovered).sort()).toEqual([...ALLOWED_STATS_OK_KEYS].sort());
        expect(recovered).not.toHaveProperty("memberAddresses");
        expect(recovered).not.toHaveProperty("vaults");
        expect(recovered).not.toHaveProperty("inviteCode");
        expect(recovered).not.toHaveProperty("perMemberAmounts");
        expect(getEvents).toHaveBeenCalledTimes(expectedCalls);
      }
    } finally {
      fetch.mockRestore();
    }
  });

  it("serves 5-minute in-memory cache hits and coalesces concurrent in-flight scans", async () => {
    const chain = new FakeChain();
    chain.events = [circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 100)];

    let releaseScan!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseScan = resolve;
    });
    let factoryCalls = 0;
    const origGetEvents = chain.getEvents.bind(chain);
    chain.getEvents = async () => {
      factoryCalls += 1;
      await gate;
      return origGetEvents();
    };

    const limiter = new MemoryRateLimiter();
    const env = testnetEnv();
    const baseNow = 10_000;

    // Two concurrent cold requests coalesce into one RPC scan (1 factory call + 1 vault call = 2 calls).
    const p1 = handleStatsGet(makeRequest("203.0.113.11"), {
      env,
      limiter,
      rpc: chain,
      nowMs: baseNow,
      getLatestBlock: async () => ({ blockNumber: 100, timestamp: 1_900_000_000 }),
    });
    const p2 = handleStatsGet(makeRequest("203.0.113.12"), {
      env,
      limiter,
      rpc: chain,
      nowMs: baseNow,
      getLatestBlock: async () => ({ blockNumber: 100, timestamp: 1_900_000_000 }),
    });
    releaseScan();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(factoryCalls).toBe(2);

    // Within 5-minute TTL -> cache hit, zero additional RPC calls.
    const r3 = await handleStatsGet(makeRequest("203.0.113.13"), {
      env,
      limiter,
      rpc: chain,
      nowMs: baseNow + STATS_CACHE_TTL_MS - 1,
      getLatestBlock: async () => ({ blockNumber: 100, timestamp: 1_900_000_000 }),
    });
    expect(r3.status).toBe(200);
    expect(factoryCalls).toBe(2);

    // After 5-minute TTL -> refreshes from RPC.
    const r4 = await handleStatsGet(makeRequest("203.0.113.14"), {
      env,
      limiter,
      rpc: chain,
      nowMs: baseNow + STATS_CACHE_TTL_MS,
      getLatestBlock: async () => ({ blockNumber: 101, timestamp: 1_900_000_300 }),
    });
    expect(r4.status).toBe(200);
    expect(factoryCalls).toBe(4);
  });

  it("enforces per-IP rate limiting and returns 429 with Retry-After", async () => {
    const chain = new FakeChain();
    chain.events = [circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 100)];
    const limiter = new MemoryRateLimiter();
    const env = testnetEnv();
    const ip = "198.51.100.77";

    for (let i = 0; i < STATS_PER_IP.limit; i += 1) {
      const res = await handleStatsGet(makeRequest(ip), {
        env,
        limiter,
        rpc: chain,
        nowMs: 50_000,
        getLatestBlock: async () => ({ blockNumber: 100, timestamp: 1_900_000_000 }),
      });
      expect(res.status).toBe(200);
    }

    const blocked = await handleStatsGet(makeRequest(ip), {
      env,
      limiter,
      rpc: chain,
      nowMs: 50_000,
      getLatestBlock: async () => ({ blockNumber: 100, timestamp: 1_900_000_000 }),
    });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(blocked.headers.get("cache-control")).toBe("no-store");
  });

  it("RED LINE 4 privacy: API response contains only allowed aggregate keys and zero 0x-hex address-like values", async () => {
    const chain = new FakeChain();
    chain.events = [
      circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 100),
      circleCreatedEvent(FACTORY, ORG_B, VAULT_2, 105),
      startedEvent(VAULT_1, 1_900_000_000, 110),
      contributedEvent(VAULT_1, 1, MEMBER_1, BigInt(100_000_000), false, 120),
      arrearsPaidEvent(VAULT_1, 1, MEMBER_2, ORG_A, BigInt(100_000_000), 125),
      payoutReleasedEvent(VAULT_1, 1, MEMBER_1, BigInt(200_000_000), 130),
      completedEvent(VAULT_1, 140),
    ];

    const response = await handleStatsGet(makeRequest(), {
      env: testnetEnv(),
      limiter: new MemoryRateLimiter(),
      rpc: chain,
      getLatestBlock: async () => ({ blockNumber: 150, timestamp: 1_900_001_000 }),
    });

    expect(response.status).toBe(200);
    const serialized = await response.text();
    const parsed = JSON.parse(serialized) as Record<string, unknown>;

    // 1. Only the strictly allowed top-level keys exist (no lists, no nested per-circle objects).
    expect(Object.keys(parsed).sort()).toEqual([...ALLOWED_STATS_OK_KEYS].sort());
    for (const value of Object.values(parsed)) {
      expect(typeof value).not.toBe("object");
    }

    // 2. Zero 0x-hex address-like values anywhere in the serialized response.
    expect(serialized).not.toMatch(/0x[0-9a-fA-F]+/);

    // 3. None of the fixture addresses appear in any form.
    for (const addr of [FACTORY, TOKEN, VAULT_CLASS, ORG_A, ORG_B, VAULT_1, VAULT_2, MEMBER_1, MEMBER_2]) {
      const stripped = addr.replace(/^0x0*/i, "");
      expect(serialized.toLowerCase()).not.toContain(addr.toLowerCase());
      if (stripped.length >= 6) {
        expect(serialized.toLowerCase()).not.toContain(stripped.toLowerCase());
      }
    }

    // 4. Country gate still applies to /stats and /api/stats (no exemption).
    expect(isExemptFromCountryBlock("/stats")).toBe(false);
    expect(isExemptFromCountryBlock("/api/stats")).toBe(false);
  });

  it("XST-1: counts a pot once when PayoutReleased fires twice for the same round (C-01 top-up)", async () => {
    const chain = new FakeChain();
    const a = BigInt(300_000_000);
    const topUp = BigInt(100_000_000);
    const c = BigInt(300_000_000);
    chain.events = [
      circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 100),
      payoutReleasedEvent(VAULT_1, 2, MEMBER_1, a, 120),
      payoutReleasedEvent(VAULT_1, 2, MEMBER_1, topUp, 140),
      payoutReleasedEvent(VAULT_1, 3, MEMBER_2, c, 141),
    ];
    const stats = await computeOnChainStats({
      rpc: chain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 150, timestamp: 1_900_000_000 }),
    });
    expect(stats.potsPaidOut).toBe(2);
    expect(stats.totalPaidOutBaseUnits).toBe((a + topUp + c).toString());
    // Only scalars leave the computation: no round set or per-vault data.
    for (const value of Object.values(stats)) {
      expect(["string", "number", "boolean"]).toContain(typeof value);
    }
  });

  it("XST-1: the same round number in two different vaults counts as two pots", async () => {
    const chain = new FakeChain();
    chain.events = [
      circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 100),
      circleCreatedEvent(FACTORY, ORG_B, VAULT_2, 101),
      payoutReleasedEvent(VAULT_1, 1, MEMBER_1, BigInt(1_000_000), 120),
      payoutReleasedEvent(VAULT_2, 1, MEMBER_2, BigInt(2_000_000), 121),
    ];
    const stats = await computeOnChainStats({
      rpc: chain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 150, timestamp: 1_900_000_000 }),
    });
    expect(stats.potsPaidOut).toBe(2);
    expect(stats.totalPaidOutBaseUnits).toBe("3000000");
  });

  it("XST-2: partial comes from the explicit truncated flag of the factory scan or any vault scan, even with < 25,000 events", async () => {
    const events = [
      circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 100),
      circleCreatedEvent(FACTORY, ORG_B, VAULT_2, 101),
      contributedEvent(VAULT_1, 1, MEMBER_1, BigInt(1_000_000), false, 110),
    ];
    const run = async (truncatedFor: string | null) => {
      const chain = new FakeChain();
      chain.events = events;
      const getEvents = async ({ address }: { address: string }) => ({
        events,
        truncated: truncatedFor !== null && BigInt(address) === BigInt(truncatedFor),
      });
      (chain as unknown as { getEvents: typeof getEvents }).getEvents = getEvents;
      return computeOnChainStats({
        rpc: chain,
        config: TEST_CONFIG,
        getLatestBlock: async () => ({ blockNumber: 120, timestamp: 1_900_000_000 }),
      });
    };
    expect((await run(null)).partial).toBe(false);
    expect((await run(FACTORY)).partial).toBe(true);
    expect((await run(VAULT_1)).partial).toBe(true);
    expect((await run(VAULT_2)).partial).toBe(true);
  });

  it("XST-8: splits partialCircles (factory truncated) from partialActivity (vault cap or vault truncated)", async () => {
    const chain = new FakeChain();
    const events: ChainEvent[] = [];
    for (let i = 1; i <= 201; i += 1) {
      const v = `0x${(0xaa0000 + i).toString(16)}`;
      events.push(circleCreatedEvent(FACTORY, ORG_A, v, 100 + i));
    }
    chain.events = events;

    // 201 vaults hit MAX_STATS_VAULTS=200, while the factory scan itself is complete:
    // circlesCreated is exact (partialCircles=false), activity is partial (partialActivity=true).
    const capped = await computeOnChainStats({
      rpc: chain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 400, timestamp: 1_900_000_000 }),
    });
    expect(capped.circlesCreated).toBe(201);
    expect(capped.partial).toBe(true);
    expect(capped.partialCircles).toBe(false);
    expect(capped.partialActivity).toBe(true);

    // Truncated vault scan alone: circlesCreated stays exact, activity is partial.
    const vaultTruncatedChain = new FakeChain();
    vaultTruncatedChain.events = [
      circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 100),
      contributedEvent(VAULT_1, 1, MEMBER_1, BigInt(1_000_000), false, 110),
    ];
    (vaultTruncatedChain as unknown as { getEvents: (filter?: { address: string }) => Promise<EventScan> }).getEvents =
      async (filter) => ({
        events: vaultTruncatedChain.events,
        truncated: Boolean(filter && BigInt(filter.address) === BigInt(VAULT_1)),
      });
    const vaultTrunc = await computeOnChainStats({
      rpc: vaultTruncatedChain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 120, timestamp: 1_900_000_000 }),
    });
    expect(vaultTrunc.partial).toBe(true);
    expect(vaultTrunc.partialCircles).toBe(false);
    expect(vaultTrunc.partialActivity).toBe(true);

    // Truncated factory scan: both circlesCreated and activity are lower bounds.
    const factoryTruncatedChain = new FakeChain();
    factoryTruncatedChain.events = [circleCreatedEvent(FACTORY, ORG_A, VAULT_1, 100)];
    (factoryTruncatedChain as unknown as { getEvents: (filter?: { address: string }) => Promise<EventScan> }).getEvents =
      async (filter) => ({
        events: factoryTruncatedChain.events,
        truncated: Boolean(filter && BigInt(filter.address) === BigInt(FACTORY)),
      });
    const factoryTrunc = await computeOnChainStats({
      rpc: factoryTruncatedChain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 120, timestamp: 1_900_000_000 }),
    });
    expect(factoryTrunc.partial).toBe(true);
    expect(factoryTrunc.partialCircles).toBe(true);
    expect(factoryTrunc.partialActivity).toBe(true);
  });
});
