// Server-only on-chain aggregate stats reader, cache, and route handler (R7 8c).
// RED LINE 4: returns ONLY aggregate totals — never vault, organizer or member addresses,
// circle names, per-circle numbers, or lists of any kind.
import { NextResponse } from "next/server";
import { setBoundedMap } from "./boundedMap";
import { FeltReader } from "./chain/codec";
import {
  normalizeFelt,
  readChainConfig,
  sameFelt,
  type ChainConfig,
} from "./chain/config";
import {
  createChainRpc,
  createRpcProvider,
  selectorOf,
  withChainGuard,
  type ChainRpc,
} from "./chain/rpc";
import { CONTRACT_EVENTS } from "./contract/names";
import type { SupportedNetwork } from "./contract/network";
import { formatUsdcAmount } from "./dates";
import { runtimeEnv } from "./hostingPlatform";
import { getPaymasterClientKey } from "./paymasterHandler";
import { selectMetadataStore } from "./metadata/storeConfig";
import {
  clientBucketId,
  enforceRateLimit,
  type RateLimiter,
  type RateLimitRule,
} from "./rateLimit";

/** 5-minute in-memory cache TTL to protect RPC endpoints. */
export const STATS_CACHE_TTL_MS = 5 * 60 * 1000;

/** Maximum number of vaults scanned per refresh to bound server work. */
export const MAX_STATS_VAULTS = 200;

/** Max concurrent vault event scans per refresh. */
export const STATS_SCAN_CONCURRENCY = 5;

/** Per-IP rate limit for GET /api/stats. */
export const STATS_PER_IP: RateLimitRule = {
  scope: "stats:ip",
  limit: 30,
  windowSeconds: 60,
  sharedLimit: 2_000,
};

export const STATS_RPC_ERROR_MESSAGE =
  "Could not read on-chain stats right now. Please try again shortly.";

/** Exact allowlist of keys permitted in a 200 "ok" /api/stats JSON payload (Red Line 4). */
export const ALLOWED_STATS_OK_KEYS = [
  "status",
  "network",
  "circlesCreated",
  "circlesStarted",
  "circlesCompleted",
  "paymentsMade",
  "contributionsCount",
  "arrearsPaymentsCount",
  "potsPaidOut",
  "totalPaidOutBaseUnits",
  "totalPaidOutUsdc",
  "asOfBlock",
  "asOfTimestamp",
  "partial",
  "partialCircles",
  "partialActivity",
] as const;

/** Exact allowlist of keys permitted in a 200 "unavailable" /api/stats JSON payload. */
export const ALLOWED_STATS_UNAVAILABLE_KEYS = ["status", "reason"] as const;

export interface OnChainStatsOk {
  status: "ok";
  network: SupportedNetwork;
  circlesCreated: number;
  circlesStarted: number;
  circlesCompleted: number;
  /** Contributed + ArrearsPaid events across vaults registered by the pinned factory. */
  paymentsMade: number;
  contributionsCount: number;
  arrearsPaymentsCount: number;
  /** PayoutReleased event count across those vaults. */
  potsPaidOut: number;
  /** Exact sum of PayoutReleased u256 amounts in 6-decimal base units (decimal string). */
  totalPaidOutBaseUnits: string;
  /** Exact 6-decimal formatted USDC string (no floating-point math). */
  totalPaidOutUsdc: string;
  asOfBlock: number;
  asOfTimestamp: number;
  /**
   * True when `partialCircles` or `partialActivity` is true; at least some numbers
   * are then lower bounds.
   */
  partial: boolean;
  /** True only when the factory `CircleCreated` scan was truncated (XST-8). */
  partialCircles: boolean;
  /** True when the factory scan was truncated, MAX_STATS_VAULTS was reached, or any vault scan was truncated (XST-8). */
  partialActivity: boolean;
}

export interface OnChainStatsUnavailable {
  status: "unavailable";
  reason: "testnet_only";
}

