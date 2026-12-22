/**
 * Red Team security hardening & optimization regression tests.
 * Covers rate-limit IPv6/LRU fixes, paymaster policy/handler hardening, metadata TOCTOU/queue
 * isolation/felt bounds, phase-scoped event scans & account-binding races, STRK20 u256/spoofing
 * defenses, codec/callBuilder/RPC cycle bounds, stats deduplication, and ICS control stripping.
 */
import { NextRequest } from "next/server";
import type { RpcProvider } from "starknet";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FeltReader } from "../chain/codec";
import { normalizeFelt } from "../chain/config";
import { CircleTxError, mapTxError } from "../chain/errors";
import { MemoryInviteKeyring } from "../chain/keyring";
import { createChainRpc, type EventScan } from "../chain/rpc";
import { StarknetCircleService } from "../chain/starknetCircleService";
import {
  assertExactApproveCall,
  buildApproveCall,
  buildContributeMulticall,
  combineU256,
} from "../contract/callBuilder";
import { SN_SEPOLIA_CHAIN_ID } from "../contract/network";
import { blockedWebResponse } from "../countryBlock";
import { handleCountryGate } from "../countryGate";
import {
  handleClaim,
  handleRegister,
  handleReleaseClaim,
  type MetadataDeps,
} from "../metadata/handlers";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import {
  cachedShadowAccount,
  ensureServerInfra,
  FELT_PRIME,
} from "../metadata/privateClaimChecks";
import { RedisRestMetadataStore } from "../metadata/redisStore";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { verifyAccountSignature } from "../metadata/verify";
import {
  DAILY_BUDGET_REACHED,
  handlePaymasterPost,
  resetPaymasterRateLimiter,
} from "../paymasterHandler";
import {
  checkCallArguments,
  InMemoryRateLimiter,
  PAYMASTER_MAX_BODY_BYTES,
  redactSecrets,
  validateSponsoredCalls,
  type PaymasterPolicyDeps,
} from "../paymasterPolicy";
import {
  clientBucketId,
  MemoryRateLimiter,
  OVERALL_ID,
  type RateLimitRule,
} from "../rateLimit";
import { escapeIcsText } from "../reminders";
import { computeOnChainStats, getCachedOnChainStats, resetStatsCacheForTests } from "../stats";
import { assertShadowCallsAllowed, ShadowCallRejectedError } from "../strk20/actions";
import { STRK20_SEPOLIA } from "../strk20/config";
import { REQUIRED_STARKNET_FEATURES, type StarknetStandardWallet } from "../strk20/discovery";
import {
  connectPrivateWallet,
  PrivateWalletError,
  safeWalletIcon,
  type PrivateWalletAccount,
  type WalletApiPort,
} from "../strk20/privateWallet";
import { walletOptions } from "../strk20/walletOptions";
import {
  CHAIN_ID,
  FakeChain,
  FakeSigner,
  installVault,
  roundInfoFelts,
  selector,
  signTyped,
  TEST_CONFIG,
  VAULT,
} from "./fakeChain";
import {
  CONTRIBUTE_BUNDLE,
  CONTRIBUTION,
  executeBody,
  FACTORY,
  FORWARDER,
  TOKEN,
  VAULT as SNIP_VAULT,
} from "./fixtures/snip29";
import { installAnonymizer, starknetWalletFeatures } from "./strk20Fixtures";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const CAROL = "0xca201";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;
const C = BigInt(1_000_000);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetPaymasterRateLimiter();
  resetStatsCacheForTests();
});

// ---------------------------------------------------------------------------
// 1. Rate Limiter (IPv6 canonicalization + LRU & OVERALL_ID protection)
// ---------------------------------------------------------------------------

