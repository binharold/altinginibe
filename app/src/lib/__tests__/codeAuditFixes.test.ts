/**
 * Regression tests for the full-repository security and code-quality audit fixes:
 * 1. Paymaster SNIP-29: omitted StarknetDomain/StarkNetDomain in typed_data.types is populated
 *    canonically so SNIP-12 signature hashing (getMessageHash) succeeds instead of failing 401.
 * 2. STRK20 returnPotToPrivate: checks vault size() before calling round_info so shadow-account
 *    balances can still be recovered in Forming/Cancelled circles with a proposed schedule.
 * 3. Chain event integrity: JoinRequested and Contributed events enforce vault fromAddress and
 *    survive malformed event payloads.
 * 4. Active-round exited member status: members who exited during the current round
 *    (currentRound < exitEffectiveRound) still show Unpaid/Paid instead of Left.
 * 5. HomeDashboard & PrivateModePanel UI fixes: Forming organizer hides misleading Leave notice,
 *    Active/Completed private members show the violet Private member badge, and saving a private
 *    name refreshes circle details.
 * 6. STRK20 private tools & wallet connect: readPrivateBalances verifies Sepolia before asking
 *    the wallet, and connectPrivateWallet enforces the < 2^251 Starknet contract address bound.
 * 7. Fail-closed config, corrupt localStorage keyring, invalid reminder timezone, and 429
 *    Retry-After handling in verified name re-claim.
 */
import fs from "node:fs";
import path from "node:path";
import { typedData as snTypedData, type STRK20_ACTION } from "starknet";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contributionStatusKey, isMemberExemptFromRound } from "../chain/historyStatus";
import { LocalStorageInviteKeyring, MemoryInviteKeyring } from "../chain/keyring";
import {
  MAX_UNCLAIMED_PENDING_CHECKS,
  pendingCheckCandidates,
  StarknetCircleService,
} from "../chain/starknetCircleService";
import { STARKNET_CONTRACT_ADDRESS_BOUND } from "../chain/vaultPin";
import { SN_SEPOLIA_CHAIN_ID } from "../contract/network";
import { MetadataError, type CircleMetadataClient } from "../metadata/types";
import { validatePaymasterRequest, type PaymasterPolicyDeps } from "../paymasterPolicy";
import { buildRoundReminderIcs, buildWhatsAppReminderText } from "../reminders";
import { STRK20_SEPOLIA } from "../strk20/config";
import { REQUIRED_STARKNET_FEATURES, type StarknetStandardWallet } from "../strk20/discovery";
import { connectPrivateWallet, type PrivateWalletAccount, type WalletApiPort } from "../strk20/privateWallet";
import { createShadowSigner, type Strk20WalletAccount } from "../strk20/shadowSigner";
import {
  FakeChain,
  FakeSigner,
  felt,
  installVault,
  roundInfoFelts,
  selector,
  TEST_CONFIG,
  TOKEN,
  VAULT,
} from "./fakeChain";
import {
  CONTRIBUTE_BUNDLE,
  CONTRIBUTION,
  executeBody,
  FACTORY,
  FORWARDER,
  outsideExecutionTypedData,
  TOKEN as SNIP29_TOKEN,
  USER,
  VAULT as SNIP29_VAULT,
} from "./fixtures/snip29";
import { installAnonymizer } from "./strk20Fixtures";

const ORG = "0xa11ce";
const BOB = "0xb0b";
const SHADOW = "0x5ad0";
const MAIN = "0x3a1a";
const COMMITMENT = "0xc0ffee";
const NOW = 1_900_000_000;
const C = BigInt(1_000_000);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("1. Paymaster SNIP-29: omitted domain type is populated for SNIP-12 hashing", () => {
  const deps: PaymasterPolicyDeps = {
    factoryAddress: FACTORY,
    usdcTokenAddress: SNIP29_TOKEN,
    chainId: SN_SEPOLIA_CHAIN_ID,
    outsideExecutionCallers: [FORWARDER],
    isCircle: async (addr) => BigInt(addr) === BigInt(SNIP29_VAULT),
    getVaultContribution: async (addr) =>
      BigInt(addr) === BigInt(SNIP29_VAULT) ? BigInt(CONTRIBUTION) : null,
  };

  for (const version of ["2", "1"] as const) {
    it(`v${version}: accepts typed_data.types without domain type and rebuilds a hashable TypedData`, async () => {
      const fullTypedData = outsideExecutionTypedData(CONTRIBUTE_BUNDLE(), { version });
      const withoutDomain = JSON.parse(JSON.stringify(fullTypedData));
      delete withoutDomain.types[version === "2" ? "StarknetDomain" : "StarkNetDomain"];

      const verdict = await validatePaymasterRequest(
        executeBody([], { typedData: withoutDomain }),
        deps
      );
      expect(verdict.allowed).toBe(true);
      expect(verdict.upstreamBody?.method).toBe("paymaster_executeTransaction");
      if (verdict.upstreamBody?.method !== "paymaster_executeTransaction") return;

      const rebuilt = verdict.upstreamBody.params.transaction.invoke.typed_data;
      expect(rebuilt.types).toHaveProperty(version === "2" ? "StarknetDomain" : "StarkNetDomain");
      expect(snTypedData.getMessageHash(rebuilt as never, USER)).toBe(
        snTypedData.getMessageHash(fullTypedData as never, USER)
      );
    });
  }
});

