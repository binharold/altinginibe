/**
 * R13-1 residual (exact once): the per-nonce guard counted each signed execution in a fixed
 * two-day window, so a window boundary inside the execution's validity let one replay through.
 * Exact-once hits have one bucket per account and nonce with no window index, alive until the
 * signed execute_before plus a clock-skew margin.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SN_SEPOLIA_CHAIN_ID } from "../contract/network";
import {
  handlePaymasterPost,
  outsideExecutionExecuteBefore,
  resetPaymasterRateLimiter,
  type PaymasterQuotaOptions,
} from "../paymasterHandler";
import { InMemoryRateLimiter, type PaymasterPolicyDeps } from "../paymasterPolicy";
import {
  bucketKey,
  bucketTtlSeconds,
  MemoryRateLimiter,
  ONCE_EXPIRY_MARGIN_SECONDS,
  ONCE_SCRIPT,
  PAYMASTER_EXECUTE_PER_NONCE,
  RATE_LIMIT_SCRIPT,
  RedisRateLimiter,
  type RateLimitHit,
} from "../rateLimit";
import { CONTRIBUTE_BUNDLE, CONTRIBUTION, executeBody, FACTORY, FORWARDER, TOKEN, VAULT } from "./fixtures/snip29";

const WINDOW = PAYMASTER_EXECUTE_PER_NONCE.windowSeconds;
/** A window boundary of the per-nonce rule, in seconds. */
const BOUNDARY = WINDOW * 11_000;

function hit(untilSeconds: number): RateLimitHit {
  return { rule: PAYMASTER_EXECUTE_PER_NONCE, id: "0xacc:0x5eed", untilSeconds };
}

/** Redis REST double that runs both scripts' INCR / TTL / EXPIRE semantics on its own clock. */
function fakeRedis(clock: { nowMs: number }) {
  const keys = new Map<string, { count: number; expiresAtMs: number | null }>();
  const commands: unknown[][] = [];
  const values = new Map<string, { value: string; expiresAt: number }>();
  const fetch = (async (_url: string, init: RequestInit) => {
    const command = JSON.parse(String(init.body)) as string[];
    commands.push(command);
    if (command[0] === "GET") {
      const found = values.get(command[1]);
      return Response.json({ result: found && found.expiresAt > clock.nowMs ? found.value : null });
    }
    if (command[0] === "SET") {
      if (!values.has(command[1])) {
        values.set(command[1], { value: command[2], expiresAt: clock.nowMs + Number(command[4]) * 1000 });
      }
      return Response.json({ result: "OK" });
    }
    const [, script, , key, ttlArg] = command;
    let entry = keys.get(key);
    if (entry && entry.expiresAtMs !== null && entry.expiresAtMs <= clock.nowMs) entry = undefined;
    entry ??= { count: 0, expiresAtMs: null };
    entry.count += 1;
    const ttl = entry.expiresAtMs === null ? -1 : Math.ceil((entry.expiresAtMs - clock.nowMs) / 1000);
    const wanted = Number(ttlArg);
    if (script === RATE_LIMIT_SCRIPT ? ttl < 0 : ttl < wanted) entry.expiresAtMs = clock.nowMs + wanted * 1000;
    keys.set(key, entry);
    return new Response(JSON.stringify({ result: entry.count }), { status: 200 });
  }) as typeof globalThis.fetch;
  return { fetch, commands };
}

