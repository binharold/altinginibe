import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  BLOCKED_API_ERROR,
  extractTrustedCountryHeader,
  isApiPathname,
  shouldBlockRequest,
  type GeoEnv,
} from "./countryBlock";
import { isNetlifyRuntime, runtimeEnv } from "./hostingPlatform";

/**
 * Evaluates regional access restrictions for a NextRequest:
 * - Default blocklist: IN, GH, ZA (configurable via BLOCKED_COUNTRIES).
 * - Trusts no request header off Netlify and Cloudflare: without a platform country, production
 *   fails closed.
 * - Fails closed in production when the geo header is missing unless GEO_MISSING_POLICY=allow.
 * - Returns HTTP 451 JSON for /api/* requests and redirects page requests to /blocked.
 *
 * Netlify (build-time marker): this proxy ALWAYS defers (`NextResponse.next()`). The only
 * country gate there is `app/netlify/edge-functions/country-gate.ts` (logic:
 * `src/lib/netlifyEdgeGate.ts`), which reads Netlify's platform `context.geo`, blocks IN/GH/ZA
 * (BLOCKED_COUNTRIES) and missing geo (unless GEO_MISSING_POLICY=allow) with 307 /blocked or
 * 451 on /api/*, and strips any client copy of the edge meta header. Reasons:
 * - The adapter (@netlify/plugin-nextjs 5.16.9) runs a Node.js proxy as a framework edge
 *   function, which Netlify runs BEFORE user edge functions, and Next 16 gives it no geo. So the
 *   proxy normally never sees our edge meta; a header it does see came from the client.
 * - Evaluating the meta here adds no security (a client able to skip the edge function could
 *   simply omit the header) but can block everyone: if the proxy ever runs where the
 *   `x-nf-request-id` differs from the one the edge function bound (seen in local
 *   `netlify dev`), every allowed request would be redirected to /blocked.
 *
 * Cloudflare (build-time marker): the authoritative gate is the Worker entry
 * `app/cloudflare/worker.ts` (logic: `src/lib/cloudflareGate.ts`), which runs before this proxy in
 * the same isolate. This proxy evaluates the same rules again with the country the entry keeps for
 * the request, so a deployment that skips the entry has no trusted country and blocks everyone.
 *
 * Off both platforms (self-hosted or local) there is no platform country: production blocks every
 * request unless GEO_MISSING_POLICY=allow; development allows by default.
 * See docs/notes/netlify-hosting.md and docs/DEPLOY.md.
 */
export function handleCountryGate(
  request: NextRequest,
  env: GeoEnv = runtimeEnv(),
  /** The response for a request that may continue (the proxy adds the page script policy). */
  next: () => NextResponse = () => NextResponse.next()
): NextResponse {
  if (isNetlifyRuntime(env)) {
    return next();
  }

  const { pathname } = request.nextUrl;
  const trustedCountry = extractTrustedCountryHeader(request.headers, env);

  if (shouldBlockRequest(pathname, trustedCountry, env)) {
    if (isApiPathname(pathname)) {
      return NextResponse.json(
        { error: BLOCKED_API_ERROR },
        { status: 451, headers: { "cache-control": "no-store" } }
      );
    }

    const blockedUrl = request.nextUrl.clone();
    blockedUrl.pathname = "/blocked";
    blockedUrl.search = "";
    const redirect = NextResponse.redirect(blockedUrl);
    redirect.headers.set("cache-control", "no-store");
    return redirect;
  }

  return next();
}
