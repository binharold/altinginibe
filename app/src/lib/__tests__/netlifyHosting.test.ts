import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { securityHeaders } from "../securityHeaders";
import { extractTrustedCountryHeader } from "../countryBlock";
import { handleCountryGate } from "../countryGate";
import {
  HOSTING_PLATFORM_ENV,
  NETLIFY_EDGE_META_HEADER,
  NETLIFY_REQUEST_ID_HEADER,
  readNetlifyEdgeMeta,
  runtimeEnv,
} from "../hostingPlatform";
import { selectMetadataStore } from "../metadata/storeConfig";
import {
  handleNetlifyEdgeRequest,
  type NetlifyEdgeContext,
} from "../netlifyEdgeGate";
import {
  getPaymasterClientKey,
  handlePaymasterGet,
  isPaymasterSponsorshipAllowed,
  isRunningOnNetlify,
  resetPaymasterRateLimiter,
  resetUnboundNetlifyMetaWarning,
  SHARED_RATE_LIMIT_KEY,
  UNBOUND_NETLIFY_META_WARNING,
} from "../paymasterHandler";

const NETLIFY_PROD = { NODE_ENV: "production", [HOSTING_PLATFORM_ENV]: "netlify" };
const OFF_PLATFORM_PROD = { NODE_ENV: "production" };
const REQ_ID = "01JNETLIFYREQUESTID";

function meta(fields: Record<string, unknown>): string {
  return JSON.stringify({ requestID: REQ_ID, country: "", ip: "", ...fields });
}

function headersWith(entries: Record<string, string>): Headers {
  return new Headers(entries);
}

function netlifyHeaders(fields: Record<string, unknown>, requestID = REQ_ID): Headers {
  return headersWith({
    [NETLIFY_REQUEST_ID_HEADER]: requestID,
    [NETLIFY_EDGE_META_HEADER]: meta(fields),
  });
}

function nextReq(path: string, headers: Headers = new Headers()): NextRequest {
  return new NextRequest(`https://circle.example.com${path}`, { headers });
}

function edgeContext(code: string | undefined, ip = "203.0.113.7") {
  const forwarded: Request[] = [];
  const context: NetlifyEdgeContext = {
    geo: code === undefined ? {} : { country: { code } },
    ip,
    next: async (request: Request) => {
      forwarded.push(request);
      return new Response("origin", { status: 200 });
    },
  };
  return { context, forwarded };
}

const noEnv = () => undefined;

describe("Netlify platform marker", () => {
  it("is trusted only from the build-time marker, never from a runtime NETLIFY variable", () => {
    expect(isRunningOnNetlify(NETLIFY_PROD)).toBe(true);
    expect(isRunningOnNetlify({ NETLIFY: "true" })).toBe(false);
    expect(isRunningOnNetlify({ [HOSTING_PLATFORM_ENV]: "1" })).toBe(false);
    // The baked value (empty in tests) overrides a runtime variable of the same name.
    expect(runtimeEnv({ [HOSTING_PLATFORM_ENV]: "netlify" })[HOSTING_PLATFORM_ENV]).toBe("");
  });
});

