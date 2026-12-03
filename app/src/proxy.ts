import { NextResponse, type NextRequest } from "next/server";
import { isApiPathname } from "./lib/countryBlock";
import { handleCountryGate } from "./lib/countryGate";
import { NETLIFY_EDGE_META_HEADER } from "./lib/hostingPlatform";
import {
  createCspNonce,
  pageScriptPolicy,
  readScriptCspMode,
  scriptCspHeaderName,
} from "./lib/securityHeaders";

/**
 * Next.js 16 Proxy (replaces deprecated middleware.ts): the country gate, then the page script
 * policy with a fresh nonce for every page response (A-5).
 */
export function proxy(request: NextRequest) {
  return handleCountryGate(request, undefined, () => withPageScriptPolicy(request));
}

/**
 * Pages get the script policy with a new nonce, report-only unless CSP_SCRIPT_POLICY=enforce at
 * build time. Next.js reads the nonce from the forwarded request header and puts it on its own
 * scripts (every page renders per request). API responses carry only the static headers.
 */
export function withPageScriptPolicy(request: NextRequest): NextResponse {
  if (isApiPathname(request.nextUrl.pathname)) return NextResponse.next();
  const policy = pageScriptPolicy(createCspNonce(), process.env.NEXT_PUBLIC_STARKNET_RPC_URL, {
    dev: process.env.NODE_ENV === "development",
  });
  const headers = new Headers(request.headers);
  headers.delete("content-security-policy-report-only");
  headers.delete(NETLIFY_EDGE_META_HEADER);
  headers.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(scriptCspHeaderName(readScriptCspMode()), policy);
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static/|_next/image$|favicon\\.ico$|icons/|sw\\.js$|manifest\\.webmanifest$).*)",
  ],
};