describe("2. STRK20 returnPotToPrivate in Forming/Cancelled circles with a proposed schedule", () => {
  it("skips round_info when vault size() is 0 and recovers shadow token balance", async () => {
    const chain = new FakeChain();
    chain.timestamp = NOW;
    installVault(chain, {
      organizer: ORG,
      phase: 0, // Forming
      contribution: C,
      roster: [ORG, SHADOW],
      size: 0,
      currentRound: 0,
      order: [SHADOW, ORG],
      deadlines: [NOW + 100_000, NOW + 200_000],
    });
    // Mirror CircleVault::round_info panic when size() == 0.
    chain.setView(VAULT, "round_info", () => {
      throw new Error("WRONG_ROUND");
    });
    chain.setView(TOKEN, "balance_of", [felt(BigInt(50_000_000)), "0x0"]);

    const submitted: STRK20_ACTION[][] = [];
    const wallet: Strk20WalletAccount = {
      address: MAIN,
      async strk20InvokeTransaction(actions) {
        submitted.push(actions);
        return { transaction_hash: "0x7001" };
      },
      async strk20ShadowAccountCommitment() {
        return COMMITMENT;
      },
    };
    const signer = createShadowSigner({
      account: wallet,
      binding: { vault: VAULT, token: TOKEN, shadowAddress: SHADOW, nonce: "0x2a", dappName: "altinginibe" },
      commitment: COMMITMENT,
    });
    const metadata: CircleMetadataClient = {
      register: async () => undefined,
      view: async () => null,
      addInviteCode: async () => undefined,
      claim: async () => ({ verified: true }),
    };
    const svc = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata,
      keyring: new MemoryInviteKeyring(),
      now: () => NOW,
    });

    const result = await svc.returnPotToPrivate(VAULT);
    expect(result.status).toBe("collected");
    expect(chain.reads.filter((r) => r.entrypoint === "round_info")).toHaveLength(0);
    expect(submitted).toHaveLength(1);
    const invoke = submitted[0].find((a) => a.type === "shadow_account_invoke");
    expect(invoke?.type === "shadow_account_invoke" ? invoke.calls.map((c) => c.entrypoint) : []).toEqual([
      "transfer",
    ]);
  });
});

