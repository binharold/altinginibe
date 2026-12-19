// Server-only on-chain aggregate stats reader, cache, and route handler (R7 8c).
// RED LINE 4: returns ONLY aggregate totals — never vault, organizer or member addresses,
// circle names, per-circle numbers, or lists of any kind.
import { NextResponse } from "next/server";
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
   * True when MAX_STATS_VAULTS was reached or any event scan reported `truncated`
   * (ChainRpc page bound, D-6); numbers are then lower bounds.
   */
  partial: boolean;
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

async function computeOnChainStatsInternal(
  options: ComputeStatsOptions,
  onError?: (error: unknown) => void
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
  const factoryScan = await guardedRpc.getEvents({
    address: config.factoryAddress,
    keys: [[SEL.circleCreated]],
    fromBlock: factoryFromBlock,
    toBlock,
  });
  signal?.throwIfAborted();
  const factoryEvents = factoryScan.events;

  // D-6: the RPC layer reports an explicit truncation flag; use it instead of a count heuristic.
  let partial = factoryScan.truncated;
  let maxEventBlock = latestBlock?.blockNumber ?? 0;

  // Deduplicate vaults by normalized address; record each vault's earliest known block.
  const vaultStartBlock = new Map<string, number>();
  for (const event of factoryEvents) {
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
    if (blockNum !== undefined && blockNum > maxEventBlock) {
      maxEventBlock = blockNum;
    }
    const startBlock =
      blockNum !== undefined ? Math.max(factoryFromBlock, blockNum) : factoryFromBlock;
    const prev = vaultStartBlock.get(vault);
    if (prev === undefined || startBlock < prev) {
      vaultStartBlock.set(vault, startBlock);
    }
  }

  const allVaults = Array.from(vaultStartBlock.entries());
  const circlesCreated = allVaults.length;

  let vaultsToScan = allVaults;
  if (allVaults.length > maxVaults) {
    partial = true;
    vaultsToScan = allVaults.slice(0, maxVaults);
  }

  const vaultSelectors = [
    SEL.started,
    SEL.completed,
    SEL.contributed,
    SEL.arrearsPaid,
    SEL.payoutReleased,
  ];

  let circlesStarted = 0;
  let circlesCompleted = 0;
  let contributionsCount = 0;
  let arrearsPaymentsCount = 0;
  let potsPaidOut = 0;
  let totalPaidOut = BigInt(0);

  await runWithConcurrency(
    vaultsToScan,
    concurrency,
    async ([vault, fromBlock]) => {
      signal?.throwIfAborted();
      const scan = await guardedRpc.getEvents({
        address: vault,
        keys: [vaultSelectors],
        fromBlock,
        toBlock,
      });
      signal?.throwIfAborted();
      if (scan.truncated) {
        partial = true;
      }
      // XST-1: the C-01 top-up can emit a second PayoutReleased for an already-settled round,
      // so pots are counted as unique rounds per vault. Similarly, each vault can start and
      // complete at most once even if an RPC replays duplicate events.
      const releasedRounds = new Set<string>();
      let vaultStarted = false;
      let vaultCompleted = false;
      const events = scan.events;
      for (const event of events) {
        // Strictly ignore events from any contract other than this factory-registered vault.
        if (!sameFelt(event.fromAddress, vault) || event.keys.length === 0) {
          continue;
        }
        if (
          typeof event.blockNumber === "number" &&
          event.blockNumber > maxEventBlock
        ) {
          maxEventBlock = event.blockNumber;
        }
        const selector = normalizeFelt(event.keys[0]);
        if (selector === SEL.started) {
          if (event.keys.length === 1 && event.data.length === 1 && !vaultStarted) {
            vaultStarted = true;
            circlesStarted += 1;
          }
        } else if (selector === SEL.completed) {
          if (event.keys.length === 1 && !vaultCompleted) {
            vaultCompleted = true;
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
            releasedRounds.add(normalizeFelt(event.keys[1]));
            totalPaidOut += amount;
          }
        }
      }
      potsPaidOut += releasedRounds.size;
    },
    { signal, onError }
  );

  const asOfBlock = latestBlock ? latestBlock.blockNumber : maxEventBlock;
  const asOfTimestamp = latestBlock ? latestBlock.timestamp : fallbackTimestamp;

  return {
    status: "ok",
    network: config.network,
    circlesCreated,
    circlesStarted,
    circlesCompleted,
    paymentsMade: contributionsCount + arrearsPaymentsCount,
    contributionsCount,
    arrearsPaymentsCount,
    potsPaidOut,
    totalPaidOutBaseUnits: totalPaidOut.toString(),
    totalPaidOutUsdc: formatUsdcAmount(totalPaidOut),
    asOfBlock,
    asOfTimestamp,
    partial,
  };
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
      Object.keys(value).length !== ALLOWED_STATS_OK_KEYS.length
    ) {
      return null;
    }
    for (const key of ALLOWED_STATS_OK_KEYS) {
      if (!Object.hasOwn(value, key)) return null;
      if (key === "status" || key === "network" || key === "partial") continue;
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
    };
    // An entry whose totals contradict each other is not served (R12 F-07).
    if (
      typed.circlesCompleted > typed.circlesStarted ||
      typed.circlesStarted > typed.circlesCreated ||
      typed.contributionsCount + typed.arrearsPaymentsCount !== typed.paymentsMade
    ) {
      return null;
    }
    return { value: typed, expiresAt };
  } catch {
    return null;
  }
}

const statsCache = new Map<string, CacheEntry>();
const statsInFlight = new Map<string, Promise<OnChainStatsOk>>();

/** Upper bound on one full /api/stats scan so statsInFlight can never wedge permanently. */
export const STATS_SCAN_TIMEOUT_MS = 20_000;

/** Test-only: clears the in-memory stats cache and in-flight map. */
export function resetStatsCacheForTests(): void {
  statsCache.clear();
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
          statsCache.set(cacheKey, shared);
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
      statsCache.set(cacheKey, entry);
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
