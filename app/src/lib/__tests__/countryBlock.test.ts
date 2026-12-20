import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import {
  extractTrustedCountryHeader,
  isCountryBlocked,
  parseBlockedCountries,
  resolveGeoMissingPolicy,
  shouldBlockRequest,
} from "../countryBlock";
import { handleCountryGate } from "../countryGate";
import { handleNetlifyEdgeRequest, type NetlifyEdgeContext } from "../netlifyEdgeGate";

function makeNextReq(
  path: string,
  countryHeader?: string
): NextRequest {
  const headers = new Headers();
  if (countryHeader !== undefined) {
    headers.set("x-vercel-ip-country", countryHeader);
  }
  return new NextRequest(`https://circle.example.com${path}`, { headers });
}

describe("countryBlock & proxy.ts regional gate (A-06, A-17)", () => {
  it("defaults to blocking IN, GH, and ZA and falls back when empty", () => {
    const blocked = parseBlockedCountries();
    expect(blocked.has("IN")).toBe(true);
    expect(blocked.has("GH")).toBe(true);
    expect(blocked.has("ZA")).toBe(true);
    expect(blocked.size).toBe(3);

    expect(parseBlockedCountries("   ")).toEqual(blocked);
  });

  it("logs a warning and ignores invalid ISO-3166-1 alpha-2 entries (defaults stay blocked)", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const parsed = parseBlockedCountries("IND, India, GB, 12");
    expect(warnSpy).toHaveBeenCalled();
    // Audit 2026-12-20 S-3: a broken list adds its valid entries to the defaults.
    expect(Array.from(parsed)).toEqual(["GB", "IN", "GH", "ZA"]);
    warnSpy.mockRestore();
  });

  // Netlify is the only hosting platform: its edge function applies the country rules.
  function edgeGate(path: string, code: string) {
    const context: NetlifyEdgeContext = {
      geo: { country: { code } },
      ip: "203.0.113.7",
      next: async () => new Response("origin", { status: 200 }),
    };
    return handleNetlifyEdgeRequest(new Request(`https://circle.example.com${path}`), context, () => undefined);
  }

  it("blocks IN, gh, and ' ZA ' and allows GB, PK, AE, PH on the Netlify edge", async () => {
    for (const code of ["IN", "gh", " ZA "]) {
      const res = await edgeGate("/", code);
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toContain("/blocked");
    }

    for (const code of ["GB", "PK", "AE", "PH"]) {
      const res = await edgeGate("/", code);
      expect(res.status).toBe(200);
    }
  });

  it("returns 451 JSON for /api/paymaster from a blocked country and blocks /join/x and /invite/x", async () => {
    const apiRes = await edgeGate("/api/paymaster", "IN");
    expect(apiRes.status).toBe(451);
    const body = await apiRes.json();
    expect(body.error).toMatch(/unavailable in your region/i);

    expect((await edgeGate("/join/0x123", "GH")).status).toBe(307);
    expect((await edgeGate("/invite/abc", "ZA")).status).toBe(307);
  });

  it.each(["/_next/data/x", "/_next/other", "/_nextish", "/_next/staticity", "/_next/image-extra"])(
    "gates %s for a blocked country",
    (path) => expect(shouldBlockRequest(path, "IN")).toBe(true)
  );

  it("never redirects /blocked, /sw.js, /manifest.webmanifest, or /icons/*", async () => {
    // Production with no trusted country fails closed everywhere except these exempt paths.
    const offPlatformProd = { NODE_ENV: "production" };

    for (const exemptPath of [
      "/blocked",
      "/sw.js",
      "/_next/static/chunks/app.js",
      "/_next/image",
      "/manifest.webmanifest",
      "/icons/icon-192.svg",
    ]) {
      const res = handleCountryGate(makeNextReq(exemptPath, "IN"), offPlatformProd);
      expect(res.status).toBe(200);
      expect((await edgeGate(exemptPath, "IN")).status).toBe(200);
    }
  });

  it("fails closed in production when geo header is missing, and respects GEO_MISSING_POLICY=allow", () => {
    expect(resolveGeoMissingPolicy({ NODE_ENV: "production" })).toBe("block");
    expect(resolveGeoMissingPolicy({ NODE_ENV: "development" })).toBe("allow");

    // Production without header -> blocked (fail closed)
    const prodBlocked = handleCountryGate(makeNextReq("/"), {
      NODE_ENV: "production",
    });
    expect(prodBlocked.status).toBe(307);

    // Production with explicit GEO_MISSING_POLICY=allow -> allowed
    const prodAllowed = handleCountryGate(makeNextReq("/"), {
      NODE_ENV: "production",
      GEO_MISSING_POLICY: "allow",
    });
    expect(prodAllowed.status).toBe(200);

    // Local dev without header -> allowed
    const devAllowed = handleCountryGate(makeNextReq("/"), {
      NODE_ENV: "development",
    });
    expect(devAllowed.status).toBe(200);
  });

  it("never trusts another host's geo header (Vercel support was removed; Netlify only)", () => {
    const spoofedHeaders = new Headers({ "x-vercel-ip-country": "GB" });
    // Old Vercel markers and the old dev switch no longer turn any client header into a country.
    const envs: Array<Record<string, string>> = [
      { NODE_ENV: "production" },
      { NODE_ENV: "production", VERCEL: "1" },
      { NODE_ENV: "production", VERCEL_ENV: "production" },
      { NODE_ENV: "development", TRUST_GEO_HEADER_IN_DEV: "1" },
    ];
    for (const env of envs) {
      expect(extractTrustedCountryHeader(spoofedHeaders, env)).toBeNull();
    }
    // In production the spoofed GB header is treated as missing -> fail closed (blocked).
    expect(handleCountryGate(makeNextReq("/", "GB"), { NODE_ENV: "production", VERCEL: "1" } as Record<string, string>).status).toBe(307);
  });

  it("respects custom BLOCKED_COUNTRIES env var", () => {
    expect(isCountryBlocked("US", "US,CA")).toBe(true);
    expect(isCountryBlocked("IN", "US,CA")).toBe(false);
    expect(
      shouldBlockRequest("/", "US", {
        NODE_ENV: "production",
        BLOCKED_COUNTRIES: "US,CA",
      })
    ).toBe(true);
  });
});
