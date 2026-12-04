// Server-only: shared request rate limits for /api/circles/** and /api/paymaster (R7 O-1, D-1).
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { CONTRACT_CONSTANTS } from "./contract/names";
import { isNetlifyRuntime, runtimeEnv } from "./hostingPlatform";
import { selectMetadataStore } from "./metadata/storeConfig";

/**
 * Fixed-window rate limits. Every bucket key is `scope + id`, where id is a trusted client
 * IP (getPaymasterClientKey), a normalized vault address or a constant for an overall cap.
 * The id is hashed before it is used as a key, so raw IPs never reach Redis or logs.
 *
 * Limits are counted in Redis (Upstash REST, the same pair the metadata store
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
/** Verified name claims per (vault, account) per minute. Ten covers the re-claim backoff. */
export const METADATA_WRITE_PER_ACCOUNT: RateLimitRule = {
  scope: "circles:write:account",
  limit: 10,
  windowSeconds: 60,
};
/** Unsigned cleanup of a stale claim has a separate per-vault and per-address quota. */
export const METADATA_RELEASE_PER_ACCOUNT: RateLimitRule = {
  scope: "circles:release:account",
  limit: 10,
  windowSeconds: 60,
};
/**
 * Unverified member claims per vault per minute (a 30-member circle joining at once writes one
 * each before request_join). Counted only after the invite code matched and the signature was
 * checked (handlers.ts), so neither someone who merely knows the public vault address (R7
 * cross-review X-1) nor an invite holder's flood (2026-12-04 audit) can block verified names:
 * those count per account (METADATA_WRITE_PER_ACCOUNT).
 */
export const METADATA_WRITE_PER_VAULT: RateLimitRule = {
  scope: "circles:write:vault",
  limit: 60,
  windowSeconds: 60,
};
/**
 * Organizer writes (register, add invite code) per vault per minute. Separate bucket, so
 * register spam against a known vault address can never block member claims or views.
 * Counted only after the organizer's signature checked out (2026-12-04 audit), so junk
 * requests cannot block the organizer either.
 */
export const METADATA_ORGANIZER_PER_VAULT: RateLimitRule = {
  scope: "circles:org:vault",
  limit: 20,
  windowSeconds: 60,
};
/**
 * Private mode (beta) name claims per vault per minute (PR1 review A6). Own bucket, so
 * unsigned private claims can never use up the signed members' claim budget, and stricter:
 * reserve one request per member at full capacity plus room for ten retries. Counted
 * after the invite code and basic payload validation.
 */
export const METADATA_PRIVATE_CLAIM_PER_VAULT: RateLimitRule = {
  scope: "circles:privclaim:vault",
  limit: CONTRACT_CONSTANTS.MAX_MEMBERS + 10,
  windowSeconds: 60,
};
/** Invite-code view reads per vault per minute, counted after the code matched. */
export const METADATA_VIEW_PER_VAULT: RateLimitRule = {
  scope: "circles:view:vault",
  limit: 300,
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
/**
 * Sponsored executions per user account per UTC day (owner review R8 A-8). Counted only
 * after the account itself confirmed the request's signature on-chain (is_valid_signature),
 * so nobody can use up another account's budget by naming it. An organizer of a 30-member
 * circle needs about 35 transactions on its busiest day (approvals, order, start, own
 * payment); 100 leaves room for a second circle and retries.
 */
export const PAYMASTER_EXECUTE_PER_ACCOUNT: RateLimitRule = {
  scope: "paymaster:execute:account",
  limit: 100,
  windowSeconds: 86_400,
};
/**
 * One sponsored execution per signed outside execution: account + SNIP-9 nonce (R13-1). An
 * executed request's typed data and signature are public on-chain, and the account keeps
 * confirming that signature until execute_before. The upstream refuses the used nonce, but each
 * replay would already have used one of the account's daily executions and one of the shared
 * budget. Counted as an exact-once hit (`untilSeconds` = the signed execute_before): one bucket
 * per account and nonce with no window index, alive until execute_before plus
 * ONCE_EXPIRY_MARGIN_SECONDS, so no window boundary lets a replay through while the policy still
 * accepts it. The window (two days, above the policy's 24 h execute_before limit) only caps
 * the bucket's lifetime.
 */
export const PAYMASTER_EXECUTE_PER_NONCE: RateLimitRule = {
  scope: "paymaster:execute:nonce",
  limit: 1,
  windowSeconds: 2 * 86_400,
};
/**
 * Sponsored circle creations (factory.create_circle) per user account per UTC day (2026-12-04
 * audit). Each one deploys a vault, the most expensive call the sponsor pays for, so one
 * account cannot spend its whole daily execution quota on new vaults. Counted, like the other
 * execution quotas, only after the account confirmed the signature.
 */
export const PAYMASTER_CREATE_CIRCLE_PER_ACCOUNT: RateLimitRule = {
  scope: "paymaster:execute:create",
  limit: 5,
  windowSeconds: 86_400,
};
export const OVERALL_ID = "__overall__";

export interface RateLimitHit {
  rule: RateLimitRule;
  id: string;
  /**
   * Exact-once hit (R13-1): Unix seconds until which this id's single bucket must live. Its key
   * has no window index, so a window boundary never resets it; it expires
   * ONCE_EXPIRY_MARGIN_SECONDS after this time, and never later than rule.windowSeconds from the
   * latest hit.
   */
  untilSeconds?: number;
}

/** Clock skew allowed between server instances for exact-once buckets. */
export const ONCE_EXPIRY_MARGIN_SECONDS = 300;

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the longest refusing window ends (0 when allowed). */
  retryAfterSeconds: number;
}