export type OnChainStatsResponse = OnChainStatsOk | OnChainStatsUnavailable;

export interface LatestBlockInfo {
  blockNumber: number;
  timestamp: number;
}

export interface ComputeStatsOptions {
  rpc: ChainRpc;
  config: ChainConfig;
  getLatestBlock?: () => Promise<LatestBlockInfo>;
  maxVaults?: number;
  concurrency?: number;
  signal?: AbortSignal;
}

const SEL = {
  circleCreated: selectorOf(CONTRACT_EVENTS.circleCreated),
  started: selectorOf(CONTRACT_EVENTS.started),
  completed: selectorOf(CONTRACT_EVENTS.completed),
  contributed: selectorOf(CONTRACT_EVENTS.contributed),
  arrearsPaid: selectorOf(CONTRACT_EVENTS.arrearsPaid),
  payoutReleased: selectorOf(CONTRACT_EVENTS.payoutReleased),
};

const ZERO_FELT = "0x0";

async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
  options: { signal?: AbortSignal; onError?: (error: unknown) => void } = {}
): Promise<void> {
  options.signal?.throwIfAborted();
  if (items.length === 0) return;

  const limit = Math.max(1, Math.min(concurrency, items.length));
  let index = 0;
  let stopped = false;
  let hasFirstError = false;
  let firstError: unknown;

  const runners = Array.from({ length: limit }, async () => {
    while (!stopped && !options.signal?.aborted && index < items.length) {
      const current = index;
      index += 1;
      try {
        await worker(items[current]);
      } catch (error) {
        stopped = true;
        if (!hasFirstError) {
          hasFirstError = true;
          firstError = error;
          options.onError?.(error);
        }
        throw error;
      }
    }
  });

  try {
    await Promise.all(runners);
  } catch (error) {
    throw hasFirstError ? firstError : error;
  }
  options.signal?.throwIfAborted();
}

/**
 * Reads aggregate totals directly from the chain via a chain-guarded ChainRpc.
 * Only events whose `fromAddress` is a vault emitted by the configured factory's
 * `CircleCreated` events are counted; lookalike contracts are ignored.
 */
export async function computeOnChainStats(
  options: ComputeStatsOptions
): Promise<OnChainStatsOk> {
  return computeOnChainStatsInternal(options);
}

interface VaultStatsState {
  started: boolean;
  completed: boolean;
  releasedRounds: Set<string>;
}

/**
 * In-process incremental scan cursor for /api/stats (A-6).
 * Strictly server-local memory: NEVER serialized to Redis or returned by any HTTP route (Red Line 4).
 */
interface StatsCheckpoint {
  asOfBlock: number;
  asOfTimestamp: number;
  vaults: Map<string, VaultStatsState>;
  circlesStarted: number;
  circlesCompleted: number;
  contributionsCount: number;
  arrearsPaymentsCount: number;
  potsPaidOut: number;
  totalPaidOut: bigint;
}

function buildStatsResponse(
  network: SupportedNetwork,
  totals: {
    circlesCreated: number;
    circlesStarted: number;
    circlesCompleted: number;
    contributionsCount: number;
    arrearsPaymentsCount: number;
    potsPaidOut: number;
    totalPaidOut: bigint;
  },
  asOfBlock: number,
  asOfTimestamp: number,
  partialCircles: boolean,
  partialActivity: boolean
): OnChainStatsOk {
  const partial = partialCircles || partialActivity;
  return {
    status: "ok",
    network,
    circlesCreated: totals.circlesCreated,
    circlesStarted: totals.circlesStarted,
    circlesCompleted: totals.circlesCompleted,
    paymentsMade: totals.contributionsCount + totals.arrearsPaymentsCount,
    contributionsCount: totals.contributionsCount,
    arrearsPaymentsCount: totals.arrearsPaymentsCount,
    potsPaidOut: totals.potsPaidOut,
    totalPaidOutBaseUnits: totals.totalPaidOut.toString(),
    totalPaidOutUsdc: formatUsdcAmount(totals.totalPaidOut),
    asOfBlock,
    asOfTimestamp,
    partial,
    partialCircles,
    partialActivity,
  };
}

