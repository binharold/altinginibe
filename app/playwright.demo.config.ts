import { defineConfig } from "@playwright/test";

function isLocalRpc(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

// Fail fast before booting Next.js: demo recording must only ever talk to a local devnet.
if (process.env.NEXT_PUBLIC_WALLET_MODE !== "devnet" ||
    process.env.NEXT_PUBLIC_STARKNET_NETWORK !== "devnet" ||
    !process.env.METADATA_FILE || !isLocalRpc(process.env.NEXT_PUBLIC_STARKNET_RPC_URL)) {
  throw new Error("Run scripts/record-demo.sh to provision the local chain and temporary metadata file.");
}

export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.demo\.ts$/,
  workers: 1,
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 20_000 },
  reporter: "list",
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  use: {
    headless: true,
    viewport: { width: 390, height: 844 },
    video: { mode: "on", size: { width: 390, height: 844 } },
    launchOptions: { slowMo: 350 },
    screenshot: "only-on-failure",
    trace: "off",
  },
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 0",
    wait: { stdout: new RegExp(String.raw`Local:.*http://127\.0\.0\.1:(?<app_port>\d+)`) },
    timeout: 120_000,
    env: { GEO_MISSING_POLICY: "allow", NEXT_TELEMETRY_DISABLED: "1" },
  },
});
