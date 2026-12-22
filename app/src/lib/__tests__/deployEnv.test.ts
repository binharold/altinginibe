/**
 * Deploy readiness (2026-12-20): every variable the app reads is in app/.env.example and in
 * docs/DEPLOY.md, and the mock-mode opt-in reaches the browser bundle.
 *
 * Bug fixed here: ALLOW_MOCK_IN_PRODUCTION=1 (documented as the opt-in for a mock testnet preview)
 * was read only on the server. The server rendered the page, then the browser's
 * getWalletConfig(publicEnv()) threw "Mock wallet mode is disabled in production" and every page
 * showed "This page couldn't load".
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../../../next.config";
import { publicEnv } from "../chain/config";
import { getWalletConfig } from "../wallet";

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ROOT_DIR = path.resolve(APP_DIR, "..");

/** Set by Node, Next.js or the build itself; operators never set them. */
const PLATFORM_VARS = new Set(["NODE_ENV", "NEXT_PHASE", "NETLIFY", "HOSTING_PLATFORM_BUILD_MARKER"]);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== "__tests__") out.push(...sourceFiles(full));
    } else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

/** Variable names read by the app, its edge gates and next.config.ts (comments removed). */
function readVariables(): Set<string> {
  const files = [
    ...sourceFiles(path.join(APP_DIR, "src")),
    ...sourceFiles(path.join(APP_DIR, "netlify")),
    ...sourceFiles(path.join(APP_DIR, "cloudflare")),
    path.join(APP_DIR, "open-next.config.ts"),
    path.join(APP_DIR, "next.config.ts"),
  ];
  const patterns = [
    /\bprocess\.env\.([A-Z][A-Z0-9_]+)\b/g,
    /\benv\.([A-Z][A-Z0-9_]+)\b/g,
    /\bvalue\(\s*env\s*,\s*"([A-Z][A-Z0-9_]+)"\s*\)/g,
    /\breadEnv\(\s*"([A-Z][A-Z0-9_]+)"\s*\)/g,
    /"(UPSTASH_REDIS_REST_(?:URL|TOKEN))"/g,
  ];
  const names = new Set<string>();
  for (const file of files) {
    const code = readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1");
    for (const re of patterns) {
      for (const m of code.matchAll(re)) if (!PLATFORM_VARS.has(m[1])) names.add(m[1]);
    }
  }
  return names;
}

function envExampleNames(): Set<string> {
  const text = readFileSync(path.join(APP_DIR, ".env.example"), "utf8");
  return new Set([...text.matchAll(/^([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("deploy environment variables", () => {
  const read = readVariables();

  it("finds the variables of the app, the edge function and next.config.ts", () => {
    for (const name of ["NEXT_PUBLIC_WALLET_MODE", "BLOCKED_COUNTRIES", "CSP_SCRIPT_POLICY", "UPSTASH_REDIS_REST_TOKEN"]) {
      expect(read.has(name), name).toBe(true);
    }
  });

  it("lists every variable the code reads, public ones included, in app/.env.example", () => {
    const listed = envExampleNames();
    expect([...read].filter((name) => !listed.has(name)).sort()).toEqual([]);
  });

  it("names every app/.env.example variable in docs/DEPLOY.md", () => {
    const deploy = readFileSync(path.join(ROOT_DIR, "docs", "DEPLOY.md"), "utf8");
    expect([...envExampleNames()].filter((name) => !deploy.includes(name)).sort()).toEqual([]);
  });

  it("never gives a secret a NEXT_PUBLIC_ name", () => {
    const secretLike = /KEY$|SECRET|_TOKEN$|PASSWORD|CREDENTIAL|PAYMASTER|REDIS|UPSTASH/;
    const names = [...read, ...envExampleNames()];
    expect(names.filter((n) => n.startsWith("NEXT_PUBLIC_") && secretLike.test(n))).toEqual([]);
  });
});

describe("mock-mode opt-in for a testnet preview (ALLOW_MOCK_IN_PRODUCTION)", () => {
  it("next.config.ts bakes it into the bundles as exactly \"1\" or \"\"", () => {
    expect(nextConfig.env?.ALLOW_MOCK_IN_PRODUCTION).toBe(
      process.env.ALLOW_MOCK_IN_PRODUCTION === "1" ? "1" : ""
    );
  });

  it("reaches the browser's wallet config, so a server-rendered mock page does not crash", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_WALLET_MODE", "mock");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_NETWORK", "sepolia");
    vi.stubEnv("ALLOW_MOCK_IN_PRODUCTION", "1");
    expect(publicEnv().ALLOW_MOCK_IN_PRODUCTION).toBe("1");
    expect(getWalletConfig(publicEnv()).mode).toBe("mock");
  });

  it("uses the same opt-in for the server's default config", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_WALLET_MODE", "mock");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_NETWORK", "sepolia");
    vi.stubEnv("ALLOW_MOCK_IN_PRODUCTION", "1");
    expect(getWalletConfig().mode).toBe("mock");
  });

  it("still refuses mock mode in production without the opt-in", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_WALLET_MODE", "mock");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_NETWORK", "sepolia");
    vi.stubEnv("ALLOW_MOCK_IN_PRODUCTION", "");
    expect(() => getWalletConfig(publicEnv())).toThrow(/Mock wallet mode is disabled in production/);
    // The old public alias is gone: it no longer opens mock mode.
    expect(() =>
      getWalletConfig({ ...publicEnv(), NEXT_PUBLIC_ALLOW_MOCK_IN_PRODUCTION: "1" })
    ).toThrow(/Mock wallet mode is disabled in production/);
  });
});