describe("country gate on Netlify", () => {
  it("trusts the request-bound edge meta country only with the Netlify marker", () => {
    const headers = netlifyHeaders({ country: "gb" });
    expect(extractTrustedCountryHeader(headers, NETLIFY_PROD)).toBe("GB");
    expect(extractTrustedCountryHeader(headers, OFF_PLATFORM_PROD)).toBeNull();
    expect(extractTrustedCountryHeader(headers, { NODE_ENV: "production", VERCEL: "1" })).toBeNull();
  });

  it("ignores spoofed Netlify and Vercel headers off-platform (fail closed in production)", () => {
    const spoofed = netlifyHeaders({ country: "GB", ip: "198.51.100.1" });
    spoofed.set("x-vercel-ip-country", "GB");
    spoofed.set("x-nf-geo", btoa(JSON.stringify({ country: { code: "GB" } })));
    spoofed.set("x-country", "GB");
    expect(extractTrustedCountryHeader(spoofed, OFF_PLATFORM_PROD)).toBeNull();
    expect(handleCountryGate(nextReq("/", spoofed), OFF_PLATFORM_PROD).status).toBe(307);
    // A spoofed Vercel header is not trusted on Netlify either.
    const vercelOnly = headersWith({ "x-vercel-ip-country": "GB" });
    expect(extractTrustedCountryHeader(vercelOnly, NETLIFY_PROD)).toBeNull();
  });

  it("treats malformed, unbound or invalid Netlify geo as missing; the proxy still defers", () => {
    const cases: Headers[] = [
      headersWith({ [NETLIFY_REQUEST_ID_HEADER]: REQ_ID, [NETLIFY_EDGE_META_HEADER]: "{not json" }),
      headersWith({ [NETLIFY_REQUEST_ID_HEADER]: REQ_ID, [NETLIFY_EDGE_META_HEADER]: "null" }),
      netlifyHeaders({ country: "GB" }, "another-request-id"),
      headersWith({ [NETLIFY_EDGE_META_HEADER]: meta({ country: "GB" }) }),
      netlifyHeaders({ country: "GBR" }),
      netlifyHeaders({ country: "" }),
      netlifyHeaders({ country: 44 }),
    ];
    for (const headers of cases) {
      expect(extractTrustedCountryHeader(headers, NETLIFY_PROD)).toBeNull();
      // Forged/unbound meta never blocks the whole site: the edge function is the only gate.
      expect(handleCountryGate(nextReq("/", headers), NETLIFY_PROD).status).toBe(200);
      expect(handleCountryGate(nextReq("/api/paymaster", headers), NETLIFY_PROD).status).toBe(200);
    }
  });

  it("proxy always defers on Netlify: absent, forged, unbound and valid meta", () => {
    const cases: Array<[string, Headers]> = [
      ["absent", new Headers()],
      ["forged", headersWith({ [NETLIFY_EDGE_META_HEADER]: meta({ country: "IN" }) })],
      ["unbound", netlifyHeaders({ country: "GB" }, "another-request-id")],
      ["valid allowed", netlifyHeaders({ country: "GB" })],
      ["valid blocked", netlifyHeaders({ country: "IN" })],
    ];
    for (const [, headers] of cases) {
      for (const path of ["/", "/join/x", "/api/circles", "/api/paymaster"]) {
        const res = handleCountryGate(nextReq(path, headers), NETLIFY_PROD);
        expect(res.status).toBe(200);
        expect(res.headers.get("location")).toBeNull();
      }
    }
  });

  it("proxy defers regardless of BLOCKED_COUNTRIES / GEO_MISSING_POLICY on Netlify", () => {
    const env = { ...NETLIFY_PROD, BLOCKED_COUNTRIES: "GB", GEO_MISSING_POLICY: "block" };
    expect(handleCountryGate(nextReq("/", netlifyHeaders({ country: "GB" })), env).status).toBe(200);
    expect(handleCountryGate(nextReq("/"), env).status).toBe(200);
  });

  it("off Netlify the same requests still fail closed (self-hosted production)", () => {
    expect(handleCountryGate(nextReq("/"), OFF_PLATFORM_PROD).status).toBe(307);
    expect(handleCountryGate(nextReq("/api/circles"), OFF_PLATFORM_PROD).status).toBe(451);
    expect(
      handleCountryGate(nextReq("/", netlifyHeaders({ country: "GB" })), OFF_PLATFORM_PROD).status
    ).toBe(307);
    expect(
      handleCountryGate(nextReq("/", new Headers()), { ...OFF_PLATFORM_PROD, GEO_MISSING_POLICY: "allow" })
        .status
    ).toBe(200);
  });
});

