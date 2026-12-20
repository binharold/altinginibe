import { describe, expect, it, vi } from "vitest";
import { readChainConfig } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import type { EventScan } from "../chain/rpc";
import { StarknetCircleService } from "../chain/starknetCircleService";
import type { CircleService } from "../circleService";
import { loadCircleForHome } from "../circleLoad";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import enMessages from "../../../messages/en.json";
import { FakeChain, installVault, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const BASE_ENV = {
  NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
  NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.example/sepolia",
  NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: "0x0abc",
  NEXT_PUBLIC_USDC_TOKEN_ADDRESS: "0x0def",
  NEXT_PUBLIC_VAULT_CLASS_HASH: "0x0123",
};

class RecordingChain extends FakeChain {
  fromBlocks: Array<number | undefined> = [];
  override async getEvents(filter?: { fromBlock?: number }): Promise<EventScan> {
    this.fromBlocks.push(filter?.fromBlock);
    return { events: this.events, truncated: this.eventsTruncated };
  }
}

describe("factory deploy block (Sepolia event scans)", () => {
  it("parses NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK and rejects non-numeric values", () => {
    expect(readChainConfig(BASE_ENV)?.deployBlock).toBeUndefined();
    expect(
      readChainConfig({ ...BASE_ENV, NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: " 18866511 " })?.deployBlock
    ).toBe(18866511);
    expect(() =>
      readChainConfig({ ...BASE_ENV, NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: "-1" })
    ).toThrow(/block number/);
    expect(() =>
      readChainConfig({ ...BASE_ENV, NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: "0x10" })
    ).toThrow(/block number/);
  });

  it("starts the vault event scan at the deploy block when no metadata is available", async () => {
    const chain = new RecordingChain();
    installVault(chain, { organizer: ORG, roster: [ORG] });
    const config = { ...TEST_CONFIG, deployBlock: 18866511 };
    const service = new StarknetCircleService({
      config,
      rpc: chain,
      getSigner: () => null,
      metadata: new InProcessMetadataClient({
        config,
        rpc: chain,
        store: new MemoryMetadataStore(),
        now: () => chain.timestamp,
      }),
      keyring: new MemoryInviteKeyring(),
      now: () => chain.timestamp,
    });
    await service.readDetails(VAULT, null);
    expect(chain.fromBlocks).toEqual([18866511]);
    // R5-C-01: the earliest known bound wins, so a later metadata value can never
    // hide events emitted between the factory deploy and that value.
    chain.fromBlocks.length = 0;
    await service.readDetails(VAULT, {
      name: "x",
      homeTimezone: "UTC",
      localTime: "12:00",
      claims: [],
      fromBlock: 18866600,
    } as never);
    expect(chain.fromBlocks).toEqual([18866511]);
    chain.fromBlocks.length = 0;
    await service.readDetails(VAULT, {
      name: "x",
      homeTimezone: "UTC",
      localTime: "12:00",
      claims: [],
      fromBlock: 18866000,
    } as never);
    expect(chain.fromBlocks).toEqual([18866000]);
    vi.spyOn(chain, "getEvents").mockRejectedValueOnce(new Error("429"));
    await expect(service.readDetails(VAULT, null)).rejects.toThrow("429");
  });
});

describe("home load errors", () => {
  const okService = (getCircle: () => Promise<unknown>) =>
    ({ getCircle, getDefaultCircle: async () => null }) as unknown as CircleService;

  it("reports a read failure as a network error, not a misconfiguration", async () => {
    const result = await loadCircleForHome(
      () => okService(() => Promise.reject(new Error("429 Too Many Requests"))),
      VAULT
    );
    expect(result).toEqual({ kind: "network" });
    expect(enMessages.home.loadError).toMatch(/network/i);
  });

  it("reports a service construction failure as a configuration error", async () => {
    const result = await loadCircleForHome(() => {
      throw new Error("Chain mode needs NEXT_PUBLIC_STARKNET_RPC_URL");
    }, VAULT);
    expect(result).toEqual({ kind: "config" });
  });

  it("keeps a missing explicit circle separate from the saved default", async () => {
    const service = okService(async () => null);
    service.getDefaultCircle = async () => { throw new Error("Unexpected default lookup"); };
    // The chain answered "not a circle": a precise result, never the saved default circle.
    expect(await loadCircleForHome(() => service, VAULT)).toEqual({ kind: "notFound" });
  });

  it("returns the loaded circle", async () => {
    const details = { circle: { id: VAULT } };
    const result = await loadCircleForHome(() => okService(async () => details), VAULT);
    expect(result).toEqual({ kind: "ok", details });
  });
});
