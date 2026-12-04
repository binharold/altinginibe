// Server-only module: talks to an Upstash Redis REST endpoint with plain fetch.
import { normalizeFelt } from "../chain/config";
import type { MetadataStore, StoreUpdate } from "./store";
import type { CircleMetadataRecord } from "./types";

export const REDIS_KEY_PREFIX = "altinginibe:v1:circle:";
/** Optimistic-concurrency retries before an update gives up (each retry re-reads). */
export const REDIS_MAX_UPDATE_ATTEMPTS = 16;
const REQUEST_TIMEOUT_MS = 5_000;

/**
 * Each record is one Redis hash: `version` (decimal counter, missing = "0") and
 * `data` (the CircleMetadataRecord as JSON, exactly the fields stored today).
 */

/** Compare-and-set: writes only if the stored version still equals ARGV[1]. */
const CAS_SCRIPT = `local cur = redis.call('HGET', KEYS[1], 'version') or '0'
if cur ~= ARGV[1] then return 0 end
redis.call('HSET', KEYS[1], 'version', tostring(tonumber(cur) + 1), 'data', ARGV[2])
return 1`;

/** Unconditional write that still bumps the version so in-flight CAS updates retry. */
const PUT_SCRIPT = `local v = redis.call('HINCRBY', KEYS[1], 'version', 1)
redis.call('HSET', KEYS[1], 'data', ARGV[1])
return v`;

/**
 * Store failure. The message never contains the token, the URL or the response
 * body; `publicMessage` is what an API client sees (HTTP 503).
 */
export class MetadataStoreError extends Error {
  constructor(
    message: string,
    public readonly publicMessage = "metadata store unavailable"
  ) {
    super(message);
    this.name = "MetadataStoreError";
  }
}

export interface RedisRestOptions {
  url: string;
  token: string;
  fetch?: typeof fetch;
  /** Delay between CAS retries (ms); defaults to a short random back-off. */
  backoff?: (attempt: number) => Promise<void>;
}

export function redisKey(vault: string): string {
  return `${REDIS_KEY_PREFIX}${normalizeFelt(vault).toLowerCase()}`;
}

/** Per-key in-process mutex so updates on one circle do not stall unrelated circles. */
class KeyedSerialQueue {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const next = previous.then(task, task);
    const settled = next.catch(() => undefined);
    this.tails.set(key, settled);
    void settled.then(() => {
      if (this.tails.get(key) === settled) this.tails.delete(key);
    });
    return next;
  }
}

function defaultBackoff(attempt: number): Promise<void> {
  const ms = Math.min(200, 5 * 2 ** attempt) * (0.5 + Math.random() / 2);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class RedisRestMetadataStore implements MetadataStore {
  private readonly url: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly backoff: (attempt: number) => Promise<void>;
  private readonly queues = new KeyedSerialQueue();

  constructor(options: RedisRestOptions) {
    this.url = options.url.replace(/\/+$/, "");
    this.token = options.token;
    this.fetchImpl = options.fetch ?? fetch;
    this.backoff = options.backoff ?? defaultBackoff;
  }

  private async command(args: string[]): Promise<unknown> {
    const name = args[0];
    let response: Response;
    try {
      response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(args),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new MetadataStoreError(`Metadata store ${name} request failed (network error).`);
    }
    if (!response.ok) {
      throw new MetadataStoreError(`Metadata store ${name} request failed with HTTP ${response.status}.`);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new MetadataStoreError(`Metadata store ${name} returned malformed JSON.`);
    }
    if (!payload || typeof payload !== "object" || "error" in payload || !("result" in payload)) {
      throw new MetadataStoreError(`Metadata store ${name} returned an error.`);
    }
    return (payload as { result: unknown }).result;
  }

  private async read(key: string): Promise<{ version: string; record: CircleMetadataRecord | null }> {
    const result = await this.command(["HMGET", key, "version", "data"]);
    if (!Array.isArray(result) || result.length !== 2) {
      throw new MetadataStoreError("Metadata store HMGET returned an unexpected shape.");
    }
    const [version, data] = result as [unknown, unknown];
    if (data === null || data === undefined) return { version: typeof version === "string" ? version : "0", record: null };
    if (typeof version !== "string" || typeof data !== "string") {
      throw new MetadataStoreError("Metadata store HMGET returned an unexpected shape.");
    }
    let record: unknown;
    try {
      record = JSON.parse(data);
    } catch {
      throw new MetadataStoreError("Metadata store record is not valid JSON.");
    }
    if (!record || typeof record !== "object" || typeof (record as { vault?: unknown }).vault !== "string") {
      throw new MetadataStoreError("Metadata store record has an unexpected shape.");
    }
    return { version, record: record as CircleMetadataRecord };
  }

  async get(vault: string): Promise<CircleMetadataRecord | null> {
    return (await this.read(redisKey(vault))).record;
  }

  async put(record: CircleMetadataRecord): Promise<void> {
    const key = redisKey(record.vault);
    await this.queues.run(key, async () => {
      await this.command(["EVAL", PUT_SCRIPT, "1", key, JSON.stringify(record)]);
    });
  }

  /**
   * Same contract as JsonFileMetadataStore.update, made safe across serverless
   * instances with optimistic concurrency: read (version, record), run `mutate`
   * on a fresh copy, then compare-and-set on the version. A lost race re-reads
   * and re-runs `mutate`, so `mutate` must be free of side effects (all handlers are).
   * A null record means "leave unchanged" and never writes.
   */
  update<T>(
    vault: string,
    mutate: (current: CircleMetadataRecord | null) => Promise<StoreUpdate<T>> | StoreUpdate<T>
  ): Promise<T> {
    const key = redisKey(vault);
    return this.queues.run(key, async () => {
      for (let attempt = 0; attempt < REDIS_MAX_UPDATE_ATTEMPTS; attempt += 1) {
        const { version, record: current } = await this.read(key);
        const { record, result } = await mutate(current);
        if (!record) return result;
        const ok = await this.command(["EVAL", CAS_SCRIPT, "1", key, version, JSON.stringify(record)]);
        if (ok === 1) return result;
        if (ok !== 0) throw new MetadataStoreError("Metadata store EVAL returned an unexpected value.");
        if (attempt + 1 < REDIS_MAX_UPDATE_ATTEMPTS) await this.backoff(attempt);
      }
      throw new MetadataStoreError("Metadata store update conflicted too often; try again.");
    });
  }
}