function cloneCheckpointVaults(
  source: Map<string, VaultStatsState>
): Map<string, VaultStatsState> {
  const cloned = new Map<string, VaultStatsState>();
  for (const [vault, state] of source) {
    cloned.set(vault, {
      started: state.started,
      completed: state.completed,
      releasedRounds: new Set(state.releasedRounds),
    });
  }
  return cloned;
}

async function computeOnChainStatsInternal(
  options: ComputeStatsOptions,
  onError?: (error: unknown) => void,
  incremental?: {
    checkpoint?: StatsCheckpoint;
    onCheckpoint?: (next: StatsCheckpoint) => void;
  }
): Promise<OnChainStatsOk> {
  const {
    config,
    getLatestBlock,
    maxVaults = MAX_STATS_VAULTS,
    concurrency = STATS_SCAN_CONCURRENCY,
  } = options;

  if (config.network === "sepolia" && !config.deployBlock) {
    throw new Error("Sepolia stats require the factory deployment block.");
  }
  // Always enforce the chain-id guard so SN_MAIN can never be read.
  const guardedRpc = withChainGuard(options.rpc, config.network);
  const signal = options.signal;
  signal?.throwIfAborted();
  await guardedRpc.getChainId();
  signal?.throwIfAborted();

  const latestBlock: LatestBlockInfo | null = getLatestBlock
    ? await getLatestBlock()
    : null;
  signal?.throwIfAborted();
  const fallbackTimestamp = latestBlock
    ? latestBlock.timestamp
    : await guardedRpc.getBlockTimestamp();
  signal?.throwIfAborted();

  const factoryFromBlock = config.deployBlock ?? 0;
  const toBlock = latestBlock?.blockNumber;
  if (toBlock !== undefined && toBlock < factoryFromBlock) {
    throw new Error("The RPC has not reached the factory deployment block.");
  }

  const checkpoint = incremental?.checkpoint;
  if (checkpoint && latestBlock !== null && latestBlock.blockNumber === checkpoint.asOfBlock) {
    return buildStatsResponse(
      config.network,
      {
        circlesCreated: checkpoint.vaults.size,
        circlesStarted: checkpoint.circlesStarted,
        circlesCompleted: checkpoint.circlesCompleted,
        contributionsCount: checkpoint.contributionsCount,
        arrearsPaymentsCount: checkpoint.arrearsPaymentsCount,
        potsPaidOut: checkpoint.potsPaidOut,
        totalPaidOut: checkpoint.totalPaidOut,
      },
      checkpoint.asOfBlock,
      latestBlock.timestamp,
      false,
      false
    );
  }

  const vaultSelectors = [
    SEL.started,
    SEL.completed,
    SEL.contributed,
    SEL.arrearsPaid,
    SEL.payoutReleased,
  ];

  const runScan = async (isDelta: boolean): Promise<OnChainStatsOk | null> => {
    const scanFromBlock = isDelta ? checkpoint!.asOfBlock + 1 : factoryFromBlock;
    const factoryScan = await guardedRpc.getEvents({
      address: config.factoryAddress,
      keys: [[SEL.circleCreated]],
      fromBlock: scanFromBlock,
      toBlock,
    });
    signal?.throwIfAborted();

    // D-6 / XST-8: track factory truncation separately from vault cap / vault truncation
    // so an exact circlesCreated count is not labelled "at least" when only MAX_STATS_VAULTS is hit.
    const partialCircles = factoryScan.truncated;
    let partialActivity = partialCircles;
    let sawUnnumberedEvent = false;
    let maxEventBlock = latestBlock?.blockNumber ?? 0;

    const nextVaults: Map<string, VaultStatsState> = isDelta
      ? cloneCheckpointVaults(checkpoint!.vaults)
      : new Map();
    const newVaultStartBlock = new Map<string, number>();

    for (const event of factoryScan.events) {
      if (
        !sameFelt(event.fromAddress, config.factoryAddress) ||
        event.keys.length !== 3 ||
        !sameFelt(event.keys[0], SEL.circleCreated)
      ) {
        continue;
      }
      const vault = normalizeFelt(event.keys[2]);
      if (vault === ZERO_FELT) continue;
      const blockNum =
        typeof event.blockNumber === "number" && event.blockNumber >= 0
          ? event.blockNumber
          : undefined;
      if (blockNum === undefined) {
        if (isDelta) return null;
        sawUnnumberedEvent = true;
      } else {
        // Events outside the requested range (an RPC that ignores fromBlock/toBlock) are
        // dropped in both modes: a full scan that counted an event past toBlock would store it
        // in the checkpoint and the next delta scan would count it a second time.
        if ((isDelta && blockNum < scanFromBlock) || (toBlock !== undefined && blockNum > toBlock)) {
          continue;
        }
        if (blockNum > maxEventBlock) {
          maxEventBlock = blockNum;
        }
      }
      if (isDelta && nextVaults.has(vault)) {
        continue;
      }
      const startBlock =
        blockNum !== undefined ? Math.max(factoryFromBlock, blockNum) : factoryFromBlock;
      const prev = newVaultStartBlock.get(vault);
      if (prev === undefined || startBlock < prev) {
        newVaultStartBlock.set(vault, startBlock);
      }
    }

    const existingCount = isDelta ? nextVaults.size : 0;
    const circlesCreated = existingCount + newVaultStartBlock.size;
    const remainingCapacity = Math.max(0, maxVaults - existingCount);

    let newVaultsToScan = Array.from(newVaultStartBlock.entries());
    if (newVaultsToScan.length > remainingCapacity) {
      partialActivity = true;
      newVaultsToScan = newVaultsToScan.slice(0, remainingCapacity);
    }

    const existingVaultsToScan: Array<[string, number]> = isDelta
      ? Array.from(nextVaults.keys(), (vault) => [vault, scanFromBlock])
      : [];
    const vaultsToScan = isDelta
      ? [...existingVaultsToScan, ...newVaultsToScan]
      : newVaultsToScan;

    let circlesStarted = isDelta ? checkpoint!.circlesStarted : 0;
    let circlesCompleted = isDelta ? checkpoint!.circlesCompleted : 0;
    let contributionsCount = isDelta ? checkpoint!.contributionsCount : 0;
    let arrearsPaymentsCount = isDelta ? checkpoint!.arrearsPaymentsCount : 0;
    let potsPaidOut = isDelta ? checkpoint!.potsPaidOut : 0;
    let totalPaidOut = isDelta ? checkpoint!.totalPaidOut : BigInt(0);

    for (const [vault] of newVaultsToScan) {
      if (!nextVaults.has(vault)) {
        nextVaults.set(vault, {
          started: false,
          completed: false,
          releasedRounds: new Set<string>(),
        });
      }
    }

    await runWithConcurrency(
      vaultsToScan,
      concurrency,
      async ([vault, fromBlock]) => {
        signal?.throwIfAborted();
        if (isDelta && sawUnnumberedEvent) return;
        const scan = await guardedRpc.getEvents({
          address: vault,
          keys: [vaultSelectors],
          fromBlock,
          toBlock,
        });
        signal?.throwIfAborted();
        if (isDelta && sawUnnumberedEvent) return;
        if (scan.truncated) {
          partialActivity = true;
        }
        // XST-1: the C-01 top-up can emit a second PayoutReleased for an already-settled round,
        // so pots are counted as unique rounds per vault. Similarly, each vault can start and
        // complete at most once even if an RPC replays duplicate events.
        let state = nextVaults.get(vault);
        if (!state) {
          state = { started: false, completed: false, releasedRounds: new Set<string>() };
          nextVaults.set(vault, state);
        }
        for (const event of scan.events) {
          // Strictly ignore events from any contract other than this factory-registered vault.
          if (!sameFelt(event.fromAddress, vault) || event.keys.length === 0) {
            continue;
          }
          const blockNum =
            typeof event.blockNumber === "number" && event.blockNumber >= 0
              ? event.blockNumber
              : undefined;
          if (blockNum === undefined) {
            sawUnnumberedEvent = true;
            if (isDelta) return;
          } else {
            if ((isDelta && blockNum < fromBlock) || (toBlock !== undefined && blockNum > toBlock)) {
              continue;
            }
            if (blockNum > maxEventBlock) {
              maxEventBlock = blockNum;
            }
          }
          const selector = normalizeFelt(event.keys[0]);
          if (selector === SEL.started) {
            if (event.keys.length === 1 && event.data.length === 1 && !state.started) {
              state.started = true;
              circlesStarted += 1;
            }
          } else if (selector === SEL.completed) {
            if (event.keys.length === 1 && !state.completed) {
              state.completed = true;
              circlesCompleted += 1;
            }
          } else if (selector === SEL.contributed) {
            if (event.keys.length === 3 && event.data.length === 2) {
              contributionsCount += 1;
            }
          } else if (selector === SEL.arrearsPaid) {
            if (event.keys.length === 3 && event.data.length === 2) {
              arrearsPaymentsCount += 1;
            }
          } else if (selector === SEL.payoutReleased) {
            if (event.keys.length === 2 && event.data.length === 3) {
              const reader = new FeltReader(event.data);
              // Recipient is discarded immediately and never stored or returned.
              reader.address("recipient");
              const amount = reader.u256("amount");
              const roundKey = normalizeFelt(event.keys[1]);
              if (!state.releasedRounds.has(roundKey)) {
                state.releasedRounds.add(roundKey);
                potsPaidOut += 1;
              }
              totalPaidOut += amount;
            }
          }
        }
      },
      { signal, onError }
    );

    if (isDelta && sawUnnumberedEvent) {
      return null;
    }

    const asOfBlock = latestBlock ? latestBlock.blockNumber : maxEventBlock;
    const asOfTimestamp = latestBlock ? latestBlock.timestamp : fallbackTimestamp;
    const partial = partialCircles || partialActivity;

    if (!partial && latestBlock !== null && !sawUnnumberedEvent && incremental?.onCheckpoint) {
      incremental.onCheckpoint({
        asOfBlock,
        asOfTimestamp,
        vaults: nextVaults,
        circlesStarted,
        circlesCompleted,
        contributionsCount,
        arrearsPaymentsCount,
        potsPaidOut,
        totalPaidOut,
      });
    }

    return buildStatsResponse(
      config.network,
      {
        circlesCreated,
        circlesStarted,
        circlesCompleted,
        contributionsCount,
        arrearsPaymentsCount,
        potsPaidOut,
        totalPaidOut,
      },
      asOfBlock,
      asOfTimestamp,
      partialCircles,
      partialActivity
    );
  };

  const canDelta = Boolean(
    checkpoint && latestBlock !== null && latestBlock.blockNumber > checkpoint.asOfBlock
  );
  if (canDelta) {
    const deltaResult = await runScan(true);
    if (deltaResult !== null) return deltaResult;
    signal?.throwIfAborted();
  }
  return (await runScan(false))!;
}

