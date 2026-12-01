/**
 * Regression suite for the deep security & engineering audit:
 * - F-01: 128-felt WebAuthn/multi-signer signature bounds & 16 KB body budgets
 * - F-02: Starknet ContractAddress [1, 2^251) validation & metadata RPC outage fail-closed (503, never 500)
 * - F-03: Rejected / removed applicant re-application with valid signature & CAS claims cloning
 * - F-04: Zero-RPC passive paymaster gate, pre-RPC sync call checks, & contract MAX_DEADLINE
 * - F-05: Account-switch / sign-out guards in signedWrite & organizerAction + idempotent completeOrganizerEnrollment
 * - F-06: STRK20 wallet homoglyph/bidi duplicate detection, icon/discovery caps, late-connect teardown, failed-bind cleanup, & stale blocker re-check
 * - F-07: Strict FeltReader bounds, canonical IPv6 /64 bucketing, stats Redis clock-skew & integer invariants, & HttpMetadataClient Retry-After
 * - F-08: Unicode Bidi override stripping, geo-block cache-control: no-store, & locale-aware date formatting
 */
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { validateCircleName } from "../circleRules";
import { FeltReader } from "../chain/codec";
import { normalizeFelt } from "../chain/config";
import { CircleTxError } from "../chain/errors";
import { MemoryInviteKeyring } from "../chain/keyring";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { isHexAddress, STARKNET_CONTRACT_ADDRESS_BOUND } from "../chain/vaultPin";
import { assertExactApproveCall, buildContributeMulticall } from "../contract/callBuilder";
import { CONTRACT_CONSTANTS } from "../contract/names";
import { SN_SEPOLIA_CHAIN_ID } from "../contract/network";
import { handleCountryGate } from "../countryGate";
import { formatLocalMonth, intlLocale } from "../dates";
import { HttpMetadataClient } from "../metadata/client";
import {
  handleAddInviteCode,
  handleClaim,
  handlePrivateClaim,
  handleRegister,
  handleView,
  type MetadataDeps,
} from "../metadata/handlers";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { METADATA_MAX_BODY_BYTES, readJsonBody } from "../metadata/server";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex, validateDisplayName } from "../metadata/typedData";
import { MetadataError, type CircleMetadataRecord } from "../metadata/types";
import { MAX_ACCOUNT_SIGNATURE_LENGTH, verifyAccountSignature } from "../metadata/verify";
import { handlePaymasterPost, readPaymasterForwarders, resetPaymasterRateLimiter } from "../paymasterHandler";
import {
  checkCallArguments,
  InMemoryRateLimiter,
  PAYMASTER_MAX_BODY_BYTES,
  PAYMASTER_MAX_SIGNATURE_LENGTH,
  type PaymasterPolicyDeps,
} from "../paymasterPolicy";
import { clientBucketId, MemoryRateLimiter } from "../rateLimit";
import { handleStatsGet, resetStatsCacheForTests, STATS_CACHE_CLOCK_SKEW_MS } from "../stats";
import { STRK20_SEPOLIA } from "../strk20/config";
import {
  MAX_DISCOVERED_WALLETS,
  REQUIRED_STARKNET_FEATURES,
  startWalletDiscovery,
  type StarknetStandardWallet,
} from "../strk20/discovery";
import { MAX_WALLET_ICON_CHARS, safeWalletIcon } from "../strk20/privateWallet";
import { shadowAddressFromCommitment } from "../strk20/shadowIdentity";
import { walletOptions } from "../strk20/walletOptions";
import {
  CHAIN_ID,
  FACTORY,
  FakeChain,
  FakeSigner,
  installVault,
  selector,
  signTyped,
  TEST_CONFIG,
  TOKEN,
  VAULT,
  VAULT_CLASS,
} from "./fakeChain";
import {
  approveCall,
  buildBody,
  CONTRIBUTE_BUNDLE,
  CONTRIBUTION,
  contributeCall,
  executeBody,
  FORWARDER,
  USER,
} from "./fixtures/snip29";
import { installAnonymizer } from "./strk20Fixtures";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const CAROL = "0xca201";
const CAROL_KEY = "0xca2015eed";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;

const FIELD_PRIME =
  (BigInt(1) << BigInt(251)) + BigInt(17) * (BigInt(1) << BigInt(192)) + BigInt(1);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// ------------------------------------------------------------------ F-01

