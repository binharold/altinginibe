import { describe, expect, it, vi } from "vitest";
import { normalizeFelt } from "../chain/config";
import {
  handleClaim,
  handleRegister,
  handleView,
  MAX_UNVERIFIED_CLAIMS_PER_CIRCLE,
  type MetadataDeps,
} from "../metadata/handlers";
import {
  MetadataStoreError,
  REDIS_MAX_UPDATE_ATTEMPTS,
  RedisRestMetadataStore,
  redisKey,
} from "../metadata/redisStore";
import { decodeVaultParam, methodNotAllowed, respond } from "../metadata/server";
import { JsonFileMetadataStore, MemoryMetadataStore } from "../metadata/store";
import {
  STORE_NOT_CONFIGURED,
  UnconfiguredMetadataStore,
  createMetadataStore,
  selectMetadataStore,
} from "../metadata/storeConfig";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import type { CircleMetadataRecord } from "../metadata/types";
import { CHAIN_ID, FakeChain, installVault, signTyped, TEST_CONFIG, VAULT } from "./fakeChain";

const URL_ = "https://fake-upstash.example";
const TOKEN = "super-secret-token-AbC123";
const NOW = 1_900_000_000;
const CODE = "0123456789abcdef0123456789abcdef";

/**
 * Minimal Upstash REST emulation: POST / with a JSON command array, Bearer auth,
 * `{ result }` / `{ error }` replies. Supports only HMGET and the two EVAL scripts
 * the store uses, interpreted by their effect (CAS on `version` / bump-and-put).
 * Each command is atomic (single-threaded like Redis); deterministic microtask
 * yields interleave concurrent requests so CAS races always occur without random
 * timer starvation.
 */
class FakeRedisRest {
  readonly hashes = new Map<string, Map<string, string>>();
  commands: string[][] = [];
  casFailures = 0;
  failWith: number | null = null;

  constructor(private readonly interleave = true) {}

  private async yieldTurns(turns: number) {
    if (!this.interleave) return;
    for (let i = 0; i < turns; i += 1) {
      await Promise.resolve();
    }
  }

  private exec(args: string[]): unknown {
    const [cmd, ...rest] = args;
    if (cmd === "HMGET") {
      const [key, ...fields] = rest;
      const h = this.hashes.get(key);
      return fields.map((f) => h?.get(f) ?? null);
    }
    if (cmd === "EVAL") {
      const [script, numKeys, key, ...argv] = rest;
      if (numKeys !== "1") throw new Error("ERR numkeys");
      const h = this.hashes.get(key) ?? new Map<string, string>();
      if (script.includes("if cur ~= ARGV[1]")) {
        const cur = h.get("version") ?? "0";
        if (cur !== argv[0]) {
          this.casFailures += 1;
          return 0;
        }
        h.set("version", String(Number(cur) + 1));
        h.set("data", argv[1]);
        this.hashes.set(key, h);
        return 1;
      }
      if (script.includes("HINCRBY")) {
        const v = Number(h.get("version") ?? "0") + 1;
        h.set("version", String(v));
        h.set("data", argv[0]);
        this.hashes.set(key, h);
        return v;
      }
      throw new Error("ERR unknown script");
    }
    throw new Error(`ERR unknown command '${cmd}'`);
  }

  fetch: typeof fetch = async (input, init) => {
    expect(String(input)).toBe(URL_);
    expect(init?.method).toBe("POST");
    const headers = new Headers(init?.headers);
    if (headers.get("authorization") !== `Bearer ${TOKEN}`) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
    }
    if (this.failWith) {
      return new Response(JSON.stringify({ error: `boom ${TOKEN}` }), { status: this.failWith });
    }
    const args = JSON.parse(String(init?.body)) as string[];
    await this.yieldTurns(1);
    this.commands.push(args);
    let reply: Response;
    let wonCas = false;
    try {
      const result = this.exec(args);
      wonCas = args[0] === "EVAL" && result === 1;
      reply = new Response(JSON.stringify({ result }), { status: 200 });
    } catch (err) {
      reply = new Response(JSON.stringify({ error: (err as Error).message }), { status: 400 });
    }
    // Let retrying losers re-enter the microtask queue before the previous winner
    // starts its next queued update, preventing FIFO starvation while keeping real races.
    await this.yieldTurns(wonCas ? 3 : 1);
    return reply;
  };

  store(token = TOKEN) {
    return new RedisRestMetadataStore({ url: `${URL_}/`, token, fetch: this.fetch, backoff: () => Promise.resolve() });
  }
}