interface CacheEntry {
  value: OnChainStatsOk;
  expiresAt: number;
}

type RedisStatsStore = Extract<ReturnType<typeof selectMetadataStore>, { kind: "redis" }>;

async function redisStatsCommand(store: RedisStatsStore, args: string[], signal?: AbortSignal): Promise<unknown> {
  const requestTimeout = AbortSignal.timeout(1500);
  try {
    const response = await fetch(store.url.replace(/\/+$/, ""), {
      method: "POST",
      headers: { authorization: `Bearer ${store.token}`, "content-type": "application/json" },
      body: JSON.stringify(args),
      cache: "no-store",
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, requestTimeout]) : requestTimeout,
    });
    if (!response.ok) return null;
    const payload: unknown = await response.json();
    return payload && typeof payload === "object" && "result" in payload ? payload.result : null;
  } catch {
    // Stats are still available from the RPC if the optional shared cache fails.
    return null;
  }
}

/**
 * Clock-skew allowance for shared cache entries: a serverless instance slightly behind the writer
 * still accepts a fresh entry (R12 F-07, from PR #14).
 */
export const STATS_CACHE_CLOCK_SKEW_MS = 60_000;

function parseStatsCacheEntry(raw: unknown, nowMs: number): CacheEntry | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const envelope = parsed as Record<string, unknown>;
    const envelopeKeys = Object.keys(envelope);
    if (
      envelopeKeys.length !== 2 ||
      !Object.hasOwn(envelope, "value") ||
      !Object.hasOwn(envelope, "expiresAt")
    ) {
      return null;
    }
    const { value: rawValue, expiresAt } = envelope;
    if (
      typeof expiresAt !== "number" ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt <= nowMs ||
      expiresAt > nowMs + STATS_CACHE_TTL_MS + STATS_CACHE_CLOCK_SKEW_MS
    ) {
      return null;
    }
    if (!rawValue || typeof rawValue !== "object" || Array.isArray(rawValue)) return null;
    const value = rawValue as Record<string, unknown>;
    if (
      value.status !== "ok" ||
      value.network !== "sepolia" ||
      typeof value.partial !== "boolean" ||
      typeof value.partialCircles !== "boolean" ||
      typeof value.partialActivity !== "boolean" ||
      Object.keys(value).length !== ALLOWED_STATS_OK_KEYS.length
    ) {
      return null;
    }
    for (const key of ALLOWED_STATS_OK_KEYS) {
      if (!Object.hasOwn(value, key)) return null;
      if (
        key === "status" ||
        key === "network" ||
        key === "partial" ||
        key === "partialCircles" ||
        key === "partialActivity"
      ) {
        continue;
      }
      const field = value[key];
      if (key === "totalPaidOutBaseUnits") {
        if (typeof field !== "string" || !/^\d{1,128}$/.test(field)) return null;
      } else if (key === "totalPaidOutUsdc") {
        if (typeof field !== "string" || !/^\d{1,128}(?:\.\d{1,6})?$/.test(field)) return null;
      } else if (typeof field !== "number" || !Number.isSafeInteger(field) || field < 0) {
        return null;
      }
    }
    const baseUnits = BigInt(value.totalPaidOutBaseUnits as string);
    if (
      baseUnits.toString() !== value.totalPaidOutBaseUnits ||
      formatUsdcAmount(baseUnits) !== value.totalPaidOutUsdc
    ) {
      return null;
    }
    const typed: OnChainStatsOk = {
      status: "ok",
      network: "sepolia",
      circlesCreated: value.circlesCreated as number,
      circlesStarted: value.circlesStarted as number,
      circlesCompleted: value.circlesCompleted as number,
      paymentsMade: value.paymentsMade as number,
      contributionsCount: value.contributionsCount as number,
      arrearsPaymentsCount: value.arrearsPaymentsCount as number,
      potsPaidOut: value.potsPaidOut as number,
      totalPaidOutBaseUnits: value.totalPaidOutBaseUnits as string,
      totalPaidOutUsdc: value.totalPaidOutUsdc as string,
      asOfBlock: value.asOfBlock as number,
      asOfTimestamp: value.asOfTimestamp as number,
      partial: value.partial as boolean,
      partialCircles: value.partialCircles as boolean,
      partialActivity: value.partialActivity as boolean,
    };
    // An entry whose totals or partial flags contradict each other is not served (R12 F-07, XST-8).
    if (
      typed.circlesCompleted > typed.circlesStarted ||
      typed.circlesStarted > typed.circlesCreated ||
      typed.contributionsCount + typed.arrearsPaymentsCount !== typed.paymentsMade ||
      typed.partial !== (typed.partialCircles || typed.partialActivity) ||
      (typed.partialCircles && !typed.partialActivity)
    ) {
      return null;
    }
    return { value: typed, expiresAt };
  } catch {
    return null;
  }
}