describe("F-01: WebAuthn / multi-signer signature & request body limits", () => {
  it("shares MAX_ACCOUNT_SIGNATURE_LENGTH = 128 between metadata and paymaster and verifies 90-felt signatures", async () => {
    expect(MAX_ACCOUNT_SIGNATURE_LENGTH).toBe(128);
    expect(PAYMASTER_MAX_SIGNATURE_LENGTH).toBe(128);
    expect(METADATA_MAX_BODY_BYTES).toBe(16_384);
    expect(PAYMASTER_MAX_BODY_BYTES).toBe(16_384);

    const chain = new FakeChain();
    chain.classHashes.set(normalizeFelt(ORG), "0xacc");
    // Account contract expects a 90-felt WebAuthn signature.
    chain.setView(ORG, "is_valid_signature", (cd) =>
      cd[1] === "90" ? ["0x56414c4944"] : ["0x0"]
    );
    const td = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "claim",
      vault: normalizeFelt(VAULT),
      fields: { displayName: "Ada", inviteCodeHash: "a".repeat(64) },
      issuedAt: NOW,
    });
    const sig90 = Array.from({ length: 90 }, (_, i) => `0x${(i + 1).toString(16)}`);
    expect(await verifyAccountSignature(chain, ORG, td, sig90)).toBe("valid");

    // Rejects >128, negative, non-felt, and >= FIELD_PRIME elements cleanly without throwing.
    const sig129 = Array.from({ length: 129 }, () => "0x1");
    expect(await verifyAccountSignature(chain, ORG, td, sig129)).toBe("invalid");
    expect(await verifyAccountSignature(chain, ORG, td, ["-1"])).toBe("invalid");
    expect(await verifyAccountSignature(chain, ORG, td, ["not-hex"])).toBe("invalid");
    expect(await verifyAccountSignature(chain, ORG, td, [`0x${FIELD_PRIME.toString(16)}`])).toBe(
      "invalid"
    );
  });

  it("accepts a 90-felt WebAuthn signature through readJsonBody and handleRegister", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    chain.classHashes.set(normalizeFelt(ORG), "0xacc");
    chain.setView(ORG, "is_valid_signature", (cd) =>
      cd[1] === "90" ? ["0x56414c4944"] : ["0x0"]
    );
    const store = new MemoryMetadataStore();
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store, now: () => NOW };
    const fields = {
      name: "Passkey Circle",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizerName: "Ada",
    };
    const sig90 = Array.from(
      { length: 90 },
      (_, i) => `0x${(BigInt(1) << BigInt(200)).toString(16).slice(0, 56)}${(i + 1).toString(16).padStart(4, "0")}`
    );
    const payload = { vault: VAULT, ...fields, address: ORG, issuedAt: NOW, signature: sig90 };
    const serialized = JSON.stringify(payload);
    // Larger than the old 4 KB limit, within the new 16 KB limit.
    expect(serialized.length).toBeGreaterThan(4_096);
    expect(serialized.length).toBeLessThan(METADATA_MAX_BODY_BYTES);

    const parsed = await readJsonBody(
      new Request("https://app.example.test/api/circles", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: serialized,
      })
    );
    expect(parsed).not.toBeInstanceOf(Response);
    expect((await handleRegister(parsed, deps)).status).toBe(200);
  });
});

// ------------------------------------------------------------------ F-02

describe("F-02: ContractAddress range validation & fail-closed RPC outage handling", () => {
  it("isHexAddress accepts [1, 2^251 - 1] and rejects 0 and >= 2^251", () => {
    expect(isHexAddress("0x1")).toBe(true);
    expect(isHexAddress(`0x${(STARKNET_CONTRACT_ADDRESS_BOUND - BigInt(1)).toString(16)}`)).toBe(
      true
    );
    expect(isHexAddress("0x0")).toBe(false);
    expect(isHexAddress("0x0000")).toBe(false);
    expect(isHexAddress(`0x${STARKNET_CONTRACT_ADDRESS_BOUND.toString(16)}`)).toBe(false);
    expect(isHexAddress(`0x${"f".repeat(64)}`)).toBe(false);
  });

  it("rejects >= 2^251 and zero addresses in metadata handlers with 4xx and zero RPC calls", async () => {
    const chain = new FakeChain();
    const rpcSpy = vi.spyOn(chain, "getClassHashAt");
    const deps: MetadataDeps = {
      config: TEST_CONFIG,
      rpc: chain,
      store: new MemoryMetadataStore(),
      strk20: STRK20_SEPOLIA,
      now: () => NOW,
    };
    const outOfRange = `0x${"f".repeat(64)}`;
    expect((await handleRegister({ vault: outOfRange, address: ORG }, deps)).status).toBe(400);
    expect((await handleRegister({ vault: "0x0", address: ORG }, deps)).status).toBe(400);
    expect((await handleAddInviteCode(outOfRange, { address: ORG }, deps)).status).toBe(400);
    expect((await handleView(outOfRange, { inviteCode: CODE }, deps)).status).toBe(404);
    expect((await handleClaim(outOfRange, { inviteCode: CODE, address: BOB }, deps)).status).toBe(
      404
    );
    expect(
      (await handlePrivateClaim(outOfRange, { inviteCode: CODE, address: BOB }, deps)).status
    ).toBe(404);
    expect(rpcSpy).not.toHaveBeenCalled();
  });

  it("answers 503 (never an unhandled 500) when vault pin, organizer, or chainId RPC calls fail", async () => {
    const setupChain = () => {
      const c = new FakeChain();
      installVault(c, { organizer: ORG });
      c.addAccount(ORG, ORG_KEY);
      c.addAccount(BOB, BOB_KEY);
      return c;
    };
    const healthy = setupChain();
    const store = new MemoryMetadataStore();
    const baseDeps: MetadataDeps = { config: TEST_CONFIG, rpc: healthy, store, now: () => NOW };
    const fields = {
      name: "Our susu",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizerName: "Ada",
    };
    const regTd = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "register",
      vault: normalizeFelt(VAULT),
      fields,
      issuedAt: NOW,
    });
    const regBody = {
      vault: VAULT,
      ...fields,
      address: ORG,
      issuedAt: NOW,
      signature: signTyped(regTd, ORG, ORG_KEY),
    };
    expect((await handleRegister(regBody, baseDeps)).status).toBe(200);

    // Total RPC outage: getClassHashAt(VAULT) and getChainId() throw network errors.
    const down = setupChain();
    down.getClassHashAt = async () => {
      throw new TypeError("fetch failed");
    };
    down.getChainId = async () => {
      throw new TypeError("fetch failed");
    };
    const downDeps: MetadataDeps = { ...baseDeps, rpc: down };

    expect((await handleRegister({ ...regBody, issuedAt: NOW + 1 }, downDeps)).status).toBe(503);
    expect(
      (
        await handleAddInviteCode(
          VAULT,
          { address: ORG, issuedAt: NOW + 1, signature: ["0x1", "0x2"], inviteCodeHash: "b".repeat(64) },
          downDeps
        )
      ).status
    ).toBe(503);
    expect(
      (
        await handleClaim(
          VAULT,
          { inviteCode: CODE, address: BOB, displayName: "Bob", issuedAt: NOW + 1, signature: ["0x1", "0x2"] },
          downDeps
        )
      ).status
    ).toBe(503);
  });

  it("bounds readPaymasterForwarders to < 2^251 and normalizes felt equality in assertExactApproveCall", () => {
    expect(
      readPaymasterForwarders({
        PAYMASTER_FORWARDER_ADDRESS: `${FORWARDER}, 0x${"f".repeat(64)}, 0x0`,
      })
    ).toEqual([FORWARDER]);

    const paddedVault = "0x00004f1000000000000000000000000000000000000000000000000000000001";
    const unpaddedVault = "0x4f1000000000000000000000000000000000000000000000000000000001";
    const calls = buildContributeMulticall({
      tokenAddress: TOKEN,
      vaultAddress: unpaddedVault,
      round: 1,
      contributionBaseUnits: BigInt(10_000_000),
    });
    expect(() => assertExactApproveCall(calls, paddedVault, BigInt(10_000_000))).not.toThrow();
  });
});