describe("3. Chain event integrity: vault fromAddress checks and malformed payload guards", () => {
  it("pendingCheckCandidates ignores JoinRequested events from other contracts when vault is given", () => {
    const OTHER_CONTRACT = "0xbadc0de";
    const spoofed = Array.from({ length: MAX_UNCLAIMED_PENDING_CHECKS + 10 }, (_, i) => ({
      fromAddress: OTHER_CONTRACT,
      keys: [selector("JoinRequested"), felt(0x9000 + i)],
      data: [],
    }));
    const real = {
      fromAddress: VAULT,
      keys: [selector("JoinRequested"), BOB],
      data: [],
    };
    const malformed = {
      fromAddress: VAULT,
      keys: [selector("JoinRequested"), "not-a-felt"],
      data: [],
    };

    const result = pendingCheckCandidates([real, malformed, ...spoofed], [ORG], new Map(), VAULT);
    expect(result.candidates).toEqual([BOB]);
    expect(result.dropped).toBe(0);
    expect(result.droppedClaimed).toBe(0);
  });

  it("readDetails ignores spoofed and malformed Contributed events from other contracts", async () => {
    const chain = new FakeChain();
    chain.timestamp = NOW;
    installVault(chain, {
      organizer: ORG,
      phase: 1,
      contribution: C,
      roster: [ORG, BOB],
      size: 2,
      currentRound: 1,
      order: [ORG, BOB],
    });
    chain.setView(VAULT, "round_info", (cd) =>
      Number(BigInt(cd[0])) === 1
        ? roundInfoFelts({ opensAt: NOW - 100, recipient: ORG, requiredPayers: 1, payers: 1, total: C })
        : roundInfoFelts({ opensAt: NOW + 10_000, recipient: BOB, requiredPayers: 1, payers: 0, total: BigInt(0) })
    );
    chain.setView(VAULT, "has_paid", () => ["0x1"]);
    chain.events = [
      // Spoofed late flag from another contract must be ignored.
      { fromAddress: "0xbadc0de", keys: [selector("Contributed"), "0x1", BOB], data: [felt(C), "0x1"] },
      // Truncated data (missing late bool) and malformed felt must not throw.
      { fromAddress: VAULT, keys: [selector("Contributed"), "0x1", BOB], data: [felt(C)] },
      { fromAddress: VAULT, keys: [selector("Contributed"), "bad", BOB], data: [felt(C), "0x1"] },
    ];
    const metadata: CircleMetadataClient = {
      register: async () => undefined,
      view: async () => null,
      addInviteCode: async () => undefined,
      claim: async () => ({ verified: true }),
    };
    const svc = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => null,
      metadata,
      keyring: new MemoryInviteKeyring(),
      now: () => NOW,
    });

    const details = await svc.readDetails(VAULT, null);
    const bob = details.contributions.find((c) => c.round === 1 && c.member === BOB);
    expect(bob).toMatchObject({ paid: true, late: false });
  });
});

describe("4. Active-round exited member status and dashboard UI guards", () => {
  it("does not mark an exited member as Left during a round they still owe", () => {
    const exitedMidRound2 = { status: "left" as const, exitEffectiveRound: 3 };
    expect(isMemberExemptFromRound(exitedMidRound2, 2)).toBe(false);
    expect(
      contributionStatusKey(
        { paid: false, late: false },
        { memberLeft: isMemberExemptFromRound(exitedMidRound2, 2), isRecipient: false }
      )
    ).toBe("statusUnpaid");
    expect(
      contributionStatusKey(
        { paid: true, late: false },
        { memberLeft: isMemberExemptFromRound(exitedMidRound2, 2), isRecipient: false }
      )
    ).toBe("statusPaid");

    // Once currentRound reaches exitEffectiveRound (3), or in Completed (round 0), they show Left.
    expect(isMemberExemptFromRound(exitedMidRound2, 3)).toBe(true);
    expect(isMemberExemptFromRound(exitedMidRound2, 0)).toBe(true);
    expect(isMemberExemptFromRound({ status: "approved", exitEffectiveRound: 0 }, 2)).toBe(false);
  });

  it("HomeDashboard and PrivateModePanel wire the fixed UI predicates", () => {
    const src = path.join(__dirname, "..", "..");
    const home = fs.readFileSync(path.join(src, "components/HomeDashboard.tsx"), "utf8");
    expect(home).toContain("isMemberExemptFromRound(");
    expect(home).toContain('leaveImpact.reason !== "organizer"');
    expect(home).toContain('member.nameSource === "private"');
    expect(home).toContain('member.nameSource !== "private"');
    expect(home).toContain('tForming("privateMemberBadge")');

    const panel = fs.readFileSync(path.join(src, "components/private/PrivateModePanel.tsx"), "utf8");
    expect(panel).toContain("onStored={() =>");
  });
});