/** Upper bound on in-memory stats cache and checkpoint entries. */
export const MAX_STATS_CACHE_ENTRIES = 16;

const statsCache = new Map<string, CacheEntry>();
const statsCheckpoints = new Map<string, StatsCheckpoint>();
const statsInFlight = new Map<string, Promise<OnChainStatsOk>>();

/** Upper bound on one full /api/stats scan so statsInFlight can never wedge permanently. */
export const STATS_SCAN_TIMEOUT_MS = 20_000;

/** Test-only: clears the in-memory stats cache, checkpoints, and in-flight map. */
export function resetStatsCacheForTests(): void {
  statsCache.clear();
  statsCheckpoints.clear();
  statsInFlight.clear();
}

export async function getCachedOnChainStats(
  cacheKey: string,
  loader: (signal: AbortSignal) => Promise<OnChainStatsOk>,
  options: { nowMs?: number; ttlMs?: number; timeoutMs?: number; sharedStore?: RedisStatsStore } = {}
): Promise<OnChainStatsOk> {
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? STATS_CACHE_TTL_MS;
  const timeoutMs = options.timeoutMs ?? STATS_SCAN_TIMEOUT_MS;

  const hit = statsCache.get(cacheKey);
  if (hit && nowMs < hit.expiresAt) {
    return hit.value;
  }

  const existing = statsInFlight.get(cacheKey);
  if (existing) {
    return existing;
  }

  const sharedStore = options.sharedStore;
  const redisKey = `altinginibe:stats:v1:${cacheKey}`;
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error("On-chain stats scan timed out.");
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });
  const work = (async () => {
    try {
      if (sharedStore) {
        const shared = parseStatsCacheEntry(
          await redisStatsCommand(sharedStore, ["GET", redisKey], signal),
          nowMs
        );
        signal.throwIfAborted();
        if (shared) {
          setBoundedMap(statsCache, cacheKey, shared, MAX_STATS_CACHE_ENTRIES);
          return shared.value;
        }
      }
      const value = await loader(signal);
      signal.throwIfAborted();
      const entry = { value, expiresAt: nowMs + ttlMs };
      if (sharedStore) {
        // One refresh may outlast another server instance's lock-free scan.
        // NX prevents a slower instance from overwriting an already published value.
        await redisStatsCommand(
          sharedStore,
          ["SET", redisKey, JSON.stringify(entry), "PX", String(ttlMs), "NX"],
          signal
        );
        signal.throwIfAborted();
      }
      setBoundedMap(statsCache, cacheKey, entry, MAX_STATS_CACHE_ENTRIES);
      return value;
    } catch (error) {
      if (!signal.aborted) {
        controller.abort(error);
      }
      throw error;
    }
  })();
  const promise = Promise.race([work, deadline]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
    if (statsInFlight.get(cacheKey) === promise) {
      statsInFlight.delete(cacheKey);
    }
  });
  // Suppress unhandled rejection if work settles after the timeout already rejected callers.
  void work.catch(() => undefined);
  statsInFlight.set(cacheKey, promise);
  return promise;
}

