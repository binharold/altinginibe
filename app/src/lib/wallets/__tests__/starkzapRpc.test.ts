import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainConfig } from "../../chain/config";

const ZAN = "https://api.zan.top/public/starknet-sepolia/rpc/v0_10";

const starkzapCalls = vi.hoisted(() => ({
  sdkConfigs: [] as Array<Record<string, unknown>>,
  connectOptions: [] as Array<Record<string, unknown>>,
}));

vi.mock("starkzap", () => ({
  StarkZap: class {
    constructor(config: Record<string, unknown>) {
      starkzapCalls.sdkConfigs.push(config);
    }
    async connectCartridge(options: Record<string, unknown>) {
      starkzapCalls.connectOptions.push(options);
      return {
        address: "0x123",
        execute: vi.fn(),
        signMessage: vi.fn(),
        disconnect: vi.fn(async () => undefined),
      };
    }
  },
}));

import { connectStarkzapCartridge, controllerRpcUrl } from "../starkzapWallet";

const sepolia: ChainConfig = {
  network: "sepolia",
  rpcUrl: ZAN,
  factoryAddress: "0x29f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83",
  tokenAddress: "0x73e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0",
  vaultClassHash: "0x168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f",
};

describe("passkey wallet RPC (Cartridge Controller via Starkzap)", () => {
  beforeEach(() => {
    starkzapCalls.sdkConfigs.length = 0;
    starkzapCalls.connectOptions.length = 0;
    vi.stubGlobal("window", { location: { origin: "http://127.0.0.1:3000" } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("passes NEXT_PUBLIC_STARKNET_RPC_URL (ZAN) to Starkzap instead of the Cartridge preset", async () => {
    await connectStarkzapCartridge(sepolia, []);
    expect(starkzapCalls.sdkConfigs).toHaveLength(1);
    expect(starkzapCalls.sdkConfigs[0]).toMatchObject({ network: "sepolia", rpcUrl: ZAN });
    expect(JSON.stringify(starkzapCalls.sdkConfigs[0])).not.toContain("api.cartridge.gg");
    expect(starkzapCalls.connectOptions).toHaveLength(1);
  });

  it("refuses Cartridge's discontinued Sepolia RPC before loading the SDK", async () => {
    for (const rpcUrl of [
      "https://api.cartridge.gg/x/starknet/sepolia",
      "https://api.cartridge.gg/x/starknet/sepolia/rpc/v0_9",
      "https://API.cartridge.gg/x/starknet/Sepolia/rpc/v0_10",
    ]) {
      await expect(connectStarkzapCartridge({ ...sepolia, rpcUrl }, [])).rejects.toThrow(/discontinued/);
    }
    expect(starkzapCalls.sdkConfigs).toHaveLength(0);
  });

  it("controllerRpcUrl returns the configured URL and rejects plain http or garbage on Sepolia", () => {
    expect(controllerRpcUrl(sepolia)).toBe(ZAN);
    expect(() => controllerRpcUrl({ network: "sepolia", rpcUrl: "http://example.com/rpc" })).toThrow(/https/);
    expect(() => controllerRpcUrl({ network: "sepolia", rpcUrl: "not a url" })).toThrow(/valid URL/);
  });

  it("installed Starkzap still forwards rpcUrl to the Controller as chains: [{ rpcUrl }]", () => {
    // Drift guard: if a Starkzap upgrade stops forwarding rpcUrl, the Controller would fall
    // back to its built-in (discontinued) Cartridge Sepolia RPC. Re-check the sources then.
    const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
    const dist = path.join(appRoot, "node_modules", "starkzap", "dist", "src");
    const sdk = readFileSync(path.join(dist, "sdk.js"), "utf8");
    const wallet = readFileSync(path.join(dist, "wallet", "cartridge.js"), "utf8");
    const connect = sdk.slice(sdk.indexOf("async connectCartridge("));
    expect(connect.slice(0, connect.indexOf("return wallet;"))).toContain("rpcUrl: this.config.rpcUrl");
    expect(wallet).toContain("controllerOptions.chains = [{ rpcUrl }]");
  });
});