export interface RateLimiter {
  /**
   * Counts one request against the hits IN ORDER and stops at the first bucket that is over
   * its limit: later buckets are not counted. So a client refused by its own per-IP bucket
   * can never use up a shared bucket (per-vault, overall) behind it (R7 cross-review X-2).
   */
  consume(hits: readonly RateLimitHit[], nowMs?: number): Promise<RateLimitResult>;
  /** Replay response attached to a successful exact-once submission. */
  readOnceValue?(hit: RateLimitHit): Promise<string | null>;
  saveOnceValue?(hit: RateLimitHit, value: string): Promise<void>;
}

/**
 * A limiter whose counts are shared by every server instance (Redis). `consumeShared` never falls
 * back to per-instance memory: it throws RateLimitStoreError instead, so a budget such as the
 * paymaster's per-account quota can fail closed (Codex review, finding 3).
 */
export interface SharedRateLimiter extends RateLimiter {
  consumeShared(hits: readonly RateLimitHit[], nowMs?: number): Promise<RateLimitResult>;
}

export function isSharedRateLimiter(limiter: RateLimiter): limiter is SharedRateLimiter {
  return typeof (limiter as Partial<SharedRateLimiter>).consumeShared === "function";
}

/**
 * A limiter that can hand back hits it counted (2026-12-04 audit). The paymaster uses it when
 * the upstream definitely refused a sponsored execution, so a failure the user did not cause
 * does not use up the account's quota, the shared daily budget or the nonce. Best effort: a
 * bucket whose window already ended, or that is at zero, is left alone.
 */
export interface ReleasableRateLimiter extends RateLimiter {
  release(hits: readonly RateLimitHit[], nowMs?: number): Promise<void>;
}

export function isReleasableRateLimiter(limiter: RateLimiter): limiter is ReleasableRateLimiter {
  return typeof (limiter as Partial<ReleasableRateLimiter>).release === "function";
}

export function effectiveLimit(hit: RateLimitHit, env: Record<string, string | undefined> = runtimeEnv()): number {
  if (hit.id === SHARED_CLIENT_KEY && hit.rule.sharedLimit !== undefined && !isNetlifyRuntime(env)) {
    return hit.rule.sharedLimit;
  }
  return hit.rule.limit;
}

function windowIndex(rule: RateLimitRule, nowMs: number): number {
  return Math.floor(nowMs / 1000 / rule.windowSeconds);
}