describe("Red Team: rateLimit IPv6 canonicalization and eviction protection", () => {
  it("normalizes hex IPv4-mapped and embedded-IPv4 IPv6 addresses to exact buckets", () => {
    expect(clientBucketId("::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(clientBucketId("::ffff:c000:0201")).toBe("192.0.2.1");
    expect(clientBucketId("::ffff:0a00:0001")).toBe("10.0.0.1");
    // Embedded dotted IPv4 takes 2 hextets, so ::1:2:3:4:192.0.2.1 expands to 0:0:1:2:3:4:c000:201.
    expect(clientBucketId("::1:2:3:4:192.0.2.1")).toBe("0:0:1:2::/64");
    expect(clientBucketId("2001:0db8:0000:0000:abcd::1")).toBe("2001:db8:0:0::/64");
  });

  it("protects OVERALL_ID and actively-hit buckets from eviction during a key flood", async () => {
    const limiter = new MemoryRateLimiter(20);
    const overall: RateLimitRule = { scope: "paymaster:overall", limit: 2, windowSeconds: 60 };
    const perIp: RateLimitRule = { scope: "paymaster:ip", limit: 1, windowSeconds: 60 };
    const t0 = 60_000 * 31_666_667;

    // Exhaust OVERALL_ID limit (2 hits) and attacker's own IP limit (1 hit).
    expect((await limiter.consume([{ rule: overall, id: OVERALL_ID }], t0)).allowed).toBe(true);
    expect((await limiter.consume([{ rule: overall, id: OVERALL_ID }], t0)).allowed).toBe(true);
    expect((await limiter.consume([{ rule: overall, id: OVERALL_ID }], t0)).allowed).toBe(false);
    expect((await limiter.consume([{ rule: perIp, id: "attacker" }], t0)).allowed).toBe(true);

    // Flood 40 unique IPs while periodically hitting "attacker" to keep it warm (LRU).
    for (let i = 0; i < 40; i += 1) {
      await limiter.consume([{ rule: perIp, id: `flood-${i}` }], t0);
      if (i % 5 === 0) {
        expect((await limiter.consume([{ rule: perIp, id: "attacker" }], t0)).allowed).toBe(false);
      }
    }

    // OVERALL_ID must NEVER have been evicted/reset by the IP flood.
    expect((await limiter.consume([{ rule: overall, id: OVERALL_ID }], t0)).allowed).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. Country Gate Cache-Control: no-store
// ---------------------------------------------------------------------------

describe("Red Team: country gate responses set Cache-Control: no-store", () => {
  it("sets no-store on both Next proxy and Netlify edge blocked 451/307 responses", () => {
    // Off Netlify in production the proxy has no trusted country and fails closed.
    const offPlatformProd = { NODE_ENV: "production" };
    const pageReq = new NextRequest("https://circle.example.com/");
    const apiReq = new NextRequest("https://circle.example.com/api/paymaster");

    const pageRes = handleCountryGate(pageReq, offPlatformProd);
    expect(pageRes.status).toBe(307);
    expect(pageRes.headers.get("cache-control")).toBe("no-store");

    const apiRes = handleCountryGate(apiReq, offPlatformProd);
    expect(apiRes.status).toBe(451);
    expect(apiRes.headers.get("cache-control")).toBe("no-store");

    const edgePage = blockedWebResponse("https://circle.example.com/join/0x1");
    expect(edgePage.status).toBe(307);
    expect(edgePage.headers.get("cache-control")).toBe("no-store");

    const edgeApi = blockedWebResponse("https://circle.example.com/api/stats");
    expect(edgeApi.status).toBe(451);
    expect(edgeApi.headers.get("cache-control")).toBe("no-store");
  });
});

// ---------------------------------------------------------------------------
// 3. Paymaster Policy & Handler Hardening
// ---------------------------------------------------------------------------

describe("Red Team: paymaster policy and handler hardening", () => {
  function policyDeps(): PaymasterPolicyDeps & { reads: string[] } {
    const reads: string[] = [];
    return {
      reads,
      factoryAddress: FACTORY,
      usdcTokenAddress: TOKEN,
      chainId: SN_SEPOLIA_CHAIN_ID,
      outsideExecutionCallers: [FORWARDER],
      isCircle: async (addr) => {
        reads.push(`isCircle:${addr}`);
        return BigInt(addr) === BigInt(SNIP_VAULT);
      },
      getVaultContribution: async (addr) => {
        reads.push(`contribution:${addr}`);
        return BigInt(addr) === BigInt(SNIP_VAULT) ? BigInt(CONTRIBUTION) : null;
      },
    };
  }

  it("fits a maximal 128-felt WebAuthn signature inside PAYMASTER_MAX_BODY_BYTES", async () => {
    vi.stubEnv("PAYMASTER_ALLOW_SELF_HOSTED", "1");
    vi.stubEnv("PAYMASTER_API_KEY", "test-secret-key");
    vi.stubEnv("PAYMASTER_URL", "https://paymaster.example.invalid/rpc");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ jsonrpc: "2.0", id: 2, result: { transaction_hash: "0x1" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );
    const maxSig = Array.from({ length: 128 }, () => `0x07${"a".repeat(62)}`);
    const payload = executeBody(CONTRIBUTE_BUNDLE(), { signature: maxSig });
    const raw = JSON.stringify(payload);
    expect(Buffer.byteLength(raw, "utf8")).toBeLessThanOrEqual(PAYMASTER_MAX_BODY_BYTES);

    const res = await handlePaymasterPost(
      new Request("http://localhost:3000/api/paymaster", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: raw,
      }),
      policyDeps(),
      new InMemoryRateLimiter(100, 60_000),
      undefined,
      new InMemoryRateLimiter(100, 60_000),
      { accountLimiter: new MemoryRateLimiter(), verifySignature: async () => "valid" }
    );
    expect(res.status).toBe(200);
  });

  it("rejects set_payout_order with n < 2 or duplicate member addresses", () => {
    const now = String(Math.floor(Date.now() / 1000) + 86_400);
    expect(
      checkCallArguments({
        contractAddress: SNIP_VAULT,
        entrypoint: "set_payout_order",
        calldata: ["1", ORG, "1", now],
      })
    ).not.toBeNull();
    expect(
      checkCallArguments({
        contractAddress: SNIP_VAULT,
        entrypoint: "set_payout_order",
        calldata: ["2", ORG, "0x000a11ce", "2", now, now],
      })
    ).toMatch(/duplicate/i);
  });

  it("rejects malformed multicalls before calling isCircle or getVaultContribution (no RPC amplification)", async () => {
    const deps = policyDeps();
    const badBundles = [
      // Wrong approve calldata length
      [
        { contractAddress: TOKEN, entrypoint: "approve", calldata: [SNIP_VAULT, CONTRIBUTION] },
        { contractAddress: SNIP_VAULT, entrypoint: "contribute", calldata: ["1"] },
      ],
      // Wrong spender
      [
        { contractAddress: TOKEN, entrypoint: "approve", calldata: ["0xdead", CONTRIBUTION, "0"] },
        { contractAddress: SNIP_VAULT, entrypoint: "contribute", calldata: ["1"] },
      ],
      // Zero approve amount
      [
        { contractAddress: TOKEN, entrypoint: "approve", calldata: [SNIP_VAULT, "0", "0"] },
        { contractAddress: SNIP_VAULT, entrypoint: "contribute", calldata: ["1"] },
      ],
      // Out-of-bounds round 0
      [
        { contractAddress: TOKEN, entrypoint: "approve", calldata: [SNIP_VAULT, CONTRIBUTION, "0"] },
        { contractAddress: SNIP_VAULT, entrypoint: "contribute", calldata: ["0"] },
      ],
    ];
    for (const bundle of badBundles) {
      const verdict = await validateSponsoredCalls(bundle, deps);
      expect(verdict.allowed).toBe(false);
    }
    expect(deps.reads).toEqual([]);
  });

  it("short-circuits PAYMASTER_DAILY_EXECUTION_BUDGET=0 before signature verification or account quota", async () => {
    vi.stubEnv("PAYMASTER_ALLOW_SELF_HOSTED", "1");
    vi.stubEnv("PAYMASTER_API_KEY", "test-secret-key");
    vi.stubEnv("PAYMASTER_URL", "https://paymaster.example.invalid/rpc");
    vi.stubEnv("PAYMASTER_DAILY_EXECUTION_BUDGET", "0");

    const verifySpy = vi.fn(async () => "valid" as const);
    const accountLimiter = new MemoryRateLimiter();
    const consumeSpy = vi.spyOn(accountLimiter, "consume");

    const res = await handlePaymasterPost(
      new Request("http://localhost:3000/api/paymaster", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(executeBody(CONTRIBUTE_BUNDLE())),
      }),
      policyDeps(),
      new InMemoryRateLimiter(100, 60_000),
      undefined,
      new InMemoryRateLimiter(100, 60_000),
      { accountLimiter, verifySignature: verifySpy }
    );
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: DAILY_BUDGET_REACHED });
    expect(verifySpy).not.toHaveBeenCalled();
    expect(consumeSpy).not.toHaveBeenCalled();
  });

  it("redacts secrets in HTTP 200 upstream JSON-RPC errors and rejects oversized/malformed upstream replies", async () => {
    vi.stubEnv("PAYMASTER_ALLOW_SELF_HOSTED", "1");
    const secretKey = "key/with+special=chars";
    const secretUrl = "https://paymaster.secret.invalid/v1/rpc";
    vi.stubEnv("PAYMASTER_API_KEY", secretKey);
    vi.stubEnv("PAYMASTER_URL", secretUrl);

    const quota = { accountLimiter: new MemoryRateLimiter(), verifySignature: async () => "valid" as const };
    const req = () =>
      new Request("http://localhost:3000/api/paymaster", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(executeBody(CONTRIBUTE_BUNDLE())),
      });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          error: {
            code: -32000,
            message: `Denied at ${secretUrl}?k=${encodeURIComponent(secretKey)} raw=${secretKey}`,
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );
    const redacted = await handlePaymasterPost(
      req(),
      policyDeps(),
      new InMemoryRateLimiter(100, 60_000),
      undefined,
      new InMemoryRateLimiter(100, 60_000),
      quota
    );
    expect(redacted.status).toBe(200);
    const bodyText = await redacted.text();
    expect(bodyText).not.toContain(secretKey);
    expect(bodyText).not.toContain(encodeURIComponent(secretKey));
    expect(bodyText).not.toContain(secretUrl);
    expect(bodyText).toContain("[REDACTED]");

    // Oversized upstream HTTP 200 response -> 502.
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("x".repeat(70_000), { status: 200, headers: { "content-type": "application/json" } })
    );
    const huge = await handlePaymasterPost(
      req(),
      policyDeps(),
      new InMemoryRateLimiter(100, 60_000),
      undefined,
      new InMemoryRateLimiter(100, 60_000),
      quota
    );
    expect(huge.status).toBe(502);

    // redactSecrets handles raw, trimmed, and URL-encoded forms.
    expect(redactSecrets(`url=${encodeURIComponent("a+b/c")} raw=a+b/c`, ["  a+b/c  "])).toBe(
      "url=[REDACTED] raw=[REDACTED]"
    );
  });

  it("InMemoryRateLimiter refreshes LRU order on hit so key floods do not reset limited keys", () => {
    const limiter = new InMemoryRateLimiter(2, 60_000, 5);
    const t0 = 1_000_000;
    expect(limiter.check("victim", t0)).toBe(true);
    expect(limiter.check("victim", t0)).toBe(true);
    expect(limiter.check("victim", t0)).toBe(false);
    // Flood unique keys while periodically poking "victim" so it stays hot.
    for (let i = 0; i < 10; i += 1) {
      limiter.check(`flood-${i}`, t0);
      expect(limiter.check("victim", t0)).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Metadata Hardening (felt bounds, non-string names, TOCTOU, per-vault queues, clock guard)
// ---------------------------------------------------------------------------

describe("Red Team: metadata felt bounds, TOCTOU guard, per-vault queues and clock rewind", () => {
  it("rejects out-of-range (>= FELT_PRIME) signature felts with 400/invalid and zero RPC calls", async () => {
    const chain = new FakeChain();
    const calls: string[] = [];
    const origClass = chain.getClassHashAt.bind(chain);
    chain.getClassHashAt = async (a) => {
      calls.push(`class:${a}`);
      return origClass(a);
    };
    const overPrime = `0x${FELT_PRIME.toString(16)}`;
    const td = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "claim",
      vault: normalizeFelt(VAULT),
      fields: { displayName: "Ada", inviteCodeHash: await sha256Hex(CODE) },
      issuedAt: NOW,
    });
    expect(await verifyAccountSignature(chain, ORG, td, [overPrime])).toBe("invalid");
    expect(calls).toEqual([]);

    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => NOW };
    const regRes = await handleRegister(
      {
        vault: VAULT,
        address: ORG,
        name: "Circle",
        homeTimezone: "UTC",
        localTime: "12:00",
        inviteCodeHash: await sha256Hex(CODE),
        organizerName: "Ada",
        issuedAt: NOW,
        signature: [overPrime],
      },
      deps
    );
    expect(regRes.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("rejects non-string circle and display names with 400 instead of coercing them", async () => {
    const chain = new FakeChain();
    chain.addAccount(ORG, ORG_KEY);
    installVault(chain, { organizer: ORG, roster: [ORG] });
    const store = new MemoryMetadataStore();
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store, now: () => NOW };
    const codeHash = await sha256Hex(CODE);

    const badReg = await handleRegister(
      {
        vault: VAULT,
        address: ORG,
        name: 12345 as unknown as string,
        homeTimezone: "UTC",
        localTime: "12:00",
        inviteCodeHash: codeHash,
        organizerName: "Ada",
        issuedAt: NOW,
        signature: ["0x1", "0x2"],
      },
      deps
    );
    expect(badReg.status).toBe(400);

    // Seed valid circle then send non-string displayName to handleClaim.
    const fields = { name: "Our Circle", homeTimezone: "UTC", localTime: "12:00", inviteCodeHash: codeHash, organizerName: "Ada" };
    const td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields, issuedAt: NOW });
    expect((await handleRegister({ vault: VAULT, ...fields, address: ORG, issuedAt: NOW, signature: signTyped(td, ORG, ORG_KEY) }, deps)).status).toBe(200);

    const badClaim = await handleClaim(
      VAULT,
      {
        inviteCode: CODE,
        address: BOB,
        displayName: ["Bob"] as unknown as string,
        issuedAt: NOW,
        signature: ["0x1", "0x2"],
      },
      deps
    );
    expect(badClaim.status).toBe(400);
  });

  it("releaseUnlinked TOCTOU guard preserves a same-second re-claim whose issuedAt or verified changed", async () => {
    const chain = new FakeChain();
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    installVault(chain, { organizer: ORG, roster: [ORG] });
    let bobPending = true;
    let releaseGate!: () => void;
    let enteredLinkCheck!: () => void;
    const gate = new Promise<void>((r) => {
      releaseGate = r;
    });
    const entered = new Promise<void>((r) => {
      enteredLinkCheck = r;
    });
    chain.setView(VAULT, "is_member", (cd) => (normalizeFelt(cd[0]) === normalizeFelt(ORG) ? ["0x1"] : ["0x0"]));
    chain.setView(VAULT, "is_pending", (cd) =>
      normalizeFelt(cd[0]) === normalizeFelt(BOB) && bobPending ? ["0x1"] : ["0x0"]
    );
    // Wrap callContract so the release's is_pending check pauses while Bob re-claims in the same second.
    const origCall = chain.callContract.bind(chain);
    let waitInFlight = false;
    chain.callContract = async (call) => {
      if (waitInFlight && call.entrypoint === "is_pending") {
        waitInFlight = false;
        enteredLinkCheck();
        await gate;
      }
      return origCall(call);
    };

    const store = new MemoryMetadataStore();
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store, now: () => NOW };
    const codeHash = await sha256Hex(CODE);
    const regFields = { name: "Our Circle", homeTimezone: "UTC", localTime: "12:00", inviteCodeHash: codeHash, organizerName: "Ada" };
    const regTd = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields: regFields, issuedAt: NOW });
    expect((await handleRegister({ vault: VAULT, ...regFields, address: ORG, issuedAt: NOW, signature: signTyped(regTd, ORG, ORG_KEY) }, deps)).status).toBe(200);

    // Bob claims while pending (verified: true, claimedAt: NOW, issuedAt: NOW).
    const c1Td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "claim", vault: normalizeFelt(VAULT), fields: { displayName: "Bob", inviteCodeHash: codeHash }, issuedAt: NOW });
    expect(await handleClaim(VAULT, { inviteCode: CODE, address: BOB, displayName: "Bob", issuedAt: NOW, signature: signTyped(c1Td, BOB, BOB_KEY) }, deps)).toEqual({ status: 200, body: { verified: true } });

    // Bob is rejected, and a release starts and pauses inside its RPC check.
    bobPending = false;
    waitInFlight = true;
    const releasePromise = handleReleaseClaim(VAULT, { inviteCode: CODE, address: BOB }, deps);
    await entered;

    // Within the EXACT same Unix second (NOW), Bob re-applies and signs with issuedAt = NOW + 1
    // (same claimedAt=NOW, same displayName="Bob", but verified=false, source="unverifiable", issuedAt=NOW+1).
    const c2Td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "claim", vault: normalizeFelt(VAULT), fields: { displayName: "Bob", inviteCodeHash: codeHash }, issuedAt: NOW + 1 });
    expect(await handleClaim(VAULT, { inviteCode: CODE, address: BOB, displayName: "Bob", issuedAt: NOW + 1, signature: signTyped(c2Td, BOB, BOB_KEY) }, deps)).toEqual({ status: 200, body: { verified: false } });
    // Now Bob sends request_join again and upgrades back to verified=true, source="signature", SAME claimedAt=NOW, SAME displayName="Bob", DIFFERENT issuedAt=NOW+2!
    bobPending = true;
    const c3Td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "claim", vault: normalizeFelt(VAULT), fields: { displayName: "Bob", inviteCodeHash: codeHash }, issuedAt: NOW + 2 });
    expect(await handleClaim(VAULT, { inviteCode: CODE, address: BOB, displayName: "Bob", issuedAt: NOW + 2, signature: signTyped(c3Td, BOB, BOB_KEY) }, deps)).toEqual({ status: 200, body: { verified: true } });

    // Now the stale release unblocks (pretend it saw bobPending=false before re-join).
    // Because issuedAt changed (NOW -> NOW+2), releaseUnlinked MUST NOT delete Bob's fresh claim!
    bobPending = false;
    releaseGate();
    expect(await releasePromise).toEqual({ status: 200, body: { released: false } });
    const after = await store.get(VAULT);
    expect(after?.claims[normalizeFelt(BOB)]?.issuedAt).toBe(NOW + 2);
  });

  it("per-vault queues prevent a slow update on vault A from blocking vault B", async () => {
    const mem = new MemoryMetadataStore();
    let unblockA!: () => void;
    const blockedA = new Promise<void>((r) => {
      unblockA = r;
    });
    const updateA = mem.update("0x1", async () => {
      await blockedA;
      return { record: null, result: "A" };
    });
    const resultB = await mem.update("0x2", async () => ({ record: null, result: "B" }));
    expect(resultB).toBe("B");
    unblockA();
    expect(await updateA).toBe("A");

    // Same isolation for RedisRestMetadataStore.
    let unblockRedisA!: () => void;
    const redisBlockedA = new Promise<void>((r) => {
      unblockRedisA = r;
    });
    const redis = new RedisRestMetadataStore({
      url: "https://redis.example.invalid",
      token: "t",
      fetch: (async (_url: string, init: RequestInit) => {
        const args = JSON.parse(String(init.body)) as string[];
        if (args[1]?.endsWith(":0x1")) await redisBlockedA;
        return new Response(JSON.stringify({ result: ["0", null] }), { status: 200 });
      }) as typeof fetch,
    });
    const rA = redis.update("0x1", () => ({ record: null, result: "A" }));
    const rB = await redis.update("0x2", () => ({ record: null, result: "B" }));
    expect(rB).toBe("B");
    unblockRedisA();
    expect(await rA).toBe("A");
  });

  it("privateClaimChecks re-verifies on backward clock jump and isolates caches by infra addresses", async () => {
    const chain = new FakeChain();
    installAnonymizer(chain);
    let classReads = 0;
    const origClass = chain.getClassHashAt.bind(chain);
    chain.getClassHashAt = async (addr) => {
      classReads += 1;
      return origClass(addr);
    };
    await ensureServerInfra(chain, STRK20_SEPOLIA, 100_000);
    const readsAfterFirst = classReads;
    // Cached forward in time.
    await ensureServerInfra(chain, STRK20_SEPOLIA, 105_000);
    expect(classReads).toBe(readsAfterFirst);
    // Clock moves backwards -> must NOT trust stale future timestamp.
    await ensureServerInfra(chain, STRK20_SEPOLIA, 90_000);
    expect(classReads).toBeGreaterThan(readsAfterFirst);

    // Registry cache re-reads on backward clock jump too.
    let regCalls = 0;
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", () => {
      regCalls += 1;
      return ["0x5ad0"];
    });
    expect(await cachedShadowAccount(chain, STRK20_SEPOLIA, "0x123", 100_000)).toBe("0x5ad0");
    expect(regCalls).toBe(1);
    expect(await cachedShadowAccount(chain, STRK20_SEPOLIA, "0x123", 99_000)).toBe("0x5ad0");
    expect(regCalls).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// 5. Chain & Contract Hardening
