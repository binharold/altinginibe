import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cloudflareAssetHeaders, CLOUDFLARE_STATIC_PATHS } from "../cloudflareAssetHeaders";
import { isEnvFile, nonPublicEnvNames } from "../cloudflareEnvFiles";
import { cloudflareCountry, handleCloudflareRequest, type CloudflareGateEnv } from "../cloudflareGate";
import { extractTrustedCountryHeader, isExemptFromCountryBlock, resolveGeoMissingPolicy } from "../countryBlock";
import { handleCountryGate } from "../countryGate";
import {
  CLOUDFLARE_VISITOR_SLOT,
  HOSTING_PLATFORM_ENV,
  isCloudflareRuntime,
  isHostedRuntime,
  isNetlifyRuntime,
  readCloudflareVisitor,
  resolveBuildHostingPlatform,
  runtimeEnv,
} from "../hostingPlatform";
import { selectMetadataStore } from "../metadata/storeConfig";
import {
  getPaymasterClientKey,
  handlePaymasterGet,
  isLocalTrialQuota,
  isPaymasterSponsorshipAllowed,
  resetPaymasterRateLimiter,
  SHARED_RATE_LIMIT_KEY,
} from "../paymasterHandler";
import { effectiveLimit, PAYMASTER_PER_IP, SHARED_CLIENT_KEY } from "../rateLimit";
import { securityHeaders } from "../securityHeaders";

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CF_PROD = { NODE_ENV: "production", [HOSTING_PLATFORM_ENV]: "cloudflare" };
const OFF_PLATFORM_PROD = { NODE_ENV: "production" };
const ORIGIN = "https://circle.example.com";

/** An incoming Worker request: Cloudflare attaches `cf` as a property, never as a header. */
function cfRequest(url: string, country: unknown, init: RequestInit = {}): Request {
  const request = new Request(new URL(url, ORIGIN), init);
  if (country !== undefined) Object.defineProperty(request, "cf", { value: { country } });
  return request;
}

/** Runs the gate and records what the wrapped server receives. */
async function runGate(
  request: Request,
  env: CloudflareGateEnv = {},
  reply: () => Response = () => new Response("origin")
) {
  const forwarded: Request[] = [];
  const response = await handleCloudflareRequest(request, env, async (allowed) => {
    forwarded.push(allowed);
    return reply();
  });
  return { response, forwarded };
}

/** Runs `check` where the server code runs: inside the gate, for an allowed visitor with this IP. */
async function asVisitor<T>(
  ip: string | undefined,
  check: (request: Request) => T | Promise<T>,
  extra: Record<string, string> = {}
): Promise<T> {
  const headers = { ...extra, ...(ip === undefined ? {} : { "cf-connecting-ip": ip }) };
  const results: T[] = [];
  await handleCloudflareRequest(cfRequest("/", "GB", { headers }), {}, async (allowed) => {
    await Promise.resolve();
    results.push(await check(allowed));
    return new Response("origin");
  });
  return results[0];
}

function nextReq(pathname: string, headers: Headers = new Headers()): NextRequest {
  return new NextRequest(`${ORIGIN}${pathname}`, { headers });
}

function apiReq(headers: Headers): Request {
  return new Request(`${ORIGIN}/api/paymaster`, { method: "POST", headers });
}

