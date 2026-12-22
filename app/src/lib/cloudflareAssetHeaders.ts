import { securityHeaders } from "./securityHeaders.ts";

/** Paths Cloudflare serves as static files without the Worker (`run_worker_first` exceptions). */
export const CLOUDFLARE_STATIC_PATHS = ["/_next/static/*", "/icons/*"] as const;

/** Cloudflare `_headers` file for those paths; bundle names carry a content hash. */
export function cloudflareAssetHeaders(): string {
  const security = Object.entries(securityHeaders()).map(([name, value]) => `  ${name}: ${value}`);
  return CLOUDFLARE_STATIC_PATHS.map((path) =>
    [
      path,
      ...security,
      ...(path === "/_next/static/*" ? ["  Cache-Control: public, max-age=31536000, immutable"] : []),
    ].join("\n")
  ).join("\n\n") + "\n";
}
