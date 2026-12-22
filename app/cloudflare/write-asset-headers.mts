// Writes .open-next/assets/_headers after the OpenNext build. Cloudflare serves /_next/static/* and
// /icons/* without running the Worker (app/wrangler.jsonc), so next.config.ts headers never reach
// them; this copies the same values from their single source, src/lib/securityHeaders.ts.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cloudflareAssetHeaders } from "../src/lib/cloudflareAssetHeaders.ts";

const target = fileURLToPath(new URL("../.open-next/assets/_headers", import.meta.url));
writeFileSync(target, cloudflareAssetHeaders());
console.log(`Wrote ${target}`);