/** wrangler.jsonc without its comments (none of its strings contain "//"). */
function wranglerConfig() {
  const text = readFileSync(path.join(APP_DIR, "wrangler.jsonc"), "utf8");
  return JSON.parse(text.replace(/^\s*\/\/.*$/gm, ""));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("Cloudflare platform marker", () => {
  it("comes from the build only: NETLIFY or the OpenNext build command", () => {
    expect(resolveBuildHostingPlatform({})).toBe("");
    expect(resolveBuildHostingPlatform({ NETLIFY: "true" })).toBe("netlify");
    expect(resolveBuildHostingPlatform({ NETLIFY: "1" })).toBe("");
    expect(resolveBuildHostingPlatform({ HOSTING_PLATFORM_TARGET: "cloudflare" })).toBe("cloudflare");
  });

  it("refuses an ambiguous or unknown build target", () => {
    expect(() => resolveBuildHostingPlatform({ NETLIFY: "true", HOSTING_PLATFORM_TARGET: "cloudflare" })).toThrow();
    expect(() => resolveBuildHostingPlatform({ HOSTING_PLATFORM_TARGET: "netlify" })).toThrow();
    expect(() => resolveBuildHostingPlatform({ HOSTING_PLATFORM_TARGET: "Cloudflare" })).toThrow();
  });

  it("cannot be switched on by a runtime variable", () => {
    expect(isCloudflareRuntime(CF_PROD)).toBe(true);
    expect(isNetlifyRuntime(CF_PROD)).toBe(false);
    expect(isHostedRuntime(CF_PROD)).toBe(true);
    const runtimeOnly: Record<string, string> = {
      HOSTING_PLATFORM_TARGET: "cloudflare", CF_PAGES: "1", WORKERS_CI: "1", [HOSTING_PLATFORM_ENV]: "cloudflare",
    };
    // The baked value (empty in tests) overrides a runtime variable of the same name.
    expect(isHostedRuntime(runtimeEnv(runtimeOnly))).toBe(false);
  });

  it("every OpenNext build sets it, whichever command starts the build", async () => {
    const { default: config } = await import("../../../open-next.config");
    expect(config.buildCommand).toBe("node cloudflare/check-env-files.mts && HOSTING_PLATFORM_TARGET=cloudflare npm run build");
  });
});

describe("Cloudflare Worker gate (request.cf)", () => {
  it("redirects a blocked country page to /blocked and answers 451 on /api", async () => {
    for (const code of ["IN", "GH", "za"]) {
      const page = await runGate(cfRequest("/invite/abc?x=1", code));
      expect(page.response.status).toBe(307);
      expect(page.response.headers.get("location")).toBe(`${ORIGIN}/blocked`);
      const api = await runGate(cfRequest("/api/paymaster", code, { method: "POST", body: "{}" }));
      expect(api.response.status).toBe(451);
      expect(await api.response.json()).toEqual({ error: "Service unavailable in your region." });
      for (const [key, value] of Object.entries(securityHeaders())) {
        expect(page.response.headers.get(key)).toBe(value);
        expect(api.response.headers.get(key)).toBe(value);
      }
      expect([...page.forwarded, ...api.forwarded]).toHaveLength(0);
    }
  });

  it("fails closed for unknown (XX), Tor (T1), missing or malformed geo", async () => {
    for (const code of ["XX", "xx", "T1", "", "GBR", "1A", null, 44, {}, undefined]) {
      expect(cloudflareCountry(cfRequest("/", code))).toBeNull();
      expect((await runGate(cfRequest("/", code))).response.status).toBe(307);
      expect((await runGate(cfRequest("/api/stats", code))).response.status).toBe(451);
    }
    // Only the documented owner opt-in lets a missing country through.
    expect((await runGate(cfRequest("/", "XX"), { GEO_MISSING_POLICY: "allow" })).response.status).toBe(200);
    expect((await runGate(cfRequest("/", "XX"), { GEO_MISSING_POLICY: "yes" })).response.status).toBe(307);
  });

  it("ignores every country header a blocked visitor can send", async () => {
    for (const code of ["IN", "XX", undefined]) {
      const headers = {
        "cf-ipcountry": "GB",
        "x-vercel-ip-country": "GB",
        "x-open-next-country": "GB",
        "x-nf-request-id": "01J",
        "x-altinginibe-netlify-edge": JSON.stringify({ requestID: "01J", country: "GB", ip: "198.51.100.9" }),
      };
      const { response, forwarded } = await runGate(cfRequest("/api/circles", code, { headers }));
      expect(response.status).toBe(451);
      expect(forwarded).toHaveLength(0);
    }
  });

  it("hands the platform country and IP to the server in memory and drops CF-IPCountry", async () => {
    const seen = await asVisitor("2001:db8::1", (request) => ({
      visitor: readCloudflareVisitor(), header: request.headers.get("cf-ipcountry"),
    }), { "cf-ipcountry": "US" });
    expect(seen).toEqual({ visitor: { country: "GB", ip: "2001:db8::1" }, header: null });
    expect(readCloudflareVisitor()).toBeNull(); // nothing outlives the request
  });

  it("keeps visitors of concurrent requests apart", async () => {
    const ips = Array.from({ length: 20 }, (_, i) => `203.0.113.${i}`);
    const seen = await Promise.all(ips.map((ip, i) => asVisitor(ip, async () => {
      await new Promise((resolve) => setTimeout(resolve, (20 - i) % 7));
      return readCloudflareVisitor()?.ip;
    })));
    expect(seen).toEqual(ips);
  });

  it("reads BLOCKED_COUNTRIES from the Worker variables, and a typo keeps the defaults blocked", async () => {
    const status = async (country: string, list: unknown) =>
      (await runGate(cfRequest("/", country), { BLOCKED_COUNTRIES: list })).response.status;
    expect(await status("PK", "IN,GH,ZA,PK")).toBe(307);
    expect(await status("GB", "IN,GH,ZA,PK")).toBe(200);
    for (const broken of ["", undefined, { list: "PK" }]) expect(await status("IN", broken)).toBe(307);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await status("GH", "IN,GH;ZA,FR")).toBe(307);
    warn.mockRestore();
  });

  it("serves /blocked to blocked visitors, but no encoded or dotted path around the gate", async () => {
    expect((await runGate(cfRequest("/blocked", "IN"))).response.status).toBe(200);
    for (const target of ["/%61pi/stats", "/api%2fstats", "//api/stats", "/icons/../api/stats", "/_next/static/%2e%2e/%2e%2e/api/stats"]) {
      expect((await runGate(cfRequest(new URL(ORIGIN).origin + target, "IN"))).response.status).toBe(451);
    }
    for (const target of ["/blocked/", "/BLOCKED", "/blocked%2f..%2fcreate", "/_next/data/x/index.json", "/cdn-cgi/image/w=1/create"]) {
      expect((await runGate(cfRequest(target, "IN"))).response.status).toBe(307);
    }
  });

  it("forwards method, body and other headers unchanged", async () => {
    const { forwarded } = await runGate(cfRequest("/api/paymaster", "GB", {
      method: "POST", body: '{"a":1}', headers: { "content-type": "application/json" },
    }));
    expect(forwarded[0].method).toBe("POST");
    expect(forwarded[0].headers.get("content-type")).toBe("application/json");
    expect(await forwarded[0].text()).toBe('{"a":1}');
  });

  it("adds the static policy only to responses without one, so the page nonce policy survives", async () => {
    const api = await runGate(cfRequest("/api/stats", "GB"), {}, () => Response.json({ ok: 1 }, { status: 201 }));
    expect(api.response.status).toBe(201);
    expect(api.response.headers.get("content-security-policy")).toBe(securityHeaders()["Content-Security-Policy"]);
    expect(await api.response.json()).toEqual({ ok: 1 });
    const page = await runGate(cfRequest("/", "GB"), {}, () =>
      new Response("<html>", { headers: { "content-security-policy": "script-src 'nonce-x'" } }));
    expect(page.response.headers.get("content-security-policy")).toBe("script-src 'nonce-x'");
  });
});

