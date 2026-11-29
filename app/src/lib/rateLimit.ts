// Server-only: shared request rate limits for /api/circles/** and /api/paymaster (R7 O-1, D-1).
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { runtimeEnv } from "./hostingPlatform";
import { selectMetadataStore } from "./metadata/storeConfig";

/**
 * Fixed-window rate limits. Every bucket key is `scope + id`, where id is a trusted client
 * IP (getPaymasterClientKey), a normalized vault address or a constant for an overall cap.
 * The id is hashed before it is used as a key, so raw IPs never reach Redis or logs.
 *
 * Limits are counted in Redis (Upstash / Vercel KV REST, the same pair the metadata store
 * uses) so they hold across serverless instances. Without Redis, or when a Redis call
 * fails, an in-memory limiter of the same shape takes over (per instance; logged once).
 */

/** Bucket id used when no trusted client IP is available (self-hosted, devnet, Playwright). */
export const SHARED_CLIENT_KEY = "shared";

export interface RateLimitRule {
  /** Stable bucket namespace, e.g. "circles:write:ip". */
  scope: string;
  /** Requests allowed per window for one id. */
  limit: number;
  windowSeconds: number;
  /**
   * Limit used when the id is SHARED_CLIENT_KEY. Every client without a trusted IP lands
   * in that single bucket, so it gets a generous cap instead of locking everyone out.
   */
  sharedLimit?: number;
}

/** Writes (register, claim, add code) per client IP per minute. */
export const METADATA_WRITE_PER_IP: RateLimitRule = {
  scope: "circles:write:ip",
  limit: 20,
  windowSeconds: 60,
  sharedLimit: 2_000,
};
/**
 * Writes per vault per minute. A 30-member circle joining at once needs about two writes
 * per member (unverified claim, then the verified re-claim after request_join).
 */
export const METADATA_WRITE_PER_VAULT: RateLimitRule = {
  scope: "circles:write:vault",
  limit: 60,
  windowSeconds: 60,
};
/** Invite-code view reads per client IP per minute. */
export const METADATA_VIEW_PER_IP: RateLimitRule = {
  scope: "circles:view:ip",
  limit: 60,
  windowSeconds: 60,
  sharedLimit: 5_000,
};
/** Paymaster proxy calls per client IP per minute (same as the handler's in-memory limit). */
export const PAYMASTER_PER_IP: RateLimitRule = {
  scope: "paymaster:ip",
  limit: 30,
  windowSeconds: 60,
  sharedLimit: 2_000,
};
/** Paymaster proxy calls per minute across all clients and all instances. */
export const PAYMASTER_OVERALL: RateLimitRule = {
  scope: "paymaster:overall",
  limit: 120,
  windowSeconds: 60,
};
export const OVERALL_ID = "__overall__";

export interface RateLimitHit {
  rule: RateLimitRule;
  id: string;
}

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the longest refusing window ends (0 when allowed). */
  retryAfterSeconds: number;
}

export interface RateLimiter {
  /** Counts one request against every hit; refused if any bucket is over its limit. */
  consume(hits: readonly RateLimitHit[], nowMs?: number): Promise<RateLimitResult>;
}

export function effectiveLimit(hit: RateLimitHit): number {
  return hit.id === SHARED_CLIENT_KEY && hit.rule.sharedLimit !== undefined
    ? hit.rule.sharedLimit
    : hit.rule.limit;
}

function windowIndex(rule: RateLimitRule, nowMs: number): number {
  return Math.floor(nowMs / 1000 / rule.windowSeconds);
}

function windowEndsInSeconds(rule: RateLimitRule, nowMs: number): number {
  const endMs = (windowIndex(rule, nowMs) + 1) * rule.windowSeconds * 1000;
  return Math.max(1, Math.ceil((endMs - nowMs) / 1000));
}

export const RATE_LIMIT_KEY_PREFIX = "altinginibe:v1:rl:";

/** Redis / map key for one bucket in the current window. The id is hashed (no raw IPs). */
export function bucketKey(hit: RateLimitHit, nowMs: number): string {
  const digest = createHash("sha256").update(hit.id).digest("hex").slice(0, 32);
  return `${RATE_LIMIT_KEY_PREFIX}${hit.rule.scope}:${digest}:${windowIndex(hit.rule, nowMs)}`;
}

function verdict(hits: readonly RateLimitHit[], counts: readonly number[], nowMs: number): RateLimitResult {
  let retryAfterSeconds = 0;
  hits.forEach((hit, i) => {
    if (counts[i] > effectiveLimit(hit)) {
      retryAfterSeconds = Math.max(retryAfterSeconds, windowEndsInSeconds(hit.rule, nowMs));
    }
  });
  return { allowed: retryAfterSeconds === 0, retryAfterSeconds };
}

/** Upper bound on live buckets per instance; the oldest are dropped beyond it. */
export const MEMORY_MAX_BUCKETS = 50_000;

/** Per-instance fixed-window limiter. Expired buckets are pruned as it goes. */
export class MemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, { count: number; expiresAt: number }>();
  private calls = 0;

  constructor(private readonly maxBuckets = MEMORY_MAX_BUCKETS) {}

  get size(): number {
    return this.buckets.size;
  }

  private prune(nowMs: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.expiresAt <= nowMs) this.buckets.delete(key);
    }
    // Map iterates in insertion order: drop the oldest buckets if still too many.
    for (const key of this.buckets.keys()) {
      if (this.buckets.size <= this.maxBuckets) break;
      this.buckets.delete(key);
    }
  }

  async consume(hits: readonly RateLimitHit[], nowMs = Date.now()): Promise<RateLimitResult> {
    this.calls += 1;
    if (this.calls % 256 === 0 || this.buckets.size >= this.maxBuckets) this.prune(nowMs);
    const counts = hits.map((hit) => {
      const key = bucketKey(hit, nowMs);
      const current = this.buckets.get(key);
      if (current && current.expiresAt > nowMs) {
        current.count += 1;
        return current.count;
      }
      const expiresAt = (windowIndex(hit.rule, nowMs) + 1) * hit.rule.windowSeconds * 1000;
      this.buckets.set(key, { count: 1, expiresAt });
      return 1;
    });
    return verdict(hits, counts, nowMs);
  }
}