export interface StatsHandlerOptions {
  env?: Record<string, string | undefined>;
  limiter?: RateLimiter;
  nowMs?: number;
  ttlMs?: number;
  rpc?: ChainRpc;
  getLatestBlock?: () => Promise<LatestBlockInfo>;
  maxVaults?: number;
}

function isMockWalletMode(env: Record<string, string | undefined>): boolean {
  const raw = env.NEXT_PUBLIC_WALLET_MODE?.trim().toLowerCase();
  return !raw || raw === "mock";
}

function defaultProductionReader(config: ChainConfig, signal: AbortSignal): {
  rpc: ChainRpc;
  getLatestBlock: () => Promise<LatestBlockInfo>;
} {
  const provider = createRpcProvider(config.rpcUrl, signal);
  const guardedRpc = withChainGuard(createChainRpc(provider), config.network);
  return {
    rpc: guardedRpc,
    async getLatestBlock() {
      await guardedRpc.getChainId();
      const block = await provider.getBlock("latest");
      return {
        blockNumber: Number(block.block_number),
        timestamp: Number(block.timestamp),
      };
    },
  };
}

/**
 * Handler for GET /api/stats.
 * Enforces per-IP rate limiting, mock/unconfigured handling, 5-minute in-memory caching
 * with single in-flight coalescing, shared Redis caching on Sepolia, and fail-closed 503
 * with no numbers on RPC errors.
 */
