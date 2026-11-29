import { describe, expect, it, vi } from "vitest";
import { normalizeFelt, type ChainConfig } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import type { ChainEvent, EventScan } from "../chain/rpc";
import { txStatusBus, type TxEvent } from "../chain/signer";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { handleClaim } from "../metadata/handlers";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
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
const ORG_KEY = "0x1111";
const BOB = "0xb0b";
const BOB_KEY = "0x2222";
const CAROL = "0xca201";
const NOW = 1_900_000_000;

class RecordingEventsChain extends FakeChain {
  eventFilters: Array<{ address: string; keys: string[][]; fromBlock?: number } | undefined> = [];
  override async getEvents(filter?: {
    address: string;
    keys: string[][];
    fromBlock?: number;
  }): Promise<EventScan> {
    this.eventFilters.push(filter);
    return { events: this.events, truncated: this.eventsTruncated };
  }
}

function makeService(
  chain: FakeChain,
  signer: FakeSigner | null,
  opts: { config?: ChainConfig; now?: () => number } = {}
) {
  const config = opts.config ?? TEST_CONFIG;
  const store = new MemoryMetadataStore();
  const keyring = new MemoryInviteKeyring();
  const clock = opts.now ?? (() => NOW);
  const metadata = new InProcessMetadataClient({ config, rpc: chain, store, now: clock });
  const service = new StarknetCircleService({
    config,
    rpc: chain,
    getSigner: () => signer,
    metadata,
    keyring,
    now: clock,
  });
  return { service, store, keyring, metadata };
}

// ---------------------------------------------------------------- F2R-13

