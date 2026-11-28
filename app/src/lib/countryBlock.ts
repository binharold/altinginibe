export const DEFAULT_BLOCKED_COUNTRIES = "IN,GH,ZA";

export function parseBlockedCountries(envValue?: string): Set<string> {
  const raw = envValue && envValue.trim().length > 0 ? envValue : DEFAULT_BLOCKED_COUNTRIES;
  const codes = raw
    .split(",")
    .map((code) => code.trim().toUpperCase())
    .filter((code) => code.length > 0);
  return new Set(codes);
}

export function isCountryBlocked(
  countryCode: string | null | undefined,
  blockedEnv?: string
): boolean {
  if (!countryCode || countryCode.trim().length === 0) {
    // Allow when the header is absent (e.g., local development).
    return false;
  }
  const normalized = countryCode.trim().toUpperCase();
  const blocked = parseBlockedCountries(blockedEnv);
  return blocked.has(normalized);
}

export function shouldRedirectBlockedRequest(
  pathname: string,
  countryCode: string | null | undefined,
  blockedEnv?: string
): boolean {
  if (
    pathname === "/blocked" ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/icons") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/sw.js" ||
    pathname === "/favicon.ico"
  ) {
    return false;
  }

  return isCountryBlocked(countryCode, blockedEnv);
}