describe("exact-once buckets", () => {
  it("have one key with no window index, so a window boundary never resets them", async () => {
    const until = BOUNDARY + 3_000;
    expect(bucketKey(hit(until), (BOUNDARY - 60) * 1000)).toBe(bucketKey(hit(until), (BOUNDARY + 60) * 1000));
    expect(bucketKey(hit(until), BOUNDARY * 1000)).toMatch(/:paymaster:execute:nonce:[0-9a-f]{32}:once$/);

    const limiter = new MemoryRateLimiter();
    expect((await limiter.consume([hit(until)], (BOUNDARY - 60) * 1000)).allowed).toBe(true);
    // The old fixed window allowed this one: a new window had started.
    const replay = await limiter.consume([hit(until)], (BOUNDARY + 60) * 1000);
    expect(replay.allowed).toBe(false);
    expect(replay.retryAfterSeconds).toBe(until + ONCE_EXPIRY_MARGIN_SECONDS - (BOUNDARY + 60));
    // Still refused at the last second of the margin; gone once it has passed.
    expect((await limiter.consume([hit(until)], (until + ONCE_EXPIRY_MARGIN_SECONDS - 1) * 1000)).allowed).toBe(false);
    expect((await limiter.consume([hit(until)], (until + ONCE_EXPIRY_MARGIN_SECONDS + 1) * 1000)).allowed).toBe(true);
  });

  it("live until execute_before plus the margin, between 1 second and one window", () => {
    const now = BOUNDARY * 1000;
    expect(bucketTtlSeconds(hit(BOUNDARY + 3_600), now)).toBe(3_600 + ONCE_EXPIRY_MARGIN_SECONDS);
    expect(bucketTtlSeconds(hit(BOUNDARY - 10 * WINDOW), now)).toBe(1);
    expect(bucketTtlSeconds(hit(BOUNDARY + 10 * WINDOW), now)).toBe(WINDOW);
    // Windowed hits keep their TTL of one window plus a second.
    expect(bucketTtlSeconds({ rule: PAYMASTER_EXECUTE_PER_NONCE, id: "x" }, now)).toBe(WINDOW + 1);
  });

  it("in Redis: a single key with a TTL to execute_before, raised but never lowered", async () => {
    const clock = { nowMs: (BOUNDARY - 60) * 1000 };
    const redis = fakeRedis(clock);
    const limiter = new RedisRateLimiter({ url: "https://redis.example.invalid", token: "t", fetch: redis.fetch, log: () => undefined });
    const until = BOUNDARY + 3_000;
    expect((await limiter.consumeShared([hit(until)], clock.nowMs)).allowed).toBe(true);
    expect(redis.commands[0]).toEqual([
      "EVAL",
      ONCE_SCRIPT,
      "1",
      bucketKey(hit(until), clock.nowMs),
      String(until + ONCE_EXPIRY_MARGIN_SECONDS - (BOUNDARY - 60)),
    ]);
    clock.nowMs = (BOUNDARY + 60) * 1000;
    expect((await limiter.consumeShared([hit(until)], clock.nowMs)).allowed).toBe(false);
    // A second signature for the same nonce with a later execute_before extends the bucket.
    const later = until + 7_200;
    expect((await limiter.consumeShared([hit(later)], clock.nowMs)).allowed).toBe(false);
    clock.nowMs = (until + ONCE_EXPIRY_MARGIN_SECONDS + 60) * 1000;
    expect((await limiter.consumeShared([hit(later)], clock.nowMs)).allowed).toBe(false);
    clock.nowMs = (later + ONCE_EXPIRY_MARGIN_SECONDS + 1) * 1000;
    expect((await limiter.consumeShared([hit(later)], clock.nowMs)).allowed).toBe(true);
  });

  it("the script raises a shorter or missing TTL and never lowers one", () => {
    expect(ONCE_SCRIPT).toContain("redis.call('INCR', KEYS[1])");
    expect(ONCE_SCRIPT).toMatch(
      /if redis\.call\('TTL', KEYS\[1\]\) < tonumber\(ARGV\[1\]\) then redis\.call\('EXPIRE', KEYS\[1\], ARGV\[1\]\) end/
    );
    expect(ONCE_SCRIPT).not.toMatch(/\bNX\b|\bGT\b/);
  });

  it("reads the signed execute_before from either typed data revision", () => {
    expect(outsideExecutionExecuteBefore({ message: { "Execute Before": "0x6a00" } })).toBe(0x6a00);
    expect(outsideExecutionExecuteBefore({ message: { execute_before: "0x10" } })).toBe(16);
    expect(outsideExecutionExecuteBefore({ message: { "Execute Before": "100" } })).toBeNull();
    expect(outsideExecutionExecuteBefore({ message: { "Execute Before": "0x0" } })).toBeNull();
    expect(outsideExecutionExecuteBefore({ message: { "Execute Before": `0x${"f".repeat(17)}` } })).toBeNull();
    expect(outsideExecutionExecuteBefore({ message: {} })).toBeNull();
    expect(outsideExecutionExecuteBefore(null)).toBeNull();
  });
});

function policyDeps(): PaymasterPolicyDeps {
  return {
    factoryAddress: FACTORY,
    usdcTokenAddress: TOKEN,
    chainId: SN_SEPOLIA_CHAIN_ID,
    outsideExecutionCallers: [FORWARDER],
    isCircle: async (addr) => BigInt(addr) === BigInt(VAULT),
    getVaultContribution: async (addr) => (BigInt(addr) === BigInt(VAULT) ? BigInt(CONTRIBUTION) : null),
  };
}

function send(body: unknown, quota: PaymasterQuotaOptions) {
  return handlePaymasterPost(
    new Request("http://localhost:3000/api/paymaster", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    policyDeps(),
    new InMemoryRateLimiter(10_000, 60_000),
    undefined,
    new InMemoryRateLimiter(10_000, 60_000),
    quota
  );
}

describe("R13-1 residual: a replay across a window boundary", () => {
  beforeEach(() => {
    resetPaymasterRateLimiter();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.stubEnv("PAYMASTER_ALLOW_SELF_HOSTED", "1");
    vi.stubEnv("PAYMASTER_API_KEY", "test-secret-key");
    vi.stubEnv("PAYMASTER_URL", "https://paymaster.example.invalid/rpc");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("returns the saved transaction through Redis and memory across the window boundary", async () => {
    const upstream = vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(JSON.stringify({ jsonrpc: "2.0", id: 2, result: { transaction_hash: "0x1" } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
    );
    // The next real boundary of the per-nonce window, so every signed time is in the future.
    const boundary = (Math.floor(Date.now() / 1000 / WINDOW) + 1) * WINDOW;
    const clock = { nowMs: (boundary - 60) * 1000 };
    const redis = fakeRedis(clock);
    const limiters = [
      new MemoryRateLimiter(),
      new RedisRateLimiter({ url: "https://redis.example.invalid", token: "t", fetch: redis.fetch, log: () => undefined }),
    ];
    for (const accountLimiter of limiters) {
      clock.nowMs = (boundary - 60) * 1000;
      vi.setSystemTime(clock.nowMs);
      const signed = executeBody(CONTRIBUTE_BUNDLE(), { executeBefore: boundary + 3_600 });
      const quota = { accountLimiter, verifySignature: async () => "valid" as const };
      expect((await send(signed, quota)).status).toBe(200);

      // Two minutes later a new window has started; the signature is still valid for an hour.
      clock.nowMs = (boundary + 60) * 1000;
      vi.setSystemTime(clock.nowMs);
      const replay = await send(signed, quota);
      expect(replay.status).toBe(200);
      expect(await replay.json()).toMatchObject({ result: { transaction_hash: "0x1" } });

      clock.nowMs = (boundary + 3_599) * 1000;
      vi.setSystemTime(clock.nowMs);
      expect((await send(signed, quota)).status).toBe(200);
    }
    expect(upstream).toHaveBeenCalledTimes(2);
  });
});