function record(overrides: Partial<CircleMetadataRecord> = {}): CircleMetadataRecord {
  return {
    vault: "0x0ABC",
    name: "Our susu",
    homeTimezone: "Africa/Lagos",
    localTime: "12:00",
    inviteCodeHash: "0".repeat(64),
    organizer: "0x1",
    createdAt: NOW,
    claims: {},
    ...overrides,
  };
}

function addClaim(addr: string) {
  return (current: CircleMetadataRecord | null) => {
    if (!current) return { record: null, result: "missing" };
    current.claims[addr] = { address: addr, displayName: addr, verified: false, source: "unverifiable" as const, claimedAt: NOW };
    return { record: current, result: "ok" };
  };
}

describe("RedisRestMetadataStore", () => {
  it("round-trips a record under a lowercased, prefixed key", async () => {
    const redis = new FakeRedisRest();
    const store = redis.store();
    expect(await store.get("0xabc")).toBeNull();
    await store.put(record());
    expect(redisKey("0x0ABC")).toBe("altinginibe:v1:circle:0xabc");
    expect([...redis.hashes.keys()]).toEqual(["altinginibe:v1:circle:0xabc"]);
    expect(await store.get("0xABC")).toEqual(record());
    // A second instance (another serverless function) sees the same data.
    expect(await redis.store().get("0x000abc")).toEqual(record());
    // Only the record fields are stored, nothing else.
    expect(JSON.parse(redis.hashes.get(redisKey("0xabc"))!.get("data")!)).toEqual(record());
  });

  it("update: null record leaves the store unchanged; missing record is passed as null", async () => {
    const redis = new FakeRedisRest();
    const store = redis.store();
    expect(await store.update("0xabc", addClaim("0x2"))).toBe("missing");
    expect(redis.hashes.size).toBe(0);
    await store.put(record());
    const before = redis.commands.length;
    expect(await store.update("0xabc", () => ({ record: null, result: 42 }))).toBe(42);
    expect(redis.commands.slice(before).map((c) => c[0])).toEqual(["HMGET"]);
    const created = await store.update("0xdef", (cur) => ({ record: cur ?? record({ vault: "0xdef" }), result: cur }));
    expect(created).toBeNull();
    expect((await store.get("0xdef"))?.vault).toBe("0xdef");
  });

  it("keeps every write when many updates race across several instances", async () => {
    const redis = new FakeRedisRest();
    await redis.store().put(record());
    const instances = [redis.store(), redis.store(), redis.store(), redis.store()];
    const addrs = Array.from({ length: 40 }, (_, i) => normalizeFelt(BigInt(0x1000 + i)));
    const results = await Promise.all(addrs.map((a, i) => instances[i % instances.length].update("0xabc", addClaim(a))));
    expect(results.every((r) => r === "ok")).toBe(true);
    const final = await redis.store().get("0xabc");
    expect(Object.keys(final!.claims).sort()).toEqual([...addrs].sort());
    expect(redis.casFailures).toBeGreaterThan(0); // the race really happened and was retried
  });

  it("re-runs mutate on a lost compare-and-set instead of overwriting (deterministic race)", async () => {
    const redis = new FakeRedisRest(false);
    await redis.store().put(record());
    const a = redis.store();
    const b = redis.store();
    let calls = 0;
    const result = await a.update("0xabc", async (cur) => {
      calls += 1;
      if (calls === 1) await b.update("0xabc", addClaim("0xb")); // B commits between A's read and write
      return addClaim("0xa")(cur);
    });
    expect(result).toBe("ok");
    expect(calls).toBe(2);
    expect(Object.keys((await a.get("0xabc"))!.claims).sort()).toEqual(["0xa", "0xb"]);
  });

  it("put bumps the version so a concurrent update cannot overwrite it", async () => {
    const redis = new FakeRedisRest(false);
    await redis.store().put(record());
    const a = redis.store();
    let calls = 0;
    await a.update("0xabc", async (cur) => {
      calls += 1;
      if (calls === 1) await redis.store().put(record({ name: "Renamed" }));
      return addClaim("0xa")(cur);
    });
    const final = (await a.get("0xabc"))!;
    expect(final.name).toBe("Renamed");
    expect(Object.keys(final.claims)).toEqual(["0xa"]);
  });

  it("gives up after too many conflicts with a store error and does not sleep after the final attempt (R4-12)", async () => {
    const redis = new FakeRedisRest(false);
    await redis.store().put(record());
    const other = redis.store();
    const backoff = vi.fn(() => Promise.resolve());
    const store = new RedisRestMetadataStore({ url: `${URL_}/`, token: TOKEN, fetch: redis.fetch, backoff });
    await expect(
      store.update("0xabc", async (cur) => {
        await other.put(record({ name: `n${Math.random()}` }));
        return addClaim("0xa")(cur);
      })
    ).rejects.toBeInstanceOf(MetadataStoreError);
    expect(backoff).toHaveBeenCalledTimes(REDIS_MAX_UPDATE_ATTEMPTS - 1);
  });

  it("throws on non-2xx, Redis errors and network errors without leaking the token or URL", async () => {
    const redis = new FakeRedisRest(false);
    const store = redis.store();
    const errors: unknown[] = [];
    redis.failWith = 500;
    await store.get("0xabc").catch((e) => errors.push(e));
    await store.put(record()).catch((e) => errors.push(e));
    await store.update("0xabc", addClaim("0x2")).catch((e) => errors.push(e));
    redis.failWith = null;
    await redis.store("wrong-token").get("0xabc").catch((e) => errors.push(e)); // 401
    const broken = new RedisRestMetadataStore({
      url: URL_,
      token: TOKEN,
      fetch: async () => {
        throw new Error(`connect failed ${URL_} ${TOKEN}`);
      },
    });
    await broken.get("0xabc").catch((e) => errors.push(e));
    const errorReply = new RedisRestMetadataStore({
      url: URL_,
      token: TOKEN,
      fetch: async () => new Response(JSON.stringify({ error: `ERR ${TOKEN}` }), { status: 200 }),
    });
    await errorReply.get("0xabc").catch((e) => errors.push(e));
    expect(errors).toHaveLength(6);
    for (const err of errors) {
      expect(err).toBeInstanceOf(MetadataStoreError);
      const text = `${(err as Error).message} ${(err as MetadataStoreError).publicMessage} ${String((err as Error).stack)} ${JSON.stringify(err)}`;
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain("fake-upstash");
      expect((err as Error).cause).toBeUndefined();
    }
    expect((errors[0] as Error).message).toContain("HTTP 500");
  });

  it("works behind the real handlers: parallel member claims are all kept", async () => {
    const chain = new FakeChain();
    const ORG = "0xa11ce";
    installVault(chain, { organizer: ORG });
    chain.addAccount(ORG, "0x5eed");
    const members = Array.from({ length: 8 }, (_, i) => ({ addr: normalizeFelt(BigInt(0xb0b0 + i)), key: normalizeFelt(BigInt(0x7000 + i)) }));
    for (const m of members) chain.addAccount(m.addr, m.key);
    const redis = new FakeRedisRest();
    const depsFor = (): MetadataDeps => ({ config: TEST_CONFIG, rpc: chain, store: redis.store(), now: () => NOW });
    const codeHash = await sha256Hex(CODE);
    const fields = { name: "Our susu", homeTimezone: "Africa/Lagos", localTime: "12:00", inviteCodeHash: codeHash, organizerName: "Ada" };
    const td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields, issuedAt: NOW });
    const reg = await handleRegister(
      { vault: VAULT, ...fields, address: ORG, issuedAt: NOW, signature: signTyped(td, ORG, "0x5eed") },
      depsFor()
    );
    expect(reg.status).toBe(200);
    const claims = await Promise.all(
      members.map((m, i) => {
        const displayName = `Member ${i}`;
        const ctd = buildCircleActionTypedData({
          chainId: CHAIN_ID,
          action: "claim",
          vault: normalizeFelt(VAULT),
          fields: { displayName, inviteCodeHash: codeHash },
          issuedAt: NOW,
        });
        return handleClaim(
          VAULT,
          { inviteCode: CODE, address: m.addr, displayName, issuedAt: NOW, signature: signTyped(ctd, m.addr, m.key) },
          depsFor()
        );
      })
    );
    expect(claims.every((c) => c.status === 200)).toBe(true);
    const view = await handleView(VAULT, { inviteCode: CODE }, depsFor());
    expect((view.body as { claims: unknown[] }).claims).toHaveLength(members.length + 1);
  });

  it("R7: racing claims across instances keep names unique and never overshoot the unverified cap", async () => {
    const chain = new FakeChain();
    const ORG = "0xa11ce";
    installVault(chain, { organizer: ORG });
    chain.addAccount(ORG, "0x5eed");
    const redis = new FakeRedisRest();
    const depsFor = (): MetadataDeps => ({ config: TEST_CONFIG, rpc: chain, store: redis.store(), now: () => NOW });
    const codeHash = await sha256Hex(CODE);
    const fields = { name: "Our susu", homeTimezone: "Africa/Lagos", localTime: "12:00", inviteCodeHash: codeHash, organizerName: "Ada" };
    const td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields, issuedAt: NOW });
    expect(
      (await handleRegister({ vault: VAULT, ...fields, address: ORG, issuedAt: NOW, signature: signTyped(td, ORG, "0x5eed") }, depsFor())).status
    ).toBe(200);
    const claimAs = async (addr: string, displayName: string) => {
      const ctd = buildCircleActionTypedData({
        chainId: CHAIN_ID,
        action: "claim",
        vault: normalizeFelt(VAULT),
        fields: { displayName, inviteCodeHash: codeHash },
        issuedAt: NOW,
      });
      // Undeployed accounts: every claim is unverified.
      return handleClaim(VAULT, { inviteCode: CODE, address: addr, displayName, issuedAt: NOW, signature: signTyped(ctd, addr, "0x99") }, depsFor());
    };
    const ghosts = Array.from({ length: 4 }, (_, i) => normalizeFelt(BigInt(0xd000 + i)));
    const same = await Promise.all(ghosts.map((g) => claimAs(g, "Same Name")));
    expect(same.filter((r) => r.status === 200)).toHaveLength(1);
    expect(same.filter((r) => r.status === 409 && (r.body as { code?: string }).code === "NAME_TAKEN")).toHaveLength(3);

    const many = Array.from({ length: MAX_UNVERIFIED_CLAIMS_PER_CIRCLE + 5 }, (_, i) => normalizeFelt(BigInt(0xe000 + i)));
    const results = await Promise.all(many.map((g, i) => claimAs(g, `Ghost ${i}`)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(MAX_UNVERIFIED_CLAIMS_PER_CIRCLE - 1);
    const stored = Object.values((await redis.store().get(VAULT))!.claims).filter((c) => !c.verified);
    expect(stored).toHaveLength(MAX_UNVERIFIED_CLAIMS_PER_CIRCLE);
  });
});