export function windowEndsInSeconds(rule: RateLimitRule, nowMs: number): number {
  const endMs = (windowIndex(rule, nowMs) + 1) * rule.windowSeconds * 1000;
  return Math.max(1, Math.ceil((endMs - nowMs) / 1000));
}

export const RATE_LIMIT_KEY_PREFIX = "altinginibe:v1:rl:";

/**
 * Redis / map key for one bucket in the current window, or the single `once` bucket of an
 * exact-once hit. The id is hashed (no raw IPs).
 */
export function bucketKey(hit: RateLimitHit, nowMs: number): string {
  const digest = createHash("sha256").update(hit.id).digest("hex").slice(0, 32);
  const window = hit.untilSeconds === undefined ? String(windowIndex(hit.rule, nowMs)) : "once";
  return `${RATE_LIMIT_KEY_PREFIX}${hit.rule.scope}:${digest}:${window}`;
}

/**
 * Seconds a bucket must live from nowMs: one full window (its key changes with the window), or
 * for an exact-once hit until untilSeconds plus ONCE_EXPIRY_MARGIN_SECONDS, at least 1 and at most
 * rule.windowSeconds.
 */
export function bucketTtlSeconds(hit: RateLimitHit, nowMs: number): number {
  if (hit.untilSeconds === undefined) return hit.rule.windowSeconds + 1;
  const remaining = Math.ceil(hit.untilSeconds + ONCE_EXPIRY_MARGIN_SECONDS - nowMs / 1000);
  return Math.min(hit.rule.windowSeconds, Math.max(1, remaining));
}

const ALLOWED: RateLimitResult = { allowed: true, retryAfterSeconds: 0 };

function refused(hit: RateLimitHit, nowMs: number): RateLimitResult {
  const retryAfterSeconds =
    hit.untilSeconds === undefined ? windowEndsInSeconds(hit.rule, nowMs) : bucketTtlSeconds(hit, nowMs);
  return { allowed: false, retryAfterSeconds };
}

/**
 * Bucket id for a client IP. IPv6 clients usually control a whole /64, so they share one
 * bucket per /64 (R7 cross-review X-3); IPv4 addresses and non-IP ids are unchanged.
 */
export function clientBucketId(id: string): string {
  if (isIP(id) !== 6) return id;
  if (id.includes("%")) return id;
  let canonical: string;
  try {
    // URL serializes every IPv6 spelling (including embedded dotted IPv4 and hex IPv4-mapped
    // forms) to compressed pure-hex groups, so group counts are always exact.
    canonical = new URL(`http://[${id}]/`).hostname.slice(1, -1);
  } catch {
    return id;
  }
  const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(canonical);
  if (mapped) {
    const high = Number.parseInt(mapped[1], 16);
    const low = Number.parseInt(mapped[2], 16);
    return [high >>> 8, high & 255, low >>> 8, low & 255].join(".");
  }
  const [head, tail = ""] = canonical.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const missing = 8 - left.length - right.length;
  const groups = canonical.includes("::")
    ? [...left, ...Array(Math.max(0, missing)).fill("0"), ...right]
    : left;
  return `${groups
    .slice(0, 4)
    .map((g) => (Number.parseInt(g, 16) || 0).toString(16))
    .join(":")}::/64`;
}

/** Upper bound on live buckets per instance; the oldest are dropped beyond it. */
export const MEMORY_MAX_BUCKETS = 50_000;

/** Per-instance fixed-window limiter. Expired buckets are pruned as it goes. */
export class MemoryRateLimiter implements ReleasableRateLimiter {
  private readonly buckets = new Map<
    string,
    { count: number; expiresAt: number; protected: boolean; onceValue?: string }
  >();
  private calls = 0;

  constructor(private readonly maxBuckets = MEMORY_MAX_BUCKETS) {}

  get size(): number {
    return this.buckets.size;
  }

