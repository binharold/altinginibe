import { defineConfig } from "@playwright/test";

/**
 * Private mode (STRK20 beta) browser suite: the app runs exactly as on Sepolia (private mode
 * on, starkzap wallet mode), but every RPC goes to e2e/private/strk20Proxy.mjs in front of a
 * local starknet-devnet whose chain id is SN_SEPOLIA. Run it through `scripts/verify.sh
 * browser` (or `e2e`), which starts the devnet, deploys the contracts and starts the proxy.
 */
function isLocal(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

// Fail fast before booting Next.js: this suite must only ever talk to local test services.
if (
  process.env.NEXT_PUBLIC_PRIVATE_MODE !== "1" ||
  process.env.NEXT_PUBLIC_WALLET_MODE !== "starkzap" ||
  process.env.NEXT_PUBLIC_STARKNET_NETWORK !== "sepolia" ||
  !process.env.METADATA_FILE ||
  !isLocal(process.env.NEXT_PUBLIC_STARKNET_RPC_URL) ||
  !isLocal(process.env.PRIVATE_E2E_DEVNET_RPC_URL) ||
  !isLocal(process.env.PRIVATE_E2E_PROXY_URL)
) {
  throw new Error("Run scripts/verify.sh browser to provision the local devnet, the STRK20 test front and metadata file.");
}

export default defineConfig({
  testDir: "./e2e/private",
  testMatch: "*.private.ts",
  workers: 1,
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 30_000 },
  reporter: "list",
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  use: {
    headless: true,
    ...(process.env.PW_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } }
      : {}),
    screenshot: "only-on-failure",
    trace: { mode: "retain-on-failure", snapshots: false, sources: false },
  },
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 0",
    wait: { stdout: new RegExp(String.raw`Local:.*http://127\.0\.0\.1:(?<app_port>\d+)`) },
    timeout: 120_000,
    env: { GEO_MISSING_POLICY: "allow", NEXT_TELEMETRY_DISABLED: "1" },
  },
});