// ------------------------------------------------------------------ F-03

describe("F-03: rejected / removed member re-application & CAS claims isolation", () => {
  it("allows a rejected member with a valid signature to re-apply via requestJoin while still blocking unverifiable/replayed writes", async () => {
    const chain = new FakeChain();
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    installVault(chain, { organizer: ORG, roster: [ORG] });
    const pending = new Set<string>();
    chain.setView(VAULT, "is_pending", (cd) =>
      pending.has(normalizeFelt(cd[0])) ? ["0x1"] : ["0x0"]
    );
    const clock = { now: NOW };
    const store = new MemoryMetadataStore();
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store, now: () => clock.now };

    const fields = {
      name: "Our susu",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizerName: "Ada",
    };
    const regTd = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "register",
      vault: normalizeFelt(VAULT),
      fields,
      issuedAt: clock.now,
    });
    expect(
      (
        await handleRegister(
          { vault: VAULT, ...fields, address: ORG, issuedAt: clock.now, signature: signTyped(regTd, ORG, ORG_KEY) },
          deps
        )
      ).status
    ).toBe(200);

    const signer = new FakeSigner(BOB, chain, BOB_KEY, (calls) => {
      if (calls.some((c) => c.entrypoint === "request_join")) pending.add(normalizeFelt(BOB));
    });
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, CODE);
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: new InProcessMetadataClient(deps),
      keyring,
      now: () => clock.now,
      sleep: async () => {
        clock.now += 1;
      },
      warn: () => undefined,
    });

    // First join -> verified claim stored.
    await service.requestJoin(VAULT, { address: BOB, displayName: "Bob" });
    await service.pendingNameReclaimForTests();
    expect((await store.get(VAULT))!.claims[normalizeFelt(BOB)]).toMatchObject({
      displayName: "Bob",
      verified: true,
    });

    // Organizer rejects Bob's join request on-chain.
    pending.delete(normalizeFelt(BOB));
    clock.now += 10;

    // Undeployed / unverifiable impostor still CANNOT overwrite Bob's verified claim.
    chain.classHashes.delete(normalizeFelt(BOB));
    const impostorTd = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "claim",
      vault: normalizeFelt(VAULT),
      fields: { displayName: "Mallory", inviteCodeHash: await sha256Hex(CODE) },
      issuedAt: clock.now,
    });
    expect(
      (
        await handleClaim(
          VAULT,
          { inviteCode: CODE, address: BOB, displayName: "Mallory", issuedAt: clock.now, signature: signTyped(impostorTd, BOB, "0x999") },
          deps
        )
      ).status
    ).toBe(409);

    // Restore Bob's deployed account: Bob re-applies cleanly and upgrades back to verified!
    chain.addAccount(BOB, BOB_KEY);
    clock.now += 5;
    await service.requestJoin(VAULT, { address: BOB, displayName: "Bobbie" });
    await service.pendingNameReclaimForTests();
    expect((await store.get(VAULT))!.claims[normalizeFelt(BOB)]).toMatchObject({
      displayName: "Bobbie",
      verified: true,
    });
  });

  it("does not mutate existing.claims in place when handleRegister aborts on NAME_TAKEN", async () => {
    const chain = new FakeChain();
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    installVault(chain, { organizer: ORG, roster: [ORG, BOB] });
    const store = new MemoryMetadataStore();
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store, now: () => NOW };

    const baseRecord: CircleMetadataRecord = {
      vault: normalizeFelt(VAULT),
      name: "Circle",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizer: normalizeFelt(ORG),
      createdAt: NOW,
      claims: {
        [normalizeFelt(BOB)]: {
          address: normalizeFelt(BOB),
          displayName: "Bob",
          verified: true,
          source: "signature",
          claimedAt: NOW,
        },
        "0xdead": {
          address: "0xdead",
          displayName: "Expired",
          verified: false,
          source: "unverifiable",
          claimedAt: NOW - 10_000,
        },
      },
    };
    await store.put(baseRecord);

    const fields = {
      name: "Circle",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizerName: "Bob", // collides with BOB's verified name
    };
    const td = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "register",
      vault: normalizeFelt(VAULT),
      fields,
      issuedAt: NOW + 1,
    });
    const res = await handleRegister(
      { vault: VAULT, ...fields, address: ORG, issuedAt: NOW + 1, signature: signTyped(td, ORG, ORG_KEY) },
      deps
    );
    expect(res.status).toBe(409);
    // Aborted update left the stored claims untouched (no in-place mutation).
    expect((await store.get(VAULT))!.claims["0xdead"]).toBeDefined();
  });
});