  private prune(nowMs: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.expiresAt <= nowMs) this.buckets.delete(key);
    }
    // Map iterates in LRU order (hits re-insert at the end): drop the least-recently-used
    // non-protected buckets down to 90 % of the cap so an IP flood cannot evict active
    // buckets or reset global OVERALL_ID counters.
    const target = Math.floor(this.maxBuckets * 0.9);
    for (const [key, bucket] of this.buckets) {
      if (this.buckets.size <= target) break;
      if (bucket.protected) continue;
      this.buckets.delete(key);
    }
    // Hard memory safety net if protected buckets alone ever exceed the cap.
    for (const key of this.buckets.keys()) {
      if (this.buckets.size <= this.maxBuckets) break;
      this.buckets.delete(key);
    }
  }

  async readOnceValue(hit: RateLimitHit): Promise<string | null> {
    const now = Date.now();
    const bucket = this.buckets.get(bucketKey(hit, now));
    return bucket && bucket.expiresAt > now ? bucket.onceValue ?? null : null;
  }

  async saveOnceValue(hit: RateLimitHit, value: string): Promise<void> {
    const now = Date.now();
    const bucket = this.buckets.get(bucketKey(hit, now));
    if (bucket && bucket.expiresAt > now) bucket.onceValue ??= value;
  }

  async consume(hits: readonly RateLimitHit[], nowMs = Date.now()): Promise<RateLimitResult> {
    this.calls += 1;
    if (this.calls % 256 === 0 || this.buckets.size >= this.maxBuckets) this.prune(nowMs);
    for (const hit of hits) {
      const key = bucketKey(hit, nowMs);
      const current = this.buckets.get(key);
      const once = hit.untilSeconds !== undefined;
      const limit = effectiveLimit(hit);
      if (limit <= 0) return refused(hit, nowMs);
      let count = 1;
      if (current && current.expiresAt > nowMs) {
        // An exact-once bucket lives as long as the latest hit needs (as ONCE_SCRIPT does).
        if (once) current.expiresAt = Math.max(current.expiresAt, nowMs + bucketTtlSeconds(hit, nowMs) * 1000);
        if (current.count >= limit) {
          // Keep active buckets warm without pushing count above limit so release() refunds are not swallowed.
          this.buckets.delete(key);
          this.buckets.set(key, current);
          return refused(hit, nowMs);
        }
        current.count += 1;
        count = current.count;
        // Refresh insertion order so active buckets are not evicted before idle ones.
        this.buckets.delete(key);
        this.buckets.set(key, current);
      } else {
        const expiresAt = once
          ? nowMs + bucketTtlSeconds(hit, nowMs) * 1000
          : (windowIndex(hit.rule, nowMs) + 1) * hit.rule.windowSeconds * 1000;
        this.buckets.delete(key);
        // Exact-once buckets are only created after a confirmed signature, so a flood of other
        // buckets must not evict them (that would let a replay through).
        this.buckets.set(key, { count: 1, expiresAt, protected: hit.id === OVERALL_ID || once });
      }
      if (count > limit) return refused(hit, nowMs);
    }
    return ALLOWED;
  }

  async release(hits: readonly RateLimitHit[], nowMs = Date.now()): Promise<void> {
    for (const hit of hits) {
      const bucket = this.buckets.get(bucketKey(hit, nowMs));
      if (bucket && bucket.expiresAt > nowMs && bucket.count > 0) bucket.count -= 1;
    }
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
 * One atomic step per bucket: if ARGV[2] (limit) is already reached, refuse without incrementing
 * so later release() refunds are not swallowed by refused requests (still repairing a missing
 * TTL); otherwise INCR, and give the key a TTL whenever it has none. Plain EXPIRE (no NX flag),
 * so it also works on Redis < 7.
 */
export const RATE_LIMIT_SCRIPT = `local c = tonumber(redis.call('GET', KEYS[1]) or '0')
local limit = tonumber(ARGV[2])
if limit and c >= limit then
  if c > 0 and redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
  return c + 1
end
c = redis.call('INCR', KEYS[1])
if redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return c`;

/**
 * Exact-once buckets (R13-1): cap at 1 so concurrent replays cannot swallow a release() refund on
 * transient upstream failure, and raise the TTL to ARGV[1] whenever it is shorter (or missing),
 * so the bucket outlives every execute_before seen for it. ARGV[1] is at most the rule's window,
 * so no key lives longer than that after its latest hit.
 */
export const ONCE_SCRIPT = `local c = tonumber(redis.call('GET', KEYS[1]) or '0')
if c >= 1 then
  if redis.call('TTL', KEYS[1]) < tonumber(ARGV[1]) then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
  return c + 1
end
c = redis.call('INCR', KEYS[1])
if redis.call('TTL', KEYS[1]) < tonumber(ARGV[1]) then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return c`;

/**
 * Hands one hit back: DECR only an existing bucket above zero (DECR keeps its TTL), so a
 * release never creates a key and never goes below zero.
 */
export const RELEASE_SCRIPT = `local c = tonumber(redis.call('GET', KEYS[1]) or '0')
if c > 0 then return redis.call('DECR', KEYS[1]) end
return 0`;

/**
 * Redis REST limiter: one EVAL of RATE_LIMIT_SCRIPT per bucket, in order, stopping at the
 * first refusing bucket. The window index is part of the key, so the key disappears by
 * itself after the window. Any Redis failure falls back to the in-memory limiter for that
 * request (never fail-open); the warning is logged once per process and never contains
 * the URL, token or response.
 */
export class RedisRateLimiter implements SharedRateLimiter, ReleasableRateLimiter {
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

  /** Best effort: a store failure keeps the count (never fails the request). */
  async release(hits: readonly RateLimitHit[], nowMs = Date.now()): Promise<void> {
    for (const hit of hits) {
      try {
        await this.increment(bucketKey(hit, nowMs), bucketTtlSeconds(hit, nowMs), RELEASE_SCRIPT, 0);
      } catch {
        // Keeping a count after a failed release only errs on the strict side.
      }
    }
  }

  private async redisCommand(args: string[]): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
        body: JSON.stringify(args),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(REDIS_TIMEOUT_MS),
      });
    } catch {
      throw new RateLimitStoreError("rate limit request failed (network error)");
    }
    if (!response.ok) throw new RateLimitStoreError(`rate limit request failed with HTTP ${response.status}`);
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new RateLimitStoreError("rate limit request returned malformed JSON");
    }
    if (!payload || typeof payload !== "object" || "error" in payload || !("result" in payload)) {
      throw new RateLimitStoreError("rate limit command failed");
    }
    return (payload as { result: unknown }).result;
  }

  async readOnceValue(hit: RateLimitHit): Promise<string | null> {
    const value = await this.redisCommand(["GET", `${bucketKey(hit, Date.now())}:result`]);
    return typeof value === "string" ? value : null;
  }

  async saveOnceValue(hit: RateLimitHit, value: string): Promise<void> {
    const now = Date.now();
    await this.redisCommand([
      "SET", `${bucketKey(hit, now)}:result`, value, "EX", String(bucketTtlSeconds(hit, now)), "NX",
    ]);
  }

  private async increment(
    key: string,
    ttlSeconds: number,
    script: string,
    minResult = 1,
    limit?: number
  ): Promise<number> {
    const args = ["EVAL", script, "1", key, String(ttlSeconds)];
    if (limit !== undefined) args.push(String(limit));
    const value = Number(await this.redisCommand(args));
    if (!Number.isInteger(value) || value < minResult) {
      throw new RateLimitStoreError("rate limit INCR returned an unexpected value");
    }
    return value;
  }

  /** Counts in Redis only; any store failure throws RateLimitStoreError (no memory fallback). */
  async consumeShared(hits: readonly RateLimitHit[], nowMs = Date.now()): Promise<RateLimitResult> {
    for (const hit of hits) {
      const once = hit.untilSeconds !== undefined;
      const limit = effectiveLimit(hit);
      const script = once ? ONCE_SCRIPT : RATE_LIMIT_SCRIPT;
      const count = await this.increment(
        bucketKey(hit, nowMs),
        bucketTtlSeconds(hit, nowMs),
        script,
        1,
        once ? undefined : limit
      );
      if (count > limit) return refused(hit, nowMs);
    }
    return ALLOWED;
  }

  async consume(hits: readonly RateLimitHit[], nowMs = Date.now()): Promise<RateLimitResult> {
    try {
      return await this.consumeShared(hits, nowMs);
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