const REDIS_TIMEOUT_MS = 2_000;

export class RateLimitStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RateLimitStoreError";
  }
}

export interface RedisRateLimiterOptions {
  url: string;
  token: string;
  fetch?: typeof fetch;
  /** Used for this call when Redis fails. */
  fallback?: RateLimiter;
  log?: (message: string) => void;
}

export const REDIS_FALLBACK_WARNING =
  "[rateLimit] Redis rate limit unavailable; using per-instance in-memory limits";

/**
 * Redis REST limiter: one /pipeline call with INCR + EXPIRE NX per bucket. The window
 * index is part of the key, so EXPIRE NX only sets the TTL on the first hit and the key
 * disappears by itself after the window. Any Redis failure falls back to the in-memory
 * limiter for that request (never fail-open); the warning is logged once per process and
 * never contains the URL, token or response.
 */
export class RedisRateLimiter implements RateLimiter {
  private readonly url: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly fallback: RateLimiter;
  private readonly log: (message: string) => void;
  private warned = false;

  constructor(options: RedisRateLimiterOptions) {
    this.url = options.url.replace(/\/+$/, "");
    this.token = options.token;
    this.fetchImpl = options.fetch ?? fetch;
    this.fallback = options.fallback ?? new MemoryRateLimiter();
    this.log = options.log ?? console.warn;
  }

  private async pipeline(commands: string[][]): Promise<unknown[]> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.url}/pipeline`, {
        method: "POST",
        headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
        body: JSON.stringify(commands),
        cache: "no-store",
        signal: AbortSignal.timeout(REDIS_TIMEOUT_MS),
      });
    } catch {
      throw new RateLimitStoreError("rate limit pipeline request failed (network error)");
    }
    if (!response.ok) throw new RateLimitStoreError(`rate limit pipeline failed with HTTP ${response.status}`);
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new RateLimitStoreError("rate limit pipeline returned malformed JSON");
    }
    if (!Array.isArray(payload) || payload.length !== commands.length) {
      throw new RateLimitStoreError("rate limit pipeline returned an unexpected shape");
    }
    return payload.map((entry) => {
      if (!entry || typeof entry !== "object" || "error" in entry || !("result" in entry)) {
        throw new RateLimitStoreError("rate limit pipeline command failed");
      }
      return (entry as { result: unknown }).result;
    });
  }

  async consume(hits: readonly RateLimitHit[], nowMs = Date.now()): Promise<RateLimitResult> {
    if (hits.length === 0) return { allowed: true, retryAfterSeconds: 0 };
    const commands: string[][] = [];
    for (const hit of hits) {
      const key = bucketKey(hit, nowMs);
      commands.push(["INCR", key], ["EXPIRE", key, String(hit.rule.windowSeconds + 1), "NX"]);
    }
    try {
      const results = await this.pipeline(commands);
      const counts = hits.map((_, i) => {
        const value = Number(results[i * 2]);
        if (!Number.isInteger(value) || value < 1) {
          throw new RateLimitStoreError("rate limit INCR returned an unexpected value");
        }
        return value;
      });
      return verdict(hits, counts, nowMs);
    } catch (err) {
      if (!(err instanceof RateLimitStoreError)) throw err;
      if (!this.warned) {
        this.warned = true;
        this.log(REDIS_FALLBACK_WARNING);
      }
      return this.fallback.consume(hits, nowMs);
    }
  }
}

type Env = Record<string, string | undefined>;

/** Redis when the metadata store's Redis pair is configured, else in-memory. */
export function createRateLimiter(
  env: Env,
  options: { fetch?: typeof fetch; log?: (message: string) => void } = {}
): RateLimiter {
  const selection = selectMetadataStore(env);
  if (selection.kind === "redis") {
    return new RedisRateLimiter({ url: selection.url, token: selection.token, ...options });
  }
  return new MemoryRateLimiter();
}

let shared: RateLimiter | null = null;

/** Process-wide limiter used by the API routes. */
export function getRateLimiter(): RateLimiter {
  shared ??= createRateLimiter(runtimeEnv());
  return shared;
}

/** Test-only: replaces (or resets with null) the process-wide limiter. */
export function setRateLimiterForTests(limiter: RateLimiter | null): void {
  shared = limiter;
}

export const DEFAULT_RATE_LIMIT_ERROR = "Too many requests. Try again later.";

/**
 * Runs the hits through the shared limiter. Returns a 429 JSON response with Retry-After
 * when refused, or null when the request may continue.
 */
export async function enforceRateLimit(
  hits: readonly RateLimitHit[],
  options: { limiter?: RateLimiter; error?: string; nowMs?: number } = {}
): Promise<Response | null> {
  const result = await (options.limiter ?? getRateLimiter()).consume(hits, options.nowMs);
  if (result.allowed) return null;
  return NextResponse.json(
    { error: options.error ?? DEFAULT_RATE_LIMIT_ERROR },
    {
      status: 429,
      headers: { "retry-after": String(result.retryAfterSeconds), "cache-control": "no-store" },
    }
  );
}
