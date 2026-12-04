/**
 * Regression suite for the deep security audit hardening PR.
 * Covers every Critical, High, Medium, and Low vulnerability fixed across:
 * 1. i18n prototype-pollution DoS (`Accept-Language: constructor` / `__proto__`)
 * 2. Geo-blocking & CSP proxy path-encoding bypass (`/api%2f*`, `/%61pi/*`) and edge header spoofing
 * 3. Netlify edge meta header length truncation & rate-limit `sharedLimit` downgrade
 * 4. `/api/stats` RPC hang timeout preventing permanent `statsInFlight` wedge
 * 5. `/api/paymaster` SavingsVault mode confusion
 * 6. Metadata `handleRegister` savingsDeployBlock, `issuedAt` replay across release, signature rollback,
 *    and private-claim SavingsVault rejection + spent proofTx replay blocking
 * 7. STRK20 real `WalletAccountV6` account-switch detection, multi-chain mismatch, immutable shadow recipient,
 *    and private-mode SavingsVault rejection
 * 8. WalletBar ramp rail exclusion for STRK20 shadow accounts & hostedRampUrl custom-port rejection
 * 9. Cartridge session policies: savings factory `create_circle`, mode-scoped vault methods (<8 KB URL at 4 vaults)
 * 10. Partner SDK mainnet USDC / invalid config / custom-RPC SN_MAIN guards
 * 11. Keeper forfeited-round skip, unpinned-vault skip, head-of-line release isolation, and per-factory cap
 * 12. Codec, CallBuilder, Network, Display-name invisible-character bypass, Error timeout mapping, ArrearsPaid late flag,
 *     and mockSavings validation / forming-leaver block
 * 13. Shell script static invariants (strict numeric validation before Bash arithmetic & HTTPS TLS flags)
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { resolveLocale, withEnglishFallback } from "../../i18n/config";
import { blockedWebResponse, isApiPathname } from "../countryBlock";
import { handleCountryGate } from "../countryGate";
import { proxy } from "../../proxy";
import { handleNetlifyEdgeRequest } from "../netlifyEdgeGate";
import {
  HOSTING_PLATFORM_ENV,
  NETLIFY_EDGE_META_HEADER,
  NETLIFY_PLATFORM,
  readNetlifyEdgeMeta,
} from "../hostingPlatform";
import { effectiveLimit, METADATA_WRITE_PER_IP, SHARED_CLIENT_KEY } from "../rateLimit";
import { getCachedOnChainStats, resetStatsCacheForTests } from "../stats";
import { createChainPolicyDeps } from "../paymasterHandler";
import {
  handleClaim,
  handlePrivateClaim,
  handleRegister,
  handleReleaseClaim,
  type MetadataDeps,
} from "../metadata/handlers";
import { MemoryMetadataStore } from "../metadata/store";
import { validateCircleName } from "../circleRules";
import { buildCircleActionTypedData, sha256Hex, validateDisplayName } from "../metadata/typedData";
import {
  connectPrivateWallet,
  isIdentityChange,
  type PrivateWalletAccount,
  type WalletApiPort,
} from "../strk20/privateWallet";
import { createShadowSigner } from "../strk20/shadowSigner";
import {
  resetPrivateSessionForTests,
  setPrivateSessionRpcForTests,
} from "../strk20/privateSession";
import { REQUIRED_STARKNET_FEATURES, type StarknetStandardWallet } from "../strk20/discovery";
import { claimProofTarget } from "../strk20/claimProof";
import { STRK20_SEPOLIA } from "../strk20/config";
import { shouldShowRampRail } from "../../components/WalletBar";
import { hostedRampUrl } from "../ramps";
import {
  buildSessionPolicies,
  ROTATING_SESSION_VAULT_METHODS,
  SAVINGS_SESSION_VAULT_METHODS,
  setSessionApprovalReaderForTests,
  toControllerSessionPolicies,
} from "../wallets/starkzapWallet";
import { createPartnerClient } from "../partner";
import { planKeeperActions } from "../keeper/plan";
import { discoverVaults, KEEPER_MAX_CIRCLES, runKeeperOnce } from "../keeper/run";
import { FeltReader } from "../chain/codec";
import { toCircleTxError } from "../chain/errors";
import { normalizeFelt, type ChainConfig } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import { StarknetCircleService } from "../chain/starknetCircleService";
import type { CircleSigner } from "../chain/signer";
import { buildRequestJoinCall, buildSetPayoutOrderCall } from "../contract/callBuilder";
import { FORBIDDEN_MAINNET_USDC_ADDRESS, isMainnetIdentifier, SN_MAIN_CHAIN_ID } from "../contract/network";
import { newSavingsCircle, savingsContribute } from "../savings/mockSavings";
import type { CircleDetails } from "../types";
import {
  CHAIN_ID,
  FACTORY,
  FakeChain,
  felt,
  installVault,
  roundInfoFelts,
  selector,
  signTyped,
  TEST_CONFIG,
  TOKEN,
  VAULT,
} from "./fakeChain";
import { installAnonymizer, joinReceipt } from "./strk20Fixtures";

const SAVINGS_FACTORY = "0x5afac7";
const SAVINGS_CLASS = "0x5a51c1a55";
const SAVINGS_VAULT = "0x5a7a017";
const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const SHADOW = "0x5ad0";
const COMMITMENT = "0xc0ffee";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;

const DUAL_CONFIG: ChainConfig = {
  ...TEST_CONFIG,
  deployBlock: 100,
  savingsFactoryAddress: SAVINGS_FACTORY,
  savingsVaultClassHash: SAVINGS_CLASS,
  savingsDeployBlock: 777,
};

function installSavingsVault(chain: FakeChain, vault = SAVINGS_VAULT, opts: { phase?: number } = {}) {
  chain.classHashes.set(normalizeFelt(vault), SAVINGS_CLASS);
  chain.setView(SAVINGS_FACTORY, "is_circle", (cd) => (BigInt(cd[0]) === BigInt(vault) ? ["0x1"] : ["0x0"]));
  chain.setView(vault, "factory", [SAVINGS_FACTORY]);
  chain.setView(vault, "token", [TOKEN]);
  chain.setView(vault, "organizer", [ORG]);
  chain.setView(vault, "config", [ORG, TOKEN, felt(5), felt(BigInt(50_000_000)), "0x0"]);
  chain.setView(vault, "phase", [felt(opts.phase ?? 0)]);
  chain.setView(vault, "approved_count", ["0x1"]);
  chain.setView(vault, "current_round", ["0x0"]);
  chain.setView(vault, "started_at", ["0x0"]);
  chain.setView(vault, "members", ["0x1", ORG]);
  chain.setView(vault, "schedule_version", ["0x0"]);
  chain.setView(vault, "proposed_schedule", ["0x0", "0x0"]);
  chain.setView(vault, "round_count", ["0x0"]);
  chain.setView(vault, "total_saved", ["0x0", "0x0"]);
  chain.setView(vault, "saved_of", ["0x0", "0x0"]);
  chain.setView(vault, "is_confirmed", ["0x0"]);
  chain.setView(vault, "exit_round", ["0x0"]);
  chain.setView(vault, "is_pending", ["0x0"]);
  chain.setView(vault, "is_member", ["0x1"]);
  chain.setView(vault, "has_paid", ["0x0"]);
}

function mockStandardWallet(initialAddress: string) {
  const listeners = new Set<(change: unknown) => void>();
  const features: Record<string, unknown> = Object.fromEntries(
    REQUIRED_STARKNET_FEATURES.map((f) => [f, { version: "1.0.0" }])
  );
  features["standard:connect"] = {
    version: "1.0.0",
    connect: async () => ({
      accounts: [{ address: initialAddress, publicKey: new Uint8Array(), chains: ["starknet:SN_SEPOLIA"], features: [] }],
    }),
  };
  features["standard:disconnect"] = { version: "1.0.0", disconnect: vi.fn(async () => undefined) };
  features["standard:events"] = {
    version: "1.0.0",
    on: (_event: string, cb: (change: unknown) => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  features["starknet:walletApi"] = {
    version: "1.0.0",
    id: "ready",
    walletVersion: "5.4.1",
    request: async (req: { type: string }) => {
      if (req.type === "wallet_supportedWalletApi") return ["0.10.4"];
      if (req.type === "wallet_requestChainId") return STRK20_SEPOLIA.chainId;
      if (req.type === "wallet_strk20ShadowAccountCommitment") return COMMITMENT;
      if (req.type === "wallet_strk20InvokeTransaction") return { transaction_hash: "0x7a7a" };
      throw new Error(`unexpected wallet request ${req.type}`);
    },
  };
  const wallet = {
    version: "1.0.0",
    name: "Ready",
    icon: "data:image/svg+xml;base64,AAAA",
    chains: ["starknet:SN_SEPOLIA"],
    accounts: [],
    features,
  } as unknown as StarknetStandardWallet;
  return {
    wallet,
    emitChange: (change: unknown) => {
      for (const cb of listeners) cb(change);
    },
  };
}

afterEach(() => {
  resetStatsCacheForTests();
  setSessionApprovalReaderForTests(null);
  setPrivateSessionRpcForTests(null);
  resetPrivateSessionForTests();
});

describe("1. i18n prototype-lookup DoS protection", () => {
  it("does not throw or return Object.prototype properties on crafted Accept-Language headers", () => {
    expect(resolveLocale(undefined, "constructor")).toBe("en");
    expect(resolveLocale(undefined, "__proto__, toString;q=0.9")).toBe("en");
    expect(resolveLocale("constructor", "valueOf")).toBe("en");
    expect(resolveLocale(undefined, "fil-PH,en;q=0.5")).toBe("tl");
    expect(resolveLocale(undefined, "ur-PK")).toBe("ur");
  });

  it("ignores prototype keys when merging localized message trees", () => {
    const payload = JSON.parse('{"__proto__":{"polluted":"yes"},"constructor":"bad","nav":{"brand":"Crewturn"}}');
    const merged = withEnglishFallback({ nav: { brand: "Crewturn", home: "Home" } }, payload);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(merged, "constructor")).toBe(false);
    expect((merged.nav as Record<string, string>).home).toBe("Home");
  });
});

describe("2. Geo-blocking & proxy percent-encoded API path consistency", () => {
  it("recognizes percent-encoded and double-slashed /api paths as API paths", () => {
    expect(isApiPathname("/api/stats")).toBe(true);
    expect(isApiPathname("/api%2fstats")).toBe(true);
    expect(isApiPathname("/%61pi/paymaster")).toBe(true);
    expect(isApiPathname("//api/circles")).toBe(true);
    expect(isApiPathname("/%E0%A4%A")).toBe(false);
    expect(isApiPathname("/create")).toBe(false);
  });

  it("returns 451 JSON (not a redirect) for blocked requests hitting /%61pi/paymaster and /api%2fstats", () => {
    const blocked1 = blockedWebResponse("https://crewturn.example/%61pi/paymaster");
    expect(blocked1.status).toBe(451);
    expect(blocked1.headers.get("content-type")).toContain("application/json");

    // Production without a trusted platform geo fails closed; encoded API paths must get 451 JSON, not 307 /blocked.
    const req = new NextRequest("https://crewturn.example/api%2fstats");
    const gateRes = handleCountryGate(req, { NODE_ENV: "production" });
    expect(gateRes.status).toBe(451);
    expect(gateRes.headers.get("content-type")).toContain("application/json");
  });

  it("strips client-supplied NETLIFY_EDGE_META_HEADER and skips page CSP on encoded API routes in proxy()", () => {
    const req = new NextRequest("https://crewturn.example/%61pi/stats", {
      headers: { [NETLIFY_EDGE_META_HEADER]: '{"requestID":"spoof","country":"US","ip":"1.2.3.4"}' },
    });
    const res = proxy(req);
    expect(res.headers.get("Content-Security-Policy")).toBeNull();
    expect(res.headers.get(`x-middleware-request-${NETLIFY_EDGE_META_HEADER}`)).toBeNull();
  });
});

describe("3. Netlify edge meta length bound & sharedLimit downgrade", () => {
  it("refuses oversized x-nf-request-id (>128 chars) while emitting valid meta for normal request IDs", async () => {
    // 1) Normal request ID <= 128 chars: edge meta is emitted and validated cleanly.
    const goodReq = new Request("https://crewturn.example/api/stats", {
      headers: { "x-nf-request-id": "req-abc-123" },
    });
    let forwarded: Request | undefined;
    await handleNetlifyEdgeRequest(
      goodReq,
      {
        geo: { country: { code: "US" } },
        ip: "203.0.113.42",
        next: async (nextReq) => {
          forwarded = nextReq;
          return new Response("ok");
        },
      },
      () => undefined
    );
    const rawGood = forwarded!.headers.get(NETLIFY_EDGE_META_HEADER);
    expect(rawGood).not.toBeNull();
    expect(rawGood!.length).toBeLessThanOrEqual(512);
    expect(readNetlifyEdgeMeta(forwarded!.headers)).toEqual({
      requestID: "req-abc-123",
      country: "US",
      ip: "203.0.113.42",
    });

    // 2) Oversized x-nf-request-id > 128 chars: rejected so edge meta cannot overflow 512 B.
    const hugeReq = new Request("https://crewturn.example/api/stats", {
      headers: { "x-nf-request-id": "r".repeat(600) },
    });
    let forwardedHuge: Request | undefined;
    await handleNetlifyEdgeRequest(
      hugeReq,
      {
        geo: { country: { code: "US" } },
        ip: "203.0.113.42",
        next: async (nextReq) => {
          forwardedHuge = nextReq;
          return new Response("ok");
        },
      },
      () => undefined
    );
    expect(forwardedHuge!.headers.get(NETLIFY_EDGE_META_HEADER)).toBeNull();
  });

  it("never escalates the shared bucket to sharedLimit when running on Netlify", () => {
    const hit = { rule: METADATA_WRITE_PER_IP, id: SHARED_CLIENT_KEY };
    expect(effectiveLimit(hit, { [HOSTING_PLATFORM_ENV]: NETLIFY_PLATFORM })).toBe(METADATA_WRITE_PER_IP.limit);
    expect(effectiveLimit(hit, {})).toBe(METADATA_WRITE_PER_IP.sharedLimit);
  });
});

describe("4. /api/stats hang timeout recovery", () => {
  it("times out a hanging RPC scan and clears statsInFlight so a subsequent scan succeeds", async () => {
    vi.useFakeTimers();
    try {
      const never = new Promise<never>(() => {});
      const hangingScan = vi.fn(() => never);
      const pending = getCachedOnChainStats("stats-key", hangingScan, { nowMs: 1_000, timeoutMs: 50 });
      const rejection = expect(pending).rejects.toThrow(/timed out/i);
      await vi.advanceTimersByTimeAsync(60);
      await rejection;

      const healthyResult = {
        status: "ok" as const,
        network: "sepolia" as const,
        asOfBlock: 123,
        asOfTimestamp: 1_000,
        circlesCreated: 1,
        circlesStarted: 0,
        circlesCompleted: 0,
        paymentsMade: 0,
        contributionsCount: 0,
        arrearsPaymentsCount: 0,
        potsPaidOut: 0,
        totalPaidOutBaseUnits: "0",
        totalPaidOutUsdc: "0.000000",
        partial: false,
      };
      const okScan = vi.fn(async () => healthyResult);
      const recovered = await getCachedOnChainStats("stats-key", okScan, { nowMs: 2_000, timeoutMs: 50 });
      expect(recovered.circlesCreated).toBe(1);
      expect(okScan).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("4b. /api/stats late scan", () => {
  it("2026-12-04: a scan that finishes after its timeout never overwrites a newer cached result", async () => {
    resetStatsCacheForTests();
    vi.useFakeTimers();
    try {
      const base = {
        status: "ok" as const,
        network: "sepolia" as const,
        asOfTimestamp: 1_000,
        circlesStarted: 0,
        circlesCompleted: 0,
        paymentsMade: 0,
        contributionsCount: 0,
        arrearsPaymentsCount: 0,
        potsPaidOut: 0,
        totalPaidOutBaseUnits: "0",
        totalPaidOutUsdc: "0.000000",
        partial: false,
      };
      let finishSlow: (v: typeof base & { asOfBlock: number; circlesCreated: number }) => void = () => {};
      const slow = new Promise<typeof base & { asOfBlock: number; circlesCreated: number }>((r) => (finishSlow = r));
      const stale = getCachedOnChainStats("late-key", () => slow, { nowMs: 1_000, timeoutMs: 50, ttlMs: 60_000 });
      const rejection = expect(stale).rejects.toThrow(/timed out/i);
      await vi.advanceTimersByTimeAsync(60);
      await rejection;

      const fresh = await getCachedOnChainStats(
        "late-key",
        async () => ({ ...base, asOfBlock: 200, circlesCreated: 2 }),
        { nowMs: 2_000, timeoutMs: 50, ttlMs: 60_000 }
      );
      expect(fresh.asOfBlock).toBe(200);

      finishSlow({ ...base, asOfBlock: 100, circlesCreated: 1 });
      await vi.advanceTimersByTimeAsync(0);

      const loader = vi.fn(async () => ({ ...base, asOfBlock: 999, circlesCreated: 9 }));
      const cached = await getCachedOnChainStats("late-key", loader, { nowMs: 3_000, timeoutMs: 50, ttlMs: 60_000 });
      expect(cached.asOfBlock).toBe(200);
      expect(loader).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      resetStatsCacheForTests();
    }
  });
});

describe("5. /api/paymaster SavingsVault mode isolation", () => {
  it("allows pinned rotating CircleVaults and rejects pinned SavingsVaults in createChainPolicyDeps.isCircle", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    installSavingsVault(chain, SAVINGS_VAULT);
    const policyDeps = createChainPolicyDeps(DUAL_CONFIG, chain);
    expect(await policyDeps.isCircle(VAULT)).toBe(true);
    expect(await policyDeps.isCircle(SAVINGS_VAULT)).toBe(false);
  });
});

describe("6. Metadata savings deployBlock, claim replay/rollback, and private-claim hardening", () => {
  it("stores savingsDeployBlock (not rotating deployBlock) when registering a SavingsVault", async () => {
    const chain = new FakeChain();
    installSavingsVault(chain, SAVINGS_VAULT);
    chain.addAccount(ORG, ORG_KEY);
    const store = new MemoryMetadataStore();
    const deps: MetadataDeps = { config: DUAL_CONFIG, rpc: chain, store, now: () => NOW };
    const fields = {
      name: "Holiday Saver",
      homeTimezone: "Europe/Istanbul",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizerName: "Ada",
    };
    const td = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "register",
      vault: normalizeFelt(SAVINGS_VAULT),
      fields,
      issuedAt: NOW,
    });
    const res = await handleRegister(
      { vault: SAVINGS_VAULT, ...fields, address: ORG, issuedAt: NOW, signature: signTyped(td, ORG, ORG_KEY) },
      deps
    );
    expect(res.status).toBe(200);
    const stored = await store.get(normalizeFelt(SAVINGS_VAULT));
    expect(stored?.fromBlock).toBe(777);
  });

  it("blocks replaying a released signed claim with the same issuedAt and blocks unverified signature rollback", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    let bobPending = true;
    chain.setView(VAULT, "is_pending", (cd) => (BigInt(cd[0]) === BigInt(BOB) && bobPending ? ["0x1"] : ["0x0"]));
    const store = new MemoryMetadataStore();
    const deps: MetadataDeps = { config: DUAL_CONFIG, rpc: chain, store, now: () => NOW };

    const regFields = {
      name: "Family Circle",
      homeTimezone: "Europe/Istanbul",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizerName: "Ada",
    };
    const regTd = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "register",
      vault: normalizeFelt(VAULT),
      fields: regFields,
      issuedAt: NOW,
    });
    expect(
      (
        await handleRegister(
          { vault: VAULT, ...regFields, address: ORG, issuedAt: NOW, signature: signTyped(regTd, ORG, ORG_KEY) },
          deps
        )
      ).status
    ).toBe(200);

    const codeHash = await sha256Hex(CODE);
    // Bob submits a signed claim while pending (signature confirmed, verified=true).
    const claimTd1 = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "claim",
      vault: normalizeFelt(VAULT),
      fields: { displayName: "Bob", inviteCodeHash: codeHash },
      issuedAt: NOW,
    });
    const sig1 = signTyped(claimTd1, BOB, BOB_KEY);
    const res1 = await handleClaim(
      VAULT,
      { address: BOB, displayName: "Bob", inviteCode: CODE, issuedAt: NOW, signature: sig1 },
      deps
    );
    expect(res1.status).toBe(200);

    // Bob is unlinked -> release his claim (watermark persists NOW).
    bobPending = false;
    const relRes = await handleReleaseClaim(VAULT, { address: BOB, inviteCode: CODE }, deps);
    expect(relRes.status).toBe(200);
    expect(relRes.body).toEqual({ released: true });

    // Replaying the old signed claim (issuedAt = NOW <= watermark NOW) must be rejected as 409.
    bobPending = true;
    const replayRes = await handleClaim(
      VAULT,
      { address: BOB, displayName: "Bob", inviteCode: CODE, issuedAt: NOW, signature: sig1 },
      deps
    );
    expect(replayRes.status).toBe(409);

    // Signature-confirmed unverified claim (unlinked on-chain) cannot be rolled back to an older issuedAt.
    bobPending = false;
    const claimTd2 = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "claim",
      vault: normalizeFelt(VAULT),
      fields: { displayName: "BobNew", inviteCodeHash: codeHash },
      issuedAt: NOW + 10,
    });
    const res2 = await handleClaim(
      VAULT,
      {
        address: BOB,
        displayName: "BobNew",
        inviteCode: CODE,
        issuedAt: NOW + 10,
        signature: signTyped(claimTd2, BOB, BOB_KEY),
      },
      deps
    );
    expect(res2.status).toBe(200);

    bobPending = true;
    const olderTd = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "claim",
      vault: normalizeFelt(VAULT),
      fields: { displayName: "BobOld", inviteCodeHash: codeHash },
      issuedAt: NOW + 5,
    });
    const rollbackRes = await handleClaim(
      VAULT,
      {
        address: BOB,
        displayName: "BobOld",
        inviteCode: CODE,
        issuedAt: NOW + 5,
        signature: signTyped(olderTd, BOB, BOB_KEY),
      },
      deps
    );
    expect(rollbackRes.status).toBe(409);
  });

  it("rejects private claims on SavingsVaults (403) and blocks spent joinTx reuse after release (409)", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    installSavingsVault(chain, SAVINGS_VAULT);
    installAnonymizer(chain);
    chain.addAccount(ORG, ORG_KEY);
    let shadowPending = true;
    chain.setView(VAULT, "is_pending", (cd) => (BigInt(cd[0]) === BigInt(SHADOW) && shadowPending ? ["0x1"] : ["0x0"]));
    chain.setView(SAVINGS_VAULT, "is_pending", ["0x1"]);
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", (cd) =>
      BigInt(cd[0]) === BigInt(COMMITMENT) ? [SHADOW] : ["0x0"]
    );
    chain.classHashes.set(normalizeFelt(SHADOW), STRK20_SEPOLIA.shadowAccountClassHash);

    const secret = "0x5ec2e7";
    const joinTx = "0x10a1";
    chain.receipts.set(
      joinTx,
      joinReceipt({ hash: joinTx, vault: VAULT, token: TOKEN, member: SHADOW, markers: [{ to: claimProofTarget(secret) }] })
    );

    const store = new MemoryMetadataStore();
    const deps: MetadataDeps = { config: DUAL_CONFIG, rpc: chain, store, strk20: STRK20_SEPOLIA, now: () => NOW };

    for (const v of [VAULT, SAVINGS_VAULT]) {
      const fields = {
        name: "Test Circle",
        homeTimezone: "Europe/Istanbul",
        localTime: "12:00",
        inviteCodeHash: await sha256Hex(CODE),
        organizerName: "Ada",
      };
      const td = buildCircleActionTypedData({
        chainId: CHAIN_ID,
        action: "register",
        vault: normalizeFelt(v),
        fields,
        issuedAt: NOW,
      });
      expect(
        (await handleRegister({ vault: v, ...fields, address: ORG, issuedAt: NOW, signature: signTyped(td, ORG, ORG_KEY) }, deps))
          .status
      ).toBe(200);
    }

    // 1. Private claim on SavingsVault is rejected with 403.
    const savingsPriv = await handlePrivateClaim(
      SAVINGS_VAULT,
      { address: SHADOW, commitment: COMMITMENT, inviteCode: CODE, displayName: "Zeynep", joinTx, claimSecret: secret },
      deps
    );
    expect(savingsPriv.status).toBe(403);

    // 2. Private claim on rotating vault succeeds, then gets released when unlinked, then replaying old joinTx fails 409.
    const okPriv = await handlePrivateClaim(
      VAULT,
      { address: SHADOW, commitment: COMMITMENT, inviteCode: CODE, displayName: "Zeynep", joinTx, claimSecret: secret },
      deps
    );
    expect(okPriv.status).toBe(200);

    shadowPending = false;
    const relRes = await handleReleaseClaim(VAULT, { address: SHADOW, inviteCode: CODE }, deps);
    expect(relRes.status).toBe(200);
    expect(relRes.body).toEqual({ released: true });

    shadowPending = true;
    const replayPriv = await handlePrivateClaim(
      VAULT,
      { address: SHADOW, commitment: COMMITMENT, inviteCode: CODE, displayName: "Impostor", joinTx, claimSecret: secret },
      deps
    );
    expect(replayPriv.status).toBe(409);

    // A fresh joinTx succeeds cleanly.
    const freshTx = "0x20b2";
    chain.receipts.set(
      freshTx,
      joinReceipt({ hash: freshTx, vault: VAULT, token: TOKEN, member: SHADOW, markers: [{ to: claimProofTarget(secret) }] })
    );
    const freshPriv = await handlePrivateClaim(
      VAULT,
      { address: SHADOW, commitment: COMMITMENT, inviteCode: CODE, displayName: "Zeynep2", joinTx: freshTx, claimSecret: secret },
      deps
    );
    expect(freshPriv.status).toBe(200);
  });
});

describe("7. STRK20 account-switch detection, immutable recipient & SavingsVault rejection", () => {
  it("detects account switches even when WalletAccount mutates account.address BEFORE invoking listeners", async () => {
    let listener: ((change: unknown) => void) | null = null;
    const unsub = vi.fn();
    const account = {
      address: "0x1111",
      unsubscribeChange: unsub,
      execute: vi.fn(async () => ({ transaction_hash: "0x1" })),
      strk20Balances: vi.fn(async () => []),
      async strk20ShadowAccountCommitment() {
        return COMMITMENT;
      },
      async strk20InvokeTransaction() {
        return { transaction_hash: "0x1" };
      },
    } as unknown as PrivateWalletAccount;
    const port: WalletApiPort = {
      supportedWalletApi: async () => ["0.10.4"],
      requestChainId: async () => STRK20_SEPOLIA.chainId,
      connect: async () => account,
      subscribe: (_wallet, cb) => {
        listener = cb;
        return () => {
          listener = null;
        };
      },
    };
    const conn = await connectPrivateWallet(
      mockStandardWallet("0x1111").wallet,
      { rpcUrl: TEST_CONFIG.rpcUrl, infra: STRK20_SEPOLIA, port }
    );
    expect(conn.address).toBe("0x1111");

    const changed = vi.fn();
    conn.onChange(changed);

    // Simulate starknet.js WalletAccountV6 mutating account.address in place before dispatching the callback.
    (account as { address: string }).address = "0x2222";
    listener!({ accounts: [{ address: "0x2222" }] });
    expect(changed).toHaveBeenCalledTimes(1);

    await conn.disconnect();
    expect(unsub).toHaveBeenCalledTimes(1);
  });

  it("treats multi-chain arrays where active chains[0] is mainnet as an identity change", () => {
    expect(
      isIdentityChange(
        { chains: ["starknet:SN_MAIN", "starknet:SN_SEPOLIA"] },
        "0x1111",
        STRK20_SEPOLIA.chainId
      )
    ).toBe(true);
    expect(
      isIdentityChange(
        { chains: ["starknet:SN_SEPOLIA", "starknet:SN_MAIN"] },
        "0x1111",
        STRK20_SEPOLIA.chainId
      )
    ).toBe(false);
  });

  it("binds shadowSigner to an immutable recipientAddress and refuses to submit if account.address drifts", async () => {
    const account = {
      address: "0x1111",
      strk20ShadowAccountCommitment: vi.fn(async () => COMMITMENT),
      strk20InvokeTransaction: vi.fn(async () => ({ transaction_hash: "0x999" })),
    };
    const signer = createShadowSigner({
      account,
      recipientAddress: "0x1111",
      binding: { vault: VAULT, token: TOKEN, shadowAddress: SHADOW, nonce: "0x1", dappName: "altinginibe" },
      commitment: COMMITMENT,
    });
    account.address = "0x9999";
    await expect(signer.execute([buildRequestJoinCall(VAULT)])).rejects.toMatchObject({ key: "WRONG_ACCOUNT" });
    expect(account.strk20InvokeTransaction).not.toHaveBeenCalled();
  });

  it("refuses private join and returnPotToPrivate against a pinned SavingsVault", async () => {
    const chain = new FakeChain();
    installSavingsVault(chain, SAVINGS_VAULT);
    const wallet = {
      address: "0x1111",
      strk20ShadowAccountCommitment: async () => COMMITMENT,
      strk20InvokeTransaction: vi.fn(async () => ({ transaction_hash: "0x1" })),
    };
    const signer = createShadowSigner({
      account: wallet,
      recipientAddress: "0x1111",
      binding: { vault: SAVINGS_VAULT, token: TOKEN, shadowAddress: SHADOW, nonce: "0x1", dappName: "altinginibe" },
      commitment: COMMITMENT,
    });
    const keyring = new MemoryInviteKeyring();
    keyring.set(SAVINGS_VAULT, CODE);
    const svc = new StarknetCircleService({
      config: DUAL_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: {
        register: async () => undefined,
        view: async () => null,
        addInviteCode: async () => undefined,
        claim: async () => ({ verified: true }),
      },
      keyring,
      now: () => NOW,
    });
    await expect(svc.requestJoin(SAVINGS_VAULT, { address: SHADOW, displayName: "Zeynep" })).rejects.toMatchObject({
      key: "PRIVATE_CALL_REJECTED",
    });
    await expect(svc.returnPotToPrivate(SAVINGS_VAULT)).rejects.toMatchObject({
      key: "PRIVATE_CALL_REJECTED",
    });
    expect(wallet.strk20InvokeTransaction).not.toHaveBeenCalled();
  });

  it("tears down real WalletAccountV6 session on account switch and refuses bindPrivateCircle on a SavingsVault", async () => {
    const envPatch: Record<string, string> = {
      NEXT_PUBLIC_PRIVATE_MODE: "1",
      NEXT_PUBLIC_WALLET_MODE: "starkzap",
      NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
      NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.sepolia.example",
      NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: FACTORY,
      NEXT_PUBLIC_USDC_TOKEN_ADDRESS: TOKEN,
      NEXT_PUBLIC_VAULT_CLASS_HASH: TEST_CONFIG.vaultClassHash,
      NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS: SAVINGS_FACTORY,
      NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH: SAVINGS_CLASS,
    };
    for (const [k, v] of Object.entries(envPatch)) vi.stubEnv(k, v);
    const storage = new Map<string, string>();
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    });
    try {
      vi.resetModules();
      const priv = await import("../strk20/privateSession");
      const chain = new FakeChain();
      installAnonymizer(chain);
      installSavingsVault(chain, SAVINGS_VAULT);
      priv.setPrivateSessionRpcForTests(chain);

      priv.acknowledgePrivateWarning();
      priv.initPrivateSession();
      const mock = mockStandardWallet("0x1111");
      target.dispatchEvent(
        new CustomEvent("wallet-standard:register-wallet", {
          detail: (api: { register: (w: unknown) => () => void }) => api.register(mock.wallet),
        })
      );
      const id = priv.getPrivateSessionSnapshot().wallets[0]?.id;
      expect(id).toBeTruthy();

      // Connect through the real starknet.js WalletAccountV6 path.
      await priv.connectPrivateWalletById(id!);
      expect(priv.getPrivateSessionSnapshot().connection).toBe("connected");

      // Binding a SavingsVault must fail with PRIVATE_CALL_REJECTED.
      await priv.bindPrivateCircle(SAVINGS_VAULT);
      expect(priv.getPrivateSessionSnapshot().errorKey).toBe("PRIVATE_CALL_REJECTED");
      expect(priv.getPrivateSessionSnapshot().boundVault).toBeNull();

      // Real WalletAccountV6 account switch must tear down with PRIVATE_WALLET_CHANGED.
      mock.emitChange({ accounts: [{ address: "0x2222", chains: ["starknet:SN_SEPOLIA"] }] });
      expect(priv.getPrivateSessionSnapshot().connection).toBe("none");
      expect(priv.getPrivateSessionSnapshot().errorKey).toBe("PRIVATE_WALLET_CHANGED");

      priv.resetPrivateSessionForTests();
      priv.setPrivateSessionRpcForTests(null);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});

describe("8. WalletBar ramp privacy & hostedRampUrl port hardening", () => {
  it("hides fiat ramp buttons when connected via a STRK20 private shadow account", () => {
    expect(shouldShowRampRail({ mode: "starkzap", status: "connected", kind: "private", address: SHADOW })).toBe(false);
    expect(shouldShowRampRail({ mode: "starkzap", status: "connected", kind: "cartridge", address: ORG })).toBe(true);
    expect(shouldShowRampRail({ mode: "devnet", status: "connected", kind: "devnet", address: ORG })).toBe(true);
    expect(shouldShowRampRail({ mode: "mock", status: "connected", kind: "mock", address: ORG })).toBe(false);
  });

  it("rejects non-default ports in hostedRampUrl", () => {
    expect(() =>
      hostedRampUrl("https://ramp.example.com:8443/buy", { direction: "buy", address: ORG }, ["ramp.example.com"])
    ).toThrow(/default https port/i);
    const ok = hostedRampUrl("https://ramp.example.com/buy", { direction: "buy", address: ORG }, ["ramp.example.com"]);
    expect(ok.startsWith("https://ramp.example.com/buy?")).toBe(true);
  });
});

describe("9. Cartridge session policies: savings factory + 8 KB URL budget at 4 vaults", () => {
  it("includes savingsFactoryAddress.create_circle and stays under 8 KB serialized URL with 4 full-length vaults", () => {
    const fullVaults = [
      "0x04a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abc01",
      "0x04a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abc02",
      "0x04a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abc03",
      "0x04a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abc04",
    ];
    const vaultModes = new Map<string, "rotating" | "savings">([
      [normalizeFelt(fullVaults[0]), "rotating"],
      [normalizeFelt(fullVaults[1]), "rotating"],
      [normalizeFelt(fullVaults[2]), "savings"],
      [normalizeFelt(fullVaults[3]), "savings"],
    ]);
    const policies = buildSessionPolicies(DUAL_CONFIG, fullVaults, vaultModes);
    expect(
      policies.some((p) => p.target === normalizeFelt(SAVINGS_FACTORY) && p.method === "create_circle")
    ).toBe(true);

    const v0Methods = policies.filter((p) => p.target === normalizeFelt(fullVaults[0])).map((p) => p.method);
    const v2Methods = policies.filter((p) => p.target === normalizeFelt(fullVaults[2])).map((p) => p.method);
    expect(v0Methods).toEqual([...ROTATING_SESSION_VAULT_METHODS]);
    expect(v2Methods).toEqual([...SAVINGS_SESSION_VAULT_METHODS]);

    const controllerPolicies = toControllerSessionPolicies(
      policies,
      DUAL_CONFIG.tokenAddress,
      fullVaults.map((v) => ({ spender: normalizeFelt(v), amount: BigInt(100_000_000) }))
    );
    const encodedUrl = `https://x.cartridge.gg/session?policies=${encodeURIComponent(
      JSON.stringify(controllerPolicies)
    )}`;
    expect(encodedUrl.length).toBeLessThan(8192);
  });
});

describe("10. Partner SDK mainnet & config guards", () => {
  it("rejects mainnet USDC, non-HTTPS Sepolia RPC, and custom RPC reporting SN_MAIN", async () => {
    expect(() =>
      createPartnerClient({
        network: "sepolia",
        rpcUrl: "https://rpc.sepolia.example",
        factoryAddress: FACTORY,
        usdcAddress: FORBIDDEN_MAINNET_USDC_ADDRESS,
        vaultClassHash: TEST_CONFIG.vaultClassHash,
      })
    ).toThrow(/mainnet/i);

    expect(() =>
      createPartnerClient({
        network: "sepolia",
        rpcUrl: "http://rpc.sepolia.example",
        factoryAddress: FACTORY,
        usdcAddress: TOKEN,
        vaultClassHash: TEST_CONFIG.vaultClassHash,
      })
    ).toThrow(/https/i);

    const mainnetRpc = new FakeChain();
    installVault(mainnetRpc, { organizer: ORG });
    mainnetRpc.getChainId = async () => SN_MAIN_CHAIN_ID;
    const partner = createPartnerClient(
      {
        network: "sepolia",
        rpcUrl: "https://rpc.sepolia.example",
        factoryAddress: FACTORY,
        usdcAddress: TOKEN,
        vaultClassHash: TEST_CONFIG.vaultClassHash,
      },
      { rpc: mainnetRpc }
    );
    // Custom RPC wrapped with withChainGuard rejects SN_MAIN before any contract view is called.
    await expect(partner.verifyCircle(VAULT)).rejects.toThrow(/mainnet/i);
    expect(mainnetRpc.reads).toHaveLength(0);
    await expect(partner.readCircle(VAULT)).rejects.toThrow(/mainnet/i);
  });
});

describe("11. Keeper forfeited-round skip, pin verification, release isolation & per-factory cap", () => {
  it("does not emit settle or release actions for forfeited rounds", () => {
    const details: CircleDetails = {
      circle: {
        id: VAULT,
        vaultAddress: VAULT,
        inviteCode: "",
        name: "Test",
        organizer: ORG,
        token: TOKEN,
        tokenSymbol: "USDC",
        memberCapacity: 2,
        size: 2,
        contribution: "50000000",
        periodKind: "Weekly",
        homeTimezone: "UTC",
        localTime: "12:00",
        plannedStartAt: 100,
        startedAt: 100,
        graceSeconds: 86_400,
        phase: "Active",
        currentRound: 2,
        orderVersion: 1,
        payoutOrder: [ORG, BOB],
        deadlines: [1_000, 2_000],
      },
      members: [],
      contributions: [],
      rounds: [
        {
          round: 1,
          recipient: ORG,
          deadline: 1_000,
          opensAt: 100,
          expectedPayers: 1,
          paidCount: 0,
          settled: true,
          forfeited: true,
          payoutOwed: "50000000",
          payoutReleased: false,
        },
      ],
    };
    expect(planKeeperActions(details, 10_000)).toEqual([]);
  });

  it("refuses unpinned vaults and isolates a reverting release without blocking subsequent rounds", async () => {
    const chain = new FakeChain();
    chain.timestamp = NOW;
    installVault(chain, {
      organizer: ORG,
      phase: 1,
      roster: [ORG, BOB],
      size: 2,
      currentRound: 2,
      order: [ORG, BOB],
      deadlines: [NOW - 500_000, NOW - 100_000],
    });
    chain.setView(VAULT, "round_info", (cd) => {
      const r = Number(cd[0]);
      return roundInfoFelts({
        recipient: r === 1 ? ORG : BOB,
        requiredPayers: 1,
        payers: 1,
        total: BigInt(50_000_000),
        settled: true,
        payoutOwed: BigInt(50_000_000),
      });
    });

    const sent: string[] = [];
    const flakySigner: CircleSigner = {
      address: ORG,
      async execute(calls) {
        const key = `${calls[0].entrypoint}:${calls[0].calldata[0]}`;
        sent.push(key);
        if (key === "release_payout:1") {
          throw new Error("simulated revert on round 1");
        }
        return { transactionHash: `0x${sent.length}` };
      },
      async signTypedData() {
        return ["0x1", "0x2"];
      },
    };
    const svc = new StarknetCircleService({
      config: DUAL_CONFIG,
      rpc: chain,
      getSigner: () => flakySigner,
      metadata: {
        register: async () => undefined,
        view: async () => null,
        addInviteCode: async () => undefined,
        claim: async () => ({ verified: true }),
      },
      keyring: new MemoryInviteKeyring(),
      now: () => NOW,
    });

    const report = await runKeeperOnce(svc, chain, ["0xdeadbeef", VAULT]);
    expect(sent).toContain("release_payout:1");
    expect(sent).toContain("release_payout:2");
    expect(
      report.outcomes.some(
        (o) => normalizeFelt(o.vault) === normalizeFelt(VAULT) && o.action.kind === "release" && o.action.round === 2 && o.ok
      )
    ).toBe(true);
    expect(report.outcomes.filter((o) => !o.ok).length).toBeGreaterThanOrEqual(2);
  });

  it("caps discovery per factory so rotating circles cannot starve savings circles", async () => {
    const chain = new FakeChain();
    const createdSel = selector("CircleCreated");
    for (let i = 1; i <= KEEPER_MAX_CIRCLES + 20; i++) {
      chain.events.push({
        fromAddress: FACTORY,
        keys: [createdSel, ORG, `0x${(0x1000 + i).toString(16)}`],
        data: [],
        blockNumber: i,
        transactionHash: `0x${i.toString(16)}`,
      });
    }
    chain.events.push({
      fromAddress: SAVINGS_FACTORY,
      keys: [createdSel, ORG, SAVINGS_VAULT],
      data: [],
      blockNumber: 1,
      transactionHash: "0x9999",
    });
    const vaults = await discoverVaults(chain, DUAL_CONFIG);
    expect(vaults).toContain(normalizeFelt(SAVINGS_VAULT));
    expect(vaults.length).toBe(KEEPER_MAX_CIRCLES + 1);
  });

  it("2026-12-04: a moving window reaches circles beyond the per-run cap", async () => {
    const chain = new FakeChain();
    const createdSel = selector("CircleCreated");
    const all: string[] = [];
    for (let i = 1; i <= KEEPER_MAX_CIRCLES + 20; i++) {
      const vault = `0x${(0x1000 + i).toString(16)}`;
      all.push(normalizeFelt(vault));
      chain.events.push({
        fromAddress: FACTORY,
        keys: [createdSel, ORG, vault],
        data: [],
        blockNumber: i,
        transactionHash: `0x${i.toString(16)}`,
      });
    }
    const first = await discoverVaults(chain, DUAL_CONFIG, { windowStart: 0 });
    expect(first).not.toContain(all[all.length - 1]);
    const next = await discoverVaults(chain, DUAL_CONFIG, { windowStart: KEEPER_MAX_CIRCLES });
    const rotating = next.filter((v) => all.includes(v));
    expect(rotating.length).toBe(KEEPER_MAX_CIRCLES);
    expect(rotating.slice(0, 20)).toEqual(all.slice(KEEPER_MAX_CIRCLES));
    expect(rotating[20]).toBe(all[0]);
    // Two consecutive windows together cover every circle.
    expect(new Set([...first, ...next].filter((v) => all.includes(v))).size).toBe(all.length);
  });
});

describe("12. Codec, CallBuilder, Network, Display-name, Error & MockSavings fixes", () => {
  it("rejects empty strings, >= FELT_PRIME felts, and >= 2^251 addresses in FeltReader & callBuilder", () => {
    const FELT_PRIME =
      (BigInt(1) << BigInt(251)) + BigInt(17) * (BigInt(1) << BigInt(192)) + BigInt(1);
    const ADDR_BOUND = BigInt(1) << BigInt(251);
    expect(() => new FeltReader([""]).felt()).toThrow();
    expect(() => new FeltReader([FELT_PRIME.toString()]).felt()).toThrow();
    expect(() => new FeltReader([`0x${ADDR_BOUND.toString(16)}`]).address()).toThrow();
    expect(() => buildRequestJoinCall(`0x${ADDR_BOUND.toString(16)}`)).toThrow();
    expect(() => buildSetPayoutOrderCall(VAULT, [ORG], [Number.MAX_SAFE_INTEGER + 1])).toThrow();
  });

  it("recognizes zero-padded mainnet hex chain IDs in isMainnetIdentifier", () => {
    expect(isMainnetIdentifier("0x00534e5f4d41494e")).toBe(true);
    expect(isMainnetIdentifier("0x00000000534E5F4D41494E")).toBe(true);
    expect(isMainnetIdentifier("0x534e5f5345504f4c4941")).toBe(false);
  });

  it("blocks ZWNJ/ZWJ invisible-only names, 0x-address bypasses, and U+2028 line separators", () => {
    expect(() => validateDisplayName("\u200C\u200D")).toThrow();
    expect(() => validateDisplayName("0x\u200Cdeadbeef1234")).toThrow();
    expect(() => validateCircleName("https:\u200C//evil.com")).toThrow();
    expect(validateDisplayName("Ali\u2028Khan")).toBe("Ali Khan");
  });

  it("maps starknet@10 'waitForTransaction timed-out' and plain error objects to NETWORK", () => {
    expect(toCircleTxError(new Error("waitForTransaction timed-out after 120s")).key).toBe("NETWORK");
    expect(toCircleTxError({ message: "request timed-out" }).key).toBe("NETWORK");
  });

  it("marks ArrearsPaid events as late=true in StarknetCircleService.readDetails", async () => {
    const chain = new FakeChain();
    chain.timestamp = NOW;
    installVault(chain, {
      organizer: ORG,
      phase: 1,
      roster: [ORG, BOB],
      size: 2,
      currentRound: 2,
      order: [ORG, BOB],
      deadlines: [NOW - 200_000, NOW + 200_000],
    });
    chain.setView(VAULT, "round_info", (cd) =>
      Number(cd[0]) === 1
        ? roundInfoFelts({ recipient: ORG, requiredPayers: 1, payers: 1, total: BigInt(50_000_000), settled: true })
        : roundInfoFelts({ recipient: BOB, requiredPayers: 1, payers: 0, total: BigInt(0) })
    );
    chain.setView(VAULT, "has_paid", (cd) =>
      Number(cd[0]) === 1 && BigInt(cd[1]) === BigInt(BOB) ? ["0x1"] : ["0x0"]
    );
    chain.events.push({
      fromAddress: VAULT,
      keys: [selector("ArrearsPaid"), "0x1", normalizeFelt(BOB)],
      data: [felt(BigInt(50_000_000)), "0x0", normalizeFelt(ORG)],
      blockNumber: 120,
      transactionHash: "0xabc",
    });
    const svc = new StarknetCircleService({
      config: DUAL_CONFIG,
      rpc: chain,
      getSigner: () => null,
      metadata: {
        register: async () => undefined,
        view: async () => null,
        addInviteCode: async () => undefined,
        claim: async () => ({ verified: true }),
      },
      keyring: new MemoryInviteKeyring(),
      now: () => NOW,
    });
    const details = await svc.readDetails(VAULT, null);
    const r1Bob = details.contributions.find((c) => c.round === 1 && BigInt(c.member) === BigInt(BOB));
    expect(r1Bob?.paid).toBe(true);
    expect(r1Bob?.late).toBe(true);
  });

  it("validates capacity/contribution in newSavingsCircle and blocks forming leavers in savingsContribute", () => {
    const base = {
      id: "sav-1",
      vaultAddress: SAVINGS_VAULT,
      inviteCode: CODE,
      name: "Goal",
      organizer: ORG,
      organizerName: "Ada",
      token: TOKEN,
      memberCapacity: 5,
      contributionBaseUnits: "50000000",
      periodKind: "Monthly" as const,
      homeTimezone: "UTC",
      localTime: "12:00",
      deadlines: [NOW + 86_400 * 14],
      unlockAt: NOW + 86_400 * 20,
    };
    expect(() => newSavingsCircle({ ...base, memberCapacity: 1 })).toThrow();
    expect(() => newSavingsCircle({ ...base, memberCapacity: 3.5 })).toThrow();
    expect(() => newSavingsCircle({ ...base, contributionBaseUnits: "0" })).toThrow();

    const circle = newSavingsCircle(base);
    circle.circle.phase = "Active";
    circle.circle.currentRound = 1;
    circle.members.push({
      address: BOB,
      displayName: "Bob",
      status: "left",
      confirmedOrderVersion: 0,
      exitEffectiveRound: 0,
    });
    expect(() => savingsContribute(circle, 1, BOB, NOW)).toThrow(/BAD_MEMBER/);
  });
});

describe("13. Shell script security hardening invariants", () => {
  const repoRoot = path.resolve(__dirname, "../../../..");

  it("validates integer RPC values before Bash arithmetic in keeper and e2e scripts", () => {
    for (const rel of [
      "scripts/keeper.sh",
      "scripts/sepolia-e2e.sh",
      "scripts/sepolia-savings-e2e.sh",
      "scripts/demo-seed.sh",
    ]) {
      const content = fs.readFileSync(path.join(repoRoot, rel), "utf8");
      expect(content, `${rel} must validate integer strings before arithmetic`).toMatch(/\^\[0-9\]/);
      expect(content, `${rel} must require HTTPS TLSv1.2 on external curl`).toContain("--tlsv1.2");
    }
  });

  it("enforces HTTPS TLSv1.2 in setup.sh snfoundryup download and protects secrets dir permissions", () => {
    const setup = fs.readFileSync(path.join(repoRoot, "scripts/setup.sh"), "utf8");
    expect(setup).toContain("curl --proto '=https' --tlsv1.2 -sSfL https://raw.githubusercontent.com/foundry-rs/starknet-foundry/");

    const verify = fs.readFileSync(path.join(repoRoot, "scripts/verify.sh"), "utf8");
    expect(verify).toContain("chmod 700");

    const video = fs.readFileSync(path.join(repoRoot, "scripts/make-demo-video.sh"), "utf8");
    expect(video).toContain('say -v "$DEMO_VOICE" -r "$DEMO_RATE" -o "$out_aiff" -- "$text"');
  });
});