describe("5. STRK20 network check on readPrivateBalances & contract address bound on connect", () => {
  it("readPrivateBalances fails closed with PRIVATE_WRONG_NETWORK when wallet moved off Sepolia", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_PRIVATE_MODE", "1");
    vi.stubEnv("NEXT_PUBLIC_WALLET_MODE", "starkzap");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_NETWORK", "sepolia");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_RPC_URL", "https://rpc.invalid/rpc/v0_10");
    vi.stubEnv("NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS", "0xfac7");
    vi.stubEnv("NEXT_PUBLIC_USDC_TOKEN_ADDRESS", TOKEN);
    vi.stubEnv("NEXT_PUBLIC_VAULT_CLASS_HASH", "0xc1a55");

    const storage = new Map<string, string>();
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    });

    const requests: string[] = [];
    let chainAnswer: string = STRK20_SEPOLIA.chainId;
    const features: Record<string, unknown> = Object.fromEntries(
      REQUIRED_STARKNET_FEATURES.map((f) => [f, { version: "1.0.0" }])
    );
    features["standard:connect"] = {
      version: "1.0.0",
      connect: async () => ({
        accounts: [{ address: MAIN, publicKey: new Uint8Array(), chains: ["starknet:SN_SEPOLIA"], features: [] }],
      }),
    };
    features["standard:disconnect"] = { version: "1.0.0", disconnect: async () => undefined };
    features["standard:events"] = { version: "1.0.0", on: () => () => undefined };
    features["starknet:walletApi"] = {
      version: "1.0.0",
      id: "ready",
      walletVersion: "1.0.0",
      request: async (req: { type: string }) => {
        requests.push(req.type);
        if (req.type === "wallet_supportedWalletApi") return ["0.10.4"];
        if (req.type === "wallet_requestChainId") return chainAnswer;
        if (req.type === "wallet_strk20Balances") return [{ token: TOKEN, balance: "0x10" }];
        throw new Error(`unexpected ${req.type}`);
      },
    };
    const wallet = {
      version: "1.0.0",
      name: "Ready",
      icon: "data:image/svg+xml;base64,AA",
      chains: ["starknet:SN_SEPOLIA"],
      accounts: [],
      features,
    };

    const priv = await import("../strk20/privateSession");
    const tools = await import("../strk20/privateTools");
    const chain = new FakeChain();
    installAnonymizer(chain);
    priv.setPrivateSessionRpcForTests(chain);
    priv.initPrivateSession();
    target.dispatchEvent(
      new CustomEvent("wallet-standard:register-wallet", {
        detail: (api: { register: (w: unknown) => void }) => api.register(wallet),
      })
    );
    priv.acknowledgePrivateWarning();
    await priv.connectPrivateWalletById(priv.getPrivateSessionSnapshot().wallets[0].id);

    chainAnswer = "SN_MAIN";
    await expect(tools.readPrivateBalances()).rejects.toMatchObject({ key: "PRIVATE_WRONG_NETWORK" });
    expect(requests).not.toContain("wallet_strk20Balances");
  });

  it("connectPrivateWallet rejects account addresses >= 2^251 with PRIVATE_NO_ACCOUNT", async () => {
    const outOfRange = `0x${STARKNET_CONTRACT_ADDRESS_BOUND.toString(16)}`;
    const account = {
      address: outOfRange,
      strk20InvokeTransaction: vi.fn(),
      strk20ShadowAccountCommitment: vi.fn(),
      strk20Balances: vi.fn(),
      execute: vi.fn(),
    } as unknown as PrivateWalletAccount;
    const port: WalletApiPort = {
      supportedWalletApi: async () => ["0.10.4"],
      requestChainId: async () => STRK20_SEPOLIA.chainId,
      connect: async () => account,
      subscribe: () => () => undefined,
    };
    const wallet = {
      version: "1.0.0",
      name: "Ready",
      icon: "data:image/svg+xml;base64,AA",
      chains: ["starknet:SN_SEPOLIA"],
      accounts: [],
      features: Object.fromEntries(REQUIRED_STARKNET_FEATURES.map((f) => [f, { version: "1.0.0" }])),
    } as unknown as StarknetStandardWallet;

    await expect(
      connectPrivateWallet(wallet, { rpcUrl: "https://rpc.example", infra: STRK20_SEPOLIA, port })
    ).rejects.toMatchObject({ key: "PRIVATE_NO_ACCOUNT" });
  });
});

