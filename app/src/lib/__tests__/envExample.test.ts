import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(THIS_DIR, "../../..");
const SRC_DIR = path.join(APP_DIR, "src");
const ENV_EXAMPLE_PATH = path.join(APP_DIR, ".env.example");

/** Platform or framework-injected variables that operators never set in .env files. */
const RUNTIME_INJECTED_VARS = new Set([
  "NODE_ENV",
  "NEXT_PHASE",
  "VERCEL",
  "VERCEL_ENV",
  "HOSTING_PLATFORM_BUILD_MARKER",
]);

function walkNonTestSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = path.join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      if (entry === "__tests__") continue;
      results.push(...walkNonTestSourceFiles(fullPath));
    } else if (
      (entry.endsWith(".ts") || entry.endsWith(".tsx")) &&
      !entry.endsWith(".test.ts") &&
      !entry.endsWith(".test.tsx")
    ) {
      results.push(fullPath);
    }
  }
  return results;
}

function parseEnvExample(content: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    entries.set(key, value);
  }
  return entries;
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/**
 * Extracts server-only environment variable names read in app/src (non-test),
 * covering direct `process.env.X`, `env.X`, `value(env, "X")`, and the Redis
 * REST pairs configured in storeConfig.ts.
 */
function collectServerEnvVars(files: string[]): Set<string> {
  const vars = new Set<string>();
  const patterns = [
    /\bprocess\.env\.([A-Z][A-Z0-9_]+)\b/g,
    /\benv\.([A-Z][A-Z0-9_]+)\b/g,
    /\bvalue\(\s*env\s*,\s*"([A-Z][A-Z0-9_]+)"\s*\)/g,
    /"((?:UPSTASH_REDIS_REST|KV_REST_API)_(?:URL|TOKEN))"/g,
  ];
  for (const file of files) {
    const content = stripComments(readFileSync(file, "utf8"));
    for (const re of patterns) {
      for (const match of content.matchAll(re)) {
        const name = match[1];
        if (name.startsWith("NEXT_PUBLIC_")) continue;
        if (RUNTIME_INJECTED_VARS.has(name)) continue;
        vars.add(name);
      }
    }
  }
  return vars;
}

describe("app/.env.example and server env discipline", () => {
  const sourceFiles = walkNonTestSourceFiles(SRC_DIR);
  const envExampleRaw = readFileSync(ENV_EXAMPLE_PATH, "utf8");
  const envExampleEntries = parseEnvExample(envExampleRaw);

  it("lists every server env var read in app/src (non-test)", () => {
    const serverVars = collectServerEnvVars(sourceFiles);
    expect(serverVars.size).toBeGreaterThan(0);

    // Explicitly verify the critical paymaster and Redis vars were discovered.
    for (const required of [
      "PAYMASTER_FORWARDER_ADDRESS",
      "PAYMASTER_API_KEY",
      "PAYMASTER_URL",
      "UPSTASH_REDIS_REST_URL",
      "UPSTASH_REDIS_REST_TOKEN",
      "KV_REST_API_URL",
      "KV_REST_API_TOKEN",
    ]) {
      expect(serverVars.has(required), `scanner should find ${required}`).toBe(true);
    }

    const missing = [...serverVars].filter((name) => !envExampleEntries.has(name));
    expect(missing).toEqual([]);
  });

  it("never prefixes PAYMASTER_*, *REDIS*, or KV_REST_* with NEXT_PUBLIC_ in app/src or .env.example", () => {
    const forbiddenRe =
      /\bNEXT_PUBLIC_(?:PAYMASTER_[A-Z0-9_]*|[A-Z0-9_]*REDIS[A-Z0-9_]*|KV_REST_[A-Z0-9_]*)\b/g;

    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const content = readFileSync(file, "utf8");
      for (const match of content.matchAll(forbiddenRe)) {
        offenders.push(`${path.relative(APP_DIR, file)}: ${match[0]}`);
      }
    }
    for (const match of envExampleRaw.matchAll(forbiddenRe)) {
      offenders.push(`.env.example: ${match[0]}`);
    }

    expect(offenders).toEqual([]);
  });

  it("keeps empty values for all secret-looking keys in .env.example", () => {
    const secretKeyRe =
      /(?:KEY|SECRET|TOKEN|PASSWORD|PRIVATE|CREDENTIAL|AUTH|PAYMASTER_|REDIS|KV_REST)/i;
    const nonEmptySecrets: string[] = [];

    for (const [key, value] of envExampleEntries.entries()) {
      if (secretKeyRe.test(key) && value !== "") {
        nonEmptySecrets.push(`${key}=${value}`);
      }
    }

    expect(nonEmptySecrets).toEqual([]);
  });
});
