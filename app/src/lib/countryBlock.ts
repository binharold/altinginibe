export const DEFAULT_BLOCKED_COUNTRIES = "IN,GH,ZA";

const ISO_ALPHA2_RE = /^[A-Z]{2}$/;

export type GeoMissingPolicy = "block" | "allow";

export interface GeoEnv {
  BLOCKED_COUNTRIES?: string;
  GEO_MISSING_POLICY?: string;
  NODE_ENV?: string;
  VERCEL?: string;
  TRUST_GEO_HEADER_IN_DEV?: string;
}

/**
 * Parses a comma-separated ISO 3166-1 alpha-2 country code list.
 * Invalid entries are warned and ignored; empty or all-invalid input falls back
 * to DEFAULT_BLOCKED_COUNTRIES ("IN,GH,ZA").
 */
export function parseBlockedCountries(envValue?: string): Set<string> {
  const raw =
    envValue && envValue.trim().length > 0
      ? envValue
      : DEFAULT_BLOCKED_COUNTRIES;
  const validCodes: string[] = [];

  for (const part of raw.split(",")) {
    const code = part.trim().toUpperCase();
    if (code.length === 0) continue;
    if (!ISO_ALPHA2_RE.test(code)) {
      console.warn(
        `[countryBlock] Ignoring invalid ISO-3166-1 alpha-2 country code: "${part.trim()}"`
      );
      continue;
    }
    validCodes.push(code);
  }

  if (validCodes.length === 0) {
    return new Set(DEFAULT_BLOCKED_COUNTRIES.split(","));
  }
  return new Set(validCodes);
}

/**
 * Resolves the policy when the geo-IP header is absent or untrusted:
 * - Production defaults to "block" (fail closed) unless GEO_MISSING_POLICY=allow.
 * - Non-production (local dev/tests) defaults to "allow" unless GEO_MISSING_POLICY=block.
 */
export function resolveGeoMissingPolicy(env: GeoEnv = process.env): GeoMissingPolicy {
  const raw = env.GEO_MISSING_POLICY?.trim().toLowerCase();
  if (raw === "block" || raw === "allow") {
    return raw;
  }
  return env.NODE_ENV === "production" ? "block" : "allow";
}

/**
 * Reads the country header ONLY when set by the trusted platform (VERCEL === "1")
 * or when explicitly opted in during non-production local testing (TRUST_GEO_HEADER_IN_DEV === "1").
 * Off Vercel in production, client-supplied `x-vercel-ip-country` headers are untrusted and ignored.
 */
export function extractTrustedCountryHeader(
  headers: { get(name: string): string | null },
  env: GeoEnv = process.env
): string | null {
  const isVercel = env.VERCEL === "1";
  const allowDevHeader =
    env.NODE_ENV !== "production" && env.TRUST_GEO_HEADER_IN_DEV === "1";

  if (!isVercel && !allowDevHeader) {
    return null;
  }

  const raw = headers.get("x-vercel-ip-country");
  if (!raw || raw.trim().length === 0) {
    return null;
  }
  const normalized = raw.trim().toUpperCase();
  return ISO_ALPHA2_RE.test(normalized) ? normalized : null;
}

export function isCountryBlocked(
  countryCode: string | null | undefined,
  blockedEnv?: string,
  missingPolicy: GeoMissingPolicy = "allow"
): boolean {
  if (!countryCode || countryCode.trim().length === 0) {
    return missingPolicy === "block";
  }
  const normalized = countryCode.trim().toUpperCase();
  if (!ISO_ALPHA2_RE.test(normalized)) {
    return missingPolicy === "block";
  }
  const blocked = parseBlockedCountries(blockedEnv);
  return blocked.has(normalized);
}

export function isExemptFromCountryBlock(pathname: string): boolean {
  return (
    pathname === "/blocked" ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/icons") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/sw.js" ||
    pathname === "/favicon.ico"
  );
}

export function shouldBlockRequest(
  pathname: string,
  countryCode: string | null | undefined,
  env: GeoEnv = process.env
): boolean {
  if (isExemptFromCountryBlock(pathname)) {
    return false;
  }
  const missingPolicy = resolveGeoMissingPolicy(env);
  return isCountryBlocked(countryCode, env.BLOCKED_COUNTRIES, missingPolicy);
}
