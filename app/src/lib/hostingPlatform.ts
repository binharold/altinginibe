// Hosting platform marker shared by the country gate, the metadata store and the paymaster.
// Kept free of imports so the Netlify edge function (Deno) and the Cloudflare Worker entry can
// bundle it too.

/**
 * Name of the server-side marker that says which hosting platform this build runs on.
 *
 * `app/next.config.ts` bakes the value into the bundle at build time through the Next.js `env`
 * option, and `BUILD_HOSTING_PLATFORM` below is replaced by a string literal. Request headers
 * can never set it, and the owner never sets it by hand:
 * - "netlify": Netlify sets `NETLIFY=true` during the build only; its functions do not receive
 *   it at runtime (docs.netlify.com/build/functions/environment-variables/).
 * - "cloudflare": the OpenNext build command in `app/open-next.config.ts` sets
 *   `HOSTING_PLATFORM_TARGET=cloudflare`, so every OpenNext Cloudflare build carries it.
 */
export const HOSTING_PLATFORM_ENV = "HOSTING_PLATFORM_BUILD_MARKER";
export const NETLIFY_PLATFORM = "netlify";
export const CLOUDFLARE_PLATFORM = "cloudflare";

/** Build-time only (next.config.ts): the marker for this build. An ambiguous build fails. */
export function resolveBuildHostingPlatform(buildEnv: Record<string, string | undefined>): string {
  const netlify = buildEnv.NETLIFY === "true";
  const target = buildEnv.HOSTING_PLATFORM_TARGET ?? "";
  if (target !== "" && target !== CLOUDFLARE_PLATFORM) {
    throw new Error('HOSTING_PLATFORM_TARGET must be empty or "cloudflare".');
  }
  if (netlify && target !== "") {
    throw new Error("A Cloudflare build cannot run inside a Netlify build (NETLIFY=true).");
  }
  if (netlify) return NETLIFY_PLATFORM;
  return target;
}

// Literal `process.env.X` access: Next.js inlines it at build time (`env` in next.config.ts).
// `typeof process` and the try/catch keep the module loadable where `process` does not exist or
// env access is denied (the Netlify edge runtime bundles this file but never uses the marker).
function readBuildHostingPlatform(): string {
  try {
    return (typeof process !== "undefined" ? process.env.HOSTING_PLATFORM_BUILD_MARKER : undefined) ?? "";
  } catch {
    return "";
  }
}
const BUILD_HOSTING_PLATFORM: string = readBuildHostingPlatform();

type Env = Record<string, string | undefined>;

/**
 * Runtime environment plus the build-time marker. The baked value always wins, so a runtime
 * variable with the same name cannot switch the platform on or off.
 */
export function runtimeEnv(base: Env = process.env): Env {
  return { ...base, [HOSTING_PLATFORM_ENV]: BUILD_HOSTING_PLATFORM };
}

/** True only when the build-time marker says Netlify. `NETLIFY=true` at runtime is not trusted. */
export function isNetlifyRuntime(env: { readonly [HOSTING_PLATFORM_ENV]?: string }): boolean {
  return env[HOSTING_PLATFORM_ENV] === NETLIFY_PLATFORM;
}

/** True only when the build-time marker says Cloudflare. No runtime variable or header counts. */
export function isCloudflareRuntime(env: { readonly [HOSTING_PLATFORM_ENV]?: string }): boolean {
  return env[HOSTING_PLATFORM_ENV] === CLOUDFLARE_PLATFORM;
}

/** A supported hosting platform: trusted geo and client IP, no persistent disk, many instances. */
export function isHostedRuntime(env: { readonly [HOSTING_PLATFORM_ENV]?: string }): boolean {
  return isNetlifyRuntime(env) || isCloudflareRuntime(env);
}

/**
 * Header our own Netlify edge function (`app/netlify/edge-functions/country-gate.ts`) sets for
 * the server functions. It carries Netlify's documented `context.geo.country.code` and
 * `context.ip`, bound to the platform-generated `x-nf-request-id`, so a client cannot forge it
 * (the same pattern the Netlify Next.js adapter uses for `x-next-request-meta`).
 */
export const NETLIFY_EDGE_META_HEADER = "x-altinginibe-netlify-edge";
export const NETLIFY_REQUEST_ID_HEADER = "x-nf-request-id";

export interface NetlifyEdgeMeta {
  requestID: string;
  country: string;
  ip: string;
}

interface HeaderReader {
  get(name: string): string | null;
}

/**
 * Reads the edge meta header. Returns null when it is missing, malformed, not bound to this
 * request's `x-nf-request-id`, or the fields are not strings. Callers still validate values.
 */
export function readNetlifyEdgeMeta(headers: HeaderReader): NetlifyEdgeMeta | null {
  const raw = headers.get(NETLIFY_EDGE_META_HEADER);
  const requestID = headers.get(NETLIFY_REQUEST_ID_HEADER)?.trim();
  if (!raw || !requestID || raw.length > 512) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const meta = parsed as Record<string, unknown>;
    if (meta.requestID !== requestID) return null;
    if (typeof meta.country !== "string" || typeof meta.ip !== "string") return null;
    return { requestID, country: meta.country, ip: meta.ip };
  } catch {
    return null;
  }
}

/** What our Cloudflare Worker entry knows about the visitor of the current request. */
export interface CloudflareVisitor {
  /** ISO country from `request.cf.country`, or null when Cloudflare does not know it. */
  country: string | null;
  /** `CF-Connecting-IP`, which Cloudflare sets on every incoming request. */
  ip: string;
}

/**
 * Global slot for the entry's per-request storage (an AsyncLocalStorage, `cloudflareGate.ts`). The
 * entry and the Next.js bundle are separate bundles in the same isolate, so they meet on
 * globalThis. Nothing travels in a request header, so there is nothing a client could forge.
 */
export const CLOUDFLARE_VISITOR_SLOT = Symbol.for("altinginibe.cloudflareVisitor");

/**
 * The current request's visitor, or null when our Worker entry did not run (for example a
 * deployment pointed at the generated OpenNext worker). Callers still validate values.
 */
export function readCloudflareVisitor(): CloudflareVisitor | null {
  const storage = (globalThis as Record<symbol, unknown>)[CLOUDFLARE_VISITOR_SLOT] as
    | { getStore(): CloudflareVisitor | undefined }
    | undefined;
  return storage?.getStore() ?? null;
}
