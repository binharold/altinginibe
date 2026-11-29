import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeFelt, type ChainConfig } from "../chain/config";
import {
  keyringNamespace,
  LocalStorageInviteKeyring,
  MemoryInviteKeyring,
} from "../chain/keyring";
import { StarknetCircleService } from "../chain/starknetCircleService";
import {
  ERC20_ENTRYPOINTS,
  MOCK_TOKEN_ENTRYPOINTS,
  VAULT_WRITE_ENTRYPOINTS,
} from "../contract/names";
import { FORBIDDEN_MAINNET_USDC_ADDRESS } from "../contract/network";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { MetadataError } from "../metadata/types";
import { shouldShowTestUsdcButton } from "../../components/WalletBar";
import enMessages from "../../../messages/en.json";
import {
  FACTORY,
  FakeChain,
  FakeSigner,
  installVault,
  selector,
  TEST_CONFIG,
  TOKEN,
  VAULT,
} from "./fakeChain";

const ZAN = "https://api.zan.top/public/starknet-sepolia/rpc/v0_10";
const SEPOLIA_CONFIG: ChainConfig = {
  network: "sepolia",
  rpcUrl: ZAN,
  factoryAddress: "0x29f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83",
  tokenAddress: "0x73e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0",
  vaultClassHash: "0x168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f",
};

const mockCartridge = vi.hoisted(() => ({
  connectCalls: [] as Array<{ policies: Array<{ target: string; method: string }> }>,
  updateSessionCalls: [] as Array<{ policies: unknown }>,
  disconnectCalls: 0,
  updateSessionImpl: async () => ({ code: "SUCCESS" }) as { code?: string } | undefined,
  supportsUpdateSession: true,
}));

vi.mock("starkzap", () => ({
  StarkZap: class {
    async connectCartridge(options: { policies: Array<{ target: string; method: string }> }) {
      mockCartridge.connectCalls.push({ policies: options.policies });
      return {
        address: "0xa11ce",
        execute: vi.fn(async () => ({ hash: "0xtx" })),
        signMessage: vi.fn(async () => ["0x1", "0x2"]),
        disconnect: vi.fn(async () => {
          mockCartridge.disconnectCalls += 1;
        }),
        getController: () =>
          mockCartridge.supportsUpdateSession
            ? {
                updateSession: async (opts: { policies?: unknown }) => {
                  mockCartridge.updateSessionCalls.push({ policies: opts.policies });
                  return mockCartridge.updateSessionImpl();
                },
              }
            : {},
      };
    }
  },
}));

vi.mock("@cartridge/controller", () => ({
  toSessionPolicies: (policies: Array<{ target: string; method: string }>) => ({
    contracts: policies.reduce<Record<string, { methods: Array<{ entrypoint: string }> }>>(
      (acc, p) => {
        const entry = acc[p.target] ?? { methods: [] };
        entry.methods.push({ entrypoint: p.method });
        acc[p.target] = entry;
        return acc;
      },
      {}
    ),
    messages: [],
  }),
}));

import {
  connectCartridge,
  ensureSessionCovers,
  isVaultCoveredBySession,
  resetWalletSessionForTests,
  SessionRefreshError,
} from "../wallets/session";
import {
  buildSessionPolicies,
  canMintTestUsdc,
  MAX_SESSION_VAULTS,
} from "../wallets/starkzapWallet";

function installMemoryLocalStorage() {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => {
      map.clear();
    },
  };
  vi.stubGlobal("window", {
    location: { origin: "http://127.0.0.1:3000" },
    localStorage: storage,
  });
  return storage;
}

