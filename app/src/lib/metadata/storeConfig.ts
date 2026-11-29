// Server-only: chooses the metadata store from environment variables.
import path from "node:path";
import { isNetlifyRuntime } from "../hostingPlatform";
import { RedisRestMetadataStore, MetadataStoreError } from "./redisStore";
import {
  JsonFileMetadataStore,
  MemoryMetadataStore,
  type MetadataStore,
} from "./store";
import type { CircleMetadataRecord } from "./types";

export const STORE_NOT_CONFIGURED = "metadata store not configured";

/**
 * Used on Vercel or Netlify without a Redis store (and on half-configured Redis): reads are
 * empty, every write fails with 503 instead of landing in an ephemeral file.
 */
export class UnconfiguredMetadataStore implements MetadataStore {
  async get(): Promise<CircleMetadataRecord | null> {
    return null;
  }

  async put(): Promise<void> {
    throw new MetadataStoreError(STORE_NOT_CONFIGURED, STORE_NOT_CONFIGURED);
  }

  // Parameters are omitted on purpose: nothing is read, every update fails.
  async update<T>(): Promise<T> {
    throw new MetadataStoreError(STORE_NOT_CONFIGURED, STORE_NOT_CONFIGURED);
  }
}

type Env = Record<string, string | undefined>;

export type StoreSelection =
  | { kind: "redis"; source: "UPSTASH_REDIS_REST" | "KV_REST_API"; url: string; token: string }
  | { kind: "unconfigured"; reason: string }
  | { kind: "memory" }
  | { kind: "file"; file: string };

function value(env: Env, name: string): string {
  return env[name]?.trim() ?? "";
}

/** Token goes over HTTPS only; plain http is allowed for a local Redis REST proxy. */
function isAllowedUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.username || url.password) return false;
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Priority: a complete Upstash pair, then a complete Vercel KV pair. A half pair
 * or a bad URL never falls back to a file (it would hide the misconfiguration).
 * Without Redis: Vercel or Netlify (build-time marker; both have ephemeral filesystems) ->
 * unconfigured; METADATA_STORE=memory -> memory; else file.
 */
export function selectMetadataStore(env: Env, cwd = process.cwd()): StoreSelection {
  const pairs = [
    ["UPSTASH_REDIS_REST", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
    ["KV_REST_API", "KV_REST_API_URL", "KV_REST_API_TOKEN"],
  ] as const;
  let partial = false;
  for (const [source, urlName, tokenName] of pairs) {
    const url = value(env, urlName);
    const token = value(env, tokenName);
    if (url && token) {
      if (!isAllowedUrl(url)) {
        return { kind: "unconfigured", reason: `${urlName} must be an https URL without credentials` };
      }
      return { kind: "redis", source, url, token };
    }
    if (url || token) partial = true;
  }
  if (partial) {
    return { kind: "unconfigured", reason: "Redis REST URL and token must both be set" };
  }
  if (value(env, "VERCEL") || value(env, "VERCEL_ENV")) {
    return { kind: "unconfigured", reason: "no Redis REST store configured on Vercel" };
  }
  if (isNetlifyRuntime(env)) {
    return { kind: "unconfigured", reason: "no Redis REST store configured on Netlify" };
  }
  if (value(env, "METADATA_STORE") === "memory") return { kind: "memory" };
  return { kind: "file", file: value(env, "METADATA_FILE") || path.join(cwd, ".data", "circles.json") };
}

export function createMetadataStore(
  env: Env,
  options: { fetch?: typeof fetch; log?: (message: string) => void } = {}
): MetadataStore {
  const selection = selectMetadataStore(env);
  switch (selection.kind) {
    case "redis":
      return new RedisRestMetadataStore({ url: selection.url, token: selection.token, fetch: options.fetch });
    case "unconfigured":
      // Only the variable names / reason are logged, never values.
      (options.log ?? console.error)(`Metadata store disabled: ${selection.reason}. Writes return 503.`);
      return new UnconfiguredMetadataStore();
    case "memory":
      return new MemoryMetadataStore();
    case "file":
      return new JsonFileMetadataStore(selection.file);
  }
}
