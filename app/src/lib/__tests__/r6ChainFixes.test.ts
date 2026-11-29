import { describe, expect, it } from "vitest";
import {
  KNOWN_FACTORY_DEPLOYMENTS,
  normalizeFelt,
  readChainConfig,
  type ChainConfig,
} from "../chain/config";
import { CircleTxError } from "../chain/errors";
import { MemoryInviteKeyring } from "../chain/keyring";
import type { ChainEvent, EventScan } from "../chain/rpc";
import { txStatusBus, type TxEvent } from "../chain/signer";
import {
  MAX_ISSUED_AT_LEAD_SECONDS,
  StarknetCircleService,
} from "../chain/starknetCircleService";
import { handleClaim, handleRegister, type MetadataDeps } from "../metadata/handlers";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import {
  buildCircleActionTypedData,
  sha256Hex,
  SIGNATURE_MAX_AGE_SECONDS,
  SIGNATURE_MAX_FUTURE_SKEW_SECONDS,
} from "../metadata/typedData";
import type { CircleMetadataClient, ClaimBody } from "../metadata/types";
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

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const CAROL = "0xca201";
const DAVE = "0xda7e";
const NOW = 1_900_000_000;
const C = BigInt(1_000_000);
const CODE = "0123456789abcdef0123456789abcdef";
const SEPOLIA_FACTORY = KNOWN_FACTORY_DEPLOYMENTS[0].factoryAddress;

class RecordingEventsChain extends FakeChain {
  fromBlocks: Array<number | undefined> = [];
  override async getEvents(filter?: { fromBlock?: number }): Promise<EventScan> {
    this.fromBlocks.push(filter?.fromBlock);
    return { events: this.events, truncated: this.eventsTruncated };
  }
}

function service(chain: FakeChain, config: ChainConfig, signer: FakeSigner | null = null) {
  return new StarknetCircleService({
    config,
    rpc: chain,
    getSigner: () => signer,
    metadata: new InProcessMetadataClient({
      config,
      rpc: chain,
      store: new MemoryMetadataStore(),
      now: () => NOW,
    }),
    keyring: new MemoryInviteKeyring(),
    now: () => NOW,
  });
}

const SEPOLIA_NO_BOUND: ChainConfig = { ...TEST_CONFIG, network: "sepolia", deployBlock: undefined };
const SEPOLIA_BOUND: ChainConfig = { ...TEST_CONFIG, network: "sepolia", deployBlock: 18866511 };

/** Forming vault with one pending join request (DAVE) visible only through events. */
function formingWithRequest() {
  const chain = new RecordingEventsChain();
  installVault(chain, { organizer: ORG, phase: 0, roster: [ORG] });
  chain.events = [{ fromAddress: VAULT, keys: [selector("JoinRequested"), DAVE], data: [] }];
  return chain;
}

/** Active vault, round 1 settled and released, BOB paid late. */
function activeWithHistory() {
  const chain = new RecordingEventsChain();
  installVault(chain, {
    organizer: ORG,
    phase: 1,
    contribution: C,
    roster: [ORG, BOB, CAROL],
    size: 3,
    currentRound: 2,
    order: [ORG, BOB, CAROL],
    deadlines: [NOW - 100, NOW + 1000, NOW + 2000],
  });
  chain.setView(VAULT, "round_info", (cd) =>
    Number(BigInt(cd[0])) === 1
      ? roundInfoFelts({
          opensAt: NOW - 500,
          recipient: ORG,
          requiredPayers: 2,
          payers: 2,
          total: C * BigInt(2),
          settled: true,
          payoutOwed: BigInt(0),
        })
      : Number(BigInt(cd[0])) === 2
        ? roundInfoFelts({
            opensAt: NOW - 100,
            recipient: BOB,
            requiredPayers: 2,
            payers: 0,
            total: BigInt(0),
            settled: false,
            payoutOwed: C, // definitive from the view even without history
          })
        : roundInfoFelts({ opensAt: NOW + 1000, recipient: CAROL, requiredPayers: 2, payers: 0, total: BigInt(0) })
  );
  chain.setView(VAULT, "has_paid", (cd) =>
    [Number(BigInt(cd[0])) === 1 ? "0x1" : "0x0"]
  );
  chain.events = [
    { fromAddress: VAULT, keys: [selector("Contributed"), "0x1", BOB], data: ["0xf4240", "0x1"] },
    { fromAddress: VAULT, keys: [selector("Contributed"), "0x1", CAROL], data: ["0xf4240", "0x0"] },
    { fromAddress: VAULT, keys: [selector("PayoutReleased"), "0x1"], data: [ORG, "0x1e8480", "0x0"] },
  ];
  return chain;
}