describe("metadata store selection", () => {
  const log = vi.fn();

  it("uses Redis when the Upstash pair is set, and accepts Vercel KV names", () => {
    expect(selectMetadataStore({ UPSTASH_REDIS_REST_URL: URL_, UPSTASH_REDIS_REST_TOKEN: TOKEN, VERCEL: "1" })).toEqual({
      kind: "redis",
      source: "UPSTASH_REDIS_REST",
      url: URL_,
      token: TOKEN,
    });
    expect(selectMetadataStore({ KV_REST_API_URL: URL_, KV_REST_API_TOKEN: TOKEN })).toMatchObject({ kind: "redis", source: "KV_REST_API" });
    // A complete Upstash pair wins over KV names.
    expect(
      selectMetadataStore({ UPSTASH_REDIS_REST_URL: URL_, UPSTASH_REDIS_REST_TOKEN: TOKEN, KV_REST_API_URL: "https://other.example", KV_REST_API_TOKEN: "x" })
    ).toMatchObject({ source: "UPSTASH_REDIS_REST", url: URL_ });
    expect(createMetadataStore({ KV_REST_API_URL: URL_, KV_REST_API_TOKEN: TOKEN }, { log })).toBeInstanceOf(RedisRestMetadataStore);
  });

  it("keeps the file store (or memory) for local dev, devnet and tests", () => {
    expect(selectMetadataStore({}, "/work/app")).toEqual({ kind: "file", file: "/work/app/.data/circles.json" });
    expect(selectMetadataStore({ METADATA_FILE: "/tmp/x.json" })).toEqual({ kind: "file", file: "/tmp/x.json" });
    expect(createMetadataStore({}, { log })).toBeInstanceOf(JsonFileMetadataStore);
    expect(createMetadataStore({ METADATA_STORE: "memory" }, { log })).toBeInstanceOf(MemoryMetadataStore);
    expect(log).not.toHaveBeenCalled();
  });

  it("never silently falls back on a half or unsafe Redis config, and never logs the token", () => {
    const logs: string[] = [];
    const capture = (m: string) => logs.push(m);
    for (const env of [
      { UPSTASH_REDIS_REST_URL: URL_ },
      { KV_REST_API_TOKEN: TOKEN },
      { UPSTASH_REDIS_REST_URL: "http://fake-upstash.example", UPSTASH_REDIS_REST_TOKEN: TOKEN },
      { UPSTASH_REDIS_REST_URL: "not a url", UPSTASH_REDIS_REST_TOKEN: TOKEN },
    ]) {
      expect(selectMetadataStore(env).kind).toBe("unconfigured");
      expect(createMetadataStore(env, { log: capture })).toBeInstanceOf(UnconfiguredMetadataStore);
    }
    expect(selectMetadataStore({ UPSTASH_REDIS_REST_URL: "http://127.0.0.1:8079", UPSTASH_REDIS_REST_TOKEN: TOKEN }).kind).toBe("redis");
    expect(logs).toHaveLength(4);
    expect(logs.join("\n")).not.toContain(TOKEN);
    expect(logs.join("\n")).not.toContain("fake-upstash");
  });

  it("on Vercel without a store: reads are empty, writes fail with 503 'metadata store not configured'", async () => {
    const logs: string[] = [];
    for (const env of [{ VERCEL: "1" }, { VERCEL: "1", METADATA_STORE: "memory" }, { VERCEL_ENV: "production" }]) {
      const store = createMetadataStore(env, { log: (m) => logs.push(m) });
      expect(store).toBeInstanceOf(UnconfiguredMetadataStore);
      expect(await store.get("0xabc")).toBeNull();
      await expect(store.put(record())).rejects.toThrow(STORE_NOT_CONFIGURED);
      const res = await respond(() => store.update("0xabc", () => ({ record: record(), result: { status: 200, body: {} } })));
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "metadata store not configured" });
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(logs[0]).toContain("Writes return 503");
  });

  it("handles malformed percent-encoded vault params safely and sets Allow/Cache-Control on 405 (R4-11, R4-13)", () => {
    expect(decodeVaultParam("%E0%A4%A")).toBeNull();
    expect(decodeVaultParam("0x0abc")).toBe("0x0abc");
    const res = methodNotAllowed();
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("maps Redis failures to a generic 503 without details", async () => {
    const redis = new FakeRedisRest(false);
    redis.failWith = 502;
    const store = redis.store();
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await respond(() => store.update("0xabc", () => ({ record: null, result: { status: 200, body: {} } })));
    expect(res.status).toBe(503);
    const body = JSON.stringify(await res.json());
    expect(body).toBe(JSON.stringify({ error: "metadata store unavailable" }));
    expect(spy.mock.calls.flat().join(" ")).not.toContain(TOKEN);
    spy.mockRestore();
  });
});
