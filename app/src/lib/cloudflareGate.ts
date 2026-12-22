// Cloudflare country gate. Runs in the Worker entry app/cloudflare/worker.ts, before the OpenNext
// server and in the same isolate, and in Vitest. No Next.js imports.
import { AsyncLocalStorage } from "node:async_hooks";
import {
  blockedWebResponse,
  normalizeCountryCode,
  shouldBlockRequest,
  type GeoEnv,
} from "./countryBlock.ts";
import {
  CLOUDFLARE_PLATFORM,
  CLOUDFLARE_VISITOR_SLOT,
  HOSTING_PLATFORM_ENV,
  type CloudflareVisitor,
} from "./hostingPlatform.ts";
import { securityHeaders } from "./securityHeaders.ts";

/** The visitor of each request in progress; read back through readCloudflareVisitor(). */
const visitors = new AsyncLocalStorage<CloudflareVisitor>();
Object.defineProperty(globalThis, CLOUDFLARE_VISITOR_SLOT, { value: visitors, configurable: true });

/** Cloudflare's code for "no country data"; Tor is "T1", which is not a letter code anyway. */
const CLOUDFLARE_UNKNOWN_COUNTRY = "XX";

/** The Worker variables the gate reads (dashboard variables arrive in the Worker's `env`). */
export interface CloudflareGateEnv {
  readonly BLOCKED_COUNTRIES?: unknown;
  readonly GEO_MISSING_POLICY?: unknown;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * The visitor's country from `request.cf`, the object Cloudflare attaches to an incoming request.
 * It is not a header, so a client cannot send one. "XX" (unknown) and "T1" (Tor) count as missing.
 */
export function cloudflareCountry(request: Request): string | null {
  const cf = (request as { cf?: { country?: unknown } }).cf;
  const country = normalizeCountryCode(text(cf?.country));
  return country === CLOUDFLARE_UNKNOWN_COUNTRY ? null : country;
}

/**
 * Adds the static Content-Security-Policy to a response that has none: API replies, files, and
 * pages in report-only mode. Pages normally carry the proxy's nonce policy, which repeats the
 * static directives and is left alone (next.config.ts explains why the header is added here).
 */
function withStaticPolicy(response: Response): Response {
  if (response.headers.has("content-security-policy")) return response;
  const copy = new Response(response.body, response);
  copy.headers.set("Content-Security-Policy", securityHeaders()["Content-Security-Policy"]);
  return copy;
}

/**
 * Applies the same rules as the Netlify edge gate with Cloudflare's own geo: blocked country or
 * missing/unknown geo (fail closed by default) -> 307 /blocked or 451 on /api/*. Allowed requests
 * continue to the server, which can read the country and client IP from memory.
 */
export async function handleCloudflareRequest(
  request: Request,
  workerEnv: CloudflareGateEnv,
  next: (request: Request) => Promise<Response>
): Promise<Response> {
  const env: GeoEnv = {
    BLOCKED_COUNTRIES: text(workerEnv.BLOCKED_COUNTRIES),
    GEO_MISSING_POLICY: text(workerEnv.GEO_MISSING_POLICY),
    NODE_ENV: "production",
    [HOSTING_PLATFORM_ENV]: CLOUDFLARE_PLATFORM,
  };
  const country = cloudflareCountry(request);
  if (shouldBlockRequest(new URL(request.url).pathname, country, env)) {
    return blockedWebResponse(request.url);
  }

  const headers = new Headers(request.headers);
  // Nothing in the app reads CF-IPCountry; it is removed so nothing ever starts to by mistake.
  headers.delete("cf-ipcountry");
  const visitor = { country, ip: request.headers.get("cf-connecting-ip") ?? "" };
  return visitors.run(visitor, async () =>
    withStaticPolicy(await next(new Request(request, { headers })))
  );
}
