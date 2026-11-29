// Hosting platform marker shared by the country gate, the metadata store and the paymaster.
// Kept free of imports so the Netlify edge function (Deno) can bundle it too.

/**
 * Name of the server-side marker that says "this build runs on Netlify".
 *
 * Netlify sets `NETLIFY=true` only during the build; serverless and edge functions do not
 * receive it at runtime (docs.netlify.com/build/functions/environment-variables/). So
 * `app/next.config.ts` bakes the value into the bundle at build time through the Next.js
 * `env` option, and `BUILD_HOSTING_PLATFORM` below is replaced by a string literal.
 * Request headers can never set it, and the owner never sets it by hand.
 */
export const HOSTING_PLATFORM_ENV = "HOSTING_PLATFORM_BUILD_MARKER";
export const NETLIFY_PLATFORM = "netlify";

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

/** Same Vercel marker as before: exactly `VERCEL === "1"`. */
export function isVercelRuntime(env: { readonly VERCEL?: string }): boolean {
  return env.VERCEL === "1";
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