function setSepoliaEnv() {
  vi.stubEnv("NEXT_PUBLIC_WALLET_MODE", "starkzap");
  vi.stubEnv("NEXT_PUBLIC_STARKNET_NETWORK", "sepolia");
  vi.stubEnv("NEXT_PUBLIC_STARKNET_RPC_URL", SEPOLIA_CONFIG.rpcUrl);
  vi.stubEnv("NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS", SEPOLIA_CONFIG.factoryAddress);
  vi.stubEnv("NEXT_PUBLIC_USDC_TOKEN_ADDRESS", SEPOLIA_CONFIG.tokenAddress);
  vi.stubEnv("NEXT_PUBLIC_VAULT_CLASS_HASH", SEPOLIA_CONFIG.vaultClassHash);
}

describe("R7 U-1: InviteKeyring.listVaults and session policy merging", () => {
  beforeEach(() => {
    mockCartridge.connectCalls.length = 0;
    mockCartridge.updateSessionCalls.length = 0;
    mockCartridge.disconnectCalls = 0;
    mockCartridge.supportsUpdateSession = true;
    mockCartridge.updateSessionImpl = async () => ({ code: "SUCCESS" });
    installMemoryLocalStorage();
    setSepoliaEnv();
    resetWalletSessionForTests();
  });

  afterEach(() => {
    resetWalletSessionForTests();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("lists known vaults normalized, most-recent-first, and bounded", () => {
    const keyring = new MemoryInviteKeyring();
    keyring.set("0x0001", "code-1");
    keyring.set("0x0002", "code-2");
    keyring.set("0x0003", "code-3");
    keyring.setLastUsed("0x0001");

    expect(keyring.listVaults()).toEqual(["0x1", "0x3", "0x2"]);
    expect(keyring.listVaults(2)).toEqual(["0x1", "0x3"]);
    expect(keyring.listVaults(0)).toEqual([]);
  });

  it("connectCartridge merges every known vault for the current network+factory with extra", async () => {
    const keyring = new LocalStorageInviteKeyring(keyringNamespace(SEPOLIA_CONFIG));
    keyring.set("0x000a", "c1");
    keyring.set("0x000b", "c2");
    // Vault from another factory must not leak into this session.
    const otherFactory = new LocalStorageInviteKeyring("sepolia:0x9999");
    otherFactory.set("0x000f", "c-other");

    await connectCartridge(["0x000c"]);

    expect(mockCartridge.connectCalls).toHaveLength(1);
    const targets = new Set(mockCartridge.connectCalls[0].policies.map((p) => p.target));
    expect(targets.has("0xc")).toBe(true);
    expect(targets.has("0xb")).toBe(true);
    expect(targets.has("0xa")).toBe(true);
    expect(targets.has("0xf")).toBe(false);
    expect(isVaultCoveredBySession("0x000c")).toBe(true);
    expect(isVaultCoveredBySession("0x000a")).toBe(true);
  });

  it("caps Cartridge session vaults at MAX_SESSION_VAULTS while keeping extra first", async () => {
    const keyring = new LocalStorageInviteKeyring(keyringNamespace(SEPOLIA_CONFIG));
    for (let i = 1; i <= MAX_SESSION_VAULTS + 3; i += 1) {
      keyring.set(`0x${i.toString(16)}`, `code-${i}`);
    }

    await connectCartridge(["0xdead"]);
    const policies = mockCartridge.connectCalls[0].policies;
    const vaultTargets = Array.from(
      new Set(
        policies
          .filter((p) => p.method === VAULT_WRITE_ENTRYPOINTS.requestJoin)
          .map((p) => p.target)
      )
    );
    expect(vaultTargets).toHaveLength(MAX_SESSION_VAULTS);
    expect(vaultTargets[0]).toBe("0xdead");
  });

  it("ensureSessionCovers refreshes policies in-place when an existing Cartridge signer lacks the vault", async () => {
    const keyring = new LocalStorageInviteKeyring(keyringNamespace(SEPOLIA_CONFIG));
    keyring.set("0x10", "c10");

    await connectCartridge();
    expect(isVaultCoveredBySession("0x10")).toBe(true);
    expect(isVaultCoveredBySession("0x20")).toBe(false);

    // Already covered vault is a no-op.
    await ensureSessionCovers("0x10");
    expect(mockCartridge.updateSessionCalls).toHaveLength(0);

    // Uncovered vault triggers Controller.updateSession with the new vault included.
    await ensureSessionCovers("0x20");
    expect(mockCartridge.updateSessionCalls).toHaveLength(1);
    expect(mockCartridge.disconnectCalls).toBe(0);
    expect(isVaultCoveredBySession("0x20")).toBe(true);
    const updatedContracts = (
      mockCartridge.updateSessionCalls[0].policies as { contracts: Record<string, unknown> }
    ).contracts;
    expect(updatedContracts["0x20"]).toBeDefined();
    expect(updatedContracts["0x10"]).toBeDefined();
  });

  it("falls back to disconnect + reconnect when Controller.updateSession is unavailable", async () => {
    mockCartridge.supportsUpdateSession = false;
    await connectCartridge(["0x10"]);
    expect(mockCartridge.connectCalls).toHaveLength(1);

    await ensureSessionCovers("0x30");
    expect(mockCartridge.disconnectCalls).toBe(1);
    expect(mockCartridge.connectCalls).toHaveLength(2);
    expect(isVaultCoveredBySession("0x30")).toBe(true);
  });

  it("throws SessionRefreshError instead of failing silently when policy update is cancelled", async () => {
    await connectCartridge(["0x10"]);
    mockCartridge.updateSessionImpl = async () => undefined;

    await expect(ensureSessionCovers("0x40")).rejects.toBeInstanceOf(SessionRefreshError);
    expect(isVaultCoveredBySession("0x40")).toBe(false);
  });

  it("is a no-op in mock mode and when disconnected", async () => {
    vi.stubEnv("NEXT_PUBLIC_WALLET_MODE", "mock");
    resetWalletSessionForTests();
    await ensureSessionCovers("0x50");
    expect(mockCartridge.updateSessionCalls).toHaveLength(0);
    expect(mockCartridge.connectCalls).toHaveLength(0);
  });
});

describe("R7 U-1: createCircle invokes ensureSessionCovers between create_circle and request_join", () => {
  it("calls ensureSessionCovers(newVault) after create_circle and before request_join/approve_member", async () => {
    const chain = new FakeChain();
    const org = "0xa11ce";
    chain.addAccount(org, "0x1234");
    installVault(chain, { organizer: org });
    const trace: string[] = [];

    const baseSigner = new FakeSigner(org, chain, "0x1234", (calls, hash) => {
      for (const c of calls) {
        trace.push(`tx:${c.entrypoint}:${normalizeFelt(c.contractAddress)}`);
      }
      if (calls[0]?.entrypoint === "create_circle") {
        chain.receipts.set(hash, {
          transactionHash: hash,
          executionStatus: "SUCCEEDED",
          events: [
            {
              fromAddress: FACTORY,
              keys: [selector("CircleCreated"), org, VAULT],
              data: [],
            },
          ],
        });
      }
    });

    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => baseSigner,
      metadata: new InProcessMetadataClient({
        config: TEST_CONFIG,
        rpc: chain,
        store: new MemoryMetadataStore(),
        now: () => chain.timestamp,
      }),
      keyring: new MemoryInviteKeyring(),
      now: () => chain.timestamp,
      ensureSessionCovers: async (vault) => {
        trace.push(`ensure:${normalizeFelt(vault)}`);
      },
    });

    await service.createCircle(
      {
        name: "Family Circle",
        memberCapacity: 4,
        contributionUsdc: "100",
        periodKind: "Monthly",
        homeTimezone: "UTC",
        firstDeadlineDate: "2027-01-01",
        localTime: "12:00",
        plannedStartAt: chain.timestamp,
        memberNames: ["Alice"],
        organizerDisplayName: "Alice",
        organizerIsMember: true,
      },
      org
    );

    const createIdx = trace.indexOf(`tx:create_circle:${normalizeFelt(FACTORY)}`);
    const ensureIdx = trace.indexOf(`ensure:${normalizeFelt(VAULT)}`);
    const joinIdx = trace.indexOf(`tx:request_join:${normalizeFelt(VAULT)}`);
    const approveIdx = trace.indexOf(`tx:approve_member:${normalizeFelt(VAULT)}`);
    expect(createIdx).toBeGreaterThanOrEqual(0);
    expect(ensureIdx).toBeGreaterThan(createIdx);
    expect(joinIdx).toBeGreaterThan(ensureIdx);
    expect(approveIdx).toBeGreaterThan(joinIdx);
  });

  it("stops before request_join if ensureSessionCovers throws SessionRefreshError", async () => {
    const chain = new FakeChain();
    const org = "0xa11ce";
    chain.addAccount(org, "0x1234");
    installVault(chain, { organizer: org });
    const sent: string[] = [];

    const signer = new FakeSigner(org, chain, "0x1234", (calls, hash) => {
      sent.push(...calls.map((c) => c.entrypoint));
      if (calls[0]?.entrypoint === "create_circle") {
        chain.receipts.set(hash, {
          transactionHash: hash,
          executionStatus: "SUCCEEDED",
          events: [
            {
              fromAddress: FACTORY,
              keys: [selector("CircleCreated"), org, VAULT],
              data: [],
            },
          ],
        });
      }
    });

    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: new InProcessMetadataClient({
        config: TEST_CONFIG,
        rpc: chain,
        store: new MemoryMetadataStore(),
        now: () => chain.timestamp,
      }),
      keyring: new MemoryInviteKeyring(),
      now: () => chain.timestamp,
      ensureSessionCovers: async (vault) => {
        throw new SessionRefreshError(vault);
      },
    });

    await expect(
      service.createCircle(
        {
          name: "Family Circle",
          memberCapacity: 4,
          contributionUsdc: "100",
          periodKind: "Monthly",
          homeTimezone: "UTC",
          firstDeadlineDate: "2027-01-01",
          localTime: "12:00",
          plannedStartAt: chain.timestamp,
          memberNames: ["Alice"],
          organizerDisplayName: "Alice",
          organizerIsMember: true,
        },
        org
      )
    ).rejects.toBeInstanceOf(SessionRefreshError);

    expect(sent).toEqual(["create_circle"]);
  });
});