describe("proxy and server behind the Worker entry", () => {
  it("trusts the country only from the entry, and only on a Cloudflare build", async () => {
    await asVisitor("203.0.113.7", ({ headers }) => {
      expect(extractTrustedCountryHeader(headers, CF_PROD)).toBe("GB");
      expect(extractTrustedCountryHeader(headers, OFF_PLATFORM_PROD)).toBeNull();
      expect(extractTrustedCountryHeader(headers, { ...CF_PROD, [HOSTING_PLATFORM_ENV]: "netlify" })).toBeNull();
      expect(handleCountryGate(nextReq("/", headers), CF_PROD).status).toBe(200);
      expect(handleCountryGate(nextReq("/", headers), { ...CF_PROD, BLOCKED_COUNTRIES: "GB" }).status).toBe(307);
    });
  });

  it("blocks everyone when the entry did not run, whatever headers they send", () => {
    const headers = new Headers({ "cf-ipcountry": "GB", "cf-connecting-ip": "203.0.113.7", "x-open-next-country": "GB" });
    const check = () => {
      expect(extractTrustedCountryHeader(headers, CF_PROD)).toBeNull();
      expect(handleCountryGate(nextReq("/", headers), CF_PROD).status).toBe(307);
      expect(handleCountryGate(nextReq("/api/paymaster", headers), CF_PROD).status).toBe(451);
      expect(getPaymasterClientKey(apiReq(headers), CF_PROD)).toBe(SHARED_RATE_LIMIT_KEY);
    };
    check();
    // The entry's code was never loaded at all.
    const slot = Object.getOwnPropertyDescriptor(globalThis, CLOUDFLARE_VISITOR_SLOT)!;
    Reflect.deleteProperty(globalThis, CLOUDFLARE_VISITOR_SLOT);
    try {
      check();
    } finally {
      Object.defineProperty(globalThis, CLOUDFLARE_VISITOR_SLOT, slot);
    }
  });

  it("treats a Cloudflare build as production even if the Worker reports no NODE_ENV", () => {
    expect(resolveGeoMissingPolicy({ [HOSTING_PLATFORM_ENV]: "cloudflare" })).toBe("block");
    expect(resolveGeoMissingPolicy({ [HOSTING_PLATFORM_ENV]: "cloudflare", GEO_MISSING_POLICY: "allow" })).toBe("allow");
  });
});

