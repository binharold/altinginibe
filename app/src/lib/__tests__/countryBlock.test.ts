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

  it("logs a warning and ignores invalid ISO-3166-1 alpha-2 entries", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const parsed = parseBlockedCountries("IND, India, GB, 12");
    expect(warnSpy).toHaveBeenCalled();
    expect(Array.from(parsed)).toEqual(["GB"]);
    warnSpy.mockRestore();
  });

  it("blocks IN, gh, and ' ZA ' and allows GB, PK, AE, PH on Vercel", () => {
    const vercelProd = { NODE_ENV: "production", VERCEL: "1" };

    for (const code of ["IN", "gh", " ZA "]) {
      const res = handleCountryGate(makeNextReq("/", code), vercelProd);
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toContain("/blocked");
    }

    for (const code of ["GB", "PK", "AE", "PH"]) {
      const res = handleCountryGate(makeNextReq("/", code), vercelProd);
      expect(res.status).toBe(200);
    }
  });

  it("returns 451 JSON for /api/paymaster from a blocked country and blocks /join/x and /invite/x", async () => {
    const vercelProd = { NODE_ENV: "production", VERCEL: "1" };

    const apiRes = handleCountryGate(
      makeNextReq("/api/paymaster", "IN"),
      vercelProd
    );
    expect(apiRes.status).toBe(451);
    const body = await apiRes.json();
    expect(body.error).toMatch(/unavailable in your region/i);

    expect(
      handleCountryGate(makeNextReq("/join/0x123", "GH"), vercelProd).status
    ).toBe(307);
    expect(
      handleCountryGate(makeNextReq("/invite/abc", "ZA"), vercelProd).status
    ).toBe(307);
  });

  it.each(["/_next/data/x", "/_next/other", "/_nextish", "/_next/staticity", "/_next/image-extra"])(
    "gates %s for a blocked country",
    (path) => expect(shouldBlockRequest(path, "IN")).toBe(true)
  );

  it("never redirects /blocked, /sw.js, /manifest.webmanifest, or /icons/*", () => {
    const vercelProd = { NODE_ENV: "production", VERCEL: "1" };

    for (const exemptPath of [
      "/blocked",
      "/sw.js",
      "/_next/static/chunks/app.js",
      "/_next/image",
      "/manifest.webmanifest",
      "/icons/icon-192.svg",
    ]) {
      const res = handleCountryGate(makeNextReq(exemptPath, "IN"), vercelProd);
      expect(res.status).toBe(200);
    }
  });

  it("fails closed in production when geo header is missing, and respects GEO_MISSING_POLICY=allow", () => {
    expect(resolveGeoMissingPolicy({ NODE_ENV: "production" })).toBe("block");
    expect(resolveGeoMissingPolicy({ NODE_ENV: "development" })).toBe("allow");

    // Production without header -> blocked (fail closed)
    const prodBlocked = handleCountryGate(makeNextReq("/"), {
      NODE_ENV: "production",
      VERCEL: "1",
    });
    expect(prodBlocked.status).toBe(307);

    // Production with explicit GEO_MISSING_POLICY=allow -> allowed
    const prodAllowed = handleCountryGate(makeNextReq("/"), {
      NODE_ENV: "production",
      VERCEL: "1",
      GEO_MISSING_POLICY: "allow",
    });
    expect(prodAllowed.status).toBe(200);

    // Local dev without header -> allowed
    const devAllowed = handleCountryGate(makeNextReq("/"), {
      NODE_ENV: "development",
    });
    expect(devAllowed.status).toBe(200);
  });

  it("trusts x-vercel-ip-country ONLY when VERCEL=1 (ignores spoofed client header off Vercel)", () => {
    const spoofedHeaders = new Headers({ "x-vercel-ip-country": "GB" });
    // Off Vercel in production: spoofed GB header is ignored -> treated as missing -> fail closed (blocked)
    expect(
      extractTrustedCountryHeader(spoofedHeaders, { NODE_ENV: "production" })
    ).toBeNull();
    const res = handleCountryGate(makeNextReq("/", "GB"), {
      NODE_ENV: "production",
    });
    expect(res.status).toBe(307);

    // On Vercel: header is trusted
    expect(
      extractTrustedCountryHeader(spoofedHeaders, {
        NODE_ENV: "production",
        VERCEL: "1",
      })
    ).toBe("GB");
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