// ------------------------------------------------------------------ F-04

describe("F-04: zero-RPC passive paymaster gate, sync pre-checks, & MAX_DEADLINE", () => {
  it("makes zero on-chain RPC calls when sponsorship is disabled (503) or unconfigured (501)", async () => {
    resetPaymasterRateLimiter();
    const isCircle = vi.fn(async () => true);
    const getVaultContribution = vi.fn(async () => BigInt(CONTRIBUTION));
    const deps: PaymasterPolicyDeps = {
      factoryAddress: FACTORY,
      usdcTokenAddress: TOKEN,
      chainId: SN_SEPOLIA_CHAIN_ID,
      outsideExecutionCallers: [FORWARDER],
      isCircle,
      getVaultContribution,
    };

    const makeReq = () =>
      new Request("http://localhost:3000/api/paymaster", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(executeBody(CONTRIBUTE_BUNDLE())),
      });

    // Self-hosted without opt-in -> 503, zero RPC calls.
    const r503 = await handlePaymasterPost(
      makeReq(),
      deps,
      new InMemoryRateLimiter(100, 60_000),
      { NODE_ENV: "production" }
    );
    expect(r503.status).toBe(503);
    expect(isCircle).not.toHaveBeenCalled();
    expect(getVaultContribution).not.toHaveBeenCalled();

    // Netlify / Vercel without PAYMASTER_API_KEY -> 501, zero RPC calls.
    const r501 = await handlePaymasterPost(
      makeReq(),
      deps,
      new InMemoryRateLimiter(100, 60_000),
      { VERCEL: "1" }
    );
    expect(r501.status).toBe(501);
    expect(isCircle).not.toHaveBeenCalled();
    expect(getVaultContribution).not.toHaveBeenCalled();
  });

  it("rejects bad approve spender or out-of-range round before calling isCircle", async () => {
    resetPaymasterRateLimiter();
    const isCircle = vi.fn(async () => true);
    const deps: PaymasterPolicyDeps = {
      factoryAddress: FACTORY,
      usdcTokenAddress: TOKEN,
      chainId: SN_SEPOLIA_CHAIN_ID,
      outsideExecutionCallers: [FORWARDER],
      isCircle,
      getVaultContribution: async () => BigInt(CONTRIBUTION),
    };
    const env = {
      PAYMASTER_ALLOW_SELF_HOSTED: "1",
      PAYMASTER_API_KEY: "test-key",
      PAYMASTER_URL: "https://paymaster.example.invalid/rpc",
    };

    for (const badCalls of [
      [approveCall(USER), contributeCall("1")],
      [approveCall(), contributeCall("0")],
      [approveCall(), contributeCall("31")],
    ]) {
      const res = await handlePaymasterPost(
        new Request("http://localhost:3000/api/paymaster", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(buildBody(badCalls)),
        }),
        deps,
        new InMemoryRateLimiter(100, 60_000),
        env
      );
      expect(res.status).toBe(403);
    }
    expect(isCircle).not.toHaveBeenCalled();
  });

  it("enforces CircleVault MAX_DEADLINE (2^64 - 1 - GRACE_SECONDS) on set_payout_order", () => {
    const maxU64 = (BigInt(1) << BigInt(64)) - BigInt(1);
    const maxAllowed = maxU64 - BigInt(CONTRACT_CONSTANTS.GRACE_SECONDS);
    expect(
      checkCallArguments({
        contractAddress: VAULT,
        entrypoint: "set_payout_order",
        calldata: ["1", USER, "1", maxAllowed.toString()],
      })
    ).toBeNull();
    expect(
      checkCallArguments({
        contractAddress: VAULT,
        entrypoint: "set_payout_order",
        calldata: ["1", USER, "1", (maxAllowed + BigInt(1)).toString()],
      })
    ).not.toBeNull();
  });
});

// ------------------------------------------------------------------ F-05

