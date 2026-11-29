import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  BLOCKED_API_ERROR,
  extractTrustedCountryHeader,
  shouldBlockRequest,
  type GeoEnv,
} from "./countryBlock";
import {
  isNetlifyRuntime,
  NETLIFY_EDGE_META_HEADER,
  runtimeEnv,
} from "./hostingPlatform";

/**
 * Evaluates regional access restrictions for a NextRequest:
 * - Default blocklist: IN, GH, ZA (configurable via BLOCKED_COUNTRIES).
 * - Trusts x-vercel-ip-country only when VERCEL === "1" (or TRUST_GEO_HEADER_IN_DEV === "1" in non-prod).
 * - On Netlify (build-time marker) trusts only our edge function's request-bound meta header.
 * - Fails closed in production when the geo header is missing unless GEO_MISSING_POLICY=allow.
 * - Returns HTTP 451 JSON for /api/* requests and redirects page requests to /blocked.
 *
 * Netlify ordering: the Next.js adapter runs this proxy as a framework edge function, which
 * Netlify runs BEFORE user edge functions (docs.netlify.com/build/edge-functions/declarations/).
 * Next 16 also gives the proxy no geo data. So on Netlify the authoritative gate is
 * `app/netlify/edge-functions/country-gate.ts` (same rules, reads Netlify's `context.geo`),
 * which runs right after this proxy and before any page or route handler. When the meta header
 * is absent here, the proxy defers to it. When a meta header is present, it is evaluated and a
 * forged or malformed one fails closed.
 */
export function handleCountryGate(
  request: NextRequest,
  env: GeoEnv = runtimeEnv()
): NextResponse {
  const { pathname } = request.nextUrl;

  if (isNetlifyRuntime(env) && request.headers.get(NETLIFY_EDGE_META_HEADER) === null) {
    return NextResponse.next();
  }

  const trustedCountry = extractTrustedCountryHeader(request.headers, env);

  if (shouldBlockRequest(pathname, trustedCountry, env)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: BLOCKED_API_ERROR }, { status: 451 });
    }

    const blockedUrl = request.nextUrl.clone();
    blockedUrl.pathname = "/blocked";
    blockedUrl.search = "";
    return NextResponse.redirect(blockedUrl);
  }

  return NextResponse.next();
}
