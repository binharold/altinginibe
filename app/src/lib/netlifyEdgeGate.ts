// Netlify edge country gate. Runs in Netlify's Deno edge runtime through
// app/netlify/edge-functions/country-gate.ts and in Vitest. No Node or Next.js imports;
// explicit `.ts` extensions so Deno can bundle it.
import {
  blockedWebResponse,
  normalizeCountryCode,
  shouldBlockRequest,
  type GeoEnv,
} from "./countryBlock.ts";
import {
  NETLIFY_EDGE_META_HEADER,
  NETLIFY_REQUEST_ID_HEADER,
  type NetlifyEdgeMeta,
} from "./hostingPlatform.ts";

/** The parts of Netlify's edge `Context` we use (docs.netlify.com/build/edge-functions/api/). */
export interface NetlifyEdgeContext {
  geo?: { country?: { code?: string } };
  ip?: string;
  /** Documented Netlify request ID (fallback only; the `x-nf-request-id` header is preferred). */
  requestId?: string;
  next(request: Request): Promise<Response>;
}

/**
 * Server-only settings read with `Netlify.env.get` (variables set in the Netlify UI/CLI/API; on
 * the free plan they apply to all scopes, on Pro+ the scope must include Functions).
 */
export type EdgeEnvReader = (name: string) => string | undefined;

/**
 * Applies the same rules as src/proxy.ts with Netlify's platform geo:
 * blocked country or missing/invalid geo (fail closed by default) -> 307 /blocked or 451 on
 * /api/*. Allowed requests continue with a request-bound meta header carrying the country and
 * client IP for the server functions; any client-supplied copy of that header is removed.
 */
export async function handleNetlifyEdgeRequest(
  request: Request,
  context: NetlifyEdgeContext,
  readEnv: EdgeEnvReader
): Promise<Response> {
  const env: GeoEnv = {
    BLOCKED_COUNTRIES: readEnv("BLOCKED_COUNTRIES"),
    GEO_MISSING_POLICY: readEnv("GEO_MISSING_POLICY"),
    // Deployed Netlify sites are production: missing geo fails closed unless
    // GEO_MISSING_POLICY=allow is set explicitly.
    NODE_ENV: "production",
  };
  const country = normalizeCountryCode(context.geo?.country?.code);
  const { pathname } = new URL(request.url);

  if (shouldBlockRequest(pathname, country, env)) {
    return blockedWebResponse(request.url);
  }

  const headers = new Headers(request.headers);
  headers.delete(NETLIFY_EDGE_META_HEADER);
  // Bind to the `x-nf-request-id` request header: that is the value the server handler compares
  // against (same as the adapter's own `x-next-request-meta`, which is bound to the header on both
  // sides). `context.requestId` is only a fallback when the header is missing; it is not required
  // to equal the header, because that check adds no security (the binding only matters if the edge
  // function is bypassed, and this function always strips client copies) and a format difference
  // would silently push every client into the shared paymaster bucket.
  const headerRequestID = request.headers.get(NETLIFY_REQUEST_ID_HEADER)?.trim() ?? "";
  const contextRequestID = typeof context.requestId === "string" ? context.requestId.trim() : "";
  const requestID =
    (headerRequestID && headerRequestID.length <= 128 ? headerRequestID : "") ||
    (contextRequestID && contextRequestID.length <= 128 ? contextRequestID : "");
  if (requestID) {
    const meta: NetlifyEdgeMeta = {
      requestID,
      country: country ?? "",
      ip: typeof context.ip === "string" ? context.ip : "",
    };
    headers.set(NETLIFY_EDGE_META_HEADER, JSON.stringify(meta));
  }
  return context.next(new Request(request, { headers }));
}
