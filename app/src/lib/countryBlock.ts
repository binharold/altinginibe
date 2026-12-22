// Explicit `.ts` extensions: the Netlify edge function (Deno) bundles this file as well.
import {
  HOSTING_PLATFORM_ENV,
  isCloudflareRuntime,
  isNetlifyRuntime,
  readCloudflareVisitor,
  readNetlifyEdgeMeta,
  runtimeEnv,
} from "./hostingPlatform.ts";
import { securityHeaders } from "./securityHeaders.ts";

export const DEFAULT_BLOCKED_COUNTRIES = "IN,GH,ZA";

const ISO_ALPHA2_RE = /^[A-Z]{2}$/;

export type GeoMissingPolicy = "block" | "allow";

export interface GeoEnv {
  BLOCKED_COUNTRIES?: string;
  GEO_MISSING_POLICY?: string;
  NODE_ENV?: string;
  /** Build-time platform marker (see hostingPlatform.ts); never set from request data. */
  [HOSTING_PLATFORM_ENV]?: string;
}

/** Configured values already warned about, so a typo is logged once, not on every request. */
const warnedBlockedValues = new Set<string>();

/**
 * Parses a comma-separated ISO 3166-1 alpha-2 country code list.
 * Empty input falls back to DEFAULT_BLOCKED_COUNTRIES ("IN,GH,ZA"). A list with any invalid
 * entry is a broken setting: it is warned (once per value) and the valid entries are added to
 * the defaults, so a typo such as "IN,GH;ZA" can never unblock a default country (audit
 * 2026-12-20, S-3). A list in which every entry is valid is used as written.
 */
export function parseBlockedCountries(envValue?: string): Set<string> {
  const raw =
    envValue && envValue.trim().length > 0
      ? envValue
      : DEFAULT_BLOCKED_COUNTRIES;
  const validCodes: string[] = [];
  const invalid: string[] = [];

  for (const part of raw.split(",")) {
    const code = part.trim().toUpperCase();
    if (code.length === 0) continue;
    if (!ISO_ALPHA2_RE.test(code)) {
      invalid.push(part.trim());
      continue;
    }
    validCodes.push(code);
  }

  if (invalid.length > 0) {
    if (!warnedBlockedValues.has(raw)) {
      if (warnedBlockedValues.size >= 16) warnedBlockedValues.clear();
      warnedBlockedValues.add(raw);
      console.warn(
        `[countryBlock] Ignoring invalid ISO-3166-1 alpha-2 country code(s): ${invalid
          .map((entry) => `"${entry}"`)
          .join(", ")}; the default blocked countries (${DEFAULT_BLOCKED_COUNTRIES}) stay blocked.`
      );
    }
    return new Set([...validCodes, ...DEFAULT_BLOCKED_COUNTRIES.split(",")]);
  }
  if (validCodes.length === 0) {
    return new Set(DEFAULT_BLOCKED_COUNTRIES.split(","));
  }
  return new Set(validCodes);
}

/**
 * Resolves the policy when the geo-IP header is absent or untrusted:
 * - Production defaults to "block" (fail closed) unless GEO_MISSING_POLICY=allow. A Cloudflare
 *   build is always production, whatever NODE_ENV the Worker runtime reports.
 * - Non-production (local dev/tests) defaults to "allow" unless GEO_MISSING_POLICY=block.
 */
export function resolveGeoMissingPolicy(env: GeoEnv = runtimeEnv()): GeoMissingPolicy {
  const raw = env.GEO_MISSING_POLICY?.trim().toLowerCase();
  if (raw === "block" || raw === "allow") {
    return raw;
  }
  return env.NODE_ENV === "production" || isCloudflareRuntime(env) ? "block" : "allow";
}

/** Normalizes a country code; anything that is not ISO 3166-1 alpha-2 becomes null (missing). */
export function normalizeCountryCode(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  const normalized = raw.trim().toUpperCase();
  return ISO_ALPHA2_RE.test(normalized) ? normalized : null;
}

/**
 * Reads the client country ONLY from a source the hosting platform controls (build-time marker,
 * see hostingPlatform.ts):
 * - Netlify: the meta header written by our own edge function from `context.geo.country.code`,
 *   bound to `x-nf-request-id`.
 * - Cloudflare: the value our own Worker entry took from `request.cf.country` and keeps in memory
 *   for this request; no header is read.
 * Everywhere else every geo header (including another host's, such as `x-vercel-ip-country`) is
 * client-controlled and ignored. Malformed, unbound or invalid values return null, which the
 * caller treats as "missing".
 */
export function extractTrustedCountryHeader(
  headers: { get(name: string): string | null },
  env: GeoEnv = runtimeEnv()
): string | null {
  if (isNetlifyRuntime(env)) {
    return normalizeCountryCode(readNetlifyEdgeMeta(headers)?.country);
  }
  if (isCloudflareRuntime(env)) {
    return normalizeCountryCode(readCloudflareVisitor()?.country);
  }
  return null;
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
    pathname.startsWith("/_next/static/") ||
    pathname === "/_next/image" ||
    pathname.startsWith("/icons/") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/sw.js" ||
    pathname === "/favicon.ico"
  );
}

export function shouldBlockRequest(
  pathname: string,
  countryCode: string | null | undefined,
  env: GeoEnv = runtimeEnv()
): boolean {
  if (isExemptFromCountryBlock(pathname)) {
    return false;
  }
  const missingPolicy = resolveGeoMissingPolicy(env);
  return isCountryBlocked(countryCode, env.BLOCKED_COUNTRIES, missingPolicy);
}

/**
 * True when `pathname` targets an `/api/*` route, including percent-encoded variants such as
 * `/api%2fstats` or `/%61pi/paymaster` that Next.js 16 decodes during static route matching.
 */
export function isApiPathname(pathname: string): boolean {
  const matchesApi = (p: string) => {
    const collapsed = p.replace(/^\/+/, "/");
    return collapsed === "/api" || collapsed.startsWith("/api/");
  };
  if (matchesApi(pathname)) return true;
  try {
    return matchesApi(decodeURIComponent(pathname));
  } catch {
    return false;
  }
}

export const BLOCKED_API_ERROR = "Service unavailable in your region.";

/**
 * Plain Web `Response` for a blocked request (used by the Netlify edge function and the
 * Cloudflare Worker entry, which cannot import next/server): HTTP 451 JSON for /api/*, otherwise a 307 redirect to /blocked.
 */
export function blockedWebResponse(requestUrl: string): Response {
  const url = new URL(requestUrl);
  if (isApiPathname(url.pathname)) {
    return new Response(JSON.stringify({ error: BLOCKED_API_ERROR }), {
      status: 451,
      headers: {
        ...securityHeaders(),
        "content-type": "application/json",
        "cache-control": "no-store",
      },
    });
  }
  const target = new URL("/blocked", url);
  return new Response(null, {
    status: 307,
    headers: {
      ...securityHeaders(),
      location: target.toString(),
      "cache-control": "no-store",
    },
  });
}
