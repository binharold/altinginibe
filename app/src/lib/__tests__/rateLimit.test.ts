import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as postClaim } from "../../app/api/circles/[vault]/claims/route";
import { POST as postRegister } from "../../app/api/circles/route";
import { POST as postView } from "../../app/api/circles/[vault]/view/route";
import { POST as postPaymaster } from "../../app/api/paymaster/route";
import { limitMetadataRequest, limitVault } from "../metadata/server";
import { SHARED_RATE_LIMIT_KEY } from "../paymasterHandler";
import {
  bucketKey,
  clientBucketId,
  createRateLimiter,
  enforceRateLimit,
  MemoryRateLimiter,
  MEMORY_MAX_BUCKETS,
  METADATA_ORGANIZER_PER_VAULT,
  METADATA_PRIVATE_CLAIM_PER_VAULT,
  METADATA_VIEW_PER_IP,
  METADATA_VIEW_PER_VAULT,
  METADATA_WRITE_PER_IP,
  METADATA_WRITE_PER_VAULT,
  RATE_LIMIT_SCRIPT,
  PAYMASTER_PER_IP,
  RedisRateLimiter,
  REDIS_FALLBACK_WARNING,
  setRateLimiterForTests,
  SHARED_CLIENT_KEY,
  type RateLimiter,
  type RateLimitRule,
} from "../rateLimit";
import { NETLIFY_ENV, netlifyEdgeHeaders } from "./fixtures/netlify";

const RULE: RateLimitRule = { scope: "test", limit: 3, windowSeconds: 60, sharedLimit: 10 };
const T0 = 60_000 * 31_666_667; // start of a 60 s window (and of a 10 s window)
const URL_ = "https://redis.example.test";
const TOKEN = "secret-token-value";

afterEach(() => {
  setRateLimiterForTests(null);
  vi.unstubAllGlobals();
});

/** A limiter that refuses everything and records what it was asked. */
function refusing(): RateLimiter & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    async consume(hits) {
      calls.push(hits);
      return { allowed: false, retryAfterSeconds: 42 };
    },
  };
}

describe("MemoryRateLimiter", () => {
  it("allows up to the limit in a fixed window, then refuses until the window ends", async () => {
    const limiter = new MemoryRateLimiter();
    const hit = [{ rule: RULE, id: "1.2.3.4" }];
    for (let i = 0; i < 3; i += 1) expect((await limiter.consume(hit, T0 + i)).allowed).toBe(true);
    const refused = await limiter.consume(hit, T0 + 15_000);
    expect(refused).toEqual({ allowed: false, retryAfterSeconds: 45 });
    expect((await limiter.consume(hit, T0 + 60_000)).allowed).toBe(true);
  });

  it("keeps ids and scopes apart", async () => {
    const limiter = new MemoryRateLimiter();
    for (let i = 0; i < 3; i += 1) await limiter.consume([{ rule: RULE, id: "a" }], T0);
    expect((await limiter.consume([{ rule: RULE, id: "b" }], T0)).allowed).toBe(true);
    expect((await limiter.consume([{ rule: { ...RULE, scope: "other" }, id: "a" }], T0)).allowed).toBe(true);
    expect((await limiter.consume([{ rule: RULE, id: "a" }], T0)).allowed).toBe(false);
  });

  it("gives the shared (no trusted IP) bucket its generous limit", async () => {
    const limiter = new MemoryRateLimiter();
    const hit = [{ rule: RULE, id: SHARED_CLIENT_KEY }];
    for (let i = 0; i < 10; i += 1) expect((await limiter.consume(hit, T0)).allowed).toBe(true);
    expect((await limiter.consume(hit, T0)).allowed).toBe(false);
  });

  it("refuses when any one of several buckets is over", async () => {
    const limiter = new MemoryRateLimiter();
    const tight: RateLimitRule = { scope: "tight", limit: 1, windowSeconds: 10 };
    const hits = [{ rule: RULE, id: "x" }, { rule: tight, id: "v" }];
    expect((await limiter.consume(hits, T0)).allowed).toBe(true);
    expect(await limiter.consume(hits, T0)).toEqual({ allowed: false, retryAfterSeconds: 10 });
  });

  it("X-2: a client refused by its own bucket never counts against the buckets behind it", async () => {
    const limiter = new MemoryRateLimiter();
    const overall: RateLimitRule = { scope: "overall", limit: 5, windowSeconds: 60 };
    // One noisy client hammers far past its own limit (3) ...
    for (let i = 0; i < 50; i += 1) await limiter.consume([{ rule: RULE, id: "noisy" }, { rule: overall, id: "all" }], T0);
    // ... yet only its 3 allowed requests used the overall cap: two other clients still pass.
    expect((await limiter.consume([{ rule: RULE, id: "b" }, { rule: overall, id: "all" }], T0)).allowed).toBe(true);
    expect((await limiter.consume([{ rule: RULE, id: "c" }, { rule: overall, id: "all" }], T0)).allowed).toBe(true);
    expect((await limiter.consume([{ rule: RULE, id: "d" }, { rule: overall, id: "all" }], T0)).allowed).toBe(false);
  });

  it("prunes expired buckets and stays under its bucket cap", async () => {
    const limiter = new MemoryRateLimiter(100);
    for (let i = 0; i < 300; i += 1) await limiter.consume([{ rule: RULE, id: `ip${i}` }], T0);
    expect(limiter.size).toBeLessThanOrEqual(101);
    await limiter.consume([{ rule: RULE, id: "later" }], T0 + 120_000);
    // 256th call triggers a sweep; force more calls in the new window.
    for (let i = 0; i < 300; i += 1) await limiter.consume([{ rule: RULE, id: "later" }], T0 + 120_000);
    expect(limiter.size).toBe(1);
  });

  it("drops to 90 % of the cap when full, so a full map is not swept on every request", async () => {
    const limiter = new MemoryRateLimiter(100);
    for (let i = 0; i < 100; i += 1) await limiter.consume([{ rule: RULE, id: `ip${i}` }], T0);
    await limiter.consume([{ rule: RULE, id: "next" }], T0);
    expect(limiter.size).toBe(91);
    expect(MEMORY_MAX_BUCKETS).toBe(50_000);
  });

  it("hashes ids in bucket keys (no raw IPs stored)", () => {
    const key = bucketKey({ rule: RULE, id: "203.0.113.9" }, T0);
    expect(key).not.toContain("203.0.113.9");
    expect(key).toMatch(/^altinginibe:v1:rl:test:[0-9a-f]{32}:\d+$/);
  });
});

