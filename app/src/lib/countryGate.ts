import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  extractTrustedCountryHeader,
  shouldBlockRequest,
  type GeoEnv,
} from "./countryBlock";

/**
 * Evaluates regional access restrictions for a NextRequest:
 * - Default blocklist: IN, GH, ZA (configurable via BLOCKED_COUNTRIES).
 * - Trusts x-vercel-ip-country only when VERCEL === "1" (or TRUST_GEO_HEADER_IN_DEV === "1" in non-prod).
 * - Fails closed in production when the geo header is missing unless GEO_MISSING_POLICY=allow.
 * - Returns HTTP 451 JSON for /api/* requests and redirects page requests to /blocked.
 */
export function handleCountryGate(
  request: NextRequest,
  env: GeoEnv = process.env
): NextResponse {
  const { pathname } = request.nextUrl;
  const trustedCountry = extractTrustedCountryHeader(request.headers, env);

  if (shouldBlockRequest(pathname, trustedCountry, env)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Service unavailable in your region." },
        { status: 451 }
      );
    }

    const blockedUrl = request.nextUrl.clone();
    blockedUrl.pathname = "/blocked";
    blockedUrl.search = "";
    return NextResponse.redirect(blockedUrl);
  }

  return NextResponse.next();
}
