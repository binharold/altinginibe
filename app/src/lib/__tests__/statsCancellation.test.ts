import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTRACT_EVENTS } from "../contract/names";
import { SN_SEPOLIA_CHAIN_ID } from "../contract/network";
import { createChainRpc, createRpcProvider, type ChainEvent, type ChainRpc, type EventScan } from "../chain/rpc";
import { MemoryRateLimiter } from "../rateLimit";
import {
  ALLOWED_STATS_OK_KEYS,
  computeOnChainStats,
  getCachedOnChainStats,
  handleStatsGet,
  MAX_STATS_VAULTS,
  resetStatsCacheForTests,
  STATS_CACHE_CLOCK_SKEW_MS,
  STATS_CACHE_TTL_MS,
  STATS_RPC_ERROR_MESSAGE,
  STATS_SCAN_CONCURRENCY,
  STATS_SCAN_TIMEOUT_MS,
  type OnChainStatsOk,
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
import { NETLIFY_ENV, netlifyEdgeHeaders } from "./fixtures/netlify";

const ORG_A = "0x0111111111111111111111111111111111111111111111111111111111111111";
const MEMBER_1 = "0x0333333333333333333333333333333333333333333333333333333333333333";

const SEL_CIRCLE_CREATED = selector(CONTRACT_EVENTS.circleCreated);
const SEL_STARTED = selector(CONTRACT_EVENTS.started);
const SEL_CONTRIBUTED = selector(CONTRACT_EVENTS.contributed);
const SEL_PAYOUT_RELEASED = selector(CONTRACT_EVENTS.payoutReleased);

const MASK_128 = (BigInt(1) << BigInt(128)) - BigInt(1);

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Deterministic microtask drain without fixed sleeps. */
async function flushMicrotasks(turns = 30): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

function makeVaultAddress(index: number): string {
  return `0x${(0xaa0000 + index).toString(16)}`;
}

function circleCreatedEvent(factory: string, organizer: string, vault: string, blockNumber = 100): ChainEvent {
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

function contributedEvent(
  vault: string,
  round: number,
  member: string,
  amount: bigint,
  blockNumber = 120
): ChainEvent {
  return {
    fromAddress: vault,
    keys: [SEL_CONTRIBUTED, felt(round), member],
    data: [felt(amount), "0x0"],
    blockNumber,
  };
}

function payoutReleasedEvent(
  vault: string,
  round: number,
  recipient: string,
  amount: bigint,
  blockNumber = 130
): ChainEvent {
  const low = amount & MASK_128;
  const high = amount >> BigInt(128);
  return {
    fromAddress: vault,
    keys: [SEL_PAYOUT_RELEASED, felt(round)],
    data: [recipient, felt(low), felt(high)],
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

/**
 * Holds the first `holdFirstCount` vault reads behind controlled Deferred promises and
 * resolves any subsequent vault reads immediately. Without queue cancellation, releasing
 * the remaining 4 reads causes the 4 surviving workers to drain all 20 vaults (5 -> 20).
 */
function makeControlledVaultChain(vaultCount: number, holdFirstCount = STATS_SCAN_CONCURRENCY) {
  const chain = new FakeChain();
  const vaults = Array.from({ length: vaultCount }, (_, i) => makeVaultAddress(i + 1));
  const factoryEvents = vaults.map((vault, i) => circleCreatedEvent(FACTORY, ORG_A, vault, 100 + i));

  let factoryRequests = 0;
  let vaultRequests = 0;
  const requestedVaults: string[] = [];
  const vaultDeferreds = new Map<string, Deferred<EventScan>>();
  const startedGate = createDeferred<void>();

  const rpc: ChainRpc = chain;
  rpc.getEvents = async ({ address }) => {
    if (BigInt(address) === BigInt(FACTORY)) {
      factoryRequests += 1;
      return { events: factoryEvents, truncated: false };
    }
    vaultRequests += 1;
    requestedVaults.push(address);
    if (vaultRequests <= holdFirstCount) {
      const deferred = createDeferred<EventScan>();
      vaultDeferreds.set(address, deferred);
      if (vaultRequests === holdFirstCount) {
        startedGate.resolve();
      }
      // Intentionally ignores AbortSignal to prove queue stop works even with non-cooperative RPC mocks.
      return deferred.promise;
    }
    return { events: [], truncated: false };
  };

  return {
    chain,
    vaults,
    startedGate,
    requestedVaults,
    vaultDeferreds,
    getFactoryRequests: () => factoryRequests,
    getVaultRequests: () => vaultRequests,
  };
}

function makeValidRedisStats(overrides: Partial<OnChainStatsOk> = {}): OnChainStatsOk {
  return {
    status: "ok",
    network: "sepolia",
    circlesCreated: 2,
    circlesStarted: 2,
    circlesCompleted: 1,
    paymentsMade: 3,
    contributionsCount: 2,
    arrearsPaymentsCount: 1,
    potsPaidOut: 1,
    totalPaidOutBaseUnits: "10000000",
    totalPaidOutUsdc: "10",
    asOfBlock: 200,
    asOfTimestamp: 1_900_000_000,
    partial: false,
    partialCircles: false,
    partialActivity: false,
    ...overrides,
  };
}

describe("stats scan cancellation, isolation, recovery and aggregate-only privacy (XST-7)", () => {
  beforeEach(() => {
    resetStatsCacheForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetStatsCacheForTests();
  });

  it("stops pulling vaults after the first RPC failure and aborts the scan signal (20 vaults, concurrency 5)", async () => {
    const { chain, vaults, startedGate, vaultDeferreds, getFactoryRequests, getVaultRequests } =
      makeControlledVaultChain(20, 5);
    const firstError = new Error("RPC 502 on vault 2");
    let capturedSignal: AbortSignal | undefined;

    const scanPromise = getCachedOnChainStats(
      "cancel-20-vaults",
      (signal) => {
        capturedSignal = signal;
        return computeOnChainStats({
          rpc: chain,
          config: TEST_CONFIG,
          getLatestBlock: async () => ({ blockNumber: 300, timestamp: 1_900_000_000 }),
          signal,
        });
      },
      { nowMs: 10_000 }
    );

    await startedGate.promise;
    expect(getFactoryRequests()).toBe(1);
    expect(getVaultRequests()).toBe(5);
    expect(capturedSignal?.aborted).toBe(false);

    // Reject one of the five in-flight vault reads.
    vaultDeferreds.get(vaults[1])!.reject(firstError);
    await expect(scanPromise).rejects.toBe(firstError);

    // Release the remaining four pending vault reads (mock ignores AbortSignal).
    vaultDeferreds.get(vaults[0])!.resolve({ events: [startedEvent(vaults[0])], truncated: false });
    vaultDeferreds.get(vaults[2])!.reject(new Error("late secondary RPC error"));
    vaultDeferreds.get(vaults[3])!.resolve({ events: [], truncated: false });
    vaultDeferreds.get(vaults[4])!.resolve({ events: [], truncated: false });
    await flushMicrotasks();

    // Queue must stay at 5 vault reads (was 20 before the fix) and signal must be aborted.
    expect(getFactoryRequests()).toBe(1);
    expect(getVaultRequests()).toBe(5);
    expect(capturedSignal?.aborted).toBe(true);
    expect(capturedSignal?.reason).toBe(firstError);
  });

  it("standalone computeOnChainStats stops pulling remaining vaults after the first error and preserves it", async () => {
    const { chain, vaults, startedGate, vaultDeferreds, getFactoryRequests, getVaultRequests } =
      makeControlledVaultChain(20, 5);
    const firstError = new Error("standalone RPC failure on vault 3");

    const scanPromise = computeOnChainStats({
      rpc: chain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 300, timestamp: 1_900_000_000 }),
    });

    await startedGate.promise;
    expect(getVaultRequests()).toBe(5);

    vaultDeferreds.get(vaults[2])!.reject(firstError);
    await expect(scanPromise).rejects.toBe(firstError);

    // Release the other four pending promises (including a secondary rejection).
    vaultDeferreds.get(vaults[0])!.resolve({ events: [], truncated: false });
    vaultDeferreds.get(vaults[1])!.resolve({ events: [], truncated: false });
    vaultDeferreds.get(vaults[3])!.reject(new Error("secondary error"));
    vaultDeferreds.get(vaults[4])!.resolve({ events: [], truncated: false });
    await flushMicrotasks();

    expect(getFactoryRequests()).toBe(1);
    expect(getVaultRequests()).toBe(5);
  });

  it("standalone computeOnChainStats stops pulling new vaults when an external AbortSignal aborts", async () => {
    const { chain, vaults, startedGate, vaultDeferreds, getVaultRequests } =
      makeControlledVaultChain(20, 5);
    const controller = new AbortController();
    const externalReason = new Error("caller cancelled scan");

    const scanPromise = computeOnChainStats({
      rpc: chain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 300, timestamp: 1_900_000_000 }),
      signal: controller.signal,
    });

    await startedGate.promise;
    expect(getVaultRequests()).toBe(5);

    controller.abort(externalReason);

    // Even when the mock ignores AbortSignal and resolves all 5 in-flight reads,
    // computeOnChainStats must reject with the abort reason and never pull vaults 6..20.
    for (let i = 0; i < 5; i += 1) {
      vaultDeferreds.get(vaults[i])!.resolve({ events: [], truncated: false });
    }

    await expect(scanPromise).rejects.toBe(externalReason);
    await flushMicrotasks();
    expect(getVaultRequests()).toBe(5);
  });

  it("aborts in-flight createRpcProvider fetch signals on ordinary RPC error in production handleStatsGet", async () => {
    vi.useFakeTimers();
    const vaults = Array.from({ length: 20 }, (_, i) => makeVaultAddress(i + 1));
    const vaultFetchSignals: AbortSignal[] = [];
    const requestedVaultAddresses: string[] = [];

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const signal = init?.signal;
      if (signal?.aborted) {
        throw signal.reason ?? new DOMException("Aborted", "AbortError");
      }
      const rawBody = JSON.parse(String(init?.body ?? "{}")) as
        | { id: string | number; method: string; params?: Record<string, unknown> }
        | Array<{ id: string | number; method: string; params?: Record<string, unknown> }>;
      const calls = Array.isArray(rawBody) ? rawBody : [rawBody];

      const responses = calls.map((call) => {
        if (call.method === "starknet_chainId") {
          return { id: call.id, jsonrpc: "2.0", result: SN_SEPOLIA_CHAIN_ID };
        }
        if (call.method === "starknet_getBlockWithTxHashes") {
          return {
            id: call.id,
            jsonrpc: "2.0",
            result: {
              status: "ACCEPTED_ON_L2",
              block_hash: "0x123",
              parent_hash: "0x122",
              block_number: 250,
              new_root: "0x1",
              timestamp: 1_900_000_500,
              sequencer_address: "0x2",
              l1_gas_price: { price_in_fri: "0x1", price_in_wei: "0x1" },
              l1_data_gas_price: { price_in_fri: "0x1", price_in_wei: "0x1" },
              l2_gas_price: { price_in_fri: "0x1", price_in_wei: "0x1" },
              l1_da_mode: "CALLDATA",
              starknet_version: "0.14.4",
              transactions: [],
            },
          };
        }
        if (call.method === "starknet_getEvents") {
          const filter = (call.params?.filter ?? {}) as { address?: string };
          const addr = filter.address ?? "";
          if (BigInt(addr) === BigInt(FACTORY)) {
            return {
              id: call.id,
              jsonrpc: "2.0",
              result: {
                events: vaults.map((vault, idx) => ({
                  from_address: FACTORY,
                  keys: [SEL_CIRCLE_CREATED, ORG_A, vault],
                  data: [],
                  block_number: 100 + idx,
                  transaction_hash: `0x${(idx + 1).toString(16)}`,
                })),
              },
            };
          }
          if (signal) vaultFetchSignals.push(signal);
          requestedVaultAddresses.push(addr);
          // Fail vault #1 with a JSON-RPC error; give vaults #2..#5 a continuation_token
          // so uncancelled workers would otherwise issue page-2 and vaults #6..#20 reads.
          if (BigInt(addr) === BigInt(vaults[0])) {
            return {
              id: call.id,
              jsonrpc: "2.0",
              error: { code: -32603, message: "Internal RPC error on vault 1" },
            };
          }
          return {
            id: call.id,
            jsonrpc: "2.0",
            result: {
              events: [],
              continuation_token: "page-2",
            },
          };
        }
        throw new Error(`Unexpected RPC method: ${call.method}`);
      });

      return new Response(JSON.stringify(Array.isArray(rawBody) ? responses : responses[0]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const responsePromise = handleStatsGet(makeRequest(), {
      env: testnetEnv(),
      limiter: new MemoryRateLimiter(),
      nowMs: 20_000,
    });

    // Advance starknet.js BatchClient's 0ms timers deterministically using fake timers (no real sleeps;
    // total simulated time is <= 15ms, well below the 20_000ms scan timeout).
    let settled = false;
    void responsePromise.finally(() => {
      settled = true;
    });
    for (let tick = 0; tick < 10 && !settled; tick += 1) {
      await vi.advanceTimersByTimeAsync(1);
    }
    const response = await responsePromise;

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.text();
    expect(body).toContain(STATS_RPC_ERROR_MESSAGE);
    expect(body).not.toMatch(/\d/);

    // Drain any 0ms batch timers that uncancelled page-2 / next-vault calls would schedule.
    for (let tick = 0; tick < 5; tick += 1) {
      await vi.advanceTimersByTimeAsync(1);
    }
    await flushMicrotasks();

    // Production createRpcProvider's scan-scoped signal must be aborted on the RPC failure.
    expect(vaultFetchSignals.length).toBeGreaterThan(0);
    expect(vaultFetchSignals.every((s) => s.aborted)).toBe(true);

    // Only the initial 5 vaults were requested; vaults 6..20 and page-2 reads never hit the wire.
    expect(requestedVaultAddresses).toHaveLength(5);
    expect(fetchSpy).toHaveBeenCalled();
  });

  it("aborts an actively in-flight fetch created by createRpcProvider when another request in the same scan fails", async () => {
    vi.useFakeTimers();
    const inFlightStarted = createDeferred<void>();
    let abortObserved = false;
    let abortReason: unknown;

    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      const signal = init?.signal;
      inFlightStarted.resolve();
      return new Promise<Response>((_resolve, reject) => {
        if (signal?.aborted) {
          abortObserved = true;
          abortReason = signal.reason;
          reject(signal.reason);
          return;
        }
        signal?.addEventListener(
          "abort",
          () => {
            abortObserved = true;
            abortReason = signal.reason;
            reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
          },
          { once: true }
        );
      });
    });

    const failNow = createDeferred<never>();
    const rpcError = new Error("sibling RPC failure");

    const scanPromise = getCachedOnChainStats(
      "in-flight-provider-abort",
      (signal) => {
        const provider = createRpcProvider("https://rpc.example.invalid", signal);
        const rpc = createChainRpc(provider);
        // Start an actual HTTP request via createRpcProvider while a sibling branch fails.
        const pendingRpc = rpc.getChainId();
        void pendingRpc.catch(() => undefined);
        return Promise.all([pendingRpc, failNow.promise]).then(() => makeValidRedisStats());
      },
      { nowMs: 25_000 }
    );

    await vi.advanceTimersByTimeAsync(0);
    await inFlightStarted.promise;
    expect(abortObserved).toBe(false);

    failNow.reject(rpcError);

    await expect(scanPromise).rejects.toBe(rpcError);
    await flushMicrotasks();
    expect(abortObserved).toBe(true);
    expect(abortReason).toBe(rpcError);
  });

  it("coalesces two concurrent clients on the same cache key to the same 503 result with no cache writes", async () => {
    const { chain, vaults, startedGate, vaultDeferreds, getFactoryRequests, getVaultRequests } =
      makeControlledVaultChain(20, 5);
    const redisCommands: string[][] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const cmd = JSON.parse(String(init?.body)) as string[];
      redisCommands.push(cmd);
      return new Response(JSON.stringify({ result: null }), { status: 200 });
    });

    const env = testnetEnv({
      UPSTASH_REDIS_REST_URL: "https://cache.example.invalid",
      UPSTASH_REDIS_REST_TOKEN: "test-token",
    });
    const limiter = new MemoryRateLimiter();
    const opts = {
      env,
      limiter,
      rpc: chain,
      nowMs: 30_000,
      getLatestBlock: async () => ({ blockNumber: 300, timestamp: 1_900_000_000 }),
    };

    const req1 = handleStatsGet(makeRequest("203.0.113.11"), opts);
    const req2 = handleStatsGet(makeRequest("203.0.113.12"), opts);

    await startedGate.promise;
    expect(getFactoryRequests()).toBe(1);
    expect(getVaultRequests()).toBe(5);

    vaultDeferreds.get(vaults[0])!.reject(new Error("RPC unavailable"));
    const [res1, res2] = await Promise.all([req1, req2]);

    for (const res of [res1, res2]) {
      expect(res.status).toBe(503);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const text = await res.text();
      expect(text).toContain(STATS_RPC_ERROR_MESSAGE);
      expect(text).not.toMatch(/\d/);
    }

    // Release remaining pending vault reads.
    for (let i = 1; i < 5; i += 1) {
      vaultDeferreds.get(vaults[i])!.resolve({ events: [], truncated: false });
    }
    await flushMicrotasks();

    // Shared scan stayed at 1 factory + 5 vault calls; Redis saw GET only, never SET.
    expect(getFactoryRequests()).toBe(1);
    expect(getVaultRequests()).toBe(5);
    expect(redisCommands.filter((c) => c[0] === "SET")).toHaveLength(0);
  });

  it("keeps concurrent scans for different cache keys independent when one fails", async () => {
    const failing = makeControlledVaultChain(20, 5);
    const healthy = makeControlledVaultChain(2, 2);
    let signalA: AbortSignal | undefined;
    let signalB: AbortSignal | undefined;

    const scanA = getCachedOnChainStats(
      "key-A",
      (signal) => {
        signalA = signal;
        return computeOnChainStats({
          rpc: failing.chain,
          config: TEST_CONFIG,
          getLatestBlock: async () => ({ blockNumber: 200, timestamp: 1_900_000_000 }),
          signal,
        });
      },
      { nowMs: 40_000 }
    );

    const scanB = getCachedOnChainStats(
      "key-B",
      (signal) => {
        signalB = signal;
        return computeOnChainStats({
          rpc: healthy.chain,
          config: TEST_CONFIG,
          getLatestBlock: async () => ({ blockNumber: 201, timestamp: 1_900_000_100 }),
          signal,
        });
      },
      { nowMs: 40_000 }
    );

    await Promise.all([failing.startedGate.promise, healthy.startedGate.promise]);

    // Fail scan A.
    const errA = new Error("key A failed");
    failing.vaultDeferreds.get(failing.vaults[0])!.reject(errA);
    await expect(scanA).rejects.toBe(errA);

    // Key A is aborted, Key B is untouched.
    expect(signalA?.aborted).toBe(true);
    expect(signalB?.aborted).toBe(false);

    // Release scan A's remaining 4 reads and scan B's 2 healthy reads.
    for (let i = 1; i < 5; i += 1) {
      failing.vaultDeferreds.get(failing.vaults[i])!.resolve({ events: [], truncated: false });
    }
    healthy.vaultDeferreds.get(healthy.vaults[0])!.resolve({
      events: [
        startedEvent(healthy.vaults[0]),
        contributedEvent(healthy.vaults[0], 1, MEMBER_1, BigInt(10_000_000)),
      ],
      truncated: false,
    });
    healthy.vaultDeferreds.get(healthy.vaults[1])!.resolve({
      events: [payoutReleasedEvent(healthy.vaults[1], 1, MEMBER_1, BigInt(10_000_000))],
      truncated: false,
    });

    const resultB = await scanB;
    await flushMicrotasks();

    expect(failing.getVaultRequests()).toBe(5);
    expect(healthy.getVaultRequests()).toBe(2);
    expect(resultB.circlesCreated).toBe(2);
    expect(resultB.circlesStarted).toBe(1);
    expect(resultB.paymentsMade).toBe(1);
    expect(resultB.potsPaidOut).toBe(1);
    expect(resultB.totalPaidOutBaseUnits).toBe("10000000");
    expect(resultB.totalPaidOutUsdc).toBe("10");
  });

  it("recovers on the next healthy retry and prevents late responses from a failed scan overwriting RAM or Redis", async () => {
    const failing = makeControlledVaultChain(20, 5);
    let redisStoredValue: string | null = null;
    let redisSetCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const [command, , value] = JSON.parse(String(init?.body)) as [string, string, string?];
      if (command === "GET") {
        return new Response(JSON.stringify({ result: redisStoredValue }), { status: 200 });
      }
      if (command === "SET") {
        redisSetCalls += 1;
        redisStoredValue = value ?? null;
        return new Response(JSON.stringify({ result: "OK" }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: null }), { status: 200 });
    });

    const env = testnetEnv({
      UPSTASH_REDIS_REST_URL: "https://cache.example.invalid",
      UPSTASH_REDIS_REST_TOKEN: "test-token",
    });
    const limiter = new MemoryRateLimiter();

    // 1. Failing scan starts 5 vaults, fails on vault 0, leaves vaults 1..4 pending.
    const failedReq = handleStatsGet(makeRequest("203.0.113.21"), {
      env,
      limiter,
      rpc: failing.chain,
      nowMs: 50_000,
      getLatestBlock: async () => ({ blockNumber: 200, timestamp: 1_900_000_000 }),
    });
    await failing.startedGate.promise;
    failing.vaultDeferreds.get(failing.vaults[0])!.reject(new Error("transient RPC outage"));

    const failedRes = await failedReq;
    expect(failedRes.status).toBe(503);
    expect(failedRes.headers.get("cache-control")).toBe("no-store");
    expect(redisSetCalls).toBe(0);
    expect(redisStoredValue).toBeNull();

    // 2. Next healthy retry immediately succeeds and populates RAM + Redis.
    const healthyChain = new FakeChain();
    const healthyVault1 = makeVaultAddress(101);
    const healthyVault2 = makeVaultAddress(102);
    healthyChain.events = [
      circleCreatedEvent(FACTORY, ORG_A, healthyVault1, 100),
      circleCreatedEvent(FACTORY, ORG_A, healthyVault2, 101),
      startedEvent(healthyVault1, 1_900_000_000, 110),
      payoutReleasedEvent(healthyVault1, 1, MEMBER_1, BigInt(25_000_000), 120),
    ];
    const healthySpy = vi.spyOn(healthyChain, "getEvents");

    const retryRes = await handleStatsGet(makeRequest("203.0.113.22"), {
      env,
      limiter,
      rpc: healthyChain,
      nowMs: 51_000,
      getLatestBlock: async () => ({ blockNumber: 250, timestamp: 1_900_000_250 }),
    });
    expect(retryRes.status).toBe(200);
    const retryBody = (await retryRes.json()) as OnChainStatsOk;
    expect(retryBody.circlesCreated).toBe(2);
    expect(retryBody.asOfBlock).toBe(250);
    expect(retryBody.totalPaidOutUsdc).toBe("25");
    expect(redisSetCalls).toBe(1);
    const redisSnapshotAfterRetry = redisStoredValue;
    expect(redisSnapshotAfterRetry).not.toBeNull();

    // 3. Now release the late pending vault reads from the failed scan.
    for (let i = 1; i < 5; i += 1) {
      failing.vaultDeferreds.get(failing.vaults[i])!.resolve({
        events: [startedEvent(failing.vaults[i], 1_900_000_000, 199)],
        truncated: false,
      });
    }
    await flushMicrotasks();

    // Failed scan neither pulled more vaults nor overwrote Redis or RAM.
    expect(failing.getVaultRequests()).toBe(5);
    expect(redisSetCalls).toBe(1);
    expect(redisStoredValue).toBe(redisSnapshotAfterRetry);

    // 4. Subsequent request serves the healthy retry result from RAM cache with 0 new RPC calls.
    const callsBeforeCacheHit = healthySpy.mock.calls.length;
    const cachedRes = await handleStatsGet(makeRequest("203.0.113.23"), {
      env,
      limiter,
      rpc: healthyChain,
      nowMs: 52_000,
      getLatestBlock: async () => ({ blockNumber: 260, timestamp: 1_900_000_260 }),
    });
    expect(cachedRes.status).toBe(200);
    const cachedBody = (await cachedRes.json()) as OnChainStatsOk;
    expect(cachedBody).toEqual(retryBody);
    expect(healthySpy.mock.calls.length).toBe(callsBeforeCacheHit);
  });

  it("prevents a timed-out scan that resolves late from overwriting RAM or Redis", async () => {
    vi.useFakeTimers();
    let redisStoredValue: string | null = null;
    let redisSetCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const [command, , value] = JSON.parse(String(init?.body)) as [string, string, string?];
      if (command === "GET") {
        return new Response(JSON.stringify({ result: redisStoredValue }), { status: 200 });
      }
      if (command === "SET") {
        redisSetCalls += 1;
        redisStoredValue = value ?? null;
        return new Response(JSON.stringify({ result: "OK" }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: null }), { status: 200 });
    });

    const sharedStore = {
      kind: "redis" as const,
      source: "UPSTASH_REDIS_REST" as const,
      url: "https://cache.example.invalid",
      token: "test-token",
    };

    const staleDeferred = createDeferred<OnChainStatsOk>();
    let staleSignal: AbortSignal | undefined;
    const staleScan = getCachedOnChainStats(
      "timeout-late-write",
      (signal) => {
        staleSignal = signal;
        return staleDeferred.promise;
      },
      { nowMs: 1_000, timeoutMs: STATS_SCAN_TIMEOUT_MS, sharedStore }
    );
    const rejection = expect(staleScan).rejects.toThrow(/timed out/i);
    await vi.advanceTimersByTimeAsync(STATS_SCAN_TIMEOUT_MS);
    await rejection;
    expect(staleSignal?.aborted).toBe(true);
    expect(redisSetCalls).toBe(0);

    const freshValue = makeValidRedisStats({ circlesCreated: 5, asOfBlock: 300 });
    const fresh = await getCachedOnChainStats(
      "timeout-late-write",
      async (signal) => {
        expect(signal.aborted).toBe(false);
        return freshValue;
      },
      { nowMs: 2_000, timeoutMs: STATS_SCAN_TIMEOUT_MS, sharedStore }
    );
    expect(fresh).toEqual(freshValue);
    expect(redisSetCalls).toBe(1);
    const redisSnapshot = redisStoredValue;

    // Stale timed-out loader resolves late; must not overwrite RAM or Redis.
    staleDeferred.resolve(makeValidRedisStats({ circlesCreated: 99, asOfBlock: 100 }));
    await flushMicrotasks();

    expect(redisSetCalls).toBe(1);
    expect(redisStoredValue).toBe(redisSnapshot);
    const hit = await getCachedOnChainStats(
      "timeout-late-write",
      async () => {
        throw new Error("should serve fresh RAM entry");
      },
      { nowMs: 3_000, timeoutMs: STATS_SCAN_TIMEOUT_MS, sharedStore }
    );
    expect(hit).toEqual(freshValue);
  });

  it("falls back to RPC when Redis GET or SET fails", async () => {
    const chain = new FakeChain();
    const vault = makeVaultAddress(1);
    chain.events = [
      circleCreatedEvent(FACTORY, ORG_A, vault, 100),
      startedEvent(vault, 1_900_000_000, 110),
    ];
    const getEventsSpy = vi.spyOn(chain, "getEvents");

    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Redis connection refused"));

    const env = testnetEnv({
      UPSTASH_REDIS_REST_URL: "https://cache.example.invalid",
      UPSTASH_REDIS_REST_TOKEN: "test-token",
    });
    const limiter = new MemoryRateLimiter();

    const first = await handleStatsGet(makeRequest("203.0.113.31"), {
      env,
      limiter,
      rpc: chain,
      nowMs: 60_000,
      getLatestBlock: async () => ({ blockNumber: 150, timestamp: 1_900_000_000 }),
    });
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect(await first.json()).toMatchObject({
      status: "ok",
      circlesCreated: 1,
      circlesStarted: 1,
      partial: false,
    });
    expect(getEventsSpy).toHaveBeenCalledTimes(2);

    // Even though Redis SET failed, RAM cache serves within the 5-minute TTL.
    const second = await handleStatsGet(makeRequest("203.0.113.32"), {
      env,
      limiter,
      rpc: chain,
      nowMs: 60_000 + STATS_CACHE_TTL_MS - 1,
      getLatestBlock: async () => ({ blockNumber: 150, timestamp: 1_900_000_000 }),
    });
    expect(second.status).toBe(200);
    expect(getEventsSpy).toHaveBeenCalledTimes(2);
  });

  it("does not confuse successful partial=true scans (vault cap or truncated events) with errors", async () => {
    const vaults = Array.from({ length: 8 }, (_, i) => makeVaultAddress(i + 1));
    const chain = new FakeChain();
    const factoryEvents = vaults.map((vault, i) => circleCreatedEvent(FACTORY, ORG_A, vault, 100 + i));
    let vaultScanCalls = 0;

    const rpc: ChainRpc = chain;
    rpc.getEvents = async ({ address }) => {
      if (BigInt(address) === BigInt(FACTORY)) {
        return { events: factoryEvents, truncated: false };
      }
      vaultScanCalls += 1;
      // Report truncated on vault #1; remaining vaults must still be scanned.
      return {
        events: [contributedEvent(address, 1, MEMBER_1, BigInt(1_000_000), 120)],
        truncated: BigInt(address) === BigInt(vaults[0]),
      };
    };

    // Case 1: vault cap hit -> partial=true, 200 OK, not an error.
    let capSignal: AbortSignal | undefined;
    const capped = await getCachedOnChainStats(
      "partial-cap",
      (signal) => {
        capSignal = signal;
        return computeOnChainStats({
          rpc: chain,
          config: TEST_CONFIG,
          maxVaults: 5,
          getLatestBlock: async () => ({ blockNumber: 200, timestamp: 1_900_000_000 }),
          signal,
        });
      },
      { nowMs: 70_000 }
    );
    expect(capped.status).toBe("ok");
    expect(capped.partial).toBe(true);
    expect(capped.circlesCreated).toBe(8);
    expect(capped.paymentsMade).toBe(5);
    expect(vaultScanCalls).toBe(5);
    expect(capSignal?.aborted).toBe(false);

    // Case 2: truncated flag on vault #1 -> partial=true, scans all 8 vaults, 200 OK, cached.
    vaultScanCalls = 0;
    let truncSignal: AbortSignal | undefined;
    const truncated = await getCachedOnChainStats(
      "partial-truncated",
      (signal) => {
        truncSignal = signal;
        return computeOnChainStats({
          rpc: chain,
          config: TEST_CONFIG,
          getLatestBlock: async () => ({ blockNumber: 200, timestamp: 1_900_000_000 }),
          signal,
        });
      },
      { nowMs: 70_000 }
    );
    expect(truncated.status).toBe("ok");
    expect(truncated.partial).toBe(true);
    expect(truncated.circlesCreated).toBe(8);
    expect(truncated.paymentsMade).toBe(8);
    expect(vaultScanCalls).toBe(8);
    expect(truncSignal?.aborted).toBe(false);

    // Preserve configured limits and timeouts.
    expect(STATS_SCAN_TIMEOUT_MS).toBe(20_000);
    expect(STATS_CACHE_TTL_MS).toBe(5 * 60 * 1000);
    expect(STATS_SCAN_CONCURRENCY).toBe(5);
    expect(MAX_STATS_VAULTS).toBe(200);
  });

  it("keeps both the public HTTP response and shared Redis cache strictly aggregate-only and rejects misleading Redis entries (Red Line 4)", async () => {
    const chain = new FakeChain();
    const vault1 = makeVaultAddress(1);
    const vault2 = makeVaultAddress(2);
    chain.events = [
      circleCreatedEvent(FACTORY, ORG_A, vault1, 100),
      circleCreatedEvent(FACTORY, ORG_A, vault2, 101),
      startedEvent(vault1, 1_900_000_000, 110),
      contributedEvent(vault1, 1, MEMBER_1, BigInt(10_000_000), 120),
      payoutReleasedEvent(vault1, 1, MEMBER_1, BigInt(10_000_000), 130),
    ];

    let storedRedisEntry: string | null = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const [command, , value] = JSON.parse(String(init?.body)) as [string, string, string?];
      if (command === "GET") {
        return new Response(JSON.stringify({ result: storedRedisEntry }), { status: 200 });
      }
      if (command === "SET") {
        storedRedisEntry = value ?? null;
        return new Response(JSON.stringify({ result: "OK" }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: null }), { status: 200 });
    });

    const env = testnetEnv({
      UPSTASH_REDIS_REST_URL: "https://cache.example.invalid",
      UPSTASH_REDIS_REST_TOKEN: "test-token",
    });
    const limiter = new MemoryRateLimiter();
    const nowMs = 80_000;

    // 1. Fresh response and written Redis payload must contain ONLY allowlisted aggregate keys.
    const res = await handleStatsGet(makeRequest("203.0.113.41"), {
      env,
      limiter,
      rpc: chain,
      nowMs,
      getLatestBlock: async () => ({ blockNumber: 150, timestamp: 1_900_000_500 }),
    });
    expect(res.status).toBe(200);
    const rawResponse = await res.text();
    const parsedResponse = JSON.parse(rawResponse) as Record<string, unknown>;
    expect(Object.keys(parsedResponse).sort()).toEqual([...ALLOWED_STATS_OK_KEYS].sort());
    expect(rawResponse).not.toMatch(/0x[0-9a-fA-F]+/);

    expect(storedRedisEntry).not.toBeNull();
    expect(storedRedisEntry!).not.toMatch(/0x[0-9a-fA-F]+/);
    const parsedEnvelope = JSON.parse(storedRedisEntry!) as Record<string, unknown>;
    expect(Object.keys(parsedEnvelope).sort()).toEqual(["expiresAt", "value"]);
    const cachedValue = parsedEnvelope.value as Record<string, unknown>;
    expect(Object.keys(cachedValue).sort()).toEqual([...ALLOWED_STATS_OK_KEYS].sort());
    for (const fieldValue of Object.values(cachedValue)) {
      expect(["string", "number", "boolean"]).toContain(typeof fieldValue);
    }

    // 2. Every misleading / privacy-leaking / contradictory Redis record must be rejected and trigger RPC fallback.
    const valid = makeValidRedisStats();
    const validExpiry = nowMs + 60_000;
    const replacedKey = { ...valid } as Record<string, unknown>;
    delete replacedKey.partial;
    replacedKey.vaults = [vault1];

    const misleadingEntries: Array<[string, string]> = [
      ["extra vault list inside value", JSON.stringify({ value: { ...valid, vaults: [vault1] }, expiresAt: validExpiry })],
      ["extra member list inside value", JSON.stringify({ value: { ...valid, members: [MEMBER_1] }, expiresAt: validExpiry })],
      ["extra invite code inside value", JSON.stringify({ value: { ...valid, inviteCode: "secret-invite" }, expiresAt: validExpiry })],
      ["extra per-member amounts inside value", JSON.stringify({ value: { ...valid, perMemberAmounts: { [MEMBER_1]: "100" } }, expiresAt: validExpiry })],
      ["14 keys with forbidden key replacing allowed key", JSON.stringify({ value: replacedKey, expiresAt: validExpiry })],
      ["extra forbidden field on outer cache envelope", JSON.stringify({ value: valid, expiresAt: validExpiry, vaults: [vault1] })],
      ["wrong network (devnet)", JSON.stringify({ value: { ...valid, network: "devnet" }, expiresAt: validExpiry })],
      ["wrong network (mainnet)", JSON.stringify({ value: { ...valid, network: "mainnet" }, expiresAt: validExpiry })],
      ["contradictory circlesCompleted > circlesStarted", JSON.stringify({ value: { ...valid, circlesStarted: 1, circlesCompleted: 2 }, expiresAt: validExpiry })],
      ["contradictory circlesStarted > circlesCreated", JSON.stringify({ value: { ...valid, circlesCreated: 1, circlesStarted: 2 }, expiresAt: validExpiry })],
      ["contradictory paymentsMade sum", JSON.stringify({ value: { ...valid, paymentsMade: 99 }, expiresAt: validExpiry })],
      ["mismatched totalPaidOutBaseUnits vs totalPaidOutUsdc", JSON.stringify({ value: { ...valid, totalPaidOutBaseUnits: "10000000", totalPaidOutUsdc: "999" }, expiresAt: validExpiry })],
      ["non-canonical base units with leading zeros", JSON.stringify({ value: { ...valid, totalPaidOutBaseUnits: "010000000", totalPaidOutUsdc: "10" }, expiresAt: validExpiry })],
      ["negative numeric field", JSON.stringify({ value: { ...valid, potsPaidOut: -1 }, expiresAt: validExpiry })],
      ["expired entry", JSON.stringify({ value: valid, expiresAt: nowMs })],
      ["far-future expiry past clock-skew allowance", JSON.stringify({ value: valid, expiresAt: nowMs + STATS_CACHE_TTL_MS + STATS_CACHE_CLOCK_SKEW_MS + 1 })],
      ["malformed JSON", "{not-json"],
    ];

    const getEventsSpy = vi.spyOn(chain, "getEvents");
    for (const [label, poisoned] of misleadingEntries) {
      resetStatsCacheForTests();
      storedRedisEntry = poisoned;
      const callsBefore = getEventsSpy.mock.calls.length;

      const recovered = await handleStatsGet(makeRequest("203.0.113.42"), {
        env,
        limiter: new MemoryRateLimiter(),
        rpc: chain,
        nowMs,
        getLatestBlock: async () => ({ blockNumber: 150, timestamp: 1_900_000_500 }),
      });

      expect(recovered.status, label).toBe(200);
      // Must have ignored the misleading Redis record and re-scanned RPC (1 factory + 2 vaults = 3 calls).
      expect(getEventsSpy.mock.calls.length - callsBefore, label).toBe(3);
      const recoveredRaw = await recovered.text();
      const recoveredJson = JSON.parse(recoveredRaw) as Record<string, unknown>;
      expect(Object.keys(recoveredJson).sort(), label).toEqual([...ALLOWED_STATS_OK_KEYS].sort());
      expect(recoveredRaw, label).not.toMatch(/0x[0-9a-fA-F]+/);
      expect(recoveredJson.asOfBlock, label).toBe(150);
    }
  });
});