describe("Netlify edge function gate (context.geo)", () => {
  it("redirects a blocked country page to /blocked and answers 451 on /api", async () => {
    for (const code of ["IN", "GH", "za"]) {
      const { context, forwarded } = edgeContext(code);
      const page = await handleNetlifyEdgeRequest(
        new Request("https://circle.example.com/invite/abc"),
        context,
        noEnv
      );
      expect(page.status).toBe(307);
      expect(page.headers.get("location")).toBe("https://circle.example.com/blocked");

      const api = await handleNetlifyEdgeRequest(
        new Request("https://circle.example.com/api/paymaster", { method: "POST", body: "{}" }),
        context,
        noEnv
      );
      expect(api.status).toBe(451);
      for (const [key, value] of Object.entries(securityHeaders())) {
        expect(page.headers.get(key)).toBe(value);
        expect(api.headers.get(key)).toBe(value);
      }
      expect(await api.json()).toEqual({ error: "Service unavailable in your region." });
      expect(forwarded).toHaveLength(0);
    }
  });

  it("passes an allowed country and replaces a client-supplied meta header with a bound one", async () => {
    const { context, forwarded } = edgeContext("GB", "2001:db8::1");
    const res = await handleNetlifyEdgeRequest(
      new Request("https://circle.example.com/", {
        headers: {
          [NETLIFY_REQUEST_ID_HEADER]: REQ_ID,
          [NETLIFY_EDGE_META_HEADER]: meta({ country: "US", ip: "198.51.100.9" }),
        },
      }),
      context,
      noEnv
    );
    expect(res.status).toBe(200);
    expect(forwarded).toHaveLength(1);
    expect(readNetlifyEdgeMeta(forwarded[0].headers)).toEqual({
      requestID: REQ_ID,
      country: "GB",
      ip: "2001:db8::1",
    });
  });

  it("drops a client meta header when there is no platform request id", async () => {
    const { context, forwarded } = edgeContext("GB");
    await handleNetlifyEdgeRequest(
      new Request("https://circle.example.com/", {
        headers: { [NETLIFY_EDGE_META_HEADER]: meta({ country: "GB" }) },
      }),
      context,
      noEnv
    );
    expect(forwarded[0].headers.get(NETLIFY_EDGE_META_HEADER)).toBeNull();
  });

  it("blocks IN, GH, ZA and missing geo even when the client sends an allowed-looking meta", async () => {
    for (const code of ["IN", "GH", "ZA", undefined]) {
      const { context, forwarded } = edgeContext(code);
      const headers = {
        [NETLIFY_REQUEST_ID_HEADER]: REQ_ID,
        [NETLIFY_EDGE_META_HEADER]: meta({ country: "GB", ip: "198.51.100.9" }),
      };
      const page = await handleNetlifyEdgeRequest(
        new Request("https://circle.example.com/", { headers }),
        context,
        noEnv
      );
      expect(page.status).toBe(307);
      expect(page.headers.get("location")).toBe("https://circle.example.com/blocked");
      const api = await handleNetlifyEdgeRequest(
        new Request("https://circle.example.com/api/circles", { headers }),
        context,
        noEnv
      );
      expect(api.status).toBe(451);
      expect(await api.json()).toEqual({ error: "Service unavailable in your region." });
      expect(forwarded).toHaveLength(0);
    }
  });

  it("fails closed when geo is missing or invalid, unless GEO_MISSING_POLICY=allow", async () => {
    for (const code of [undefined, "", "XXX", "1A"]) {
      const { context } = edgeContext(code);
      const res = await handleNetlifyEdgeRequest(
        new Request("https://circle.example.com/"),
        context,
        noEnv
      );
      expect(res.status).toBe(307);
    }
    const { context } = edgeContext(undefined);
    const allowEnv = (name: string) => (name === "GEO_MISSING_POLICY" ? "allow" : undefined);
    const res = await handleNetlifyEdgeRequest(
      new Request("https://circle.example.com/"),
      context,
      allowEnv
    );
    expect(res.status).toBe(200);
  });

  it("uses BLOCKED_COUNTRIES from the Netlify env and never blocks /blocked itself", async () => {
    const gbEnv = (name: string) => (name === "BLOCKED_COUNTRIES" ? "GB" : undefined);
    const gb = edgeContext("GB");
    expect(
      (await handleNetlifyEdgeRequest(new Request("https://c.example/"), gb.context, gbEnv)).status
    ).toBe(307);
    const india = edgeContext("IN");
    expect(
      (await handleNetlifyEdgeRequest(new Request("https://c.example/"), india.context, gbEnv)).status
    ).toBe(200);
    const blockedPage = edgeContext("IN");
    expect(
      (await handleNetlifyEdgeRequest(new Request("https://c.example/blocked"), blockedPage.context, noEnv))
        .status
    ).toBe(200);
  });
});