describe("F2R-13: payoutReleased derived from PayoutReleased events", () => {
  const c = BigInt(1_000_000);

  it("does not mark a C-01 fully netted round as released, while marking an actually released round", async () => {
    const chain = new RecordingEventsChain();
    installVault(chain, {
      organizer: ORG,
      phase: 2, // Completed
      contribution: c,
      roster: [ORG, BOB, CAROL],
      size: 3,
      currentRound: 0,
      order: [ORG, BOB, CAROL],
      deadlines: [NOW - 300, NOW - 200, NOW - 100],
    });
    // Round 1: settled, payout released (event present).
    // Round 2: settled, total = 2c, payoutOwed = 0 ONLY because C-01 netted it away (no PayoutReleased event).
    // Round 3: settled, total = 2c, payoutOwed = 2c (unreleased).
    chain.setView(VAULT, "round_info", (cd) => {
      const r = Number(cd[0]);
      if (r === 1) {
        return roundInfoFelts({
          opensAt: NOW - 400,
          recipient: ORG,
          requiredPayers: 2,
          payers: 2,
          total: c * BigInt(2),
          settled: true,
          payoutOwed: BigInt(0),
        });
      }
      if (r === 2) {
        return roundInfoFelts({
          opensAt: NOW - 300,
          recipient: BOB,
          requiredPayers: 2,
          payers: 2,
          total: c * BigInt(2),
          settled: true,
          payoutOwed: BigInt(0),
        });
      }
      return roundInfoFelts({
        opensAt: NOW - 200,
        recipient: CAROL,
        requiredPayers: 2,
        payers: 2,
        total: c * BigInt(2),
        settled: true,
        payoutOwed: c * BigInt(2),
      });
    });
    chain.events = [
      { fromAddress: VAULT, keys: [selector("PayoutReleased"), "0x1"], data: [ORG, "0x1e8480", "0x0"] },
      // Unrelated contract emitting PayoutReleased for round 2 must be ignored.
      { fromAddress: "0xdead", keys: [selector("PayoutReleased"), "0x2"], data: [BOB, "0x1e8480", "0x0"] },
    ];

    const config: ChainConfig = { ...TEST_CONFIG, network: "sepolia", deployBlock: 18_866_511 };
    const { service } = makeService(chain, null, { config });
    const d = await service.readDetails(VAULT, null);

    // Single bounded event scan (no per-round RPC loop).
    expect(chain.eventFilters).toHaveLength(1);
    expect(chain.eventFilters[0]?.fromBlock).toBe(18_866_511);

    expect(d.rounds[0].payoutReleased).toBe(true);
    expect(d.rounds[1].payoutReleased).toBe(false); // C-01 full netting: NOT released
    expect(d.rounds[2].payoutReleased).toBe(false);
  });

  it("keeps R4 behaviour: a round whose payoutOwed grows via C-01 after an earlier release stays unreleased", async () => {
    const chain = new RecordingEventsChain();
    installVault(chain, {
      organizer: ORG,
      phase: 1,
      contribution: c,
      roster: [ORG, BOB],
      size: 2,
      currentRound: 2,
      order: [ORG, BOB],
      deadlines: [NOW - 200, NOW - 100],
    });
    chain.setView(VAULT, "round_info", (cd) =>
      Number(cd[0]) === 1
        ? roundInfoFelts({
            opensAt: NOW - 300,
            recipient: ORG,
            requiredPayers: 1,
            payers: 1,
            total: c,
            settled: true,
            payoutOwed: c, // grew again via C-01 after an earlier release
          })
        : roundInfoFelts({
            opensAt: NOW - 200,
            recipient: BOB,
            requiredPayers: 1,
            payers: 1,
            total: c,
            settled: true,
            payoutOwed: BigInt(0),
          })
    );
    chain.events = [
      { fromAddress: VAULT, keys: [selector("PayoutReleased"), "0x1"], data: [ORG, "0xf4240", "0x0"] },
    ];
    const { service } = makeService(chain, null);
    const d = await service.readDetails(VAULT, null);
    const r1 = d.rounds[0];
    expect(r1.settled).toBe(true);
    expect(BigInt(r1.payoutOwed)).toBe(c);
    expect(r1.payoutReleased).toBe(false);
    // Matches HomeDashboard's unreleasedRounds filter.
    const unreleased = d.rounds.filter(
      (r) => r.settled && !r.payoutReleased && BigInt(r.payoutOwed) > BigInt(0)
    );
    expect(unreleased.map((r) => r.round)).toEqual([1]);
  });

  it("never scans from block 0 on Sepolia when no lower bound exists, and reports unknown (R5-C-01)", async () => {
    const chain = new RecordingEventsChain();
    installVault(chain, {
      organizer: ORG,
      phase: 2,
      contribution: c,
      roster: [ORG, BOB],
      size: 2,
      currentRound: 0,
      order: [ORG, BOB],
      deadlines: [NOW - 200, NOW - 100],
    });
    chain.setView(VAULT, "round_info", () =>
      roundInfoFelts({
        opensAt: NOW - 300,
        recipient: ORG,
        requiredPayers: 1,
        payers: 1,
        total: c,
        settled: true,
        payoutOwed: BigInt(0),
      })
    );
    chain.events = [
      { fromAddress: VAULT, keys: [selector("PayoutReleased"), "0x1"], data: [ORG, "0xf4240", "0x0"] },
    ];
    const sepoliaNoBound: ChainConfig = { ...TEST_CONFIG, network: "sepolia", deployBlock: undefined };
    const { service } = makeService(chain, null, { config: sepoliaNoBound });
    const d = await service.readDetails(VAULT, null);
    expect(chain.eventFilters).toHaveLength(0);
    expect(d.rounds[0].payoutReleased).toBeNull();
    expect(d.circle.eventHistoryAvailable).toBe(false);
  });
});

// ---------------------------------------------------------------- X-01