// ---------------------------------------------------------------- R5-C-01

describe("R5-C-01: missing event bound is 'history unavailable', never an empty list", () => {
  it("defaults the bound to 18866511 for the known Sepolia factory only", () => {
    const env = {
      NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
      NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.example/sepolia",
      NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: SEPOLIA_FACTORY,
      NEXT_PUBLIC_USDC_TOKEN_ADDRESS: "0x0def",
      NEXT_PUBLIC_VAULT_CLASS_HASH: "0x0123",
    };
    expect(readChainConfig(env)?.deployBlock).toBe(18866511);
    // Leading zeros / case do not matter.
    expect(
      readChainConfig({ ...env, NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: SEPOLIA_FACTORY.toUpperCase().replace("0X", "0x") })
        ?.deployBlock
    ).toBe(18866511);
    // An explicit value wins.
    expect(readChainConfig({ ...env, NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: "18866000" })?.deployBlock).toBe(
      18866000
    );
    // Another factory gets no default.
    expect(
      readChainConfig({ ...env, NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: "0x0abc" })?.deployBlock
    ).toBeUndefined();
    // Devnet keeps its behaviour (no default).
    expect(
      readChainConfig({
        ...env,
        NEXT_PUBLIC_STARKNET_NETWORK: "devnet",
        NEXT_PUBLIC_STARKNET_RPC_URL: "http://127.0.0.1:5050/rpc",
      })?.deployBlock
    ).toBeUndefined();
  });

  it("Sepolia default config scans from the factory block and finds the pending request", async () => {
    const chain = formingWithRequest();
    const config = readChainConfig({
      NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
      NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.example/sepolia",
      NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: SEPOLIA_FACTORY,
      NEXT_PUBLIC_USDC_TOKEN_ADDRESS: TEST_CONFIG.tokenAddress,
      NEXT_PUBLIC_VAULT_CLASS_HASH: TEST_CONFIG.vaultClassHash,
    })!;
    const d = await service(chain, config).readDetails(VAULT, null);
    expect(chain.fromBlocks).toEqual([18866511]);
    expect(d.circle.eventHistoryAvailable).toBe(true);
    expect(d.members.filter((m) => m.status === "pending").map((m) => m.address)).toEqual([
      normalizeFelt(DAVE),
    ]);
  });

  it("no bound: pending join requests are unavailable (flagged), not an empty list", async () => {
    const chain = formingWithRequest();
    const d = await service(chain, SEPOLIA_NO_BOUND).readDetails(VAULT, null);
    expect(chain.fromBlocks).toEqual([]); // never scans from block 0
    expect(d.circle.eventHistoryAvailable).toBe(false);
    expect(d.members.some((m) => m.status === "pending")).toBe(false);
    // Contract views stay definitive.
    expect(d.circle.phase).toBe("Forming");
    expect(d.members.map((m) => m.address)).toEqual([normalizeFelt(ORG)]);
  });

  it("no bound: late flag and payout release are unknown (null); paid bits and owed amounts stay exact", async () => {
    const chain = activeWithHistory();
    const d = await service(chain, SEPOLIA_NO_BOUND).readDetails(VAULT, null);
    expect(chain.fromBlocks).toEqual([]);
    expect(d.circle.eventHistoryAvailable).toBe(false);
    const r1 = d.contributions.filter((c) => c.round === 1);
    expect(r1.map((c) => c.paid)).toEqual([true, true]);
    expect(r1.map((c) => c.late)).toEqual([null, null]); // never "on time"
    const r2 = d.contributions.filter((c) => c.round === 2);
    expect(r2.every((c) => c.paid === false && c.late === false)).toBe(true);
    expect(d.rounds[0].payoutReleased).toBeNull(); // never "not released"
    expect(d.rounds[1].payoutReleased).toBe(false); // payoutOwed > 0 is definitive
    expect(d.rounds[1].payoutOwed).toBe(C.toString());
  });

  it("recovers every state once a factory bound is configured", async () => {
    const chain = activeWithHistory();
    const d = await service(chain, SEPOLIA_BOUND).readDetails(VAULT, null);
    expect(chain.fromBlocks).toEqual([18866511]);
    expect(d.circle.eventHistoryAvailable).toBe(true);
    const late = Object.fromEntries(
      d.contributions.filter((c) => c.round === 1).map((c) => [c.member, c.late])
    );
    expect(late[normalizeFelt(BOB)]).toBe(true);
    expect(late[normalizeFelt(CAROL)]).toBe(false);
    expect(d.rounds[0].payoutReleased).toBe(true);

    const forming = formingWithRequest();
    const f = await service(forming, SEPOLIA_BOUND).readDetails(VAULT, null);
    expect(f.members.some((m) => m.status === "pending" && m.address === normalizeFelt(DAVE))).toBe(
      true
    );
  });

  it("devnet without any bound keeps scanning (unchanged behaviour)", async () => {
    const chain = formingWithRequest();
    const d = await service(chain, TEST_CONFIG).readDetails(VAULT, null);
    expect(chain.fromBlocks).toEqual([undefined]);
    expect(d.circle.eventHistoryAvailable).toBe(true);
    expect(d.members.some((m) => m.status === "pending")).toBe(true);
  });

  describe("handleRegister stores only a safe fromBlock", () => {
    async function register(config: ChainConfig, store: MemoryMetadataStore, issuedAt = NOW) {
      const chain = new FakeChain();
      chain.addAccount(ORG, ORG_KEY);
      installVault(chain, { organizer: ORG, roster: [ORG] });
      const fields = {
        name: "Our susu",
        homeTimezone: "UTC",
        localTime: "12:00",
        inviteCodeHash: await sha256Hex(CODE),
        organizerName: "Ada",
      };
      const td = buildCircleActionTypedData({
        chainId: CHAIN_ID,
        action: "register",
        vault: normalizeFelt(VAULT),
        fields,
        issuedAt,
      });
      const deps: MetadataDeps = { config, rpc: chain, store, now: () => NOW };
      return handleRegister(
        { vault: VAULT, ...fields, address: ORG, issuedAt, signature: signTyped(td, ORG, ORG_KEY) },
        deps
      );
    }

    it("stores the configured factory deploy block", async () => {
      const store = new MemoryMetadataStore();
      expect((await register(SEPOLIA_BOUND, store)).status).toBe(200);
      expect((await store.get(normalizeFelt(VAULT)))?.fromBlock).toBe(18866511);
    });

    it("leaves fromBlock out without a factory bound, dropping an unverifiable stored value", async () => {
      const store = new MemoryMetadataStore();
      await store.update(normalizeFelt(VAULT), () => ({
        record: {
          vault: normalizeFelt(VAULT),
          name: "old",
          homeTimezone: "UTC",
          localTime: "12:00",
          inviteCodeHash: "0".repeat(64),
          organizer: normalizeFelt(ORG),
          createdAt: NOW - 10,
          organizerIssuedAt: NOW - 10,
          fromBlock: 99_999_999, // later than any creation block: unsafe
          claims: {},
        },
        result: null,
      }));
      expect((await register(SEPOLIA_NO_BOUND, store)).status).toBe(200);
      const rec = await store.get(normalizeFelt(VAULT));
      expect(rec?.name).toBe("Our susu");
      expect(rec && "fromBlock" in rec ? rec.fromBlock : undefined).toBeUndefined();
    });
  });
});

