// OpenNext adapter settings for Cloudflare Workers (docs/DEPLOY.md, "Cloudflare").
import { defineCloudflareConfig } from "@opennextjs/cloudflare";

const openNextConfig = {
  // No incremental cache: every page renders per request (script nonce) and nothing revalidates.
  ...defineCloudflareConfig(),
  // Bakes the "cloudflare" platform marker into the bundle (src/lib/hostingPlatform.ts). It is set
  // here, not in an npm script, so no OpenNext build can leave it out.
  // The check first stops the build if an .env file would put a server value into the bundle.
  buildCommand: "node cloudflare/check-env-files.mts && HOSTING_PLATFORM_TARGET=cloudflare npm run build",
};

export default openNextConfig;
