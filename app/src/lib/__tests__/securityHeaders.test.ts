import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import config from "../../../next.config";
import { securityHeaders } from "../securityHeaders";

describe("browser security headers", () => {
  it("serves the canonical values on every Next route", async () => {
    expect(await config.headers?.()).toEqual([{
      source: "/:path*",
      headers: Object.entries(securityHeaders(process.env.NEXT_PUBLIC_STARKNET_RPC_URL))
        .map(([key, value]) => ({ key, value })),
    }]);
  });

  it("mirrors the static-safe headers on every Netlify CDN path (the RPC-dependent CSP has one source)", () => {
    const toml = readFileSync(new URL("../../../../netlify.toml", import.meta.url), "utf8");
    const section = toml.match(/^\[\[headers\]\]\s+for = "\/\*"\s+\[headers\.values\]\n((?:[ \t]+[^\n]+\n?)+)/m);
    expect(section).toBeTruthy();
    const values = Object.fromEntries(section![1].trim().split("\n").map((line) => {
      const [, key, value] = line.trim().match(/^([\w-]+) = (".*")$/)!;
      return [key, JSON.parse(value)];
    }));
    // Bulgu 6: everything but the RPC-dependent report-only CSP, which has one source (next.config.ts).
    const { "Content-Security-Policy-Report-Only": reportOnly, ...mirrored } = securityHeaders();
    expect(values).toEqual(mirrored);
    expect(reportOnly).toContain("connect-src");
    expect(toml).not.toMatch(/^\s*Content-Security-Policy-Report-Only\s*=/m);
  });

  it("enforces the minimal policy and delegates only the required WebAuthn origins", () => {
    const headers = securityHeaders();
    expect(headers["Content-Security-Policy"]).toBe("frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
    for (const operation of ["get", "create"]) {
      expect(headers["Permissions-Policy"].split(", ")).toContain(
        `publickey-credentials-${operation}=(self "https://x.cartridge.gg")`
      );
    }
  });

  it("allows the configured RPC origin without including its path or query", () => {
    const policy = securityHeaders("https://rpc.example:9443/private?key=secret")["Content-Security-Policy-Report-Only"];
    expect(policy.split("; ").find(d => d.startsWith("connect-src "))?.split(" "))
      .toContain("https://rpc.example:9443");
    expect(policy).not.toMatch(/private|secret/);
    expect(policy).toContain("frame-src 'self' https://x.cartridge.gg https://profile.cartridge.gg");
  });
});