// ---------------------------------------------------------------- R5-C-02

describe("R5-C-02: transaction outcome tied to its own receipt and hash", () => {
  /** Last payer of round 1 (bundle includes release_payout). */
  function lastPayerVault(opts: { config?: ChainConfig; events?: ChainEvent[] } = {}) {
    const chain = new RecordingEventsChain();
    installVault(chain, { organizer: ORG, phase: 1, contribution: C, currentRound: 1, size: 2 });
    const state = { paidElsewhere: false };
    chain.setView(VAULT, "round_info", () =>
      state.paidElsewhere
        ? roundInfoFelts({
            recipient: CAROL,
            requiredPayers: 1,
            payers: 1,
            total: C,
            settled: true,
            payoutOwed: BigInt(0),
          })
        : roundInfoFelts({ recipient: CAROL, requiredPayers: 1, payers: 0, total: BigInt(0) })
    );
    chain.setView(VAULT, "has_paid", () => [state.paidElsewhere ? "0x1" : "0x0"]);
    chain.events = opts.events ?? [];
    return { chain, state, config: opts.config ?? TEST_CONFIG };
  }

  function collect() {
    const seen: TxEvent[] = [];
    const off = txStatusBus.subscribe((e) => seen.push(e));
    return { seen, off };
  }

  it("reverted hash after another device paid: no 'confirmed', hash stays on the failure, separate hash-less notice", async () => {
    const { chain, state, config } = lastPayerVault();
    const signer = new FakeSigner(BOB, chain, "0x1234", (_calls, hash) => {
      // Another device paid first; our bundle then reverts.
      state.paidElsewhere = true;
      chain.receipts.set(hash, {
        transactionHash: hash,
        executionStatus: "REVERTED",
        revertReason: "ALREADY_PAID",
        events: [],
      });
    });
    const svc = service(chain, config, signer);
    const { seen, off } = collect();
    const res = await svc.payContribution(VAULT, 1, BOB);
    off();

    expect(res.alreadyOnChain).toBe(true);
    expect(res.contribution.late).toBeNull();
    expect(seen.some((e) => e.status === "confirmed")).toBe(false);
    const failed = seen.find((e) => e.status === "failed");
    expect(failed?.transactionHash).toMatch(/^0x/);
    const recorded = seen.filter((e) => e.status === "recorded");
    expect(recorded).toHaveLength(1);
    expect(recorded[0].transactionHash).toBeUndefined();
    expect(recorded[0].id).not.toBe(failed?.id);
    expect(recorded[0].settlement).toBe("settled");
    // Nothing tells release apart from C-01 netting here, and no event exists: not released.
    expect(recorded[0].release).toBe("notReleased");
    expect(signer.executed).toHaveLength(1); // no retry once the chain shows the payment
  });

  it("missing receipt: shows 'already recorded' without the unconfirmed hash", async () => {
    const { chain, state, config } = lastPayerVault();
    chain.waitForTransaction = async () => {
      state.paidElsewhere = true;
      throw new Error("fetch failed");
    };
    const svc = service(chain, config, new FakeSigner(BOB, chain));
    const { seen, off } = collect();
    const res = await svc.payContribution(VAULT, 1, BOB);
    off();
    expect(res.alreadyOnChain).toBe(true);
    expect(seen.some((e) => e.status === "confirmed")).toBe(false);
    const recorded = seen.find((e) => e.status === "recorded");
    expect(recorded).toBeDefined();
    expect(recorded?.transactionHash).toBeUndefined();
  });

  it("known settlement with unavailable release history is reported separately", async () => {
    const { chain, state } = lastPayerVault({
      events: [
        { fromAddress: VAULT, keys: [selector("PayoutReleased"), "0x1"], data: [CAROL, "0xf4240", "0x0"] },
      ],
    });
    chain.waitForTransaction = async () => {
      state.paidElsewhere = true;
      throw new Error("fetch failed");
    };
    const svc = service(chain, SEPOLIA_NO_BOUND, new FakeSigner(BOB, chain));
    const { seen, off } = collect();
    const res = await svc.payContribution(VAULT, 1, BOB);
    off();
    expect(chain.fromBlocks).toEqual([]);
    expect(res.roundSettled).toBe(true);
    expect(res.payoutReleased).toBeUndefined();
    const recorded = seen.find((e) => e.status === "recorded");
    expect(recorded?.settlement).toBe("settled");
    expect(recorded?.release).toBe("unknown");
  });

  it("a wallet rejection on the retry stays a rejection even if another device paid meanwhile", async () => {
    const { chain, state, config } = lastPayerVault();
    let n = 0;
    const signer = new FakeSigner(BOB, chain, "0x1234", (_calls, hash) => {
      // First bundle reverts in release_payout (non-fatal, so a retry follows).
      chain.receipts.set(hash, {
        transactionHash: hash,
        executionStatus: "REVERTED",
        revertReason: "recipient transfer failed",
        events: [],
      });
    });
    const originalExecute = signer.execute.bind(signer);
    signer.execute = async (calls) => {
      n += 1;
      if (n === 2) {
        state.paidElsewhere = true; // another device paid while the prompt was open
        throw new Error("User rejected request");
      }
      return originalExecute(calls);
    };
    const svc = service(chain, config, signer);
    const { seen, off } = collect();
    const err = await svc.payContribution(VAULT, 1, BOB).catch((e) => e);
    off();
    expect(n).toBe(2);
    expect(err).toBeInstanceOf(CircleTxError);
    expect((err as CircleTxError).key).toBe("USER_REJECTED");
    expect(seen.some((e) => e.status === "confirmed" || e.status === "recorded")).toBe(false);
  });

  it("a wallet rejection on the first attempt stays a rejection (same rule)", async () => {
    const { chain, state, config } = lastPayerVault();
    const signer = new FakeSigner(BOB, chain);
    state.paidElsewhere = true;
    signer.nextFailure = new Error("User rejected request");
    const svc = service(chain, config, signer);
    const { seen, off } = collect();
    const err = await svc.payContribution(VAULT, 1, BOB).catch((e) => e);
    off();
    expect((err as CircleTxError).key).toBe("USER_REJECTED");
    expect(seen.some((e) => e.status === "recorded")).toBe(false);
  });
});

