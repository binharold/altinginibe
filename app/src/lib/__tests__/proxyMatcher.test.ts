import { AsyncLocalStorage } from "node:async_hooks";
import { beforeAll, describe, expect, it } from "vitest";
import { config as proxyConfig } from "../../proxy";

type DoesMiddlewareMatch = (args: {
  config: { matcher?: string | string[] };
  url: string;
}) => boolean;

let doesMatch: DoesMiddlewareMatch;

beforeAll(async () => {
  // Next.js's server testing helper pulls in Next's shared AsyncLocalStorage
  // wrapper, which expects AsyncLocalStorage on globalThis (Next's runtime
  // bootstrap sets this automatically when running Next itself).
  const g = globalThis as Record<string, unknown>;
  if (!g.AsyncLocalStorage) {
    g.AsyncLocalStorage = AsyncLocalStorage;
  }
  const testingServer = await import("next/experimental/testing/server");
  doesMatch = testingServer.unstable_doesMiddlewareMatch;
});

const OLD_UNANCHORED_MATCHER =
  "/((?!_next/static|_next/image|favicon.ico|icons/|sw.js|manifest.webmanifest).*)";

const MUST_RUN_PATHS = [
  "/",
  "/blocked",
  "/blocked/",
  "/join/abc",
  "/api/circles",
  "/api/circles/",
  "/api/circles/0x1/claims",
  "/api/paymaster",
  "/stats",
  "/api/stats",
  "/_next/data/x.json",
  "/_next/data/b/_next/static/x.json",
  "/_nextish",
  "/_next/staticity",
  "/_next/static",
  "/_NEXT/STATIC/x.js",
  "/_next/image/",
  "/_next/image.json",
  "/_next/image-extra",
  "/_next/imagex",
  "/_next/image/extra",
  "/favicon.ico/",
  "/favicon.icox",
  "/faviconXico",
  "/sw.js/",
  "/SW.JS",
  "/sw.js.json",
  "/sw.jsx",
  "/sw.js.map",
  "/swXjs",
  "/manifest.webmanifestx",
  "/manifestXwebmanifest",
  "/iconsx",
  "/icons",
];

const MUST_SKIP_PATHS = [
  "/_next/static/chunks/a.js",
  "/_next/image",
  "/_next/image?url=%2Fa.png&w=64&q=75",
  "/favicon.ico",
  "/icons/",
  "/icons/icon-192.png",
  "/sw.js",
  "/manifest.webmanifest",
];

describe("proxy matcher (R7 H-4)", () => {
  it.each(MUST_RUN_PATHS)("runs the proxy for %s", (url) => {
    expect(doesMatch({ config: proxyConfig, url })).toBe(true);
  });

  it.each(MUST_SKIP_PATHS)("skips the proxy for %s", (url) => {
    expect(doesMatch({ config: proxyConfig, url })).toBe(false);
  });

  it("closes prefix/dot-wildcard bypasses that the old unanchored matcher missed", () => {
    const bypassPaths = [
      "/_next/staticity",
      "/_next/image-extra",
      "/favicon.icox",
      "/faviconXico",
      "/sw.jsx",
      "/sw.js.map",
      "/manifest.webmanifestx",
    ];
    for (const url of bypassPaths) {
      expect(
        doesMatch({ config: { matcher: [OLD_UNANCHORED_MATCHER] }, url }),
        `old matcher unexpectedly ran for ${url}`
      ).toBe(false);
      expect(
        doesMatch({ config: proxyConfig, url }),
        `anchored matcher must run for ${url}`
      ).toBe(true);
    }
  });
});