describe("rate limits, sponsorship and metadata store on Cloudflare", () => {
  beforeEach(() => resetPaymasterRateLimiter());

  const clientKey = (ip: string | undefined, env: Record<string, string>, extra?: Record<string, string>) =>
    asVisitor(ip, ({ headers }) => getPaymasterClientKey(apiReq(headers), env), extra);

  it("uses only the client IP Cloudflare set", async () => {
    const spoof = { "x-forwarded-for": "198.51.100.1", "x-real-ip": "198.51.100.2", "true-client-ip": "198.51.100.3" };
    expect(await clientKey("203.0.113.7", CF_PROD, spoof)).toBe("203.0.113.7");
    expect(await clientKey("2001:db8::5", CF_PROD)).toBe("2001:db8::5");
    expect(await clientKey("203.0.113.7", OFF_PLATFORM_PROD)).toBe(SHARED_RATE_LIMIT_KEY);
  });

  it("falls back to the shared bucket, with the strict limit, for anything else", async () => {
    for (const ip of [undefined, "", "not-an-ip", "203.0.113.7, 198.51.100.1", "f".repeat(4_000)]) {
      expect(await clientKey(ip, CF_PROD, { "x-forwarded-for": "198.51.100.1" })).toBe(SHARED_RATE_LIMIT_KEY);
    }
    const hit = { rule: PAYMASTER_PER_IP, id: SHARED_CLIENT_KEY };
    expect(effectiveLimit(hit, CF_PROD)).toBe(PAYMASTER_PER_IP.limit);
    expect(effectiveLimit(hit, OFF_PLATFORM_PROD)).toBe(PAYMASTER_PER_IP.sharedLimit);
  });

  it("allows sponsorship, but never with per-instance memory budgets", async () => {
    expect(isPaymasterSponsorshipAllowed(CF_PROD)).toBe(true);
    const trial = { [HOSTING_PLATFORM_ENV]: "cloudflare", NODE_ENV: "development", PAYMASTER_ALLOW_SELF_HOSTED: "1" };
    expect(isLocalTrialQuota(trial)).toBe(false);
    const res = handlePaymasterGet({ ...CF_PROD, PAYMASTER_API_KEY: "k", PAYMASTER_URL: "https://paymaster.example" });
    expect(await res.json()).toEqual({ sponsored: true });
  });

  it("the metadata store is 'unconfigured' without a complete Redis pair, else Redis", () => {
    const url = "https://example-db.upstash.io";
    expect(selectMetadataStore(CF_PROD)).toEqual({
      kind: "unconfigured", reason: "no Redis REST store configured on Cloudflare",
    });
    expect(selectMetadataStore({ ...CF_PROD, METADATA_STORE: "memory" }).kind).toBe("unconfigured");
    expect(selectMetadataStore({ ...CF_PROD, METADATA_FILE: "/tmp/x.json" }).kind).toBe("unconfigured");
    expect(selectMetadataStore({ ...CF_PROD, UPSTASH_REDIS_REST_URL: url }).kind).toBe("unconfigured");
    expect(selectMetadataStore({ ...CF_PROD, UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: "t" }).kind).toBe("redis");
  });
});