describe("metadata store on Netlify", () => {
  const URL_ = "https://example-db.upstash.io";
  it("is 'unconfigured' on Netlify without Redis (never the ephemeral file store)", () => {
    expect(selectMetadataStore(NETLIFY_PROD)).toEqual({
      kind: "unconfigured",
      reason: "no Redis REST store configured on Netlify",
    });
    expect(selectMetadataStore({ ...NETLIFY_PROD, METADATA_STORE: "memory" }).kind).toBe("unconfigured");
    expect(selectMetadataStore({ ...NETLIFY_PROD, UPSTASH_REDIS_REST_URL: URL_ }).kind).toBe("unconfigured");
  });

  it("is 'redis' on Netlify with a complete pair", () => {
    expect(
      selectMetadataStore({ ...NETLIFY_PROD, UPSTASH_REDIS_REST_URL: URL_, UPSTASH_REDIS_REST_TOKEN: "t" })
    ).toMatchObject({ kind: "redis", source: "UPSTASH_REDIS_REST" });
    expect(
      selectMetadataStore({ ...NETLIFY_PROD, KV_REST_API_URL: URL_, KV_REST_API_TOKEN: "t" })
    ).toMatchObject({ kind: "redis", source: "KV_REST_API" });
  });

  it("a runtime NETLIFY variable alone does not change the local file store", () => {
    expect(selectMetadataStore({ NETLIFY: "true" }, "/work/app").kind).toBe("file");
  });
});

describe("paymaster on Netlify", () => {
  beforeEach(() => {
    resetPaymasterRateLimiter();
    vi.restoreAllMocks();
  });

  function paymasterReq(headers: Headers): Request {
    return new Request("https://circle.example.com/api/paymaster", { method: "POST", headers });
  }

  it("uses the edge meta client IP only on Netlify", () => {
    const headers = netlifyHeaders({ country: "GB", ip: "203.0.113.7" });
    headers.set("x-forwarded-for", "198.51.100.1");
    headers.set("x-nf-client-connection-ip", "198.51.100.2");
    expect(getPaymasterClientKey(paymasterReq(headers), NETLIFY_PROD)).toBe("203.0.113.7");
    expect(getPaymasterClientKey(paymasterReq(headers), OFF_PLATFORM_PROD)).toBe(SHARED_RATE_LIMIT_KEY);
    expect(
      getPaymasterClientKey(paymasterReq(netlifyHeaders({ ip: "2001:db8::5" })), NETLIFY_PROD)
    ).toBe("2001:db8::5");
  });

  it("falls back to the shared bucket for multi-value, invalid, unbound or missing IPs", () => {
    const cases: Headers[] = [
      netlifyHeaders({ ip: "203.0.113.7, 198.51.100.1" }),
      netlifyHeaders({ ip: "not-an-ip" }),
      netlifyHeaders({ ip: "" }),
      netlifyHeaders({ ip: 12345 }),
      netlifyHeaders({ ip: "203.0.113.7" }, "forged-request-id"),
      headersWith({ "x-nf-client-connection-ip": "203.0.113.7", "x-forwarded-for": "203.0.113.7" }),
    ];
    for (const headers of cases) {
      expect(getPaymasterClientKey(paymasterReq(headers), NETLIFY_PROD)).toBe(SHARED_RATE_LIMIT_KEY);
    }
  });

  it("forged or unbound meta uses the shared bucket and warns exactly once, without values", () => {
    resetUnboundNetlifyMetaWarning();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const forged = headersWith({ [NETLIFY_EDGE_META_HEADER]: meta({ ip: "203.0.113.7" }) });
    const unbound = netlifyHeaders({ ip: "203.0.113.8" }, "another-request-id");
    for (const headers of [forged, unbound, forged]) {
      expect(getPaymasterClientKey(paymasterReq(headers), NETLIFY_PROD)).toBe(SHARED_RATE_LIMIT_KEY);
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      "[paymaster] Netlify edge meta header is not bound to this request; using the shared rate-limit bucket"
    );
    expect(UNBOUND_NETLIFY_META_WARNING).not.toMatch(/203\.0\.113|another-request-id/);
  });

  it("does not warn for a valid or absent meta header, or off Netlify", () => {
    resetUnboundNetlifyMetaWarning();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    getPaymasterClientKey(paymasterReq(netlifyHeaders({ ip: "203.0.113.7" })), NETLIFY_PROD);
    getPaymasterClientKey(paymasterReq(new Headers()), NETLIFY_PROD);
    const forged = headersWith({ [NETLIFY_EDGE_META_HEADER]: meta({ ip: "203.0.113.7" }) });
    getPaymasterClientKey(paymasterReq(forged), OFF_PLATFORM_PROD);
    getPaymasterClientKey(paymasterReq(forged), { NODE_ENV: "production", VERCEL: "1" });
    expect(warn).not.toHaveBeenCalled();
  });

  it("enables sponsorship on Netlify (but not from a runtime NETLIFY variable)", async () => {
    expect(isPaymasterSponsorshipAllowed(NETLIFY_PROD)).toBe(true);
    expect(isPaymasterSponsorshipAllowed({ NETLIFY: "true" })).toBe(false);
    const res = handlePaymasterGet({
      ...NETLIFY_PROD,
      PAYMASTER_API_KEY: "k",
      PAYMASTER_URL: "https://paymaster.example",
    });
    expect(await res.json()).toEqual({ sponsored: true });
  });
});

