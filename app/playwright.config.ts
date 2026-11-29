import { defineConfig } from "@playwright/test";

if (process.env.NEXT_PUBLIC_WALLET_MODE !== "devnet" ||
    !process.env.METADATA_FILE || !process.env.NEXT_PUBLIC_STARKNET_RPC_URL) {
  throw new Error("Run scripts/verify.sh browser to provision the local chain and temporary metadata file.");
}

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  use: {
    headless: true,
    screenshot: "only-on-failure",
    // DOM snapshots also enable HAR capture, including devnet wallet RPC responses.
    trace: { mode: "retain-on-failure", snapshots: false, sources: false },
  },
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 0",
    wait: { stdout: new RegExp(String.raw`Local:.*http://127\.0\.0\.1:(?<app_port>\d+)`) },
    timeout: 120_000,
    env: { GEO_MISSING_POLICY: "allow", NEXT_TELEMETRY_DISABLED: "1" },
  },
});