// ---------------------------------------------------------------------------

describe("Red Team: phase-scoped event scan, account-binding races, network retry, codec & RPC cycle", () => {
  it("scopes event scan keys by phase and skips exit_round RPCs in Forming and Cancelled", async () => {
    const seenKeys: string[][][] = [];
    const seenViews: string[] = [];

    class SpyChain extends FakeChain {
      override async getEvents(filter?: { keys: string[][] }): Promise<EventScan> {
        seenKeys.push(filter?.keys ?? []);
        return { events: this.events, truncated: false };
      }
      override async callContract(call: { contractAddress: string; entrypoint: string; calldata: string[] }): Promise<string[]> {
        seenViews.push(call.entrypoint);
        return super.callContract(call);
      }
    }

    const mkSvc = (chain: SpyChain) =>
      new StarknetCircleService({
        config: TEST_CONFIG,
        rpc: chain,
        getSigner: () => null,
        metadata: new InProcessMetadataClient({ config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => NOW }),
        keyring: new MemoryInviteKeyring(),
        now: () => NOW,
      });

    // Forming: only JoinRequested, no exit_round calls.
    const forming = new SpyChain();
    installVault(forming, { organizer: ORG, phase: 0, roster: [ORG, BOB] });
    await mkSvc(forming).readDetails(VAULT, null);
    expect(seenKeys.at(-1)).toEqual([[selector("JoinRequested")]]);
    expect(seenViews).not.toContain("exit_round");

    // Active: only Contributed + ArrearsPaid + PayoutReleased (never JoinRequested), and reads exit_round.
    seenKeys.length = 0;
    seenViews.length = 0;
    const active = new SpyChain();
    installVault(active, { organizer: ORG, phase: 1, roster: [ORG, BOB], size: 2, currentRound: 1, order: [ORG, BOB] });
    active.setView(VAULT, "round_info", roundInfoFelts({ recipient: ORG, requiredPayers: 1, payers: 0, total: BigInt(0) }));
    active.setView(VAULT, "has_paid", ["0x0"]);
    await mkSvc(active).readDetails(VAULT, null);
    expect(seenKeys.at(-1)).toEqual([[selector("Contributed"), selector("ArrearsPaid"), selector("PayoutReleased")]]);
    expect(seenViews).toContain("exit_round");

    // Cancelled: skips both getEvents and exit_round.
    seenKeys.length = 0;
    seenViews.length = 0;
    const cancelled = new SpyChain();
    installVault(cancelled, { organizer: ORG, phase: 3, roster: [ORG, BOB] });
    await mkSvc(cancelled).readDetails(VAULT, null);
    expect(seenKeys).toEqual([]);
    expect(seenViews).not.toContain("exit_round");
  });

  it("aborts organizerAction if the wallet switches account during ensureSessionCovers", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG, phase: 0, roster: [ORG] });
    const orgSigner = new FakeSigner(ORG, chain, ORG_KEY);
    const bobSigner = new FakeSigner(BOB, chain, BOB_KEY);
    let currentSigner: FakeSigner = orgSigner;

    const svc = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => currentSigner,
      metadata: new InProcessMetadataClient({ config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => NOW }),
      keyring: new MemoryInviteKeyring(),
      now: () => NOW,
      ensureSessionCovers: async () => {
        currentSigner = bobSigner;
      },
    });

    await expect(svc.approveMember(VAULT, BOB)).rejects.toMatchObject({ key: "WRONG_ACCOUNT" });
    expect(orgSigner.executed).toHaveLength(0);
    expect(bobSigner.executed).toHaveLength(0);
  });

  it("aborts signedWrite before submitting if the wallet switches during signTypedData", async () => {
    const chain = new FakeChain();
    const bobSigner = new FakeSigner(BOB, chain, BOB_KEY);
    const carolSigner = new FakeSigner(CAROL, chain, "0xca2015eed");
    let currentSigner: FakeSigner | null = bobSigner;
    const submitted = vi.fn(async () => ({ verified: true }));
    const origSign = bobSigner.signTypedData.bind(bobSigner);
    bobSigner.signTypedData = async (td) => {
      const sig = await origSign(td);
      currentSigner = carolSigner; // Account switched while signing prompt was open.
      return sig;
    };

    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, CODE);
    const svc = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => currentSigner,
      metadata: {
        register: async () => undefined,
        view: async () => null,
        addInviteCode: async () => undefined,
        claim: submitted,
      },
      keyring,
      now: () => NOW,
    });

    await expect(svc.claimName(VAULT, "Bob", BOB)).rejects.toMatchObject({ key: "WRONG_ACCOUNT" });
    expect(submitted).not.toHaveBeenCalled();
  });

  it("does not submit a blind release-free retry when payContribution hits a NETWORK error", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG, phase: 1, contribution: C, currentRound: 1, size: 2 });
    chain.setView(VAULT, "round_info", roundInfoFelts({ recipient: CAROL, requiredPayers: 1, payers: 0, total: BigInt(0) }));
    chain.setView(VAULT, "has_paid", ["0x0"]);
    const signer = new FakeSigner(BOB, chain);
    chain.waitForTransaction = async () => {
      throw new Error("fetch failed");
    };
    const svc = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: new InProcessMetadataClient({ config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => NOW }),
      keyring: new MemoryInviteKeyring(),
      now: () => NOW,
    });

    await expect(svc.payContribution(VAULT, 1, BOB)).rejects.toMatchObject({ key: "NETWORK" });
    // Only the initial 3-call bundle ran; no blind second submission without release_payout.
    expect(signer.executed).toHaveLength(1);
    expect(signer.executed[0].map((c) => c.entrypoint)).toEqual(["approve", "contribute", "release_payout"]);
  });

  it("FeltReader rejects negative felts and >= 2^128 u128/u256 limbs", () => {
    expect(() => new FeltReader(["-1"]).felt()).toThrow(/negative/i);
    expect(() => new FeltReader([(BigInt(1) << BigInt(128)).toString()]).u128()).toThrow(/exceeds u128/i);
    expect(() => new FeltReader([(BigInt(1) << BigInt(128)).toString(), "0"]).u256()).toThrow(/exceeds u128/i);
  });

  it("ChainRpc.getEvents stops immediately on multi-page token cycles (A -> B -> A)", async () => {
    const tokens = ["A", "B", "A", "B"];
    let calls = 0;
    const provider = {
      async getEvents() {
        const token = tokens[calls] ?? "A";
        calls += 1;
        return {
          events: [{ from_address: VAULT, keys: [selector("Contributed"), "0x1", BOB], data: ["0x1", "0x0"] }],
          continuation_token: token,
        };
      },
    };
    const rpc = createChainRpc(provider as unknown as RpcProvider);
    const scan = await rpc.getEvents({ address: VAULT, keys: [] });
    expect(scan.truncated).toBe(true);
    // Stopped as soon as "A" repeated on call 3 instead of looping all 50 pages.
    expect(calls).toBe(3);
  });

  it("mapTxError recognizes 64-char zero-padded hex short-string error felts", () => {
    const padded = "0x00000000000000000000000000000000000000000057524f4e475f5048415345";
    expect(mapTxError(new Error(`Execution reverted: ${padded}`))).toBe("WRONG_PHASE");
    expect(mapTxError(new CircleTxError("ALREADY_PAID"))).toBe("ALREADY_PAID");
  });

  it("callBuilder rejects zero addresses and out-of-range u256 limbs, and matches spender by felt value", () => {
    expect(() => buildApproveCall(TOKEN, "0x0", C)).toThrow(/Invalid Starknet address/i);
    expect(() => buildApproveCall("0x0000", VAULT, C)).toThrow(/Invalid Starknet address/i);
    expect(() => combineU256("-1", "0")).toThrow(RangeError);
    expect(() => combineU256((BigInt(1) << BigInt(128)).toString(), "0")).toThrow(RangeError);

    const calls = buildContributeMulticall({
      tokenAddress: TOKEN,
      vaultAddress: "0x000000000000000000000000000000000000000000000000000000000007a017",
      round: 1,
      contributionBaseUnits: C,
    });
    expect(() => assertExactApproveCall(calls, "0x7a017", C)).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// 6. STRK20 Shadow Call Guard, Wallet Spoofing & Private Wallet Validation
// ---------------------------------------------------------------------------

describe("Red Team: STRK20 shadow guard, spoofing detection and private wallet hardening", () => {
  const binding = { vault: VAULT, token: TOKEN };

  it("rejects negative / overflowing u256 limbs that wrap to 0 in shadow marker transfers", () => {
    const overflow = (BigInt(1) << BigInt(128)).toString();
    // Previously (BigInt("-1") << 128n) + (1n << 128n) === 0n bypassed the zero-value check!
    expect(() =>
      assertShadowCallsAllowed(
        [{ contractAddress: TOKEN, entrypoint: "transfer", calldata: ["0x77", overflow, "-1"] }],
        binding
      )
    ).toThrow(ShadowCallRejectedError);

    expect(() =>
      assertShadowCallsAllowed(
        [{ contractAddress: TOKEN, entrypoint: "transfer", calldata: ["-0x1", "0", "0"] }],
        binding
      )
    ).toThrow(ShadowCallRejectedError);

    expect(() =>
      assertShadowCallsAllowed(
        [{ contractAddress: TOKEN, entrypoint: "transfer", calldata: [`0x${FELT_PRIME.toString(16)}`, "0", "0"] }],
        binding
      )
    ).toThrow(ShadowCallRejectedError);
  });

  it("flags invisible-char, bidi and fullwidth wallet name spoofing as duplicateName and strips bidi controls", () => {
    const mkWallet = (name: string, id: string) =>
      ({
        version: "1.0.0",
        name,
        icon: "data:image/svg+xml;base64,AA",
        chains: ["starknet:SN_SEPOLIA"],
        accounts: [],
        features: Object.fromEntries(
          REQUIRED_STARKNET_FEATURES.map((f) => [
            f,
            f === "starknet:walletApi" ? { version: "1.0.0", id, walletVersion: "1.0.0" } : { version: "1.0.0" },
          ])
        ),
      }) as unknown as StarknetStandardWallet;

    const options = walletOptions([
      mkWallet("Ready", "real"),
      mkWallet("Ready\u200b", "zwsp-fake"),
      mkWallet("Ｒｅａｄｙ", "fullwidth-fake"),
      mkWallet("Ready\u202e", "bidi-fake"),
    ]);
    expect(options.every((o) => o.duplicateName)).toBe(true);
    expect(options[1].name).toBe("Ready");
    expect(options[3].name).toBe("Ready");
  });

  it("rejects oversized wallet icons and maps malformed wallet addresses to PRIVATE_NO_ACCOUNT", async () => {
    expect(safeWalletIcon(`data:image/png;base64,${"A".repeat(70_000)}`)).toBeNull();
    const wallet = {
      version: "1.0.0",
      name: "BadWallet",
      icon: "data:image/png;base64,AA",
      chains: ["starknet:SN_SEPOLIA"],
      accounts: [],
      features: starknetWalletFeatures(),
    } as unknown as StarknetStandardWallet;
    const port: WalletApiPort = {
      supportedWalletApi: async () => ["0.10.4"],
      requestChainId: async () => STRK20_SEPOLIA.chainId,
      connect: async () => ({ address: "not-a-hex-address" }) as unknown as PrivateWalletAccount,
      subscribe: () => () => undefined,
    };
    await expect(
      connectPrivateWallet(wallet, { rpcUrl: "https://rpc.example", infra: STRK20_SEPOLIA, port })
    ).rejects.toSatisfy((err: unknown) => err instanceof PrivateWalletError && err.key === "PRIVATE_NO_ACCOUNT");
  });
});

// ---------------------------------------------------------------------------
// 7. Stats Deduplication & ICS Control Character Stripping
// ---------------------------------------------------------------------------

describe("Red Team: stats deduplication, cache validation and ICS control stripping", () => {
  it("counts Started and Completed at most once per vault even on duplicate RPC events", async () => {
    const chain = new FakeChain();
    chain.events = [
      { fromAddress: TEST_CONFIG.factoryAddress, keys: [selector("CircleCreated"), ORG, VAULT], data: [], blockNumber: 5 },
      { fromAddress: VAULT, keys: [selector("Started")], data: ["0x100"], blockNumber: 6 },
      { fromAddress: VAULT, keys: [selector("Started")], data: ["0x100"], blockNumber: 6 },
      { fromAddress: VAULT, keys: [selector("Completed")], data: [], blockNumber: 7 },
      { fromAddress: VAULT, keys: [selector("Completed")], data: [], blockNumber: 7 },
    ];
    const stats = await computeOnChainStats({
      rpc: chain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({ blockNumber: 10, timestamp: NOW }),
    });
    expect(stats.circlesCreated).toBe(1);
    expect(stats.circlesStarted).toBe(1);
    expect(stats.circlesCompleted).toBe(1);
  });

  it("ignores poisoned Redis stats cache entries with non-integer totalPaidOutBaseUnits", async () => {
    const poisoned = JSON.stringify({
      expiresAt: NOW * 1000 + 60_000,
      value: {
        status: "ok",
        network: "sepolia",
        circlesCreated: 1,
        circlesStarted: 1,
        circlesCompleted: 0,
        paymentsMade: 1,
        contributionsCount: 1,
        arrearsPaymentsCount: 0,
        potsPaidOut: 1,
        totalPaidOutBaseUnits: "100.5", // invalid decimal base units!
        totalPaidOutUsdc: "100.5",
        asOfBlock: 10,
        asOfTimestamp: NOW,
        partial: false,
        partialCircles: false,
        partialActivity: false,
      },
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ result: poisoned }), { status: 200 })
    );
    const loader = vi.fn(async () => ({
      status: "ok" as const,
      network: "sepolia" as const,
      circlesCreated: 2,
      circlesStarted: 2,
      circlesCompleted: 1,
      paymentsMade: 4,
      contributionsCount: 4,
      arrearsPaymentsCount: 0,
      potsPaidOut: 2,
      totalPaidOutBaseUnits: "2000000",
      totalPaidOutUsdc: "2",
      asOfBlock: 11,
      asOfTimestamp: NOW,
      partial: false,
      partialCircles: false,
      partialActivity: false,
    }));

    const res = await getCachedOnChainStats("stats-key", loader, {
      nowMs: NOW * 1000,
      sharedStore: {
        kind: "redis",
        source: "UPSTASH_REDIS_REST",
        url: "https://redis.example.invalid///",
        token: "tok",
      },
    });
    expect(loader).toHaveBeenCalledTimes(1);
    expect(res.totalPaidOutBaseUnits).toBe("2000000");
    // Trailing slashes trimmed on Redis URL.
    expect(fetchSpy.mock.calls[0]?.[0]).toBe("https://redis.example.invalid");
  });

  it("strips C0 control characters in escapeIcsText while preserving escaped newlines", () => {
    expect(escapeIcsText("Pay\x00 now\x07\x1b!\nNext;line,here\x7f")).toBe("Pay now!\\nNext\\;line\\,here");
  });
});