describe("X-01: monotonic issued_at per service instance", () => {
  it("upgrades a counterfactual claim in the same wall-clock second without hitting 409, while replay guard stays strict", async () => {
    const chain = new FakeChain();
    chain.addAccount(ORG, ORG_KEY);
    installVault(chain, { organizer: ORG, roster: [ORG] });

    const { service, store, keyring } = makeService(chain, null, { now: () => NOW });

    // Organizer registers the circle metadata.
    const inviteCode = "secret-invite-code-r5";
    const orgSigner = new FakeSigner(ORG, chain, ORG_KEY);
    const registerFields = {
      name: "Monotonic Circle",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(inviteCode),
      organizerName: "Alice",
    };
    const regTd = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "register",
      vault: VAULT,
      fields: registerFields,
      issuedAt: NOW - 5,
    });
    await new InProcessMetadataClient({
      config: TEST_CONFIG,
      rpc: chain,
      store,
      now: () => NOW,
    }).register({
      vault: VAULT,
      ...registerFields,
      address: normalizeFelt(ORG),
      issuedAt: NOW - 5,
      signature: signTyped(regTd, ORG, ORG_KEY),
    });

    // Bob's account is NOT deployed yet; executing request_join deploys it.
    const currentSigner = new FakeSigner(BOB, chain, BOB_KEY, () => {
      chain.addAccount(BOB, BOB_KEY);
    });
    const bobService = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => currentSigner,
      metadata: new InProcessMetadataClient({
        config: TEST_CONFIG,
        rpc: chain,
        store,
        now: () => NOW,
      }),
      keyring,
      now: () => NOW, // frozen wall-clock second!
    });
    keyring.set(VAULT, inviteCode);

    // requestJoin signs claim #1 (unverified, issued_at = NOW), runs request_join
    // (deploying BOB), then signs claim #2 in the SAME wall-clock second (issued_at = NOW + 1).
    await bobService.requestJoin(VAULT, { address: BOB, displayName: "Bob" });
    // XCF-6 (round 5): the post-join name re-claim runs detached; wait for it here.
    await bobService.pendingNameReclaimForTests();

    const rec = await store.get(VAULT);
    const bobClaim = rec?.claims[normalizeFelt(BOB)];
    expect(bobClaim?.verified).toBe(true);
    expect(bobClaim?.source).toBe("signature");
    expect(bobClaim?.issuedAt).toBe(NOW + 1);

    // Server-side replay guard is NOT weakened: replaying issued_at <= NOW + 1 returns 409.
    const replayFields = { displayName: "Bob", inviteCodeHash: await sha256Hex(inviteCode) };
    const replayTd = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "claim",
      vault: VAULT,
      fields: replayFields,
      issuedAt: NOW + 1,
    });
    const replay = await handleClaim(
      VAULT,
      {
        address: normalizeFelt(BOB),
        inviteCode,
        displayName: "Bob",
        issuedAt: NOW + 1,
        signature: signTyped(replayTd, BOB, BOB_KEY),
      },
      { config: TEST_CONFIG, rpc: chain, store, now: () => NOW }
    );
    expect(replay.status).toBe(409);
    // Silence unused-var lint on currentSigner/orgSigner/service
    expect(currentSigner.address).toBe(BOB);
    expect(orgSigner.address).toBe(ORG);
    expect(service).toBeDefined();
  });
});

// ---------------------------------------------------------------- X-03

