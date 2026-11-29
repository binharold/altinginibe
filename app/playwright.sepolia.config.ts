import os from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";

/**
 * Opt-in, read-only browser check against the Sepolia deployment (docs/STATUS.md).
 * Run explicitly:  npx playwright test -c playwright.sepolia.config.ts
 * The default playwright.config.ts (devnet only) and vitest never load this file or
 * e2e/*.sepolia.ts. No wallet is connected and no transaction is sent: the app runs
 * in starkzap mode without a Controller session, i.e. read-only.
 */
const SEPOLIA_DEFAULTS = {
  NEXT_PUBLIC_WALLET_MODE: "starkzap",
  NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
  NEXT_PUBLIC_STARKNET_RPC_URL: "https://api.zan.top/public/starknet-sepolia/rpc/v0_10",
  NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: "0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83",
  NEXT_PUBLIC_USDC_TOKEN_ADDRESS: "0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0",
  NEXT_PUBLIC_VAULT_CLASS_HASH: "0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f",
  NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: "18866511",
} as const;

const env: Record<string, string> = {
  ...SEPOLIA_DEFAULTS,
  // In-memory metadata: nothing is written to app/.data during the check.
  METADATA_STORE: "memory",
  GEO_MISSING_POLICY: "allow",
  NEXT_TELEMETRY_DISABLED: "1",
};
for (const key of Object.keys(SEPOLIA_DEFAULTS)) {
  const override = process.env[key]?.trim();
  if (override) env[key] = override;
}
if (env.NEXT_PUBLIC_STARKNET_NETWORK !== "sepolia") {
  throw new Error("playwright.sepolia.config.ts only runs against Sepolia (never mainnet).");
}

const port = Number(process.env.SEPOLIA_READ_PORT ?? 3217);

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.sepolia.ts",
  // Failure artifacts stay outside the repo; screenshots go to docs/assets/sepolia.
  outputDir: path.join(os.tmpdir(), "altinginibe-sepolia-read"),
  workers: 1,
  // The free public RPC sometimes fails a burst of reads (observed once: "Could not reach
  // the Starknet network"); one retry separates that from a real app failure.
  retries: 1,
  timeout: 180_000,
  expect: { timeout: 60_000 },
  reporter: "list",
  projects: [{ name: "chromium-sepolia", use: { browserName: "chromium" } }],
  use: {
    headless: true,
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    screenshot: "off",
    trace: "off",
  },
  webServer: {
    // Production build so the NEXT_PUBLIC_* values above are inlined exactly as a deploy would.
    command: `npx next build && npx next start --hostname 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}`,
    timeout: 300_000,
    reuseExistingServer: false,
    env,
  },
});
