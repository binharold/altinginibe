// OpenNext adapter settings for Cloudflare Workers (docs/DEPLOY.md, "Cloudflare").
import { defineCloudflareConfig } from "@opennextjs/cloudflare";

const openNextConfig = {
  // No incremental cache: every page renders per request (script nonce) and nothing revalidates.
  ...defineCloudflareConfig(),
  // Bakes the "cloudflare" platform marker into the bundle (src/lib/hostingPlatform.ts). It is set
  // here, not in an npm script, so no OpenNext build can leave it out.
  buildCommand: "HOSTING_PLATFORM_TARGET=cloudflare npm run build",
};

export default openNextConfig;
