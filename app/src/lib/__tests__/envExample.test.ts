import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(THIS_DIR, "../../..");
const SRC_DIR = path.join(APP_DIR, "src");
const NETLIFY_DIR = path.join(APP_DIR, "netlify");
const NEXT_CONFIG_PATH = path.join(APP_DIR, "next.config.ts");
const ENV_EXAMPLE_PATH = path.join(APP_DIR, ".env.example");

/** Platform or framework-injected variables that operators never set in .env files. */
const RUNTIME_INJECTED_VARS = new Set([
  "NODE_ENV",
  "NEXT_PHASE",
  "NETLIFY",
  "HOSTING_PLATFORM_BUILD_MARKER",
]);

/** Public non-secret flags/addresses whose names contain "TOKEN" or "PRIVATE". */
const PUBLIC_NON_SECRET_VARS = new Set([
  "NEXT_PUBLIC_USDC_TOKEN_ADDRESS",
  "NEXT_PUBLIC_PRIVATE_MODE",
]);

const FORBIDDEN_NEXT_PUBLIC_RE =
  /\bNEXT_PUBLIC_[A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PRIVATE|PAYMASTER|REDIS|KV_REST|CREDENTIAL|AUTH|MNEMONIC|SEED|SIGNER|JWT|DSN|WEBHOOK)[A-Z0-9_]*\b/g;

const SECRET_KEY_RE =
  /(?:KEY|SECRET|TOKEN|PASSWORD|PRIVATE|CREDENTIAL|AUTH|PAYMASTER_|REDIS|KV_REST|PK\b|MNEMONIC|SEED|SIGNER|JWT|DSN|WEBHOOK)/i;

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

/**
 * Parses both active and `#`-commented `KEY=value` lines in `.env.example` (XR4-4)
 * so a commented-out secret value such as `# PAYMASTER_API_KEY=sk_live_...` is caught.
 */
function findNonEmptySecretsInEnvExample(content: string): string[] {
  const offenders: string[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const candidate = trimmed.startsWith("#") ? trimmed.replace(/^#+\s*/, "") : trimmed;
    const match = /^([A-Z][A-Z0-9_]+)\s*=\s*(.*)$/.exec(candidate);
    if (!match) continue;
    const [, key, rawValue] = match;
    const value = rawValue.trim();
    if (PUBLIC_NON_SECRET_VARS.has(key)) continue;
    if (SECRET_KEY_RE.test(key) && value !== "") {
      offenders.push(`${key}=${value}`);
    }
  }
  return offenders;
}

function findForbiddenNextPublicNames(content: string): string[] {
  const found: string[] = [];
  for (const match of content.matchAll(FORBIDDEN_NEXT_PUBLIC_RE)) {
    if (!PUBLIC_NON_SECRET_VARS.has(match[0])) {
      found.push(match[0]);
    }
  }
  return found;
}

/**
 * Replaces JS/TS comments with whitespace using TypeScript's scanner so strings
 * containing `//` (such as URLs or regex literals) never hide env reads on the same line (XR4-3).
 */
function stripCommentsPreservingCode(source: string): string {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, source);
  let out = "";
  let token = scanner.scan();
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    if (
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      token === ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      out += " ";
    } else {
      out += scanner.getTokenText();
    }
    token = scanner.scan();
  }
  return out;
}

/**
 * Extracts environment variable names read in source text (XR4-3):
 * - `process.env.X`, `process.env?.X`, `process.env["X"]`, `process.env['X']`
 * - `const { X, Y: alias } = process.env` (and `= env`)
 * - `env.X`, `env?.X`, `env["X"]`, `env['X']`
 * - `readEnv("X")`, `readEnv('X')`, `value(env, "X")`, `value(env, 'X')`
 * - Redis REST env var string literals (`UPSTASH_REDIS_REST_*`, `KV_REST_API_*`)
 */