describe("F-05: account-switch / sign-out guards & idempotent completeOrganizerEnrollment", () => {
  it("aborts organizerAction with WRONG_ACCOUNT when the active signer switches during ensureSessionCovers", async () => {
    const chain = new FakeChain();
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    installVault(chain, { organizer: ORG });
    const orgSigner = new FakeSigner(ORG, chain, ORG_KEY);
    const bobSigner = new FakeSigner(BOB, chain, BOB_KEY);
    let active: FakeSigner | null = orgSigner;

    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => active,
      metadata: new InProcessMetadataClient({
        config: TEST_CONFIG,
        rpc: chain,
        store: new MemoryMetadataStore(),
      }),
      keyring: new MemoryInviteKeyring(),
      ensureSessionCovers: async () => {
        active = bobSigner;
      },
    });

    await expect(service.approveMember(VAULT, CAROL)).rejects.toMatchObject({
      key: "WRONG_ACCOUNT",
    });
    expect(orgSigner.executed).toHaveLength(0);
    expect(bobSigner.executed).toHaveLength(0);
  });

  it("aborts signedWrite with WRONG_ACCOUNT if the user signs out while signTypedData is awaiting approval", async () => {
    const chain = new FakeChain();
    chain.addAccount(ORG, ORG_KEY);
    installVault(chain, { organizer: ORG });
    const store = new MemoryMetadataStore();
    const metadata = new InProcessMetadataClient({
      config: TEST_CONFIG,
      rpc: chain,
      store,
      now: () => NOW,
    });
    const claimSpy = vi.spyOn(metadata, "claim");

    let active: FakeSigner | null = new FakeSigner(ORG, chain, ORG_KEY);
    vi.spyOn(active, "signTypedData").mockImplementation(async () => {
      active = null; // User clicked Sign out while wallet prompt was open
      return ["0x1", "0x2"];
    });
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, CODE);
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => active,
      metadata,
      keyring,
      now: () => NOW,
    });

    await expect(service.claimName(VAULT, "Ada", ORG)).rejects.toMatchObject({
      key: "WRONG_ACCOUNT",
    });
    expect(claimSpy).not.toHaveBeenCalled();
  });

  it("completeOrganizerEnrollment handles fresh, half-enrolled (is_pending), already-member, and wrong-account cases", async () => {
    const chain = new FakeChain();
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    installVault(chain, { organizer: ORG, roster: [] });
    let isPending = false;
    let isMember = false;
    chain.setView(VAULT, "is_pending", () => (isPending ? ["0x1"] : ["0x0"]));
    chain.setView(VAULT, "is_member", () => (isMember ? ["0x1"] : ["0x0"]));

    const orgSigner = new FakeSigner(ORG, chain, ORG_KEY, (calls) => {
      for (const c of calls) {
        if (c.entrypoint === "request_join") isPending = true;
        if (c.entrypoint === "approve_member") {
          isPending = false;
          isMember = true;
        }
      }
    });
    const bobSigner = new FakeSigner(BOB, chain, BOB_KEY);
    let active: FakeSigner = orgSigner;

    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => active,
      metadata: new InProcessMetadataClient({
        config: TEST_CONFIG,
        rpc: chain,
        store: new MemoryMetadataStore(),
        now: () => NOW,
      }),
      keyring: new MemoryInviteKeyring(),
      now: () => NOW,
    });

    // Case A: request_join already succeeded earlier (is_pending = true) -> sends ONLY approve_member!
    isPending = true;
    isMember = false;
    await service.completeOrganizerEnrollment(VAULT, ORG);
    expect(orgSigner.executed.flat().map((c) => c.entrypoint)).toEqual(["approve_member"]);

    // Case B: already a member -> sends zero transactions!
    orgSigner.executed.length = 0;
    await service.completeOrganizerEnrollment(VAULT, ORG);
    expect(orgSigner.executed).toHaveLength(0);

    // Case C: neither pending nor member -> sends request_join then approve_member!
    isPending = false;
    isMember = false;
    await service.completeOrganizerEnrollment(VAULT, ORG);
    expect(orgSigner.executed.flat().map((c) => c.entrypoint)).toEqual([
      "request_join",
      "approve_member",
    ]);

    // Case D: non-organizer account -> WRONG_ACCOUNT, zero transactions!
    active = bobSigner;
    await expect(service.completeOrganizerEnrollment(VAULT, BOB)).rejects.toBeInstanceOf(
      CircleTxError
    );
    expect(bobSigner.executed).toHaveLength(0);
  });
});

// ------------------------------------------------------------------ F-06

