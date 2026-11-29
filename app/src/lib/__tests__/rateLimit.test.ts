import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as postClaim } from "../../app/api/circles/[vault]/claims/route";
import { POST as postRegister } from "../../app/api/circles/route";
import { POST as postView } from "../../app/api/circles/[vault]/view/route";
import { POST as postPaymaster } from "../../app/api/paymaster/route";
import { limitMetadataRequest } from "../metadata/server";
import { SHARED_RATE_LIMIT_KEY } from "../paymasterHandler";
import {
  bucketKey,
  createRateLimiter,
  enforceRateLimit,
  MemoryRateLimiter,
  METADATA_VIEW_PER_IP,
  METADATA_WRITE_PER_IP,
  METADATA_WRITE_PER_VAULT,
  OVERALL_ID,
  PAYMASTER_OVERALL,
  PAYMASTER_PER_IP,
  RedisRateLimiter,
  REDIS_FALLBACK_WARNING,
  setRateLimiterForTests,
  SHARED_CLIENT_KEY,
  type RateLimiter,
  type RateLimitRule,
} from "../rateLimit";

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

  it("prunes expired buckets and stays under its bucket cap", async () => {
    const limiter = new MemoryRateLimiter(100);
    for (let i = 0; i < 300; i += 1) await limiter.consume([{ rule: RULE, id: `ip${i}` }], T0);
    expect(limiter.size).toBeLessThanOrEqual(101);
    await limiter.consume([{ rule: RULE, id: "later" }], T0 + 120_000);
    // 256th call triggers a sweep; force more calls in the new window.
    for (let i = 0; i < 300; i += 1) await limiter.consume([{ rule: RULE, id: "later" }], T0 + 120_000);
    expect(limiter.size).toBe(1);
  });

  it("hashes ids in bucket keys (no raw IPs stored)", () => {
    const key = bucketKey({ rule: RULE, id: "203.0.113.9" }, T0);
    expect(key).not.toContain("203.0.113.9");
    expect(key).toMatch(/^altinginibe:v1:rl:test:[0-9a-f]{32}:\d+$/);
  });
});

describe("RedisRateLimiter", () => {
  it("sends one pipeline of INCR + EXPIRE NX per bucket and refuses over the limit", async () => {
    let count = 0;
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const commands = JSON.parse(String(init.body)) as string[][];
      count += 1;
      return new Response(JSON.stringify(commands.map((c) => ({ result: c[0] === "INCR" ? count : 1 }))));
    });
    const limiter = new RedisRateLimiter({ url: `${URL_}/`, token: TOKEN, fetch: fetchMock as never });
    const hit = [{ rule: RULE, id: "1.2.3.4" }];
    for (let i = 0; i < 3; i += 1) expect((await limiter.consume(hit, T0)).allowed).toBe(true);
    expect((await limiter.consume(hit, T0)).allowed).toBe(false);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${URL_}/pipeline`);
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    const key = bucketKey(hit[0], T0);
    expect(JSON.parse(String(init.body))).toEqual([
      ["INCR", key],
      ["EXPIRE", key, "61", "NX"],
    ]);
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
      () => Promise.resolve(new Response(JSON.stringify([{ error: "ERR" }, { result: 1 }]))),
      () => Promise.resolve(new Response(JSON.stringify({ result: 1 }))),
      () => Promise.resolve(new Response(JSON.stringify([{ result: "x" }, { result: 1 }]))),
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
    expect(createRateLimiter({ KV_REST_API_URL: URL_, KV_REST_API_TOKEN: TOKEN })).toBeInstanceOf(RedisRateLimiter);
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

  it("keys metadata writes by trusted IP and vault, views by IP only", async () => {
    const limiter = refusing();
    const req = new Request("https://x.test/api/circles/0x1/claims", {
      method: "POST",
      headers: { "x-forwarded-for": "198.51.100.7" },
    });
    await limitMetadataRequest(req, "write", "0x0AbC", { limiter, env: { VERCEL: "1" } });
    await limitMetadataRequest(req, "view", "0xabc", { limiter, env: { VERCEL: "1" } });
    await limitMetadataRequest(req, "write", "not-a-vault", { limiter, env: {} });
    expect(limiter.calls).toEqual([
      [
        { rule: METADATA_WRITE_PER_IP, id: "198.51.100.7" },
        { rule: METADATA_WRITE_PER_VAULT, id: "0xabc" },
      ],
      [{ rule: METADATA_VIEW_PER_IP, id: "198.51.100.7" }],
      // Off-platform: forwarding headers are ignored -> shared bucket; invalid vault -> no vault bucket.
      [{ rule: METADATA_WRITE_PER_IP, id: SHARED_RATE_LIMIT_KEY }],
    ]);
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
    expect(limiter.calls[3]).toEqual([
      { rule: PAYMASTER_PER_IP, id: SHARED_RATE_LIMIT_KEY },
      { rule: PAYMASTER_OVERALL, id: OVERALL_ID },
    ]);
  });

  it("keeps the shared bucket generous enough for devnet e2e and Playwright", () => {
    for (const rule of [METADATA_WRITE_PER_IP, METADATA_VIEW_PER_IP, PAYMASTER_PER_IP]) {
      expect(rule.sharedLimit ?? 0).toBeGreaterThanOrEqual(1_000);
    }
  });
});
