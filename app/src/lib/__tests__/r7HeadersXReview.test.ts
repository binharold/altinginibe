// R7 cross-review (headers / country gate): checks added while reviewing ai-panel/e95d89ce-1-5.
// See docs/reviews/R7-xreview-server-headers.md.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isExemptFromCountryBlock, shouldBlockRequest } from "../countryBlock";
import { pageScriptPolicy, securityHeaders } from "../securityHeaders";

const NONCE = "AAAAAAAAAAAAAAAAAAAAAA==";

const toml = readFileSync(new URL("../../../../netlify.toml", import.meta.url), "utf8");

function excludedPaths(): string[] {
  const line = toml.match(/^\s*excludedPath = (\[.*\])\s*$/m);
  expect(line).toBeTruthy();
  return JSON.parse(line![1]) as string[];
}

/** The only paths the owner allows to skip the country gate (D-2). */
const ALLOWED_EXEMPT = new Set([
  "/_next/static/*",
  "/_next/image",
  "/icons/*",
  "/manifest.webmanifest",
  "/sw.js",
  "/favicon.ico",
  "/blocked",
]);

describe("D-2: country gate exemptions (countryBlock.ts and netlify.toml agree)", () => {
  it("netlify.toml excludes only allowed paths from the edge gate", () => {
    for (const p of excludedPaths()) expect(ALLOWED_EXEMPT.has(p)).toBe(true);
  });

  it("every netlify.toml exclusion is also exempt in countryBlock.ts (the Next proxy uses the same set)", () => {
    for (const p of excludedPaths()) {
      expect(isExemptFromCountryBlock(p.replace(/\*$/, "x.js"))).toBe(true);
    }
  });

  it.each([
    "/_next/data/build/en.json",
    "/_next/foo",
    "/_next/static",
    "/_next/imagex",
    "/api/circles",
    "/api/paymaster",
    "/api/circles/0x1/claims",
    "/iconsx",
    "/icons",
    "/sw.js.map",
    "/blocked/x",
    "/",
  ])("keeps %s gated for a blocked country", (path) => {
    expect(isExemptFromCountryBlock(path)).toBe(false);
    expect(shouldBlockRequest(path, "IN", { NODE_ENV: "production" })).toBe(true);
  });
});

describe("security headers: parity and Cartridge passkey delegation", () => {
  function tomlHeaders(): Record<string, string> {
    const section = toml.match(/^\[\[headers\]\]\s+for = "\/\*"\s+\[headers\.values\]\n((?:[ \t]+[^\n]+\n?)+)/m);
    expect(section).toBeTruthy();
    return Object.fromEntries(
      section![1].trim().split("\n").map((line) => {
        const [, key, value] = line.trim().match(/^([\w-]+) = (".*")$/)!;
        return [key, JSON.parse(value) as string];
      })
    );
  }

  it("has exactly one [[headers]] rule, so Netlify never concatenates two values for one name", () => {
    expect(toml.match(/^\[\[headers\]\]/gm)).toHaveLength(1);
    const keys = Object.keys(tomlHeaders()).map((k) => k.toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("every header value is a single value (no comma-joined duplicates like 'DENY, DENY')", () => {
    const headers = securityHeaders();
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["Strict-Transport-Security"]).not.toContain(",");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    const features = headers["Permissions-Policy"].split(", ").map((d) => d.split("=")[0]);
    expect(new Set(features).size).toBe(features.length);
  });

  it("delegates WebAuthn to the keychain origin the INSTALLED @cartridge/controller uses", () => {
    const controller = new URL("../../../node_modules/@cartridge/controller/dist/", import.meta.url);
    const bundle = readdirSync(controller)
      .filter((f) => f.endsWith(".js"))
      .map((f) => readFileSync(new URL(f, controller), "utf8"))
      .join("\n");
    // The keychain iframe's allow attribute asks for both WebAuthn features ...
    expect(bundle.includes('"publickey-credentials-create *","publickey-credentials-get *"')).toBe(true);
    // ... and its default keychain origin is x.cartridge.gg.
    expect(/=\s*"https:\/\/x\.cartridge\.gg"/.test(bundle)).toBe(true);
    const policy = securityHeaders()["Permissions-Policy"];
    expect(policy).toContain('publickey-credentials-get=(self "https://x.cartridge.gg")');
    expect(policy).toContain('publickey-credentials-create=(self "https://x.cartridge.gg")');
    expect(pageScriptPolicy(NONCE)).toContain("frame-src 'self' https://x.cartridge.gg");
  });

  it("the page policy's connect-src includes the configured RPC origin, Cartridge API and static assets", () => {
    const connect = pageScriptPolicy(NONCE, "https://starknet-sepolia.example.org/rpc/v0_9")
      .split("; ")
      .find((d) => d.startsWith("connect-src "))!
      .split(" ");
    for (const origin of ["'self'", "https://starknet-sepolia.example.org", "https://api.cartridge.gg", "https://static.cartridge.gg"]) {
      expect(connect).toContain(origin);
    }
  });

  it("the static header enforces only frame-ancestors/base-uri/object-src (the page policy is per request)", () => {
    const enforced = securityHeaders()["Content-Security-Policy"];
    expect(enforced).not.toMatch(/script-src|connect-src|default-src/);
    expect(tomlHeaders()["Content-Security-Policy"]).toBe(enforced);
  });
});