describe("independent review: extra threat cases", () => {
  it("binds the meta to the x-nf-request-id header the server sees; context.requestId is a fallback", async () => {
    // Header present: bound to the header even if context.requestId differs in value/format.
    const differing = edgeContext("GB");
    differing.context.requestId = "01PLATFORMID";
    await handleNetlifyEdgeRequest(
      new Request("https://circle.example.com/", { headers: { [NETLIFY_REQUEST_ID_HEADER]: REQ_ID } }),
      differing.context,
      noEnv
    );
    expect(readNetlifyEdgeMeta(differing.forwarded[0].headers)?.requestID).toBe(REQ_ID);

    // Header missing: falls back to context.requestId (the server still requires its own header).
    const fallback = edgeContext("GB");
    fallback.context.requestId = "01PLATFORMID";
    await handleNetlifyEdgeRequest(new Request("https://circle.example.com/"), fallback.context, noEnv);
    const raw = fallback.forwarded[0].headers.get(NETLIFY_EDGE_META_HEADER);
    expect(raw && JSON.parse(raw).requestID).toBe("01PLATFORMID");
    expect(readNetlifyEdgeMeta(fallback.forwarded[0].headers)).toBeNull();

    // Neither: no meta at all.
    const none = edgeContext("GB");
    await handleNetlifyEdgeRequest(new Request("https://circle.example.com/"), none.context, noEnv);
    expect(none.forwarded[0].headers.get(NETLIFY_EDGE_META_HEADER)).toBeNull();
  });

  it("still blocks a blocked country when request ids are missing or forged", async () => {
    const { context, forwarded } = edgeContext("IN");
    context.requestId = "01PLATFORMID";
    const res = await handleNetlifyEdgeRequest(
      new Request("https://circle.example.com/api/circles", {
        headers: {
          [NETLIFY_REQUEST_ID_HEADER]: REQ_ID,
          [NETLIFY_EDGE_META_HEADER]: meta({ country: "GB" }),
        },
      }),
      context,
      noEnv
    );
    expect(res.status).toBe(451);
    expect(forwarded).toHaveLength(0);
  });

  it("rejects an oversized meta header even when it is bound and well-formed", () => {
    const oversized = netlifyHeaders({ country: "GB", pad: "x".repeat(600) });
    expect(readNetlifyEdgeMeta(oversized)).toBeNull();
    expect(handleCountryGate(nextReq("/", oversized), NETLIFY_PROD).status).toBe(200);
    expect(getPaymasterClientKey(
      new Request("https://c.example/api/paymaster", { method: "POST", headers: oversized }),
      NETLIFY_PROD
    )).toBe(SHARED_RATE_LIMIT_KEY);
  });

  it("forwards the request body and method unchanged for an allowed POST", async () => {
    const { context, forwarded } = edgeContext("GB");
    await handleNetlifyEdgeRequest(
      new Request("https://circle.example.com/api/paymaster", {
        method: "POST",
        body: '{"a":1}',
        headers: { [NETLIFY_REQUEST_ID_HEADER]: REQ_ID, "content-type": "application/json" },
      }),
      context,
      noEnv
    );
    expect(forwarded[0].method).toBe("POST");
    expect(await forwarded[0].text()).toBe('{"a":1}');
    expect(forwarded[0].headers.get("content-type")).toBe("application/json");
  });

  it("keeps Vercel behavior: trusts x-vercel-ip-country and x-forwarded-for, ignores Netlify meta", () => {
    const vercel = { NODE_ENV: "production", VERCEL: "1" };
    const headers = netlifyHeaders({ country: "GB", ip: "203.0.113.7" });
    headers.set("x-vercel-ip-country", "IN");
    headers.set("x-forwarded-for", "198.51.100.1");
    expect(extractTrustedCountryHeader(headers, vercel)).toBe("IN");
    expect(handleCountryGate(nextReq("/", headers), vercel).status).toBe(307);
    expect(handleCountryGate(nextReq("/api/paymaster", headers), vercel).status).toBe(451);
    expect(handleCountryGate(nextReq("/", new Headers()), vercel).status).toBe(307);
    expect(getPaymasterClientKey(paymasterRequest(headers), vercel)).toBe("198.51.100.1");
    expect(selectMetadataStore({ VERCEL: "1" }).kind).toBe("unconfigured");
  });

  it("R4 fix: VERCEL=1 plus the Netlify marker runs the Vercel gate instead of deferring", () => {
    const both = { ...NETLIFY_PROD, VERCEL: "1" };
    const blocked = headersWith({ "x-vercel-ip-country": "IN" });
    expect(handleCountryGate(nextReq("/", blocked), both).status).toBe(307);
    expect(handleCountryGate(nextReq("/api/circles", blocked), both).status).toBe(451);
    // Missing Vercel geo still fails closed; a Netlify meta header is not trusted here.
    expect(handleCountryGate(nextReq("/", netlifyHeaders({ country: "GB" })), both).status).toBe(307);
    const allowed = headersWith({ "x-vercel-ip-country": "GB", "x-forwarded-for": "198.51.100.1" });
    expect(handleCountryGate(nextReq("/", allowed), both).status).toBe(200);
    // Same precedence in the paymaster: the Vercel platform IP, not the Netlify meta.
    expect(getPaymasterClientKey(paymasterRequest(allowed), both)).toBe("198.51.100.1");
  });

  it("keeps local dev behavior: no marker, missing geo allowed, dev header opt-in only", () => {
    const dev = { NODE_ENV: "development" };
    expect(handleCountryGate(nextReq("/"), dev).status).toBe(200);
    const spoof = headersWith({ "x-vercel-ip-country": "IN" });
    expect(handleCountryGate(nextReq("/", spoof), dev).status).toBe(200);
    expect(
      handleCountryGate(nextReq("/", spoof), { ...dev, TRUST_GEO_HEADER_IN_DEV: "1" }).status
    ).toBe(307);
    // Netlify meta is never trusted without the build marker.
    expect(extractTrustedCountryHeader(netlifyHeaders({ country: "GB" }), dev)).toBeNull();
    expect(getPaymasterClientKey(paymasterRequest(netlifyHeaders({ ip: "203.0.113.7" })), dev)).toBe(
      SHARED_RATE_LIMIT_KEY
    );
    expect(runtimeEnv({})[HOSTING_PLATFORM_ENV]).toBe("");
  });
});

function paymasterRequest(headers: Headers): Request {
  return new Request("https://circle.example.com/api/paymaster", { method: "POST", headers });
}
