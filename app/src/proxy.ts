import type { NextRequest } from "next/server";
import { handleCountryGate } from "./lib/countryGate";

/**
 * Next.js 16 Proxy (replaces deprecated middleware.ts).
 */
export function proxy(request: NextRequest) {
  return handleCountryGate(request);
}

export const config = {
  matcher: [
    "/((?!_next/static/|_next/image$|favicon\\.ico$|icons/|sw\\.js$|manifest\\.webmanifest$).*)",
  ],
};
