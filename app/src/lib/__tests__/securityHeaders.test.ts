import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import config from "../../../next.config";
import { pageScriptPolicy, securityHeaders } from "../securityHeaders";

const NONCE = "AAAAAAAAAAAAAAAAAAAAAA==";

describe("browser security headers", () => {
  it("serves the canonical values on every Next route", async () => {
    const rules = await config.headers?.();
    expect(rules?.[0]).toEqual({
      source: "/:path*",
      headers: Object.entries(securityHeaders()).map(([key, value]) => ({ key, value })),
    });
  });

  it("asks search engines not to index circle and invite pages (invite-only, RFP red line 4)", async () => {
    const rules = (await config.headers?.()) ?? [];
    const noindex = rules.filter((rule) =>
      rule.headers.some((h) => h.key === "X-Robots-Tag" && h.value === "noindex, nofollow"));
    expect(noindex.map((rule) => rule.source)).toEqual(["/", "/join/:path*", "/invite", "/invite/:path*"]);
    expect(rules).toHaveLength(1 + noindex.length);
  });

  it("mirrors the static headers on every Netlify CDN path (the page policy has one source, the proxy)", () => {
    const toml = readFileSync(new URL("../../../../netlify.toml", import.meta.url), "utf8");
    const section = toml.match(/^\[\[headers\]\]\s+for = "\/\*"\s+\[headers\.values\]\n((?:[ \t]+[^\n]+\n?)+)/m);
    expect(section).toBeTruthy();
    const values = Object.fromEntries(section![1].trim().split("\n").map((line) => {
      const [, key, value] = line.trim().match(/^([\w-]+) = (".*")$/)!;
      return [key, JSON.parse(value)];
    }));
    // Bulgu 6: the RPC-dependent page policy is never mirrored; it has one source (src/proxy.ts).
    expect(values).toEqual(securityHeaders());
    expect(JSON.stringify(securityHeaders())).not.toMatch(/connect-src|script-src/);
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
    const policy = pageScriptPolicy(NONCE, "https://rpc.example:9443/private?key=secret");
    expect(policy.split("; ").find(d => d.startsWith("connect-src "))?.split(" "))
      .toContain("https://rpc.example:9443");
    expect(policy).not.toMatch(/private|secret/);
    expect(policy).toContain("frame-src 'self' https://x.cartridge.gg https://profile.cartridge.gg");
  });
});