describe("RedisRateLimiter", () => {
  it("sends one atomic EVAL (INCR + TTL guard) per bucket and refuses over the limit", async () => {
    let count = 0;
    const fetchMock = vi.fn(async () => {
      count += 1;
      return new Response(JSON.stringify({ result: count }));
    });
    const limiter = new RedisRateLimiter({ url: `${URL_}/`, token: TOKEN, fetch: fetchMock as never });
    const hit = [{ rule: RULE, id: "1.2.3.4" }];
    for (let i = 0; i < 3; i += 1) expect((await limiter.consume(hit, T0)).allowed).toBe(true);
    expect((await limiter.consume(hit, T0)).allowed).toBe(false);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(URL_);
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(init.body))).toEqual(["EVAL", RATE_LIMIT_SCRIPT, "1", bucketKey(hit[0], T0), "61", "3"]);
  });

  it("X-4: the script sets a TTL on every key that has none, without the Redis 7 NX flag", () => {
    expect(RATE_LIMIT_SCRIPT).toContain("redis.call('INCR', KEYS[1])");
    expect(RATE_LIMIT_SCRIPT).toMatch(/if redis\.call\('TTL', KEYS\[1\]\) < 0 then redis\.call\('EXPIRE', KEYS\[1\], ARGV\[1\]\) end/);
    expect(RATE_LIMIT_SCRIPT).not.toMatch(/\bNX\b/);
  });

  it("X-2: stops at the first refusing bucket, so later buckets are not incremented", async () => {
    const counts = new Map<string, number>();
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const key = (JSON.parse(String(init.body)) as string[])[3];
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return new Response(JSON.stringify({ result: counts.get(key) }));
    });
    const limiter = new RedisRateLimiter({ url: URL_, token: TOKEN, fetch: fetchMock as never });
    const overall: RateLimitRule = { scope: "overall", limit: 100, windowSeconds: 60 };
    const hits = [{ rule: RULE, id: "noisy" }, { rule: overall, id: "all" }];
    for (let i = 0; i < 10; i += 1) await limiter.consume(hits, T0);
    expect(counts.get(bucketKey(hits[0], T0))).toBe(10);
    expect(counts.get(bucketKey(hits[1], T0))).toBe(3);
  });

  it("falls back to in-memory limits on Redis failure and logs once without secrets", async () => {
    const log = vi.fn();
    const fetchMock = vi.fn(async () => new Response("boom", { status: 500 }));
    const limiter = new RedisRateLimiter({ url: URL_, token: TOKEN, fetch: fetchMock as never, log });
    const hit = [{ rule: RULE, id: "1.2.3.4" }];
    for (let i = 0; i < 3; i += 1) expect((await limiter.consume(hit, T0)).allowed).toBe(true);
    // Still limited (never fail-open) by the in-memory fallback.
    expect((await limiter.consume(hit, T0)).allowed).toBe(false);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(REDIS_FALLBACK_WARNING);
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
    expect(JSON.stringify(log.mock.calls)).not.toContain("redis.example");
  });

  it("treats a network error, a command error or a bad shape as a failure", async () => {
    for (const reply of [
      () => Promise.reject(new Error("offline")),
      () => Promise.resolve(new Response(JSON.stringify({ error: "ERR unknown command" }))),
      () => Promise.resolve(new Response(JSON.stringify([{ result: 1 }]))),
      () => Promise.resolve(new Response(JSON.stringify({ result: "x" }))),
      () => Promise.resolve(new Response("not json")),
    ]) {
      const log = vi.fn();
      const fallback = new MemoryRateLimiter();
      const spy = vi.spyOn(fallback, "consume");
      const limiter = new RedisRateLimiter({ url: URL_, token: TOKEN, fetch: vi.fn(reply) as never, fallback, log });
      expect((await limiter.consume([{ rule: RULE, id: "a" }], T0)).allowed).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledTimes(1);
    }
  });
});