describe("F-06: STRK20 wallet spoofing defenses, bounds, teardown & stale blocker re-check", () => {
  function fakeWallet(name: string, id = "ext"): StarknetStandardWallet {
    return {
      version: "1.0.0",
      name,
      icon: "data:image/png;base64,AA",
      chains: ["starknet:SN_SEPOLIA"],
      accounts: [],
      features: Object.fromEntries(
        REQUIRED_STARKNET_FEATURES.map((f) => [
          f,
          f === "starknet:walletApi" ? { version: "1.0.0", id, walletVersion: "1.0" } : { version: "1.0.0" },
        ])
      ),
    } as unknown as StarknetStandardWallet;
  }

  it("flags homoglyph, zero-width, and Bidi-override duplicate wallet names and strips Bidi controls", () => {
    const real = fakeWallet("Ready", "ready");
    const zwsp = fakeWallet("Ready\u200b", "evil-zwsp");
    const fullwidth = fakeWallet("Ｒｅａｄｙ", "evil-fw");
    const bidi = fakeWallet("\u202eReady\u202c", "evil-bidi");

    const opts = walletOptions([real, zwsp, fullwidth, bidi]);
    expect(opts.every((o) => o.duplicateName)).toBe(true);
    expect(opts[3].name).toBe("Ready");
  });

  it("caps safeWalletIcon size at 64 KB and discovered wallets at MAX_DISCOVERED_WALLETS", () => {
    const hugeIcon = `data:image/png;base64,${"A".repeat(MAX_WALLET_ICON_CHARS)}`;
    expect(safeWalletIcon(hugeIcon)).toBeNull();

    const target = new EventTarget() as unknown as Window;
    const discovery = startWalletDiscovery(target);
    const many = Array.from({ length: MAX_DISCOVERED_WALLETS + 10 }, (_, i) =>
      fakeWallet(`W${i}`, `id-${i}`)
    );
    target.dispatchEvent(
      new CustomEvent("wallet-standard:register-wallet", {
        detail: (api: { register: (...w: unknown[]) => void }) => api.register(...many),
      })
    );
    expect(discovery.getWallets()).toHaveLength(MAX_DISCOVERED_WALLETS);
    discovery.stop();
  });

  it("disconnects a late privacy wallet connection if disconnected mid-flight, and clears old vault identity on bind failure", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_PRIVATE_MODE", "1");
    vi.stubEnv("NEXT_PUBLIC_WALLET_MODE", "starkzap");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_NETWORK", "sepolia");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_RPC_URL", "https://rpc.invalid/rpc/v0_10");
    vi.stubEnv("NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS", FACTORY);
    vi.stubEnv("NEXT_PUBLIC_USDC_TOKEN_ADDRESS", TOKEN);
    vi.stubEnv("NEXT_PUBLIC_VAULT_CLASS_HASH", VAULT_CLASS);

    const target = new EventTarget();
    const storage = new Map<string, string>();
    vi.stubGlobal("window", target);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    });

    const session = await import("../wallets/session");
    const priv = await import("../strk20/privateSession");

    const chain = new FakeChain();
    installAnonymizer(chain);
    const commitmentA = "0x4c0ffee";
    const commitmentB = "0x4bad00";
    const shadowA = shadowAddressFromCommitment(commitmentA, STRK20_SEPOLIA);
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", (cd) =>
      BigInt(cd[0]) === BigInt(commitmentB) ? ["0xdead"] : ["0x0"]
    );
    priv.setPrivateSessionRpcForTests(chain);
    priv.initPrivateSession();

    let unblockConnect!: () => void;
    let holdConnect = true;
    const disconnectSpy = vi.fn(async () => undefined);
    let currentCommitment = commitmentA;

    const features: Record<string, unknown> = Object.fromEntries(
      REQUIRED_STARKNET_FEATURES.map((f) => [f, { version: "1.0.0" }])
    );
    features["standard:connect"] = {
      version: "1.0.0",
      connect: async () => {
        if (holdConnect) {
          await new Promise<void>((r) => {
            unblockConnect = r;
          });
        }
        return {
          accounts: [
            {
              address: "0x12345",
              publicKey: new Uint8Array(),
              chains: ["starknet:SN_SEPOLIA"],
              features: [],
            },
          ],
        };
      },
    };
    features["standard:disconnect"] = { version: "1.0.0", disconnect: disconnectSpy };
    features["standard:events"] = { version: "1.0.0", on: () => () => undefined };
    features["starknet:walletApi"] = {
      version: "1.0.0",
      id: "mock",
      walletVersion: "1.0.0",
      request: async (req: { type: string }) => {
        if (req.type === "wallet_supportedWalletApi") return ["0.10.4"];
        if (req.type === "wallet_requestChainId") return STRK20_SEPOLIA.chainId;
        if (req.type === "wallet_strk20ShadowAccountCommitment") return currentCommitment;
        throw new Error(`unexpected ${req.type}`);
      },
    };
    target.dispatchEvent(
      new CustomEvent("wallet-standard:register-wallet", {
        detail: (api: { register: (w: unknown) => void }) =>
          api.register({
            version: "1.0.0",
            name: "Mock Ready",
            icon: "data:image/png;base64,AA",
            chains: ["starknet:SN_SEPOLIA"],
            accounts: [],
            features,
          }),
      })
    );

    priv.acknowledgePrivateWarning();
    const id = priv.getPrivateSessionSnapshot().wallets[0].id;
    const pendingConnect = priv.connectPrivateWalletById(id);
    await vi.waitFor(() => expect(unblockConnect).toBeTypeOf("function"));
    await priv.disconnectPrivateWallet();
    unblockConnect();
    await pendingConnect;
    expect(disconnectSpy).toHaveBeenCalledOnce();
    expect(priv.getPrivateSessionSnapshot().connection).toBe("none");

    // Now connect cleanly, bind VAULT (succeeds), then bind VAULT_B (mismatched registry -> fails).
    holdConnect = false;
    await priv.connectPrivateWalletById(id);
    await priv.bindPrivateCircle(VAULT);
    expect(session.getActiveSigner()?.address).toBe(shadowA);

    currentCommitment = commitmentB;
    await priv.bindPrivateCircle("0x9999");
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({
      errorKey: "PRIVATE_IDENTITY_MISMATCH",
      boundVault: null,
      shadowAddress: null,
    });
    expect(session.getActiveSigner()).toBeNull();
  });

  it("lets a private join reuse a rejected applicant's stale name while keeping linked/organizer names blocked", async () => {
    const chain = new FakeChain();
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    installVault(chain, { organizer: ORG, roster: [ORG] });
    const pending = new Set<string>([normalizeFelt(BOB)]);
    chain.setView(VAULT, "is_pending", (cd) =>
      pending.has(normalizeFelt(cd[0])) ? ["0x1"] : ["0x0"]
    );
    const store = new MemoryMetadataStore();
    const deps: MetadataDeps = {
      config: TEST_CONFIG,
      rpc: chain,
      store,
      strk20: STRK20_SEPOLIA,
      now: () => NOW,
    };
    const fields = {
      name: "Private susu",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizerName: "Ada",
    };
    const regTd = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "register",
      vault: normalizeFelt(VAULT),
      fields,
      issuedAt: NOW,
    });
    await handleRegister(
      { vault: VAULT, ...fields, address: ORG, issuedAt: NOW, signature: signTyped(regTd, ORG, ORG_KEY) },
      deps
    );
    const claimTd = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "claim",
      vault: normalizeFelt(VAULT),
      fields: { displayName: "Otter", inviteCodeHash: await sha256Hex(CODE) },
      issuedAt: NOW + 1,
    });
    await handleClaim(
      VAULT,
      { inviteCode: CODE, address: BOB, displayName: "Otter", issuedAt: NOW + 1, signature: signTyped(claimTd, BOB, BOB_KEY) },
      deps
    );

    const shadowAddr = "0x5ad001";
    const executed: unknown[] = [];
    const shadowSigner = {
      address: shadowAddr,
      privateShadow: {
        vault: normalizeFelt(VAULT),
        commitment: "0xc0ffee",
        collectToPrivate: async () => ({ transactionHash: "0x0" }),
      },
      execute: async (calls: unknown[]) => {
        executed.push(calls);
        const hash = "0x777";
        chain.receipts.set(hash, {
          transactionHash: hash,
          executionStatus: "SUCCEEDED",
          events: [{ fromAddress: VAULT, keys: [selector("JoinRequested"), shadowAddr], data: [] }],
        });
        return { transactionHash: hash };
      },
      signTypedData: async () => {
        throw new Error("shadow cannot sign");
      },
    };
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, CODE);
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => shadowSigner,
      metadata: new InProcessMetadataClient(deps),
      keyring,
      now: () => NOW + 2,
    });

    // While BOB is still pending on-chain -> NAME_TAKEN before executing join!
    await expect(
      service.requestJoin(VAULT, { address: shadowAddr, displayName: "Otter" })
    ).rejects.toMatchObject({ code: "NAME_TAKEN" });
    expect(executed).toHaveLength(0);

    // Organizer's own name ("Ada") is always blocked even if organizer isn't in roster.
    await expect(
      service.requestJoin(VAULT, { address: shadowAddr, displayName: "Ada" })
    ).rejects.toMatchObject({ code: "NAME_TAKEN" });
    expect(executed).toHaveLength(0);

    // Organizer rejects BOB on-chain -> BOB is unlinked -> private join with "Otter" proceeds!
    pending.delete(normalizeFelt(BOB));
    await service.requestJoin(VAULT, { address: shadowAddr, displayName: "Otter" });
    expect(executed).toHaveLength(1);
  });
});

