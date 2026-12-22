// Stops a Cloudflare build when an app/.env* file holds a server value (src/lib/cloudflareEnvFiles.ts).
// Prints names only, never values.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isEnvFile, nonPublicEnvNames } from "../src/lib/cloudflareEnvFiles.ts";

const app = fileURLToPath(new URL("..", import.meta.url));
let refused = false;
for (const file of readdirSync(app).filter(isEnvFile)) {
  const names = nonPublicEnvNames(readFileSync(`${app}/${file}`, "utf8"));
  if (names.length === 0) continue;
  refused = true;
  console.error(`app/${file} holds server values that would be copied into the Worker: ${names.join(", ")}`);
}
if (refused) {
  console.error("Build stopped. Move them to `npx wrangler secret put <NAME>` (local preview: app/.dev.vars).");
  process.exit(1);
}