describe("Cloudflare deployment files", () => {
  it("wrangler.jsonc runs our gate entry first for everything but gate-exempt static files", () => {
    const config = wranglerConfig();
    expect(config.main).toBe("cloudflare/worker.ts");
    expect(config.assets.run_worker_first).toEqual(["/*", ...CLOUDFLARE_STATIC_PATHS.map((p) => `!${p}`)]);
    for (const pattern of CLOUDFLARE_STATIC_PATHS) {
      expect(isExemptFromCountryBlock(pattern.replace("*", "file"))).toBe(true);
    }
    expect(config.assets).toMatchObject({ html_handling: "none", not_found_handling: "none" });
    expect(config.preview_urls).toBe(false);
  });

  it("wrangler.jsonc supports our no-redirect fetches, keeps logs off and holds no variables", () => {
    const config = wranglerConfig();
    expect(config.compatibility_flags).toEqual(expect.arrayContaining(["nodejs_compat", "fetch_redirect_error"]));
    expect(config.observability).toEqual({ enabled: false });
    expect(config).not.toHaveProperty("vars");
    expect(config.keep_vars).toBe(true);
  });

  it("static files served without the Worker get the same security headers, once each", () => {
    const blocks = cloudflareAssetHeaders().trim().split("\n\n");
    expect(blocks.map((b) => b.split("\n")[0])).toEqual([...CLOUDFLARE_STATIC_PATHS]);
    for (const block of blocks) {
      const lines = block.split("\n").slice(1).map((l) => l.trim());
      for (const [name, value] of Object.entries(securityHeaders())) {
        expect(lines.filter((l) => l === `${name}: ${value}`)).toHaveLength(1);
      }
    }
  });

  it("next.config.ts leaves the CSP to the Worker on Cloudflare only (OpenNext would overwrite the nonce policy)", async () => {
    const names = async (target: string) => {
      vi.resetModules();
      vi.stubEnv("NETLIFY", "");
      vi.stubEnv("HOSTING_PLATFORM_TARGET", target);
      const { default: config } = await import("../../../next.config");
      expect(config.env?.HOSTING_PLATFORM_BUILD_MARKER).toBe(target);
      return (await config.headers!())[0].headers.map((h) => h.key);
    };
    const all = Object.keys(securityHeaders());
    expect(await names("")).toEqual(all);
    expect(await names("cloudflare")).toEqual(all.filter((key) => key !== "Content-Security-Policy"));
  });
});

describe("server values in .env files never reach the Worker bundle", () => {
  it("lists every name that is not a public build value, and never a value", () => {
    const content = [
      "NEXT_PUBLIC_STARKNET_NETWORK=sepolia",
      "CSP_SCRIPT_POLICY=report",
      "PAYMASTER_API_KEY=top-secret",
      "  export UPSTASH_REDIS_REST_TOKEN = 'abc'",
      "PAYMASTER_URL: https://example.test",
      "# BLOCKED_COUNTRIES=IN",
      "PAYMASTER_DAILY_EXECUTION_BUDGET=",
      'GEO_MISSING_POLICY=""',
    ].join("\r\n");
    expect(nonPublicEnvNames(content)).toEqual(["PAYMASTER_API_KEY", "UPSTASH_REDIS_REST_TOKEN", "PAYMASTER_URL"]);
  });

  it("checks every env file but the committed example, before any OpenNext build", () => {
    expect([".env", ".env.local", ".env.production.local", ".env.example", ".envrc"].map(isEnvFile)).toEqual([
      true, true, true, false, false,
    ]);
    const config = readFileSync(path.join(APP_DIR, "open-next.config.ts"), "utf8");
    expect(config).toContain('buildCommand: "node cloudflare/check-env-files.mts && ');
  });
});