// ------------------------------------------------------------------ F-07

describe("F-07: FeltReader bounds, canonical IPv6 /64 bucketing, stats cache, & Retry-After", () => {
  it("rejects negative felts, >= FIELD_PRIME, >= 2^251 addresses, and >= 2^128 u128/u256 limbs", () => {
    expect(() => new FeltReader(["-1"]).felt()).toThrow(/out of field range/);
    expect(() => new FeltReader([`0x${FIELD_PRIME.toString(16)}`]).felt()).toThrow(
      /out of field range/
    );
    expect(() => new FeltReader(["not-a-felt"]).felt()).toThrow(/not a felt/);
    expect(() =>
      new FeltReader([`0x${STARKNET_CONTRACT_ADDRESS_BOUND.toString(16)}`]).address()
    ).toThrow(/ContractAddress/);
    expect(() => new FeltReader([`0x${(BigInt(1) << BigInt(128)).toString(16)}`]).u128()).toThrow(
      /exceeds u128/
    );
    expect(() =>
      new FeltReader(["0x1", `0x${(BigInt(1) << BigInt(128)).toString(16)}`]).u256()
    ).toThrow(/exceeds u128/);
  });

  it("canonicalizes expanded IPv4-mapped IPv6 and embedded-IPv4 IPv6 in clientBucketId", () => {
    expect(clientBucketId("0:0:0:0:0:ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(clientBucketId("::ffff:c633:6407")).toBe("198.51.100.7");
    expect(clientBucketId("0000:0000:0000:0000:0000:ffff:c633:6407")).toBe("198.51.100.7");
    expect(clientBucketId("2001:db8:1:2::198.51.100.7")).toBe("2001:db8:1:2::/64");
    expect(clientBucketId("fe80::1%eth0")).toBe("fe80::1%eth0");
  });

  it("tolerates cross-instance Redis clock skew in stats cache while rejecting decimal base units or impossible counts", async () => {
    resetStatsCacheForTests();
    const chain = new FakeChain();
    const env = {
      NODE_ENV: "test",
      VERCEL: "1",
      NEXT_PUBLIC_WALLET_MODE: "starkzap",
      NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
      NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.example.invalid",
      NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: FACTORY,
      NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: "1",
      NEXT_PUBLIC_USDC_TOKEN_ADDRESS: TOKEN,
      NEXT_PUBLIC_VAULT_CLASS_HASH: VAULT_CLASS,
      UPSTASH_REDIS_REST_URL: "https://cache.example.invalid",
      UPSTASH_REDIS_REST_TOKEN: "test-token",
    };

    const validCached = {
      value: {
        status: "ok",
        network: "sepolia",
        circlesCreated: 3,
        circlesStarted: 2,
        circlesCompleted: 1,
        paymentsMade: 5,
        contributionsCount: 4,
        arrearsPaymentsCount: 1,
        potsPaidOut: 2,
        totalPaidOutBaseUnits: "200000000",
        totalPaidOutUsdc: "200",
        asOfBlock: 100,
        asOfTimestamp: NOW,
        partial: false,
      },
      // Writer's clock was 5s ahead of this instance's clock (within STATS_CACHE_CLOCK_SKEW_MS).
      expiresAt: 10_000 + 300_000 + 5_000,
    };
    expect(5_000).toBeLessThan(STATS_CACHE_CLOCK_SKEW_MS);

    let stored = JSON.stringify(validCached);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, req) => {
      const [cmd, , val] = JSON.parse(String(req?.body)) as string[];
      if (cmd === "SET") stored = val;
      return new Response(JSON.stringify({ result: cmd === "GET" ? stored : "OK" }));
    });
    const getEventsSpy = vi.spyOn(chain, "getEvents");

    const hit = await handleStatsGet(new Request("https://app.example/api/stats"), {
      env,
      limiter: new MemoryRateLimiter(),
      rpc: chain,
      nowMs: 10_000,
    });
    expect(hit.status).toBe(200);
    expect(await hit.json()).toMatchObject({ circlesCreated: 3 });
    expect(getEventsSpy).not.toHaveBeenCalled();

    // Decimal base units ("200.5") in Redis cache must be rejected and recomputed from chain!
    resetStatsCacheForTests();
    stored = JSON.stringify({
      ...validCached,
      value: { ...validCached.value, totalPaidOutBaseUnits: "200.5" },
    });
    const recomputed = await handleStatsGet(new Request("https://app.example/api/stats"), {
      env,
      limiter: new MemoryRateLimiter(),
      rpc: chain,
      nowMs: 10_000,
      getLatestBlock: async () => ({ blockNumber: 105, timestamp: NOW }),
    });
    expect(recomputed.status).toBe(200);
    expect(getEventsSpy).toHaveBeenCalled();
  });

  it("preserves Retry-After on MetadataError across register, view, claim, and addInviteCode", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "Rate limited" }), {
            status: 429,
            headers: { "content-type": "application/json", "retry-after": "17" },
          })
      )
    );
    const client = new HttpMetadataClient("https://example.test");
    for (const call of [
      () => client.register({} as never),
      () => client.view(VAULT, CODE),
      () => client.claim(VAULT, {} as never),
      () => client.addInviteCode(VAULT, {} as never),
    ]) {
      const err = await call().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(MetadataError);
      expect(err).toMatchObject({ status: 429, retryAfterSeconds: 17 });
    }
  });
});