describe("6. Fail-closed config, keyring sanitization, reminder timezone fallback & 429 Retry-After", () => {
  it("getMetadataDeps returns null instead of throwing when chain config env is invalid", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_STARKNET_NETWORK", "mainnet");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_RPC_URL", "https://rpc.invalid");
    vi.stubEnv("NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS", "0xfac7");
    vi.stubEnv("NEXT_PUBLIC_USDC_TOKEN_ADDRESS", TOKEN);
    vi.stubEnv("NEXT_PUBLIC_VAULT_CLASS_HASH", "0xc1a55");
    const { getMetadataDeps } = await import("../metadata/server");
    await expect(getMetadataDeps()).resolves.toBeNull();
  });

  it("listKnownCirclesOnDevice returns [] instead of throwing or falling back to mock on invalid env", async () => {
    vi.resetModules();
    vi.stubGlobal("window", {});
    vi.stubEnv("NEXT_PUBLIC_WALLET_MODE", "starkzap");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_NETWORK", "mainnet");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_RPC_URL", "https://rpc.invalid");
    vi.stubEnv("NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS", "0xfac7");
    vi.stubEnv("NEXT_PUBLIC_USDC_TOKEN_ADDRESS", TOKEN);
    vi.stubEnv("NEXT_PUBLIC_VAULT_CLASS_HASH", "0xc1a55");
    const { listKnownCirclesOnDevice } = await import("../services");
    expect(listKnownCirclesOnDevice()).toEqual([]);

    // Valid wallet mode/network (sepolia) but malformed RPC URL -> readChainConfig throws -> still [].
    vi.stubEnv("NEXT_PUBLIC_STARKNET_NETWORK", "sepolia");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_RPC_URL", "not-a-valid-url");
    expect(listKnownCirclesOnDevice()).toEqual([]);
  });

  it("LocalStorageInviteKeyring ignores array codes, non-string entries, and prototype keys", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
    });
    store.set("savings-circle-invites-v1:ns1", JSON.stringify({ codes: ["not", "an", "object"], last: null }));
    const arrayKeyring = new LocalStorageInviteKeyring("ns1");
    expect(arrayKeyring.listVaults()).toEqual([]);

    store.set(
      "savings-circle-invites-v1:ns2",
      '{"codes":{"0x1":"valid-code","0x2":123,"__proto__":"polluted","constructor":"bad"},"last":null}'
    );
    const mixedKeyring = new LocalStorageInviteKeyring("ns2");
    expect(mixedKeyring.get("0x1")).toBe("valid-code");
    expect(mixedKeyring.get("0x2")).toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("reminders fall back to UTC instead of throwing RangeError on an invalid homeTimezone", () => {
    const input = {
      circleId: VAULT,
      vaultAddress: VAULT,
      circleName: "Our circle",
      round: 1,
      totalRounds: 3,
      contributionBaseUnits: "25000000",
      tokenSymbol: "USDC" as const,
      deadline: NOW,
      homeTimezone: "Mars/Olympus_Mons",
    };
    const ics = buildRoundReminderIcs(input);
    const unfoldedIcs = ics.replace(/\r\n /g, "");
    const whatsapp = buildWhatsAppReminderText(input);
    expect(unfoldedIcs).toContain("Deadline (UTC):");
    expect(whatsapp).toContain("(UTC)");
  });

  it("reclaimVerifiedName honors 429 Retry-After and stops when Retry-After exceeds 120 s", async () => {
    const chain = new FakeChain();
    const signer = new FakeSigner(BOB, chain, "0x2222");
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, "0123456789abcdef0123456789abcdef");

    const sleeps1: number[] = [];
    let attempt1 = 0;
    const svc1 = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: {
        register: async () => undefined,
        view: async () => null,
        addInviteCode: async () => undefined,
        claim: async () => {
          attempt1 += 1;
          if (attempt1 === 1) throw new MetadataError(429, "Slow down", undefined, 15);
          return { verified: true };
        },
      },
      keyring,
      now: () => NOW,
      sleep: async (ms) => {
        sleeps1.push(ms);
      },
      warn: () => undefined,
    });
    expect(await svc1.reclaimVerifiedName(VAULT, "Bob", [2_000, 5_000])).toEqual({
      status: "verified",
      attempts: 2,
    });
    expect(sleeps1).toEqual([2_000, 15_000]);

    const sleeps2: number[] = [];
    const svc2 = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: {
        register: async () => undefined,
        view: async () => null,
        addInviteCode: async () => undefined,
        claim: async () => {
          throw new MetadataError(429, "Rate limited", undefined, 300);
        },
      },
      keyring,
      now: () => NOW,
      sleep: async (ms) => {
        sleeps2.push(ms);
      },
      warn: () => undefined,
    });
    expect(await svc2.reclaimVerifiedName(VAULT, "Bob", [2_000, 5_000])).toEqual({
      status: "failed",
      attempts: 1,
      reason: "http",
      httpStatus: 429,
    });
    expect(sleeps2).toEqual([2_000]);
  });
});
