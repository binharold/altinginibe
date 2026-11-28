import { describe, expect, it } from "vitest";
import {
  isCountryBlocked,
  parseBlockedCountries,
  shouldRedirectBlockedRequest,
} from "../countryBlock";

describe("countryBlock", () => {
  it("defaults to blocking IN, GH, and ZA", () => {
    const blocked = parseBlockedCountries();
    expect(blocked.has("IN")).toBe(true);
    expect(blocked.has("GH")).toBe(true);
    expect(blocked.has("ZA")).toBe(true);
    expect(blocked.size).toBe(3);
  });

  it("blocks default countries case-insensitively", () => {
    expect(isCountryBlocked("IN")).toBe(true);
    expect(isCountryBlocked("gh")).toBe(true);
    expect(isCountryBlocked(" za ")).toBe(true);
  });

  it("allows non-blocked corridor countries", () => {
    expect(isCountryBlocked("GB")).toBe(false);
    expect(isCountryBlocked("PK")).toBe(false);
    expect(isCountryBlocked("AE")).toBe(false);
    expect(isCountryBlocked("PH")).toBe(false);
  });

  it("allows requests when country header is missing or empty (dev fallback)", () => {
    expect(isCountryBlocked(null)).toBe(false);
    expect(isCountryBlocked(undefined)).toBe(false);
    expect(isCountryBlocked("")).toBe(false);
    expect(isCountryBlocked("   ")).toBe(false);
  });

  it("respects custom BLOCKED_COUNTRIES env var", () => {
    expect(isCountryBlocked("US", "US,CA")).toBe(true);
    expect(isCountryBlocked("IN", "US,CA")).toBe(false);
  });

  it("redirects normal routes for blocked countries but skips /blocked and static assets", () => {
    expect(shouldRedirectBlockedRequest("/", "IN")).toBe(true);
    expect(shouldRedirectBlockedRequest("/create", "ZA")).toBe(true);
    expect(shouldRedirectBlockedRequest("/blocked", "IN")).toBe(false);
    expect(shouldRedirectBlockedRequest("/_next/static/chunk.js", "IN")).toBe(
      false
    );
    expect(shouldRedirectBlockedRequest("/manifest.webmanifest", "GH")).toBe(
      false
    );
    expect(shouldRedirectBlockedRequest("/sw.js", "GH")).toBe(false);
    expect(shouldRedirectBlockedRequest("/", null)).toBe(false);
  });
});