function extractEnvVarsFromSource(
  source: string,
  options: { includePublic?: boolean } = {}
): Set<string> {
  const includePublic = options.includePublic ?? false;
  const vars = new Set<string>();
  const code = stripCommentsPreservingCode(source);
  const directPatterns = [
    /\bprocess\.env\??\.\s*([A-Z][A-Z0-9_]+)\b/g,
    /\bprocess\.env\??\.\[\s*["']([A-Z][A-Z0-9_]+)["']\s*\]/g,
    /\bprocess\.env\[\s*["']([A-Z][A-Z0-9_]+)["']\s*\]/g,
    /\benv\??\.\s*([A-Z][A-Z0-9_]+)\b/g,
    /\benv\??\.\[\s*["']([A-Z][A-Z0-9_]+)["']\s*\]/g,
    /\benv\[\s*["']([A-Z][A-Z0-9_]+)["']\s*\]/g,
    /\breadEnv\s*\(\s*["']([A-Z][A-Z0-9_]+)["']\s*\)/g,
    /\bvalue\s*\(\s*env\s*,\s*["']([A-Z][A-Z0-9_]+)["']\s*\)/g,
    /["']((?:UPSTASH_REDIS_REST|KV_REST_API)_(?:URL|TOKEN))["']/g,
  ];
  const record = (name: string) => {
    if (!includePublic && name.startsWith("NEXT_PUBLIC_")) return;
    if (RUNTIME_INJECTED_VARS.has(name)) return;
    vars.add(name);
  };

  for (const re of directPatterns) {
    for (const match of code.matchAll(re)) {
      record(match[1]);
    }
  }

  // Destructuring: `const { FOO, BAR: bar = "x" } = process.env` (or `= env`).
  const destructuringRe = /\{([^}]*)\}\s*=\s*(?:process\.env|\benv)\b/g;
  for (const match of code.matchAll(destructuringRe)) {
    for (const item of match[1].split(",")) {
      const nameMatch = /^\s*([A-Z][A-Z0-9_]+)\b/.exec(item);
      if (nameMatch) record(nameMatch[1]);
    }
  }

  return vars;
}

function collectEnvVars(files: string[], options: { includePublic?: boolean } = {}): Set<string> {
  const vars = new Set<string>();
  for (const file of files) {
    for (const name of extractEnvVarsFromSource(readFileSync(file, "utf8"), options)) {
      vars.add(name);
    }
  }
  return vars;
}

describe("app/.env.example and server env discipline (XR4-3, XR4-4)", () => {
  const sourceFiles = [
    ...walkNonTestSourceFiles(SRC_DIR),
    ...walkNonTestSourceFiles(NETLIFY_DIR),
    NEXT_CONFIG_PATH,
  ];
  const envExampleRaw = readFileSync(ENV_EXAMPLE_PATH, "utf8");
  const envExampleEntries = parseEnvExample(envExampleRaw);

  it("lists every server and public env var read in app/src, app/netlify, and app/next.config.ts", () => {
    const serverVars = collectEnvVars(sourceFiles, { includePublic: false });
    const allVars = collectEnvVars(sourceFiles, { includePublic: true });
    expect(serverVars.size).toBeGreaterThan(0);

    // Explicitly verify critical paymaster, Redis, edge, and next.config vars were discovered.
    for (const required of [
      "PAYMASTER_FORWARDER_ADDRESS",
      "PAYMASTER_API_KEY",
      "PAYMASTER_URL",
      "UPSTASH_REDIS_REST_URL",
      "UPSTASH_REDIS_REST_TOKEN",
      "BLOCKED_COUNTRIES",
      "GEO_MISSING_POLICY",
      "CSP_SCRIPT_POLICY",
      "ALLOW_MOCK_IN_PRODUCTION",
    ]) {
      expect(serverVars.has(required), `scanner should find ${required}`).toBe(true);
    }

    const missing = [...allVars].filter((name) => !envExampleEntries.has(name)).sort();
    expect(missing).toEqual([]);
  });

  it("XR4-3: extractEnvVarsFromSource detects every access form and survives // in strings", () => {
    const fixture = `
      const a = process.env.DIRECT_VAR;
      const b = process.env?.OPTIONAL_VAR;
      const c = process.env["BRACKET_DOUBLE"];
      const d = process.env['BRACKET_SINGLE'];
      const { DESTRUCT_A, DESTRUCT_B: b2 = "x" } = process.env;
      const e = env.ENV_DOT;
      const f = env["ENV_BRACKET_D"];
      const g = env['ENV_BRACKET_S'];
      const h = readEnv("READ_ENV_D");
      const i = readEnv('READ_ENV_S');
      const j = value(env, "VALUE_DOUBLE");
      const k = value(env, 'VALUE_SINGLE');
      const url = "foo // bar"; const afterSlash = process.env.AFTER_SLASH_IN_STRING;
      // process.env.COMMENTED_OUT_VAR
      /* env.BLOCK_COMMENT_VAR */
      const pub = process.env.NEXT_PUBLIC_EXAMPLE_FLAG;
    `;
    const serverOnly = extractEnvVarsFromSource(fixture, { includePublic: false });
    for (const expected of [
      "DIRECT_VAR",
      "OPTIONAL_VAR",
      "BRACKET_DOUBLE",
      "BRACKET_SINGLE",
      "DESTRUCT_A",
      "DESTRUCT_B",
      "ENV_DOT",
      "ENV_BRACKET_D",
      "ENV_BRACKET_S",
      "READ_ENV_D",
      "READ_ENV_S",
      "VALUE_DOUBLE",
      "VALUE_SINGLE",
      "AFTER_SLASH_IN_STRING",
    ]) {
      expect(serverOnly.has(expected), expected).toBe(true);
    }
    expect(serverOnly.has("COMMENTED_OUT_VAR")).toBe(false);
    expect(serverOnly.has("BLOCK_COMMENT_VAR")).toBe(false);
    expect(serverOnly.has("NEXT_PUBLIC_EXAMPLE_FLAG")).toBe(false);

    const withPublic = extractEnvVarsFromSource(fixture, { includePublic: true });
    expect(withPublic.has("NEXT_PUBLIC_EXAMPLE_FLAG")).toBe(true);
  });

  it("XR4-4: never prefixes any secret-looking env var with NEXT_PUBLIC_ in source or .env.example", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const content = readFileSync(file, "utf8");
      for (const hit of findForbiddenNextPublicNames(content)) {
        offenders.push(`${path.relative(APP_DIR, file)}: ${hit}`);
      }
    }
    for (const hit of findForbiddenNextPublicNames(envExampleRaw)) {
      offenders.push(`.env.example: ${hit}`);
    }

    expect(offenders).toEqual([]);
  });

  it("XR4-4: keeps empty values for all secret-looking keys (including commented lines) in .env.example", () => {
    expect(findNonEmptySecretsInEnvExample(envExampleRaw)).toEqual([]);
  });

  it("XR4-4: catches forbidden NEXT_PUBLIC_ secrets and commented or newly named secrets in fixtures", () => {
    expect(
      findForbiddenNextPublicNames(
        [
          "NEXT_PUBLIC_AVNU_API_KEY",
          "NEXT_PUBLIC_CARTRIDGE_SECRET",
          "NEXT_PUBLIC_AUTH_TOKEN",
          "NEXT_PUBLIC_DEPLOYER_PRIVATE_KEY",
          "NEXT_PUBLIC_USDC_TOKEN_ADDRESS",
          "NEXT_PUBLIC_PRIVATE_MODE",
        ].join("\n")
      )
    ).toEqual([
      "NEXT_PUBLIC_AVNU_API_KEY",
      "NEXT_PUBLIC_CARTRIDGE_SECRET",
      "NEXT_PUBLIC_AUTH_TOKEN",
      "NEXT_PUBLIC_DEPLOYER_PRIVATE_KEY",
    ]);

    expect(
      findNonEmptySecretsInEnvExample(
        [
          "# PAYMASTER_API_KEY=sk_live_secret",
          "DEPLOYER_PK=0x1234",
          "WALLET_MNEMONIC=word1 word2",
          "ACCOUNT_SEED=abcd",
          "RELAYER_SIGNER=0x99",
          "SESSION_JWT=eyJ...",
          "SENTRY_DSN=https://key@o.ingest.sentry.io/1",
          "ALERT_WEBHOOK=https://hooks.example/abc",
          "# A regular comment about PAYMASTER_API_KEY without an assignment",
          "PAYMASTER_API_KEY=",
        ].join("\n")
      )
    ).toEqual([
      "PAYMASTER_API_KEY=sk_live_secret",
      "DEPLOYER_PK=0x1234",
      "WALLET_MNEMONIC=word1 word2",
      "ACCOUNT_SEED=abcd",
      "RELAYER_SIGNER=0x99",
      "SESSION_JWT=eyJ...",
      "SENTRY_DSN=https://key@o.ingest.sentry.io/1",
      "ALERT_WEBHOOK=https://hooks.example/abc",
    ]);
  });
});