describe("R7 8(b): Sepolia/devnet Get test USDC gating and mint policy", () => {
  it("shows the Get test USDC button ONLY when connected on sepolia or devnet with a non-mainnet token", () => {
    const connectedCartridge = {
      mode: "starkzap" as const,
      status: "connected" as const,
      kind: "cartridge" as const,
      address: "0xabc",
    };
    const connectedDevnet = {
      mode: "devnet" as const,
      status: "connected" as const,
      kind: "devnet" as const,
      address: "0xabc",
    };

    expect(shouldShowTestUsdcButton(connectedCartridge, SEPOLIA_CONFIG)).toBe(true);
    expect(shouldShowTestUsdcButton(connectedDevnet, TEST_CONFIG)).toBe(true);

    // Hidden on mainnet / unknown networks / forbidden mainnet USDC / mock / disconnected.
    expect(
      shouldShowTestUsdcButton(connectedCartridge, {
        network: "mainnet",
        tokenAddress: SEPOLIA_CONFIG.tokenAddress,
      })
    ).toBe(false);
    expect(
      shouldShowTestUsdcButton(connectedCartridge, {
        network: "SN_MAIN",
        tokenAddress: SEPOLIA_CONFIG.tokenAddress,
      })
    ).toBe(false);
    expect(
      shouldShowTestUsdcButton(connectedCartridge, {
        network: "sepolia",
        tokenAddress: FORBIDDEN_MAINNET_USDC_ADDRESS,
      })
    ).toBe(false);
    expect(shouldShowTestUsdcButton(connectedCartridge, null)).toBe(false);
    expect(
      shouldShowTestUsdcButton(
        { mode: "mock", status: "connected", kind: "mock", address: "0xabc" },
        SEPOLIA_CONFIG
      )
    ).toBe(false);
    expect(
      shouldShowTestUsdcButton(
        { mode: "starkzap", status: "idle", kind: null, address: null },
        SEPOLIA_CONFIG
      )
    ).toBe(false);

    expect(canMintTestUsdc({ network: "sepolia", tokenAddress: SEPOLIA_CONFIG.tokenAddress })).toBe(
      true
    );
    expect(canMintTestUsdc({ network: "devnet", tokenAddress: TOKEN })).toBe(true);
    expect(canMintTestUsdc({ network: "mainnet", tokenAddress: TOKEN })).toBe(false);
    expect(
      canMintTestUsdc({ network: "sepolia", tokenAddress: FORBIDDEN_MAINNET_USDC_ADDRESS })
    ).toBe(false);
  });

  it("adds Cartridge session policy for token mint on Sepolia ONLY and keeps mint out of ERC20_ENTRYPOINTS", () => {
    const sepoliaPolicies = buildSessionPolicies(SEPOLIA_CONFIG, []);
    expect(sepoliaPolicies).toContainEqual({
      target: SEPOLIA_CONFIG.tokenAddress,
      method: MOCK_TOKEN_ENTRYPOINTS.mint,
    });

    const devnetPolicies = buildSessionPolicies(TEST_CONFIG, []);
    expect(devnetPolicies.some((p) => p.method === MOCK_TOKEN_ENTRYPOINTS.mint)).toBe(false);

    const forbiddenPolicies = buildSessionPolicies(
      { ...SEPOLIA_CONFIG, tokenAddress: FORBIDDEN_MAINNET_USDC_ADDRESS },
      []
    );
    expect(forbiddenPolicies.some((p) => p.method === MOCK_TOKEN_ENTRYPOINTS.mint)).toBe(false);

    expect(Object.values(ERC20_ENTRYPOINTS)).not.toContain("mint");
  });

  it("StarknetCircleService.mintTestUsdc sends MockUSDC.mint for the connected account", async () => {
    const chain = new FakeChain();
    const signer = new FakeSigner("0x0abc", chain);
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: new InProcessMetadataClient({
        config: TEST_CONFIG,
        rpc: chain,
        store: new MemoryMetadataStore(),
      }),
      keyring: new MemoryInviteKeyring(),
    });

    await service.mintTestUsdc();
    expect(signer.executed).toHaveLength(1);
    expect(signer.executed[0]).toEqual([
      {
        contractAddress: TOKEN,
        entrypoint: "mint",
        calldata: ["0xabc", "1000000000", "0"],
      },
    ]);
  });
});

describe("R7 join page: NAME_TAKEN message and existing-signer refresh wiring", () => {
  it("maps MetadataError with code === NAME_TAKEN to join.nameTaken and calls ensureSessionCovers when signed in", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const joinPageSource = readFileSync(
      path.resolve(here, "../../app/join/[id]/page.tsx"),
      "utf8"
    );

    // Join page calls ensureSessionCovers(circle.id) when a signer already exists.
    expect(joinPageSource).toContain("await ensureSessionCovers(circle.id)");
    // Join page handles MetadataError with optional .code === "NAME_TAKEN".
    expect(joinPageSource).toContain("err instanceof MetadataError");
    expect(joinPageSource).toContain('code === "NAME_TAKEN"');
    expect(joinPageSource).toContain('t("nameTaken")');
    expect(enMessages.join.nameTaken).toMatch(/already used/i);

    // Runtime check: MetadataError with a parallel worker's `code` field matches cleanly.
    const err = Object.assign(new MetadataError(409, "duplicate name"), { code: "NAME_TAKEN" });
    const isNameTaken =
      err instanceof MetadataError && (err as { code?: string }).code === "NAME_TAKEN";
    expect(isNameTaken).toBe(true);
  });
});