export async function handleStatsGet(
  request: Request,
  options: StatsHandlerOptions = {}
): Promise<Response> {
  const env = options.env ?? runtimeEnv();
  const limited = await enforceRateLimit(
    [
      {
        rule: STATS_PER_IP,
        id: clientBucketId(getPaymasterClientKey(request, env)),
      },
    ],
    { limiter: options.limiter, nowMs: options.nowMs }
  );
  if (limited) return limited;

  if (isMockWalletMode(env)) {
    const unavailable: OnChainStatsUnavailable = {
      status: "unavailable",
      reason: "testnet_only",
    };
    return NextResponse.json(unavailable, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  }

  let config: ChainConfig | null;
  try {
    config = readChainConfig(env);
  } catch {
    return NextResponse.json(
      { error: STATS_RPC_ERROR_MESSAGE },
      { status: 503, headers: { "cache-control": "no-store" } }
    );
  }

  if (!config) {
    const unavailable: OnChainStatsUnavailable = {
      status: "unavailable",
      reason: "testnet_only",
    };
    return NextResponse.json(unavailable, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  }

  const cacheKey = `${config.network}:${config.factoryAddress}:${config.deployBlock ?? 0}:${options.maxVaults ?? MAX_STATS_VAULTS}`;
  const selectedStore = selectMetadataStore(env);
  const sharedStore = config.network === "sepolia" && selectedStore.kind === "redis" ? selectedStore : undefined;

  try {
    const stats = await getCachedOnChainStats(
      cacheKey,
      (signal) => {
        const scanAbort = new AbortController();
        const scanSignal = AbortSignal.any([signal, scanAbort.signal]);
        const reader = options.rpc
          ? { rpc: options.rpc, getLatestBlock: options.getLatestBlock }
          : defaultProductionReader(config, scanSignal);
        return computeOnChainStatsInternal(
          {
            rpc: reader.rpc,
            config,
            getLatestBlock: reader.getLatestBlock,
            maxVaults: options.maxVaults,
            signal: scanSignal,
          },
          (error) => {
            if (!scanAbort.signal.aborted) {
              scanAbort.abort(error);
            }
          },
          {
            checkpoint: statsCheckpoints.get(cacheKey),
            onCheckpoint: (next) => {
              if (!scanSignal.aborted) {
                setBoundedMap(statsCheckpoints, cacheKey, next, MAX_STATS_CACHE_ENTRIES);
              }
            },
          }
        );
      },
      { nowMs: options.nowMs, ttlMs: options.ttlMs, sharedStore }
    );
    return NextResponse.json(stats, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { error: STATS_RPC_ERROR_MESSAGE },
      { status: 503, headers: { "cache-control": "no-store" } }
    );
  }
}