// ------------------------------------------------------------------ F-08

describe("F-08: Unicode Bidi override stripping, geo-block cache-control, & intlLocale", () => {
  it("strips Bidi directional overrides and C1 controls in validateDisplayName and validateCircleName", () => {
    expect(validateDisplayName("Amina\u202e")).toBe("Amina");
    expect(validateCircleName("\u2066Family Circle\u2069")).toBe("Family Circle");
    expect(validateDisplayName("Ada\x85Lovelace")).toBe("Ada Lovelace");
    expect(() => validateDisplayName("\u202e\u202c")).toThrow();
    expect(() => validateCircleName("\u2066\u2069")).toThrow();
  });

  it("sets cache-control: no-store on geo-blocked 451 API and 307 page responses", () => {
    const env = { NODE_ENV: "production", VERCEL: "1" };
    const api = handleCountryGate(
      new NextRequest("https://circle.example.com/api/circles", {
        headers: { "x-vercel-ip-country": "IN" },
      }),
      env
    );
    expect(api.status).toBe(451);
    expect(api.headers.get("cache-control")).toBe("no-store");

    const page = handleCountryGate(
      new NextRequest("https://circle.example.com/join/0x1", {
        headers: { "x-vercel-ip-country": "GH" },
      }),
      env
    );
    expect(page.status).toBe(307);
    expect(page.headers.get("cache-control")).toBe("no-store");
  });

  it("maps app locales to Intl tags while keeping English identical to en-US", () => {
    expect(intlLocale("en")).toBe("en-US");
    expect(intlLocale(undefined)).toBe("en-US");
    expect(intlLocale("tl")).toBe("fil-PH");
    expect(intlLocale("ur")).toBe("ur-PK");
    expect(intlLocale("en-GB")).toBe("en-GB");

    const marchUtc = Date.UTC(2027, 2, 15, 12, 0, 0) / 1000;
    expect(formatLocalMonth(marchUtc, "en", "UTC")).toBe("March");
    expect(formatLocalMonth(marchUtc, "tl", "UTC").length).toBeGreaterThan(0);
    expect(formatLocalMonth(marchUtc, "ur", "UTC").length).toBeGreaterThan(0);
  });
});
