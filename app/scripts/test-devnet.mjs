#!/usr/bin/env node
// Runs the devnet integration tests, or prints SKIP and exits 0 when the chain
// variables are missing (scripts/verify.sh e2e calls `npm run test:devnet`).
import { spawnSync } from "node:child_process";

const required = [
  "NEXT_PUBLIC_STARKNET_RPC_URL",
  "NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS",
  "NEXT_PUBLIC_USDC_TOKEN_ADDRESS",
  "NEXT_PUBLIC_VAULT_CLASS_HASH",
];
const missing = required.filter((name) => !process.env[name]?.trim());
if (process.env.NEXT_PUBLIC_STARKNET_NETWORK !== "devnet") {
  missing.unshift("NEXT_PUBLIC_STARKNET_NETWORK=devnet");
}
if (missing.length > 0) {
  console.log(`SKIP test:devnet: missing ${missing.join(", ")}`);
  process.exit(0);
}
const result = spawnSync(
  "npx",
  ["vitest", "run", "--config", "vitest.devnet.config.mts", ...process.argv.slice(2)],
  { stdio: "inherit", env: { ...process.env, VITE_CONFIG_NATIVE_IGNORE_WARNING: "true" } }
);
process.exit(result.status ?? 1);
