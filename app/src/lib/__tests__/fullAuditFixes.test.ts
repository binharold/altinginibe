/**
 * Regression suite for the full codebase security audit and RPC/UI optimization pass.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as codesGet } from "../../app/api/circles/[vault]/codes/route";
import { normalizeFelt, type ChainConfig } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import { CircleTxError } from "../chain/errors";
import {
  RegistrationPendingError,
  StarknetCircleService,
} from "../chain/starknetCircleService";
import {
  encodeSignedInviteTicket,
  inviteTicketMessageHash,
  MAX_INVITE_SIGNATURE_LEN,
  MAX_INVITE_TICKET_BYTES,
} from "../contract/inviteTicket";
import { CONTRACT_EVENTS } from "../contract/names";
import { SN_SEPOLIA_CHAIN_ID } from "../contract/network";
import {
  handleRegister,
  handleView,
  INVITE_CODE_TTL_SECONDS,
  type MetadataDeps,
} from "../metadata/handlers";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { RedisRestMetadataStore } from "../metadata/redisStore";
import {
  METADATA_MAX_BODY_BYTES,
  METADATA_REGISTER_TICKET_MAX_BODY_BYTES,
  readJsonBody,
} from "../metadata/server";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { handlePaymasterPost, resetPaymasterRateLimiter } from "../paymasterHandler";
import { InMemoryRateLimiter, type PaymasterPolicyDeps } from "../paymasterPolicy";
import {
  bucketKey,
  MemoryRateLimiter,
  ONCE_SCRIPT,
  PAYMASTER_EXECUTE_PER_NONCE,
  RATE_LIMIT_SCRIPT,
  RedisRateLimiter,
  RELEASE_SCRIPT,
  type RateLimitRule,
} from "../rateLimit";
import { MAX_SIGNATURE_JSON_BYTES } from "../signatureLimits";
import { getCachedOnChainStats, resetStatsCacheForTests } from "../stats";
import {
  buildControllerSessionPolicies,
  setSessionApprovalReaderForTests,
} from "../wallets/starkzapWallet";
import { CONTRIBUTE_BUNDLE, CONTRIBUTION, executeBody, FACTORY as S_FACTORY, FORWARDER, TOKEN as S_TOKEN, VAULT as S_VAULT } from "./fixtures/snip29";
import {
  CHAIN_ID,
  FACTORY,
  FakeChain,
  FakeSigner,
  felt,
  installVault,
  roundInfoFelts,
  selector,
  signTyped,
  TEST_CONFIG,
  TOKEN,
  VAULT,
} from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const CAROL = "0xca201";
const CODE_A = "0123456789abcdef0123456789abcdef";
const CODE_B = "fedcba9876543210fedcba9876543210";
const SAVINGS_FACTORY = "0x5afac7";
const SAVINGS_CLASS = "0x5a51c1a55";
const SAVINGS_VAULT = "0x5a7a017";
const SAVINGS_CONFIG: ChainConfig = {
  ...TEST_CONFIG,
  savingsFactoryAddress: SAVINGS_FACTORY,
  savingsVaultClassHash: SAVINGS_CLASS,
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  setSessionApprovalReaderForTests(null);
  resetPaymasterRateLimiter();
  resetStatsCacheForTests();
});

function installSavingsVault(
  chain: FakeChain,
  opts: {
    vault?: string;
    phase?: number;
    roster?: string[];
    currentRound?: number;
    version?: number;
    deadlines?: number[];
    unlockAt?: number;
    payersByRound?: Record<number, number>;
    paid?: (round: number, member: string) => boolean;
    isConfirmed?: boolean;
  } = {}
) {
  const vault = opts.vault ?? SAVINGS_VAULT;
  const roster = opts.roster ?? [ORG, BOB];
  const deadlines = opts.deadlines ?? [1_899_100_000, 1_899_700_000];
  chain.classHashes.set(normalizeFelt(vault), SAVINGS_CLASS);
  chain.setView(SAVINGS_FACTORY, "is_circle", (cd) =>
    BigInt(cd[0]) === BigInt(vault) ? ["0x1"] : ["0x0"]
  );
  chain.setView(vault, "factory", [SAVINGS_FACTORY]);
  chain.setView(vault, "token", [TOKEN]);
  chain.setView(vault, "organizer", [ORG]);
  chain.setView(vault, "config", [ORG, TOKEN, felt(5), felt(BigInt(50_000_000)), "0x0"]);
  chain.setView(vault, "phase", [felt(opts.phase ?? 0)]);
  chain.setView(vault, "approved_count", [felt(roster.length)]);
  chain.setView(vault, "current_round", [felt(opts.currentRound ?? 0)]);
  chain.setView(vault, "started_at", [felt(opts.phase ? 1_899_000_000 : 0)]);
  chain.setView(vault, "members", [felt(roster.length), ...roster]);
  chain.setView(vault, "schedule_version", [felt(opts.version ?? 0)]);
  chain.setView(vault, "proposed_schedule", [
    felt(deadlines.length),
    ...deadlines.map(felt),
    felt(opts.unlockAt ?? 1_900_400_000),
  ]);
  chain.setView(vault, "round_count", [felt(deadlines.length)]);
  chain.setView(vault, "total_saved", ["0x0", "0x0"]);
  chain.setView(vault, "saved_of", ["0x0", "0x0"]);
  chain.setView(vault, "is_confirmed", [opts.isConfirmed ? "0x1" : "0x0"]);
  chain.setView(vault, "exit_round", ["0x0"]);
  chain.setView(vault, "is_pending", ["0x0"]);
  chain.setView(vault, "is_member", (cd) =>
    roster.some((m) => BigInt(m) === BigInt(cd[0])) ? ["0x1"] : ["0x0"]
  );
  chain.setView(vault, "has_paid", (cd) => [
    opts.paid?.(Number(cd[0]), normalizeFelt(cd[1])) ? "0x1" : "0x0",
  ]);
  chain.setView(vault, "round_info", (cd) => {
    const r = Number(cd[0]);
    const payers = opts.payersByRound?.[r] ?? 0;
    return [
      felt(r === 1 ? 1_899_000_000 : deadlines[r - 2]),
      felt(deadlines[r - 1]),
      felt(payers),
      felt(BigInt(payers) * BigInt(50_000_000)),
      "0x0",
    ];
  });
}

describe("rate limiter cap-without-overcount and redirect safety", () => {
  const RULE: RateLimitRule = { scope: "audit-rl", limit: 2, windowSeconds: 60 };
  const T0 = 1_800_000_000_000;

  it("MemoryRateLimiter does not increment past limit so release() refunds are not swallowed", async () => {
    const limiter = new MemoryRateLimiter();
    const hit = [{ rule: RULE, id: "user-1" }];
    expect((await limiter.consume(hit, T0)).allowed).toBe(true);
    expect((await limiter.consume(hit, T0)).allowed).toBe(true);
    // Burst of refused attempts must not inflate count past limit (2).
    for (let i = 0; i < 10; i += 1) {
      expect((await limiter.consume(hit, T0)).allowed).toBe(false);
    }
    await limiter.release(hit, T0);
    // One refunded slot is immediately usable again.
    expect((await limiter.consume(hit, T0)).allowed).toBe(true);
    expect((await limiter.consume(hit, T0)).allowed).toBe(false);
  });

  it("MemoryRateLimiter caps exact-once buckets at 1 while still extending expiry on replay", async () => {
    const limiter = new MemoryRateLimiter();
    const until1 = Math.floor(T0 / 1000) + 600;
    const until2 = until1 + 600;
    const hit1 = [{ rule: PAYMASTER_EXECUTE_PER_NONCE, id: "0x1:0x1", untilSeconds: until1 }];
    const hit2 = [{ rule: PAYMASTER_EXECUTE_PER_NONCE, id: "0x1:0x1", untilSeconds: until2 }];
    expect((await limiter.consume(hit1, T0)).allowed).toBe(true);
    // Concurrent duplicate hits must not push count past 1.
    expect((await limiter.consume(hit2, T0)).allowed).toBe(false);
    expect((await limiter.consume(hit2, T0)).allowed).toBe(false);
    // A single release() on transient upstream failure makes the retry possible again.
    await limiter.release(hit1, T0);
    expect((await limiter.consume(hit1, T0)).allowed).toBe(true);
    // Expiry was extended to until2 + margin (still refused after until1 + margin).
    expect((await limiter.consume(hit1, (until1 + 400) * 1000)).allowed).toBe(false);
  });

  it("MemoryRateLimiter refuses limit <= 0 without inserting a bucket", async () => {
    const limiter = new MemoryRateLimiter();
    const zeroRule: RateLimitRule = { scope: "zero", limit: 0, windowSeconds: 60 };
    expect((await limiter.consume([{ rule: zeroRule, id: "x" }], T0)).allowed).toBe(false);
    expect(limiter.size).toBe(0);
  });

  it("RedisRateLimiter scripts cap count, repair TTL, and send redirect: error", async () => {
    expect(RATE_LIMIT_SCRIPT).toContain("local limit = tonumber(ARGV[2])");
    expect(RATE_LIMIT_SCRIPT).toContain("if c > 0 and redis.call('TTL', KEYS[1]) < 0");
    expect(ONCE_SCRIPT).toContain("if c >= 1 then");

    const store = new Map<string, number>();
    const redirects: unknown[] = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      redirects.push(init?.redirect);
      const args = JSON.parse(String(init?.body)) as string[];
      const script = args[1];
      const key = args[3];
      const current = store.get(key) ?? 0;
      if (script === RELEASE_SCRIPT) {
        const next = current > 0 ? current - 1 : 0;
        store.set(key, next);
        return Response.json({ result: next });
      }
      if (script === ONCE_SCRIPT) {
        if (current >= 1) return Response.json({ result: current + 1 });
        store.set(key, current + 1);
        return Response.json({ result: current + 1 });
      }
      const limit = Number(args[5]);
      if (current >= limit) return Response.json({ result: current + 1 });
      store.set(key, current + 1);
      return Response.json({ result: current + 1 });
    });
    const limiter = new RedisRateLimiter({
      url: "https://redis.example.invalid",
      token: "tok",
      fetch: fetchMock as unknown as typeof fetch,
      log: () => undefined,
    });
    const hit = [{ rule: RULE, id: "u" }];
    expect((await limiter.consumeShared(hit, T0)).allowed).toBe(true);
    expect((await limiter.consumeShared(hit, T0)).allowed).toBe(true);
    expect((await limiter.consumeShared(hit, T0)).allowed).toBe(false);
    expect((await limiter.consumeShared(hit, T0)).allowed).toBe(false);
    expect(store.get(bucketKey(hit[0], T0))).toBe(2);
    await limiter.release(hit, T0);
    expect(store.get(bucketKey(hit[0], T0))).toBe(1);
    expect((await limiter.consumeShared(hit, T0)).allowed).toBe(true);
    expect(redirects.every((r) => r === "error")).toBe(true);
  });

  it("RedisRestMetadataStore and stats.ts disable redirects on credentialed Redis requests", async () => {
    const storeFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.redirect).toBe("error");
      return Response.json({ result: [null, null] });
    });
    const store = new RedisRestMetadataStore({
      url: "https://redis.example.invalid",
      token: "secret-token",
      fetch: storeFetch as unknown as typeof fetch,
    });
    expect(await store.get("0x1")).toBeNull();
    expect(storeFetch).toHaveBeenCalledTimes(1);

    const nowMs = Date.now();
    const globalFetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("https://redis.example.invalid")) {
        expect(init?.redirect).toBe("error");
        return Response.json({
          result: JSON.stringify({
            value: {
              status: "ok",
              network: "sepolia",
              circlesCreated: 1,
              circlesStarted: 0,
              circlesCompleted: 0,
              paymentsMade: 0,
              contributionsCount: 0,
              arrearsPaymentsCount: 0,
              potsPaidOut: 0,
              totalPaidOutBaseUnits: "0",
              totalPaidOutUsdc: "0",
              asOfBlock: 10,
              asOfTimestamp: 1_900_000_000,
              partial: false,
            },
            expiresAt: nowMs + 60_000,
          }),
        });
      }
      throw new Error(`Unexpected fetch to ${url}`);
    });
    const stats = await getCachedOnChainStats(
      "test-key",
      async () => {
        throw new Error("should read from redis cache");
      },
      {
        nowMs,
        sharedStore: {
          kind: "redis",
          source: "UPSTASH_REDIS_REST",
          url: "https://redis.example.invalid",
          token: "secret-token",
        },
      }
    );
    expect(stats.status).toBe("ok");
    expect(globalFetch).toHaveBeenCalled();
  });
});

describe("metadata V2 body limit, route Allow header, and invite-code hygiene", () => {
  it("accepts a maximal V2 register payload (128-felt signature + 128-felt ticket) while keeping base cap tight", async () => {
    expect(METADATA_MAX_BODY_BYTES).toBe(4_096 + MAX_SIGNATURE_JSON_BYTES);
    expect(METADATA_REGISTER_TICKET_MAX_BODY_BYTES).toBe(
      METADATA_MAX_BODY_BYTES + MAX_INVITE_TICKET_BYTES
    );

    const maxFelt = `0x7${"f".repeat(62)}`;
    const maxSig = Array.from({ length: MAX_INVITE_SIGNATURE_LEN }, () => maxFelt);
    const maxTicket = encodeSignedInviteTicket({
      epoch: 0,
      expiresAt: 1_900_003_600,
      signature: maxSig,
    });
    const payload = JSON.stringify({
      vault: VAULT,
      name: "Maximal V2 Circle",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: "a".repeat(64),
      organizerName: "Organizer",
      inviteTicket: maxTicket,
      address: ORG,
      issuedAt: 1_900_000_000,
      signature: maxSig,
    });
    expect(Buffer.byteLength(payload, "utf8")).toBeGreaterThan(METADATA_MAX_BODY_BYTES);
    expect(Buffer.byteLength(payload, "utf8")).toBeLessThanOrEqual(
      METADATA_REGISTER_TICKET_MAX_BODY_BYTES
    );

    const reqTight = new Request("http://localhost/api/circles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
    });
    const resTight = await readJsonBody(reqTight);
    expect(resTight).toBeInstanceOf(Response);
    expect((resTight as Response).status).toBe(413);

    const reqTicket = new Request("http://localhost/api/circles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
    });
    const parsed = await readJsonBody(reqTicket, METADATA_REGISTER_TICKET_MAX_BODY_BYTES);
    expect(parsed).not.toBeInstanceOf(Response);
    expect((parsed as { inviteTicket?: string }).inviteTicket).toBe(maxTicket);
  });

  it("GET /api/circles/[vault]/codes advertises Allow: POST, PATCH", async () => {
    const res = await codesGet();
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST, PATCH");
  });

  it("handleRegister refuses inviteTicket on a SavingsVault", async () => {
    const chain = new FakeChain();
    installSavingsVault(chain);
    chain.addAccount(ORG, ORG_KEY);
    const now = 1_900_000_000;
    const ticket = encodeSignedInviteTicket({ epoch: 0, expiresAt: now + 3600, signature: ["0x1"] });
    const fields = {
      name: "Savings",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE_A),
      organizerName: "Ada",
      inviteTicket: ticket,
    };
    const td = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "register",
      vault: normalizeFelt(SAVINGS_VAULT),
      fields,
      issuedAt: now,
    });
    const deps: MetadataDeps = {
      config: { ...SAVINGS_CONFIG, inviteTickets: true },
      rpc: chain,
      store: new MemoryMetadataStore(),
      now: () => now,
    };
    const res = await handleRegister(
      { vault: SAVINGS_VAULT, ...fields, address: ORG, issuedAt: now, signature: signTyped(td, ORG, ORG_KEY) },
      deps
    );
    expect(res.status).toBe(400);
  });

  it("handleRegister prunes replaced/expired code hashes and refreshes TTL when re-registering an expired code", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    chain.addAccount(ORG, ORG_KEY);
    const store = new MemoryMetadataStore();
    let now = 1_900_000_000;
    const deps: MetadataDeps = {
      config: TEST_CONFIG,
      rpc: chain,
      store,
      now: () => now,
    };
    const hashA = await sha256Hex(CODE_A);
    const hashB = await sha256Hex(CODE_B);

    async function registerWith(inviteCodeHash: string, issuedAt: number) {
      const fields = {
        name: "Circle",
        homeTimezone: "UTC",
        localTime: "12:00",
        inviteCodeHash,
        organizerName: "Ada",
      };
      const td = buildCircleActionTypedData({
        chainId: CHAIN_ID,
        action: "register",
        vault: normalizeFelt(VAULT),
        fields,
        issuedAt,
      });
      return handleRegister(
        { vault: VAULT, ...fields, address: ORG, issuedAt, signature: signTyped(td, ORG, ORG_KEY) },
        deps
      );
    }

    expect((await registerWith(hashA, now)).status).toBe(200);
    // Replace primary hashA -> hashB: dead hashA must be pruned from inviteCodeExpiresAt.
    now += 10;
    expect((await registerWith(hashB, now)).status).toBe(200);
    const afterSwap = await store.get(normalizeFelt(VAULT));
    expect(Object.keys(afterSwap?.inviteCodeExpiresAt ?? {})).toEqual([hashB]);

    // Advance past INVITE_CODE_TTL_SECONDS so hashB expires, then re-register hashB:
    // its TTL must be refreshed so handleView accepts CODE_B again.
    now += INVITE_CODE_TTL_SECONDS + 100;
    expect((await handleView(VAULT, { inviteCode: CODE_B }, deps)).status).toBe(404);
    expect((await registerWith(hashB, now)).status).toBe(200);
    const afterRefresh = await store.get(normalizeFelt(VAULT));
    expect(afterRefresh?.inviteCodeExpiresAt?.[hashB]).toBe(now + INVITE_CODE_TTL_SECONDS);
    expect((await handleView(VAULT, { inviteCode: CODE_B }, deps)).status).toBe(200);
  });
});

describe("paymaster iterative JSON redaction and session policy felt normalization", () => {
  it("redacts secrets inside deeply nested upstream JSON without stack overflow or prototype pollution", async () => {
    vi.stubEnv("PAYMASTER_ALLOW_SELF_HOSTED", "1");
    vi.stubEnv("PAYMASTER_API_KEY", "super-secret-api-key-999");
    vi.stubEnv("PAYMASTER_URL", "https://paymaster.example.invalid/rpc");

    // 4,000-level nested array (~10 KB, well inside the 128 KB response cap) + __proto__ key.
    const depth = 4_000;
    const deepJson =
      `{"jsonrpc":"2.0","id":1,"result":{"__proto__":{"polluted":"super-secret-api-key-999"},"nested":` +
      "[".repeat(depth) +
      `"leak super-secret-api-key-999"` +
      "]".repeat(depth) +
      "}}";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(deepJson, { status: 200, headers: { "content-type": "application/json" } })
    );

    const policyDeps: PaymasterPolicyDeps = {
      factoryAddress: S_FACTORY,
      usdcTokenAddress: S_TOKEN,
      chainId: SN_SEPOLIA_CHAIN_ID,
      outsideExecutionCallers: [FORWARDER],
      isCircle: async (addr) => BigInt(addr) === BigInt(S_VAULT),
      getVaultContribution: async (addr) => (BigInt(addr) === BigInt(S_VAULT) ? BigInt(CONTRIBUTION) : null),
    };
    const res = await handlePaymasterPost(
      new Request("http://localhost:3000/api/paymaster", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(executeBody(CONTRIBUTE_BUNDLE())),
      }),
      policyDeps,
      new InMemoryRateLimiter(10_000, 60_000),
      undefined,
      new InMemoryRateLimiter(10_000, 60_000),
      { accountLimiter: new MemoryRateLimiter(), verifySignature: async () => "valid" as const }
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("super-secret-api-key-999");
    expect(text).toContain("[REDACTED]");
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it("buildControllerSessionPolicies matches non-canonical spender hex from the approval reader", async () => {
    const vault = "0x7a017";
    setSessionApprovalReaderForTests(async () => [
      { spender: "0x0007A017", amount: BigInt(10_000_000) },
    ]);
    const result = await buildControllerSessionPolicies(TEST_CONFIG, [vault]);
    expect(result.coveredVaults).toEqual([vault]);
    expect(result.policies.contracts[vault]).toBeDefined();
  });
});

describe("V2 createCircle recovery, validation, and RPC optimizations", () => {
  function makeV2Service(chain: FakeChain, signer: FakeSigner, config: ChainConfig = { ...TEST_CONFIG, inviteTickets: true }) {
    const store = new MemoryMetadataStore();
    const metadata = new InProcessMetadataClient({ config, rpc: chain, store, now: () => chain.timestamp });
    const service = new StarknetCircleService({
      config,
      rpc: chain,
      getSigner: () => signer,
      metadata,
      keyring: new MemoryInviteKeyring(),
      now: () => chain.timestamp,
      sleep: async () => undefined,
    });
    return { service, metadata, store };
  }

  function installV2FactoryReceipt(chain: FakeChain, vault = VAULT) {
    installVault(chain, { vault, organizer: ORG, roster: [] });
    chain.addAccount(ORG, ORG_KEY);
    chain.setView(vault, "invite_epoch", ["0x0"]);
    chain.setView(vault, "invite_hash", (cd) => {
      const h = inviteTicketMessageHash(
        { vault: normalizeFelt(cd[0]), epoch: Number(cd[1]), expiresAt: Number(cd[2]) },
        ORG,
        "SN_SEPOLIA"
      );
      return [h];
    });
    chain.receipts.set("0xabc001", {
      transactionHash: "0xabc001",
      executionStatus: "SUCCEEDED",
      events: [
        {
          fromAddress: FACTORY,
          keys: [selector(CONTRACT_EVENTS.circleCreated), normalizeFelt(ORG), normalizeFelt(vault)],
          data: [],
        },
      ],
    });
  }

  const baseInput = {
    name: "Audit Circle",
    memberCapacity: 3,
    contributionUsdc: "10",
    periodKind: "Weekly" as const,
    homeTimezone: "UTC",
    firstDeadlineDate: "2030-01-10",
    localTime: "12:00",
    plannedStartAt: 1_900_000_000,
    memberNames: ["Ada"],
    organizerDisplayName: "Ada",
    organizerIsMember: false,
  };

  it("createCircle rejects zero contribution before sending any transaction", async () => {
    const chain = new FakeChain();
    const signer = new FakeSigner(ORG, chain, ORG_KEY);
    const { service } = makeV2Service(chain, signer, TEST_CONFIG);
    await expect(
      service.createCircle({ ...baseInput, contributionUsdc: "0" }, ORG)
    ).rejects.toMatchObject({ key: "INVALID_CONFIG" });
    expect(signer.executed).toHaveLength(0);
  });

  it("createCircle rejects a vault whose pin check returns savings mode", async () => {
    const chain = new FakeChain();
    installSavingsVault(chain, { vault: SAVINGS_VAULT });
    // Pretend the rotating factory emitted the savings vault address (misconfigured env).
    chain.receipts.set("0xabc001", {
      transactionHash: "0xabc001",
      executionStatus: "SUCCEEDED",
      events: [
        {
          fromAddress: FACTORY,
          keys: [selector(CONTRACT_EVENTS.circleCreated), normalizeFelt(ORG), normalizeFelt(SAVINGS_VAULT)],
          data: [],
        },
      ],
    });
    const signer = new FakeSigner(ORG, chain, ORG_KEY);
    const { service } = makeV2Service(chain, signer, SAVINGS_CONFIG);
    await expect(service.createCircle(baseInput, ORG)).rejects.toThrow(/unexpected mode savings/);
  });

  it("V2 createCircle recovers via finishPendingSetup when invite-ticket signing fails, and caches ticket on register retry", async () => {
    const chain = new FakeChain();
    installV2FactoryReceipt(chain);
    const signer = new FakeSigner(ORG, chain, ORG_KEY);
    let ticketSignCalls = 0;
    const origSign = signer.signTypedData.bind(signer);
    signer.signTypedData = async (td) => {
      if (td.primaryType === "InviteTicket") {
        ticketSignCalls += 1;
        if (ticketSignCalls === 1) throw new Error("User aborted signing");
        return ["0x1", "0x2"];
      }
      return origSign(td);
    };
    const { service, metadata } = makeV2Service(chain, signer);

    // First attempt: vault is deployed, then ticket signing fails -> RegistrationPendingError.
    await expect(service.createCircle(baseInput, ORG)).rejects.toBeInstanceOf(RegistrationPendingError);
    expect(service.hasPendingSetup(VAULT)).toBe(true);
    expect(signer.executed).toHaveLength(1); // Only create_circle ran; no duplicate vault.

    // Second attempt (finishPendingSetup): ticket signing succeeds, register fails once.
    const origRegister = metadata.register.bind(metadata);
    let registerCalls = 0;
    vi.spyOn(metadata, "register").mockImplementation(async (input) => {
      registerCalls += 1;
      if (registerCalls === 1) throw new Error("temporary outage");
      return origRegister(input);
    });
    await expect(service.finishPendingSetup(VAULT)).rejects.toBeInstanceOf(RegistrationPendingError);
    expect(ticketSignCalls).toBe(2);

    // Third attempt: reuses cached inviteTicket (no third ticket prompt) and finishes cleanly.
    const details = await service.finishPendingSetup(VAULT);
    expect(details.circle.name).toBe("Audit Circle");
    expect(ticketSignCalls).toBe(2);
    expect(service.hasPendingSetup(VAULT)).toBe(false);
    expect(signer.executed).toHaveLength(1);
  });

  it("V2 createCircle drops pendingSetup and surfaces BAD_TICKET on oversized wallet signatures", async () => {
    const chain = new FakeChain();
    installV2FactoryReceipt(chain);
    const signer = new FakeSigner(ORG, chain, ORG_KEY);
    signer.signTypedData = async () => Array.from({ length: MAX_INVITE_SIGNATURE_LEN + 1 }, () => "0x1");
    const { service } = makeV2Service(chain, signer);

    await expect(service.createCircle(baseInput, ORG)).rejects.toSatisfy(
      (err: unknown) => err instanceof CircleTxError && err.key === "BAD_TICKET"
    );
    expect(service.hasPendingSetup(VAULT)).toBe(false);
  });

  it("verifyVault caches vault mode and readDetails skips redundant is_confirmed and unsettled-empty has_paid RPCs", async () => {
    const chain = new FakeChain();
    const roster = [ORG, BOB, CAROL];
    installVault(chain, {
      vault: VAULT,
      organizer: ORG,
      phase: 1, // Active
      roster,
      size: 3,
      currentRound: 2,
      orderVersion: 1,
      order: roster,
      deadlines: [1_900_100_000, 1_900_700_000, 1_901_300_000],
    });
    // Round 1: settled with 0 payers (arrears possible -> MUST check has_paid).
    // Round 2: open, unsettled, 0 payers (no arrears possible -> MUST skip has_paid).
    // Round 3: future (not open yet -> skipped).
    chain.setView(VAULT, "round_info", (cd) => {
      const r = Number(cd[0]);
      if (r === 1) {
        return roundInfoFelts({
          opensAt: 1_899_000_000,
          deadline: 1_899_100_000,
          closesAt: 1_899_186_400,
          recipient: ORG,
          requiredPayers: 2,
          payers: 0,
          total: BigInt(0),
          settled: true,
        });
      }
      if (r === 2) {
        return roundInfoFelts({
          opensAt: 1_899_100_000,
          deadline: 1_900_700_000,
          closesAt: 1_900_786_400,
          recipient: BOB,
          requiredPayers: 2,
          payers: 0,
          total: BigInt(0),
          settled: false,
        });
      }
      return roundInfoFelts({
        opensAt: 1_900_700_000,
        deadline: 1_901_300_000,
        closesAt: 1_901_386_400,
        recipient: CAROL,
        requiredPayers: 2,
        payers: 0,
        total: BigInt(0),
        settled: false,
      });
    });

    const getClassHashSpy = vi.spyOn(chain, "getClassHashAt");
    const signer = new FakeSigner(ORG, chain);
    const { service } = makeV2Service(chain, signer, SAVINGS_CONFIG);
    const details = await service.getCircle(VAULT);

    expect(details).not.toBeNull();
    // verifyVault cached the mode -> only 1 getClassHashAt call total (no second lookup inside readDetails).
    expect(getClassHashSpy).toHaveBeenCalledTimes(1);
    // Active phase skips is_confirmed RPCs and derives confirmedOrderVersion === orderVersion.
    expect(chain.reads.filter((r) => r.entrypoint === "is_confirmed")).toHaveLength(0);
    expect(details!.members.every((m) => m.confirmedOrderVersion === 1)).toBe(true);
    // has_paid is called ONLY for round 1 (settled, 0 payers), NOT for round 2 (unsettled, 0 payers).
    const hasPaidCalls = chain.reads.filter((r) => r.entrypoint === "has_paid");
    expect(hasPaidCalls.map((c) => c.calldata?.[0])).toEqual(["1", "1"]);
    const round2Contribs = details!.contributions.filter((c) => c.round === 2);
    expect(round2Contribs).toHaveLength(2);
    expect(round2Contribs.every((c) => c.paid === false)).toBe(true);
  });

  it("readSavingsDetails skips is_confirmed (version 0), saved_of (Forming), and provable has_paid RPCs; finishSavingsSetup skips confirm when already confirmed", async () => {
    const chain = new FakeChain();
    installSavingsVault(chain, { phase: 0, roster: [ORG, BOB], version: 0 });
    const signer = new FakeSigner(ORG, chain);
    const { service } = makeV2Service(chain, signer, SAVINGS_CONFIG);

    await service.readDetails(SAVINGS_VAULT);
    expect(chain.reads.filter((r) => r.entrypoint === "is_confirmed")).toHaveLength(0);
    expect(chain.reads.filter((r) => r.entrypoint === "saved_of")).toHaveLength(0);

    // Active savings vault: round 1 all paid (2/2), round 2 none paid (0/2) -> 0 has_paid RPCs.
    chain.reads.length = 0;
    installSavingsVault(chain, {
      phase: 1,
      roster: [ORG, BOB],
      currentRound: 2,
      version: 1,
      payersByRound: { 1: 2, 2: 0 },
    });
    const active = await service.readDetails(SAVINGS_VAULT);
    expect(chain.reads.filter((r) => r.entrypoint === "has_paid")).toHaveLength(0);
    expect(active.contributions.find((c) => c.round === 1 && c.member === normalizeFelt(ORG))?.paid).toBe(true);
    expect(active.contributions.filter((c) => c.round === 2).every((c) => c.paid === false)).toBe(true);

    // finishSavingsSetup when organizer is already member + schedule v1 + already confirmed -> 0 txs.
    installSavingsVault(chain, { phase: 0, roster: [ORG], version: 1, isConfirmed: true });
    await service.finishSavingsSetup(SAVINGS_VAULT, ORG, { deadlines: [1_900_100_000], unlockAt: 1_900_200_000 });
    expect(signer.executed).toHaveLength(0);
  });
});

describe("UI regression guards (create forms and savings dashboard)", () => {
  const APP_SRC = path.join(__dirname, "..", "..");

  it("create page and SavingsCreateForm both block Enter-key resubmit while pendingSetupVault is set", () => {
    const createPage = fs.readFileSync(path.join(APP_SRC, "app/create/page.tsx"), "utf8");
    const savingsCreate = fs.readFileSync(
      path.join(APP_SRC, "components/savings/SavingsCreateForm.tsx"),
      "utf8"
    );
    expect(createPage).toContain("if (submitting || pendingSessionVault || pendingSetupVault) return;");
    expect(savingsCreate).toContain("if (submitting || pendingSessionVault || pendingSetupVault) return;");
  });

  it("SavingsDashboard excludes forming leavers from Active Who-paid list and lets Forming pending members withdraw", () => {
    const src = fs.readFileSync(
      path.join(APP_SRC, "components/savings/SavingsDashboard.tsx"),
      "utf8"
    );
    expect(src).toContain('m.status === "approved" ||\n                      (m.status === "left" && m.exitEffectiveRound > 0)');
    expect(src).toContain('const isFormingPending = circle.phase === "Forming" && me?.status === "pending";');
    expect(src).toContain("{showLeaveCard && me && (");
  });
});