describe("limiter selection and responses", () => {
  it("uses Redis only when the metadata store's Redis pair is configured", () => {
    expect(createRateLimiter({ UPSTASH_REDIS_REST_URL: URL_, UPSTASH_REDIS_REST_TOKEN: TOKEN })).toBeInstanceOf(
      RedisRateLimiter
    );
    // The old Vercel KV names no longer select Redis (Vercel support was removed).
    expect(createRateLimiter({ KV_REST_API_URL: URL_, KV_REST_API_TOKEN: TOKEN })).toBeInstanceOf(MemoryRateLimiter);
    expect(createRateLimiter({})).toBeInstanceOf(MemoryRateLimiter);
    expect(createRateLimiter({ UPSTASH_REDIS_REST_URL: URL_ })).toBeInstanceOf(MemoryRateLimiter);
  });

  it("uses the same shared bucket name as the paymaster client key", () => {
    expect(SHARED_CLIENT_KEY).toBe(SHARED_RATE_LIMIT_KEY);
  });

  it("answers 429 JSON with Retry-After", async () => {
    const res = await enforceRateLimit([{ rule: RULE, id: "a" }], { limiter: refusing() });
    expect(res?.status).toBe(429);
    expect(res?.headers.get("retry-after")).toBe("42");
    expect(await res?.json()).toEqual({ error: "Too many requests. Try again later." });
    expect(await enforceRateLimit([], { limiter: new MemoryRateLimiter() })).toBeNull();
  });

  it("keys metadata requests by the Netlify edge IP only; forwarding headers are ignored", async () => {
    const limiter = refusing();
    const req = new Request("https://x.test/api/circles/0x1/claims", {
      method: "POST",
      headers: { ...netlifyEdgeHeaders({ ip: "198.51.100.7" }), "x-forwarded-for": "203.0.113.99" },
    });
    await limitMetadataRequest(req, "write", { limiter, env: NETLIFY_ENV });
    await limitMetadataRequest(req, "view", { limiter, env: NETLIFY_ENV });
    await limitMetadataRequest(req, "write", { limiter, env: {} });
    await limitMetadataRequest(req, "write", { limiter, env: { VERCEL: "1" } });
    expect(limiter.calls).toEqual([
      [{ rule: METADATA_WRITE_PER_IP, id: "198.51.100.7" }],
      [{ rule: METADATA_VIEW_PER_IP, id: "198.51.100.7" }],
      [{ rule: METADATA_WRITE_PER_IP, id: SHARED_RATE_LIMIT_KEY }],
      [{ rule: METADATA_WRITE_PER_IP, id: SHARED_RATE_LIMIT_KEY }],
    ]);
  });

  it("does not let a spoofed x-forwarded-for pick the bucket on Netlify (edge-bound IP only)", async () => {
    const limiter = refusing();
    const req = new Request("https://x.test/api/circles/0x1/claims", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.50", "x-real-ip": "203.0.113.51" },
    });
    await limitMetadataRequest(req, "write", { limiter, env: { HOSTING_PLATFORM_BUILD_MARKER: "netlify" } });
    expect(limiter.calls).toEqual([[{ rule: METADATA_WRITE_PER_IP, id: SHARED_RATE_LIMIT_KEY }]]);
  });

  it("X-3: buckets IPv6 clients per /64 and leaves IPv4 and non-IP ids alone", async () => {
    expect(clientBucketId("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(clientBucketId("2001:db8:1:2::9")).toBe("2001:db8:1:2::/64");
    expect(clientBucketId("2001:0DB8:0001:0002:0:0:0:1")).toBe("2001:db8:1:2::/64");
    expect(clientBucketId("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(clientBucketId("::1")).toBe("0:0:0:0::/64");
    expect(clientBucketId("::ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(clientBucketId("198.51.100.7")).toBe("198.51.100.7");
    expect(clientBucketId(SHARED_RATE_LIMIT_KEY)).toBe(SHARED_RATE_LIMIT_KEY);
    expect(clientBucketId("0xabc")).toBe("0xabc");

    const limiter = refusing();
    const req = (ip: string) =>
      new Request("https://x.test/api/circles", { method: "POST", headers: netlifyEdgeHeaders({ ip }) });
    await limitMetadataRequest(req("2001:db8:1:2::1"), "write", { limiter, env: NETLIFY_ENV });
    await limitMetadataRequest(req("2001:db8:1:2::ffff"), "write", { limiter, env: NETLIFY_ENV });
    expect(limiter.calls[0]).toEqual(limiter.calls[1]);
  });

  it("keys the per-vault limits by normalized vault, one bucket per kind", async () => {
    const limiter = refusing();
    expect(await limitVault("claim", "0x0AbC", { limiter })).toBe(42);
    await limitVault("view", "0xabc", { limiter });
    await limitVault("organizer", "0xabc", { limiter });
    await limitVault("privateClaim", "0xabc", { limiter });
    expect(limiter.calls).toEqual([
      [{ rule: METADATA_WRITE_PER_VAULT, id: "0xabc" }],
      [{ rule: METADATA_VIEW_PER_VAULT, id: "0xabc" }],
      [{ rule: METADATA_ORGANIZER_PER_VAULT, id: "0xabc" }],
      // STRK20 private mode (beta, PR1 review A6): its own, stricter bucket.
      [{ rule: METADATA_PRIVATE_CLAIM_PER_VAULT, id: "0xabc" }],
    ]);
    expect(METADATA_PRIVATE_CLAIM_PER_VAULT.scope).not.toBe(METADATA_WRITE_PER_VAULT.scope);
    expect(METADATA_PRIVATE_CLAIM_PER_VAULT.limit).toBeLessThan(METADATA_WRITE_PER_VAULT.limit);
    expect(await limitVault("claim", "0xabc", { limiter: new MemoryRateLimiter() })).toBeNull();
  });

  it("puts the shared limiter in front of every POST route before any other work", async () => {
    const limiter = refusing();
    setRateLimiterForTests(limiter);
    const init = { method: "POST", body: "{}", headers: { "content-type": "application/json" } };
    const params = { params: Promise.resolve({ vault: "0x123" }) };
    const responses = [
      await postRegister(new Request("https://x.test/api/circles", init)),
      await postClaim(new Request("https://x.test/api/circles/0x123/claims", init), params),
      await postView(new Request("https://x.test/api/circles/0x123/view", init), params),
      await postPaymaster(new Request("https://x.test/api/paymaster", init)),
    ];
    for (const res of responses) {
      expect(res.status).toBe(429);
      expect(res.headers.get("retry-after")).toBe("42");
    }
    expect(await responses[3].json()).toEqual({ error: "Too many paymaster requests. Please try again shortly." });
    // 2026-12-04 audit F-A: only the per-IP limit runs before the body is read; the overall
    // cap (PAYMASTER_OVERALL) is counted inside the handler after the policy check.
    expect(limiter.calls[3]).toEqual([{ rule: PAYMASTER_PER_IP, id: SHARED_RATE_LIMIT_KEY }]);
  });

  it("keeps the shared bucket generous enough for devnet e2e and Playwright", () => {
    for (const rule of [METADATA_WRITE_PER_IP, METADATA_VIEW_PER_IP, PAYMASTER_PER_IP]) {
      expect(rule.sharedLimit ?? 0).toBeGreaterThanOrEqual(1_000);
    }
  });
});
