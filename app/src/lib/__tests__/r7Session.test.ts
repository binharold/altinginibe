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
  FACTORY_ENTRYPOINTS,
  MOCK_TOKEN_ENTRYPOINTS,
  VAULT_WRITE_ENTRYPOINTS,
} from "../contract/names";
import {
  FIXTURE_MOCK_USDC_ADDRESS,
  FORBIDDEN_MAINNET_USDC_ADDRESS,
  SN_MAIN_CHAIN_ID,
  SN_SEPOLIA_CHAIN_ID,
} from "../contract/network";
import { UNVERIFIED_CLAIM_TTL_SECONDS } from "../metadata/handlers";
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
  connectCalls: [] as Array<{ policies: ControllerPolicies }>,
  updateSessionCalls: [] as Array<{ policies: unknown }>,
  disconnectCalls: 0,
  connectFailNext: false,
  updateSessionImpl: async () => ({ code: "SUCCESS" }) as { code?: string } | undefined,
  supportsUpdateSession: true,
}));

vi.mock("starkzap", () => ({
  StarkZap: class {
    async connectCartridge(options: { policies: ControllerPolicies }) {
      mockCartridge.connectCalls.push({ policies: options.policies });
      if (mockCartridge.connectFailNext) {
        mockCartridge.connectFailNext = false;
        throw new Error("User rejected reconnect");
      }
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

/** Cartridge's object form, as the app now passes it (security review R9-1). */
type ControllerPolicies = {
  contracts: Record<string, { methods: Array<{ entrypoint: string; spender?: string; amount?: string }> }>;
};

/** Contract keys of a session that hold `method`, in insertion order. */
function targetsWith(policies: ControllerPolicies, method: string): string[] {
  return Object.entries(policies.contracts)
    .filter(([, c]) => c.methods.some((m) => m.entrypoint === method))
    .map(([target]) => target);
}

import {
  connectCartridge,
  ensureSessionCovers,
  getActiveSigner,
  getWalletSnapshot,
  isVaultCoveredBySession,
  resetWalletSessionForTests,
  SessionRefreshError,
} from "../wallets/session";
import {
  buildSessionPolicies,
  canMintTestUsdc,
  MAX_SESSION_VAULTS,
  SESSION_VAULT_METHODS,
  setSessionApprovalReaderForTests,
} from "../wallets/starkzapWallet";

function installMemoryLocalStorage() {
  const map = new Map<string, string>();
  const storage = {
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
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
    mockCartridge.connectFailNext = false;
    mockCartridge.supportsUpdateSession = true;
    mockCartridge.updateSessionImpl = async () => ({ code: "SUCCESS" });
    installMemoryLocalStorage();
    setSepoliaEnv();
    resetWalletSessionForTests();
    // No RPC in unit tests: every covered vault gets a 100 USDC approval limit.
    setSessionApprovalReaderForTests(async (_config, vaults) =>
      vaults.map((spender) => ({ spender, amount: BigInt(100_000_000) }))
    );
  });

  afterEach(() => {
    resetWalletSessionForTests();
    setSessionApprovalReaderForTests(null);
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

  it("merges separate tab writes and does not restore an earlier code when touching a vault", () => {
    const tabA = new LocalStorageInviteKeyring("race");
    const tabB = new LocalStorageInviteKeyring("race");
    tabA.set("0x1", "old");
    tabB.set("0x2", "other");
    tabA.set("0x1", "replacement");
    tabB.setLastUsed("0x1");
    const reloaded = new LocalStorageInviteKeyring("race");
    expect(reloaded.listVaults()).toEqual(["0x1", "0x2"]);
    expect(reloaded.get("0x1")).toBe("replacement");
    expect(reloaded.get("0x2")).toBe("other");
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
    const policies = mockCartridge.connectCalls[0].policies;
    const targets = new Set(Object.keys(policies.contracts));
    expect(targets.has("0xc")).toBe(true);
    expect(targets.has("0xb")).toBe(true);
    expect(targets.has("0xa")).toBe(true);
    expect(targets.has("0xf")).toBe(false);
    // R9-1: one bounded approval per covered vault, never a method-only approve.
    const approvals = policies.contracts[SEPOLIA_CONFIG.tokenAddress].methods.filter(
      (m) => m.entrypoint === "approve"
    );
    expect(approvals.map((a) => a.spender).sort()).toEqual(["0xa", "0xb", "0xc"]);
    expect(approvals.every((a) => a.amount === "0x5f5e100")).toBe(true);
    // R9-2: leave always needs the passkey.
    expect(targetsWith(policies, VAULT_WRITE_ENTRYPOINTS.leave)).toEqual([]);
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
    const vaultTargets = targetsWith(policies, VAULT_WRITE_ENTRYPOINTS.requestJoin);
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

  it("clears wallet state cleanly if disconnect + reconnect fallback fails", async () => {
    mockCartridge.supportsUpdateSession = false;
    await connectCartridge(["0x10"]);
    expect(getActiveSigner()).not.toBeNull();
    expect(getWalletSnapshot().status).toBe("connected");

    mockCartridge.connectFailNext = true;
    await expect(ensureSessionCovers("0x30")).rejects.toBeInstanceOf(SessionRefreshError);
    expect(mockCartridge.disconnectCalls).toBe(1);
    expect(getActiveSigner()).toBeNull();
    expect(getWalletSnapshot().status).toBe("idle");
    expect(isVaultCoveredBySession("0x10")).toBe(false);
  });

  it("with 5+ vaults, ensureSessionCovers always places the active vault first and rotates cleanly", async () => {
    const keyring = new LocalStorageInviteKeyring(keyringNamespace(SEPOLIA_CONFIG));
    for (let i = 1; i <= MAX_SESSION_VAULTS + 2; i += 1) {
      keyring.set(`0x${i.toString(16)}`, `code-${i}`);
    }
    // Initial connect covers the 4 most recent: 0x6, 0x5, 0x4, 0x3 (not 0x1).
    await connectCartridge();
    expect(isVaultCoveredBySession("0x6")).toBe(true);
    expect(isVaultCoveredBySession("0x1")).toBe(false);

    // Acting on oldest vault 0x1 refreshes policies with 0x1 first.
    await ensureSessionCovers("0x1");
    expect(isVaultCoveredBySession("0x1")).toBe(true);
    const updatedContracts = Object.keys(
      (mockCartridge.updateSessionCalls[0].policies as { contracts: Record<string, unknown> })
        .contracts
    ).filter((k) => k !== SEPOLIA_CONFIG.factoryAddress && k !== SEPOLIA_CONFIG.tokenAddress);
    expect(updatedContracts).toHaveLength(MAX_SESSION_VAULTS);
    expect(updatedContracts[0]).toBe("0x1");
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
  it("uses MetadataError.code === NAME_TAKEN directly without cast and calls ensureSessionCovers when signed in", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const joinPageSource = readFileSync(
      path.resolve(here, "../../app/join/[id]/page.tsx"),
      "utf8"
    );

    // Join page calls ensureSessionCovers(circle.id) when a signer already exists.
    expect(joinPageSource).toContain("await ensureSessionCovers(circle.id)");
    // Join page uses err.code directly without an unnecessary type cast.
    expect(joinPageSource).toContain('err instanceof MetadataError && err.code === "NAME_TAKEN"');
    expect(joinPageSource).not.toContain("(err as { code?: string })");
    expect(joinPageSource).toContain('t("nameTaken")');
    expect(enMessages.join.nameTaken).toMatch(/already used/i);

    const err = new MetadataError(409, "duplicate name", "NAME_TAKEN");
    expect(err.code).toBe("NAME_TAKEN");
  });
});

describe("R7 cross-review: policy allowlist, full vault-write session coverage, test-USDC gates, and counterfactual re-claim", () => {
  it("buildSessionPolicies contains ONLY factory.create_circle, Sepolia MockUSDC mint, and 12 vault writes (R9: no method-only approve, no leave)", () => {
    const policies = buildSessionPolicies(SEPOLIA_CONFIG, ["0xabc"]);
    const expectedVaultMethods = SESSION_VAULT_METHODS;
    expect(Object.values(VAULT_WRITE_ENTRYPOINTS)).toHaveLength(13);
    // 12 rotating writes (all but leave) + the 3 savings writes (set_schedule, confirm_schedule,
    // release_savings); one list serves both vault classes.
    expect(expectedVaultMethods).toHaveLength(15);
    expect(expectedVaultMethods).not.toContain(VAULT_WRITE_ENTRYPOINTS.leave);

    expect(policies).toHaveLength(2 + expectedVaultMethods.length);
    expect(policies).toContainEqual({
      target: SEPOLIA_CONFIG.factoryAddress,
      method: FACTORY_ENTRYPOINTS.createCircle,
    });
    expect(policies.some((p) => p.method === ERC20_ENTRYPOINTS.approve)).toBe(false);
    expect(policies.some((p) => p.method === VAULT_WRITE_ENTRYPOINTS.leave)).toBe(false);
    expect(policies).toContainEqual({
      target: SEPOLIA_CONFIG.tokenAddress,
      method: MOCK_TOKEN_ENTRYPOINTS.mint,
    });
    for (const method of expectedVaultMethods) {
      expect(policies).toContainEqual({ target: "0xabc", method });
    }
    // Never transfer, transfer_from, or wildcard.
    for (const p of policies) {
      expect(p.method).not.toBe(ERC20_ENTRYPOINTS.transfer);
      expect(p.method).not.toBe(ERC20_ENTRYPOINTS.transferFrom);
      expect(p.method).not.toContain("*");
      expect(p.target).not.toContain("*");
    }
    // Fixture placeholder token never gets mint policy even on sepolia.
    const fixturePolicies = buildSessionPolicies(
      { ...SEPOLIA_CONFIG, tokenAddress: FIXTURE_MOCK_USDC_ADDRESS },
      []
    );
    expect(fixturePolicies.some((p) => p.method === MOCK_TOKEN_ENTRYPOINTS.mint)).toBe(false);
  });

  it("hides Get test USDC for chainId SN_MAIN, mainnet, forbidden USDC, fixture token, or non-configured token", () => {
    const connected = {
      mode: "starkzap" as const,
      status: "connected" as const,
      kind: "cartridge" as const,
      address: "0xabc",
    };

    // Allowed: Sepolia with SN_SEPOLIA chainId and matching configured token.
    expect(
      shouldShowTestUsdcButton(
        connected,
        { ...SEPOLIA_CONFIG, chainId: SN_SEPOLIA_CHAIN_ID },
        SEPOLIA_CONFIG.tokenAddress
      )
    ).toBe(true);

    // Forbidden: chainId SN_MAIN (literal or felt hex), even when network says sepolia/devnet.
    expect(
      shouldShowTestUsdcButton(connected, { ...SEPOLIA_CONFIG, chainId: "SN_MAIN" })
    ).toBe(false);
    expect(
      shouldShowTestUsdcButton(connected, { ...SEPOLIA_CONFIG, chainId: SN_MAIN_CHAIN_ID })
    ).toBe(false);
    expect(
      shouldShowTestUsdcButton(connected, { ...TEST_CONFIG, chainId: SN_MAIN_CHAIN_ID })
    ).toBe(false);

    // Forbidden: network mainnet.
    expect(
      shouldShowTestUsdcButton(connected, {
        network: "mainnet",
        tokenAddress: SEPOLIA_CONFIG.tokenAddress,
      })
    ).toBe(false);

    // Forbidden: mainnet bridged USDC address.
    expect(
      shouldShowTestUsdcButton(connected, {
        network: "sepolia",
        tokenAddress: FORBIDDEN_MAINNET_USDC_ADDRESS,
      })
    ).toBe(false);

    // Forbidden: fixture placeholder or zero address.
    expect(
      shouldShowTestUsdcButton(connected, {
        network: "sepolia",
        tokenAddress: FIXTURE_MOCK_USDC_ADDRESS,
      })
    ).toBe(false);
    expect(
      shouldShowTestUsdcButton(connected, {
        network: "sepolia",
        tokenAddress: "0x0",
      })
    ).toBe(false);

    // Forbidden: target token does not match the configured testnet MockUSDC.
    expect(
      shouldShowTestUsdcButton(
        connected,
        SEPOLIA_CONFIG,
        "0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb"
      )
    ).toBe(false);
    expect(shouldShowTestUsdcButton(connected, SEPOLIA_CONFIG, "0x1234")).toBe(false);
  });

  it("StarknetCircleService.mintTestUsdc refuses when the RPC chainId is SN_MAIN", async () => {
    const chain = new FakeChain();
    chain.getChainId = async () => SN_MAIN_CHAIN_ID;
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

    await expect(service.mintTestUsdc()).rejects.toThrow(/disabled on this chain/i);
    expect(signer.executed).toHaveLength(0);
  });

  it("ensureSessionCovers runs before every vault write in StarknetCircleService and aborts on SessionRefreshError", async () => {
    const chain = new FakeChain();
    const org = "0xa11ce";
    const bob = "0xb0b";
    chain.addAccount(org, "0x1234");
    installVault(chain, { organizer: org });
    const signer = new FakeSigner(org, chain, "0x1234");
    const checked: string[] = [];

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
      ensureSessionCovers: async (vault) => {
        checked.push(normalizeFelt(vault));
        throw new SessionRefreshError(vault);
      },
    });

    const writes: Array<() => Promise<unknown>> = [
      () => service.requestJoin(VAULT, { address: org, displayName: "Alice" }),
      () => service.approveMember(VAULT, bob),
      () => service.rejectRequest(VAULT, bob),
      () => service.removeMember(VAULT, bob),
      () => service.setPayoutOrder(VAULT, [org, bob], [1000, 2000]),
      () => service.confirmOrder(VAULT, org, 1),
      () => service.startCircle(VAULT),
      () => service.cancelCircle(VAULT),
      () => service.leaveCircle(VAULT, org),
      () => service.settleRound(VAULT, 1),
      () => service.releasePayout(VAULT, 1),
      () => service.payContribution(VAULT, 1, org),
      () => service.payArrears(VAULT, 1, org),
    ];

    for (const run of writes) {
      await expect(run()).rejects.toBeInstanceOf(SessionRefreshError);
    }
    expect(checked).toHaveLength(writes.length);
    expect(signer.executed).toHaveLength(0);
  });

  it("re-claims a counterfactual member's name as verified after request_join so it survives past the 1-hour unverified TTL", async () => {
    const chain = new FakeChain();
    const org = "0xa11ce";
    const member = "0x000000000000000000000000000000000000000000000000000000000000c0de";
    chain.addAccount(org, "0x1234");
    // Member is NOT deployed yet (counterfactual).
    installVault(chain, { organizer: org });
    const store = new MemoryMetadataStore();
    const metadata = new InProcessMetadataClient({
      config: TEST_CONFIG,
      rpc: chain,
      store,
      now: () => chain.timestamp,
    });
    const keyring = new MemoryInviteKeyring();

    const orgSigner = new FakeSigner(org, chain, "0x1234", (calls, hash) => {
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
    let activeSigner: FakeSigner = orgSigner;
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => activeSigner,
      metadata,
      keyring,
      now: () => chain.timestamp,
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
        organizerIsMember: false,
      },
      org
    );

    const inviteCode = keyring.get(VAULT)!;
    // Member joins: request_join deploys the counterfactual account on-chain.
    activeSigner = new FakeSigner(member, chain, "0x5678", (calls) => {
      if (calls[0]?.entrypoint === "request_join") {
        chain.addAccount(member, "0x5678");
      }
    });

    await service.requestJoin(VAULT, { address: member, displayName: "Nadia" });
    // XCF-6 (round 5): the post-join name re-claim runs detached; wait for it here.
    await service.pendingNameReclaimForTests();

    // Advance clock well past the 1-hour unverified claim TTL.
    chain.timestamp += UNVERIFIED_CLAIM_TTL_SECONDS + 120;
    const view = await metadata.view(VAULT, inviteCode);
    const nadia = view?.claims.find((c) => normalizeFelt(c.address) === normalizeFelt(member));
    expect(nadia).toMatchObject({
      displayName: "Nadia",
      verified: true,
      source: "signature",
    });
  });
});
