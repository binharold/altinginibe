import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { shouldRedirectBlockedRequest } from "./lib/countryBlock";

export function middleware(request: NextRequest) {
  const country = request.headers.get("x-vercel-ip-country");
  const { pathname } = request.nextUrl;

  if (
    shouldRedirectBlockedRequest(
      pathname,
      country,
      process.env.BLOCKED_COUNTRIES
    )
  ) {
    const blockedUrl = request.nextUrl.clone();
    blockedUrl.pathname = "/blocked";
    blockedUrl.search = "";
    return NextResponse.redirect(blockedUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons/|sw.js|manifest.webmanifest).*)"],
};