describe("X-03: alreadyPaidResult reports real round state or unknown, with accurate toast", () => {
  const c = BigInt(1_000_000);

  function setupLostReceipt(opts: {
    config?: ChainConfig;
    afterLandingInfo?: () => string[];
    events?: ChainEvent[];
  }) {
    const chain = new RecordingEventsChain();
    installVault(chain, { organizer: ORG, phase: 1, contribution: c, currentRound: 1, size: 2 });
    let landed = false;
    chain.setView(VAULT, "round_info", () => {
      if (!landed) {
        return roundInfoFelts({
          recipient: CAROL,
          requiredPayers: 1,
          payers: 0,
          total: BigInt(0),
        });
      }
      if (opts.afterLandingInfo) return opts.afterLandingInfo();
      return roundInfoFelts({
        recipient: CAROL,
        requiredPayers: 1,
        payers: 1,
        total: c,
        settled: true,
        payoutOwed: BigInt(0),
      });
    });
    chain.setView(VAULT, "has_paid", () => [landed ? "0x1" : "0x0"]);
    chain.events = opts.events ?? [];
    chain.waitForTransaction = async () => {
      landed = true;
      throw new Error("fetch failed");
    };
    const signer = new FakeSigner(BOB, chain);
    const { service } = makeService(chain, signer, { config: opts.config });
    return { chain, signer, service };
  }

  it("reports settled + released and replaces the failed toast when the landed bundle released the pot", async () => {
    const { service } = setupLostReceipt({
      events: [
        { fromAddress: VAULT, keys: [selector("PayoutReleased"), "0x1"], data: [CAROL, "0xf4240", "0x0"] },
      ],
    });
    const seen: TxEvent[] = [];
    const off = txStatusBus.subscribe((e) => seen.push(e));
    const res = await service.payContribution(VAULT, 1, BOB);
    off();

    expect(res.alreadyOnChain).toBe(true);
    expect(res.roundSettled).toBe(true);
    expect(res.payoutReleased).toBe(true);

    // R5-C-02: the failed toast for our hash stays; a separate hash-less notice follows.
    const last = seen[seen.length - 1];
    const failed = seen.find((e) => e.status === "failed");
    expect(seen.some((e) => e.status === "confirmed")).toBe(false);
    expect(failed?.transactionHash).toBeDefined();
    expect(last.status).toBe("recorded");
    expect(last.id).not.toBe(failed?.id);
    expect(last.transactionHash).toBeUndefined();
    expect(last.settlement).toBe("settled");
    expect(last.release).toBe("released");
  });

  it("reports settled + NOT released when C-01 full netting left payoutOwed == 0 with no PayoutReleased event", async () => {
    const { service } = setupLostReceipt({ events: [] });
    const seen: TxEvent[] = [];
    const off = txStatusBus.subscribe((e) => seen.push(e));
    const res = await service.payContribution(VAULT, 1, BOB);
    off();

    expect(res.alreadyOnChain).toBe(true);
    expect(res.roundSettled).toBe(true);
    expect(res.payoutReleased).toBe(false);
    expect(seen[seen.length - 1].status).toBe("recorded");
    expect(seen[seen.length - 1].settlement).toBe("settled");
    expect(seen[seen.length - 1].release).toBe("notReleased");
  });

  it("reports unknown (undefined, not false) when reading round_info after landing fails", async () => {
    const { service } = setupLostReceipt({
      afterLandingInfo: () => {
        throw new Error("429 Too Many Requests");
      },
    });
    const seen: TxEvent[] = [];
    const off = txStatusBus.subscribe((e) => seen.push(e));
    const res = await service.payContribution(VAULT, 1, BOB);
    off();

    expect(res.alreadyOnChain).toBe(true);
    expect(res.roundSettled).toBeUndefined();
    expect(res.payoutReleased).toBeUndefined();
    expect(seen[seen.length - 1].status).toBe("recorded");
    expect(seen[seen.length - 1].settlement).toBe("unknown");
    expect(seen[seen.length - 1].release).toBeUndefined();
  });

  it("reports payoutReleased as unknown on Sepolia when no bounded block exists (never scans from 0)", async () => {
    const sepoliaNoBound: ChainConfig = { ...TEST_CONFIG, network: "sepolia", deployBlock: undefined };
    const { chain, service } = setupLostReceipt({
      config: sepoliaNoBound,
      events: [
        { fromAddress: VAULT, keys: [selector("PayoutReleased"), "0x1"], data: [CAROL, "0xf4240", "0x0"] },
      ],
    });
    const spy = vi.spyOn(chain, "getEvents");
    const res = await service.payContribution(VAULT, 1, BOB);
    expect(spy).not.toHaveBeenCalled();
    expect(res.alreadyOnChain).toBe(true);
    expect(res.roundSettled).toBe(true);
    expect(res.payoutReleased).toBeUndefined();
  });
});
