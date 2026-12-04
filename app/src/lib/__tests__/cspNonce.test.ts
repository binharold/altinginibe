/**
 * A-5 / R9-3 / G5: the page script policy carries a fresh nonce per page response, Next.js gets
 * the same nonce through the forwarded request header. The policy is enforced by default
 * (2026-12-04 audit, finding 14); CSP_SCRIPT_POLICY=report (baked in at build time) switches
 * it back to report-only as a rollback.
 */
import { getScriptNonceFromHeader } from "next/dist/server/app-render/get-script-nonce-from-header";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../../../next.config";
import { proxy, withPageScriptPolicy } from "../../proxy";
import { handleCountryGate } from "../countryGate";
import { createCspNonce, pageScriptPolicy, readScriptCspMode, securityHeaders } from "../securityHeaders";

const REPORT = "content-security-policy-report-only";
const ENFORCE = "content-security-policy";
const FORWARDED = "x-middleware-request-content-security-policy";

function page(path = "/", headers: Record<string, string> = {}) {
  return new NextRequest(`https://circle.example.com${path}`, { headers });
}

function nonceOf(policy: string | null): string | undefined {
  return policy ? getScriptNonceFromHeader(policy) : undefined;
}

function directive(policy: string, name: string): string[] {
  return (policy.split("; ").find((d) => d.startsWith(`${name} `)) ?? "").split(" ").slice(1);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("page script policy with a per-request nonce", () => {
  it("is enforced by default, and Next.js reads the same nonce from the forwarded header", () => {
    vi.stubEnv("CSP_SCRIPT_POLICY", "");
    const res = proxy(page("/join/0x1"));
    const policy = res.headers.get(ENFORCE);
    expect(policy).toBeTruthy();
    expect(res.headers.get(REPORT)).toBeNull();
    expect(res.headers.get(FORWARDED)).toBe(policy);
    const nonce = nonceOf(policy);
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(directive(policy!, "script-src")).toEqual(["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", "'wasm-unsafe-eval'"]);
  });

  it("is report-only only with exactly CSP_SCRIPT_POLICY=report", () => {
    vi.stubEnv("CSP_SCRIPT_POLICY", "report");
    expect(readScriptCspMode()).toBe("report");
    const res = proxy(page("/create"));
    expect(res.headers.get(REPORT)).toBe(res.headers.get(FORWARDED));
    expect(res.headers.get(ENFORCE)).toBeNull();
    for (const value of ["REPORT", "1", "false", "report ", "enforce", ""]) {
      vi.stubEnv("CSP_SCRIPT_POLICY", value);
      expect(readScriptCspMode()).toBe("enforce");
      expect(proxy(page()).headers.get(REPORT)).toBeNull();
      expect(proxy(page()).headers.get(ENFORCE)).toBeTruthy();
    }
  });

  it("uses a new nonce for every page response", () => {
    const nonces = new Set<string>();
    for (let i = 0; i < 50; i += 1) nonces.add(nonceOf(proxy(page()).headers.get(ENFORCE))!);
    expect(nonces.size).toBe(50);
    expect(createCspNonce()).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });

  it("a client cannot choose the nonce Next.js renders with", () => {
    const res = proxy(
      page("/", {
        "content-security-policy": "script-src 'nonce-attackerattackerattack=='",
        "content-security-policy-report-only": "script-src 'nonce-attackerattackerattack=='",
      })
    );
    const forwarded = res.headers.get(FORWARDED);
    expect(forwarded).not.toContain("attacker");
    expect(nonceOf(forwarded)).toBe(nonceOf(res.headers.get(ENFORCE)));
    // The client's report-only copy is dropped, so Next.js can only find ours.
    expect(res.headers.get("x-middleware-override-headers")).not.toMatch(/(^|,)content-security-policy-report-only(,|$)/);
  });

  it("leaves API responses with the static headers only", () => {
    for (const path of ["/api/paymaster", "/api/circles/0x1/view", "/api/stats"]) {
      const res = withPageScriptPolicy(page(path));
      expect(res.headers.get(REPORT)).toBeNull();
      expect(res.headers.get(ENFORCE)).toBeNull();
      expect(res.headers.get(FORWARDED)).toBeNull();
    }
  });

  it("applies on Netlify (the gate defers there) and never to a blocked request", () => {
    const req = page("/");
    const netlify = handleCountryGate(req, { HOSTING_PLATFORM_BUILD_MARKER: "netlify" }, () => withPageScriptPolicy(req));
    expect(nonceOf(netlify.headers.get(ENFORCE))).toBeTruthy();
    // Off Netlify in production there is no trusted country, so the gate fails closed.
    const blocked = page("/");
    const res = handleCountryGate(blocked, { NODE_ENV: "production" }, () => withPageScriptPolicy(blocked));
    expect(res.status).toBe(307);
    expect(res.headers.get(ENFORCE)).toBeNull();
  });

  it("allows eval only in development, and never inline scripts or plugins", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(directive(proxy(page()).headers.get(ENFORCE)!, "script-src")).toContain("'unsafe-eval'");
    // (In production the gate itself redirects a request without trusted geo, so call the policy step.)
    vi.stubEnv("NODE_ENV", "production");
    const policy = withPageScriptPolicy(page()).headers.get(ENFORCE)!;
    expect(directive(policy, "script-src")).not.toContain("'unsafe-eval'");
    expect(directive(policy, "script-src")).not.toContain("'unsafe-inline'");
    // It repeats the always-enforced directives, so an enforced copy is never weaker.
    expect(policy.startsWith(securityHeaders()["Content-Security-Policy"] + "; ")).toBe(true);
    expect(policy).not.toMatch(/127\.0\.0\.1|localhost/);
  });

  it("adds the configured RPC origin only, and refuses a nonce that could break the header", () => {
    const policy = pageScriptPolicy(createCspNonce(), "https://rpc.example:9443/private?key=secret");
    expect(directive(policy, "connect-src")).toContain("https://rpc.example:9443");
    expect(policy).not.toMatch(/private|secret/);
    expect(() => pageScriptPolicy("abc'; script-src *", undefined)).toThrow();
    expect(() => pageScriptPolicy(createCspNonce(), "javascript:alert(1)")).toThrow();
  });

  it("next.config.ts bakes the mode in at build time (enforce unless exactly report)", () => {
    expect(nextConfig.env?.CSP_SCRIPT_POLICY).toBe(process.env.CSP_SCRIPT_POLICY === "report" ? "report" : "enforce");
  });
});
