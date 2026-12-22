// Keeps local secrets out of the Cloudflare Worker bundle. OpenNext copies the values of every
// app/.env* file into the Worker, where they would survive and override what the owner sets at
// Cloudflare. So the build stops when such a file holds anything but public build values.
// Run by cloudflare/check-env-files.mts before `next build` (open-next.config.ts).

/** Build-time settings that are not secret and are read during the build (next.config.ts). */
const PUBLIC_BUILD_VALUES: ReadonlySet<string> = new Set(["CSP_SCRIPT_POLICY", "ALLOW_MOCK_IN_PRODUCTION"]);

/** `.env`, `.env.local`, `.env.production`...; the committed example holds no values. */
export function isEnvFile(name: string): boolean {
  return (name === ".env" || name.startsWith(".env.")) && name !== ".env.example";
}

/**
 * Names (never values) of the settings in one env file that must not reach the Worker bundle.
 * Works line by line, so odd multi-line values are refused rather than missed.
 */
export function nonPublicEnvNames(content: string): string[] {
  const names = new Set<string>();
  for (const line of content.split(/\r?\n|\r/)) {
    const match = /^\s*(?:export\s+)?([\w.-]+)\s*[=:]\s*(.*)$/.exec(line);
    if (!match || match[1].startsWith("NEXT_PUBLIC_") || PUBLIC_BUILD_VALUES.has(match[1])) continue;
    if (match[2].replace(/^(["'`])\1/, "").replace(/^#.*/, "").trim() === "") continue;
    names.add(match[1]);
  }
  return [...names];
}