// ---------------------------------------------------------------- R5-C-03

describe("R5-C-03: issued_at never runs past the server freshness window", () => {
  function claimHarness(opts: {
    clock: { now: number };
    onClaim: (body: ClaimBody) => Promise<{ verified: boolean }>;
  }) {
    const chain = new FakeChain();
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, CODE);
    const sleeps: number[] = [];
    const metadata: CircleMetadataClient = {
      register: async () => undefined,
      view: async () => null,
      addInviteCode: async () => undefined,
      claim: (_vault, body) => opts.onClaim(body),
    };
    const svc = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => new FakeSigner(BOB, chain, BOB_KEY),
      metadata,
      keyring,
      now: () => opts.clock.now,
      sleep: async (ms) => {
        sleeps.push(ms);
        opts.clock.now += 1; // the next real second arrives
      },
    });
    return { svc, sleeps };
  }

  it("the lead bound stays below the server's future skew (R8 A-3)", () => {
    expect(SIGNATURE_MAX_AGE_SECONDS).toBe(600);
    expect(SIGNATURE_MAX_FUTURE_SKEW_SECONDS).toBe(30);
    expect(MAX_ISSUED_AT_LEAD_SECONDS).toBe(20);
    expect(MAX_ISSUED_AT_LEAD_SECONDS).toBeLessThan(SIGNATURE_MAX_FUTURE_SKEW_SECONDS);
  });

  it("reaches exactly +20 s (inclusive) in a frozen second, then waits for the next real second", async () => {
    const clock = { now: NOW };
    const leads: number[] = [];
    const { svc, sleeps } = claimHarness({
      clock,
      onClaim: async (body) => {
        leads.push(body.issuedAt - clock.now);
        return { verified: true };
      },
    });
    for (let i = 0; i < 23; i += 1) await svc.claimName(VAULT, "Bob");
    expect(leads.slice(0, 21)).toEqual(Array.from({ length: 21 }, (_, i) => i));
    expect(Math.max(...leads)).toBe(MAX_ISSUED_AT_LEAD_SECONDS);
    expect(sleeps).toHaveLength(2); // allocations 22 and 23 each waited one second
    expect(clock.now).toBe(NOW + 2);
  });

  it("server accepts issued_at exactly 30 s ahead and rejects 31 s (R8 A-3 future skew)", async () => {
    const chain = new FakeChain();
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    installVault(chain, { organizer: ORG, roster: [ORG] });
    const store = new MemoryMetadataStore();
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store, now: () => NOW };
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
    expect(
      (
        await handleRegister(
          { vault: VAULT, ...fields, address: ORG, issuedAt: NOW, signature: signTyped(regTd, ORG, ORG_KEY) },
          deps
        )
      ).status
    ).toBe(200);
    const claim = async (issuedAt: number) => {
      const td = buildCircleActionTypedData({
        chainId: CHAIN_ID,
        action: "claim",
        vault: normalizeFelt(VAULT),
        fields: { displayName: "Bob", inviteCodeHash: await sha256Hex(CODE) },
        issuedAt,
      });
      return handleClaim(
        VAULT,
        { inviteCode: CODE, address: BOB, displayName: "Bob", issuedAt, signature: signTyped(td, BOB, BOB_KEY) },
        deps
      );
    };
    expect((await claim(NOW + 31)).status).toBe(401);
    expect((await claim(NOW + 30)).status).toBe(200);
  });

  it("serializes concurrent writes in one slot so they reach the server in issued_at order", async () => {
    const clock = { now: NOW };
    const arrivals: number[] = [];
    let release: (() => void) | null = null;
    const { svc } = claimHarness({
      clock,
      onClaim: (body) => {
        arrivals.push(body.issuedAt);
        if (arrivals.length === 1) {
          // The first write is slow; without serialization the second would land first.
          return new Promise((resolve) => {
            release = () => resolve({ verified: true, issuedAt: body.issuedAt } as never);
          });
        }
        return Promise.resolve({ verified: true, issuedAt: body.issuedAt });
      },
    });
    // claimName hashes the invite code with WebCrypto before it enters the slot,
    // so which overlapping caller takes the slot first is not defined. The
    // invariant is per slot: the write that carried the earlier issued_at
    // completes before the next one is even sent. Track completions by issued_at.
    const order: number[] = [];
    const record = (r: { verified: boolean }) =>
      order.push((r as { verified: boolean; issuedAt: number }).issuedAt);
    const first = svc.claimName(VAULT, "Bob").then(record);
    const second = svc.claimName(VAULT, "Bob").then(record);
    for (let i = 0; i < 20 && release === null; i += 1) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 10));
    expect(arrivals).toEqual([NOW]); // second waits for the first
    (release as unknown as () => void)();
    await Promise.all([first, second]);
    expect(arrivals).toEqual([NOW, NOW + 1]);
    expect(order).toEqual([NOW, NOW + 1]);
  });

  it("a failed write does not block the slot, and the next write still gets a fresh value", async () => {
    const clock = { now: NOW };
    const arrivals: number[] = [];
    const { svc } = claimHarness({
      clock,
      onClaim: async (body) => {
        arrivals.push(body.issuedAt);
        if (arrivals.length === 1) throw new Error("401");
        return { verified: true, issuedAt: body.issuedAt } as never;
      },
    });
    const results = await Promise.allSettled([
      svc.claimName(VAULT, "Bob"),
      svc.claimName(VAULT, "Bob"),
    ]);
    // Which caller takes the slot first depends on the WebCrypto hash that runs
    // before the slot, so check by issued_at rather than by call order.
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const ok = results.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<{
      verified: boolean;
      issuedAt?: number;
    }>;
    expect(ok.value.issuedAt).toBe(NOW + 1);
    expect(arrivals).toEqual([NOW, NOW + 1]);
  });
});
