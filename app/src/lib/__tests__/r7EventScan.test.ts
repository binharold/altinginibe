/**
 * R7 D-6: the bounded event scan reports truncation explicitly, and every consumer
 * (chain guard, chain service, UI notice model, stats) treats truncated history as
 * incomplete. Also R7 D-8: DEFAULT_CIRCLE_ID moved to circleRules.ts.
 */
import type { RpcProvider } from "starknet";
import { describe, expect, it } from "vitest";
import enMessages from "../../../messages/en.json";
import {
  DEFAULT_CIRCLE_ID as RULES_DEFAULT_ID,
  eventHistoryNotice,
} from "../circleRules";
import { MemoryInviteKeyring } from "../chain/keyring";
import { txStatusBus, type TxEvent } from "../chain/signer";
import {
  createChainRpc,
  EVENT_SCAN_CHUNK_SIZE,
  EVENT_SCAN_MAX_PAGES,
  withChainGuard,
  type EventScan,
} from "../chain/rpc";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { SN_MAIN_CHAIN_ID } from "../contract/network";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import type { CircleMetadataClient } from "../metadata/types";
import { computeOnChainStats } from "../stats";
import {
  CHAIN_ID,
  FakeChain,
  FakeSigner,
  felt,
  installVault,
  roundInfoFelts,
  selector,
  TEST_CONFIG,
  VAULT,
} from "./fakeChain";

const ORG = "0xa11ce";
const BOB = "0xb0b";
const DAVE = "0xda7e";
const C = BigInt(1_000_000);

type PageRequest = { continuation_token?: string; chunk_size?: number };

/** Minimal stand-in for starknet.js RpcProvider.getEvents with scripted pages. */
function fakeProvider(
  pages: (req: PageRequest, n: number) => { token?: string; count: number },
) {
  const requests: PageRequest[] = [];
  const provider = {
    async getEvents(req: PageRequest) {
      requests.push(req);
      const { token, count } = pages(req, requests.length);
      return {
        events: Array.from({ length: count }, (_, i) => ({
          from_address: VAULT,
          keys: [selector("Contributed"), felt(requests.length), felt(i + 1)],
          data: ["0x1", "0x0"],
          block_number: requests.length,
        })),
        continuation_token: token,
      };
    },
  };
  return { rpc: createChainRpc(provider as unknown as RpcProvider), requests };
}

describe("D-6: ChainRpc.getEvents reports truncation", () => {
  it("a provider that always returns a continuation token stops after 50 pages with truncated=true", async () => {
    const { rpc, requests } = fakeProvider((_req, n) => ({
      token: `page-${n}`,
      count: 2,
    }));
    const scan = await rpc.getEvents({
      address: VAULT,
      keys: [[selector("Contributed")]],
    });
    expect(EVENT_SCAN_MAX_PAGES).toBe(50);
    expect(EVENT_SCAN_CHUNK_SIZE).toBe(500);
    expect(requests).toHaveLength(50);
    expect(scan.truncated).toBe(true);
    expect(scan.events).toHaveLength(100);
    // Continuation tokens are forwarded page to page; no 51st request.
    expect(requests[1].continuation_token).toBe("page-1");
    expect(requests.every((r) => r.chunk_size === 500)).toBe(true);
  });

  it("a normal scan that ends with no token is complete (truncated=false)", async () => {
    const { rpc, requests } = fakeProvider((_req, n) => ({
      token: n < 3 ? `t${n}` : undefined,
      count: 5,
    }));
    const scan = await rpc.getEvents({
      address: VAULT,
      keys: [[selector("Contributed")]],
    });
    expect(requests).toHaveLength(3);
    expect(scan.truncated).toBe(false);
    expect(scan.events).toHaveLength(15);
  });

  it("ending exactly on page 50 without a token is complete, and an empty token ends the scan", async () => {
    const exact = fakeProvider((_req, n) => ({
      token: n < 50 ? `t${n}` : undefined,
      count: 1,
    }));
    const scan = await exact.rpc.getEvents({ address: VAULT, keys: [] });
    expect(exact.requests).toHaveLength(50);
    expect(scan.truncated).toBe(false);

    const empty = fakeProvider(() => ({ token: "", count: 1 }));
    const scan2 = await empty.rpc.getEvents({ address: VAULT, keys: [] });
    expect(empty.requests).toHaveLength(1);
    expect(scan2.truncated).toBe(false);
  });

  it("XR4-6: empty pages carrying a continuation token keep paging until a final page with events", async () => {
    const { rpc, requests } = fakeProvider((_req, n) =>
      n <= 3 ? { token: `empty-${n}`, count: 0 } : { token: undefined, count: 4 },
    );
    const scan = await rpc.getEvents({
      address: VAULT,
      keys: [[selector("Contributed")]],
    });
    expect(requests).toHaveLength(4);
    expect(scan.truncated).toBe(false);
    expect(scan.events).toHaveLength(4);
  });

  it("XR4-6: a mid-scan provider error rejects getEvents and readDetails with no partial result", async () => {
    let calls = 0;
    const provider = {
      async getEvents() {
        calls += 1;
        if (calls === 3) throw new Error("RPC boom on page 3");
        return {
          events: [
            {
              from_address: VAULT,
              keys: [selector("Contributed"), felt(1), BOB],
              data: [felt(C), "0x0"],
              block_number: calls,
            },
          ],
          continuation_token: `p${calls}`,
        };
      },
    };
    const rpc = createChainRpc(provider as unknown as RpcProvider);
    await expect(
      rpc.getEvents({ address: VAULT, keys: [[selector("Contributed")]] }),
    ).rejects.toThrow("RPC boom on page 3");
    expect(calls).toBe(3);

    // readDetails must propagate the mid-scan rejection rather than showing partial history as complete.
    const chain = activeVault(false);
    chain.getEvents = () => rpc.getEvents({ address: VAULT, keys: [] });
    calls = 0;
    await expect(readService(chain).readDetails(VAULT, null)).rejects.toThrow(
      "RPC boom on page 3",
    );
  });

  it("withChainGuard passes the truncation flag through unchanged", async () => {
    const chain = new FakeChain();
    chain.events = [
      { fromAddress: VAULT, keys: [selector("JoinRequested"), DAVE], data: [] },
    ];
    chain.eventsTruncated = true;
    const guarded = withChainGuard(chain, "devnet");
    expect(await guarded.getChainId()).toBe(CHAIN_ID);
    const truncated = await guarded.getEvents({ address: VAULT, keys: [] });
    expect(truncated).toEqual({ events: chain.events, truncated: true });

    chain.eventsTruncated = false;
    expect(
      (await guarded.getEvents({ address: VAULT, keys: [] })).truncated,
    ).toBe(false);
  });

  it("withChainGuard still refuses mainnet before any event scan", async () => {
    const chain = new FakeChain();
    chain.getChainId = async () => SN_MAIN_CHAIN_ID;
    let scanned = false;
    chain.getEvents = async () => {
      scanned = true;
      return { events: [], truncated: false };
    };
    await expect(
      withChainGuard(chain, "sepolia").getEvents({ address: VAULT, keys: [] }),
    ).rejects.toThrow();
    expect(scanned).toBe(false);
  });
});

function readService(chain: FakeChain) {
  const metadata: CircleMetadataClient = {
    register: async () => undefined,
    view: async () => null,
    addInviteCode: async () => undefined,
    claim: async () => ({ verified: true }),
  };
  return new StarknetCircleService({
    config: TEST_CONFIG,
    rpc: chain,
    getSigner: () => null,
    metadata,
    keyring: new MemoryInviteKeyring(),
    now: () => chain.timestamp,
  });
}

/** Active circle: round 1 (recipient ORG) settled with nothing owed, BOB paid. */
function activeVault(truncated: boolean) {
  const chain = new FakeChain();
  installVault(chain, {
    organizer: ORG,
    phase: 1,
    contribution: C,
    roster: [ORG, BOB],
    size: 2,
    currentRound: 2,
    order: [ORG, BOB],
  });
  chain.setView(VAULT, "round_info", (cd) =>
    Number(BigInt(cd[0])) === 1
      ? roundInfoFelts({
          opensAt: chain.timestamp - 100,
          recipient: ORG,
          requiredPayers: 1,
          payers: 1,
          total: C,
          settled: true,
          payoutOwed: BigInt(0),
        })
      : roundInfoFelts({
          opensAt: chain.timestamp + 10_000,
          recipient: BOB,
          requiredPayers: 1,
          payers: 0,
          total: BigInt(0),
        }),
  );
  chain.setView(VAULT, "has_paid", (cd) => [
    Number(BigInt(cd[0])) === 1 ? "0x1" : "0x0",
  ]);
  // Neither the Contributed nor the PayoutReleased event of round 1 is in the scan.
  chain.events = [];
  chain.eventsTruncated = truncated;
  return chain;
}

describe("D-6: the chain service never treats truncated history as complete", () => {
  it("complete scan: flag false, missing events mean 'not late' and 'not released'", async () => {
    const d = await readService(activeVault(false)).readDetails(VAULT, null);
    expect(d.circle.eventHistoryAvailable).toBe(true);
    expect(d.circle.eventHistoryTruncated).toBe(false);
    expect(eventHistoryNotice(d.circle)).toBeNull();
    const bob = d.contributions.find((c) => c.round === 1 && c.member === BOB);
    expect(bob).toMatchObject({ paid: true, late: false });
    expect(d.rounds[0].payoutReleased).toBe(false);
  });

  it("truncated scan: flag true, missing late flag and release become unknown (null)", async () => {
    const d = await readService(activeVault(true)).readDetails(VAULT, null);
    expect(d.circle.eventHistoryAvailable).toBe(true);
    expect(d.circle.eventHistoryTruncated).toBe(true);
    expect(eventHistoryNotice(d.circle)).toBe("truncated");
    const bob = d.contributions.find((c) => c.round === 1 && c.member === BOB);
    // The full payer count proves payment, and the event-derived late flag remains unknown.
    expect(bob).toMatchObject({ paid: true, late: null });
    expect(d.rounds[0].payoutReleased).toBeNull();
    // Rounds the views settle stay definitive even when truncated.
    expect(d.rounds[1].payoutReleased).toBe(false);
  });

  it("truncated scan: events that were read still count (released and late are known)", async () => {
    const chain = activeVault(true);
    chain.events = [
      {
        fromAddress: VAULT,
        keys: [selector("Contributed"), felt(1), BOB],
        data: [felt(C), "0x1"],
      },
      {
        fromAddress: VAULT,
        keys: [selector("PayoutReleased"), felt(1)],
        data: [ORG, felt(C), "0x0"],
      },
    ];
    const d = await readService(chain).readDetails(VAULT, null);
    expect(d.circle.eventHistoryTruncated).toBe(true);
    expect(
      d.contributions.find((c) => c.round === 1 && c.member === BOB)?.late,
    ).toBe(true);
    expect(d.rounds[0].payoutReleased).toBe(true);
  });

  it("Forming: truncated join-request scan sets the flag and the panel notice condition", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG, phase: 0, roster: [ORG] });
    chain.events = [
      { fromAddress: VAULT, keys: [selector("JoinRequested"), DAVE], data: [] },
    ];
    chain.eventsTruncated = true;
    const d = await readService(chain).readDetails(VAULT, null);
    expect(d.members.some((m) => m.status === "pending")).toBe(true);
    expect(d.circle.eventHistoryTruncated).toBe(true);
    expect(eventHistoryNotice(d.circle)).toBe("truncated");
  });
});

describe("D-6: contribution receipt never reports 'not released' from a truncated scan", () => {
  /** Another device paid round 1 first; our bundle reverts with ALREADY_PAID (R5-C-02 path). */
  async function payAfterOtherDevice(truncated: boolean): Promise<TxEvent[]> {
    const chain = new FakeChain();
    installVault(chain, {
      organizer: ORG,
      phase: 1,
      contribution: C,
      currentRound: 1,
      size: 2,
    });
    chain.setView(VAULT, "round_info", () =>
      roundInfoFelts({
        recipient: ORG,
        requiredPayers: 1,
        payers: 1,
        total: C,
        settled: true,
        payoutOwed: BigInt(0),
      }),
    );
    chain.setView(VAULT, "has_paid", ["0x1"]);
    chain.events = [];
    chain.eventsTruncated = truncated;
    const signer = new FakeSigner(BOB, chain, "0x1234", (_calls, hash) => {
      chain.receipts.set(hash, {
        transactionHash: hash,
        executionStatus: "REVERTED",
        revertReason: "ALREADY_PAID",
        events: [],
      });
    });
    const svc = new StarknetCircleService({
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
    });
    const seen: TxEvent[] = [];
    const off = txStatusBus.subscribe((e) => seen.push(e));
    try {
      await svc.payContribution(VAULT, 1, BOB);
    } finally {
      off();
    }
    return seen.filter((e) => e.status === "recorded");
  }

  it("complete scan without PayoutReleased: notReleased", async () => {
    const recorded = await payAfterOtherDevice(false);
    expect(recorded.at(-1)?.release).toBe("notReleased");
  });

  it("truncated scan without PayoutReleased: unknown", async () => {
    const recorded = await payAfterOtherDevice(true);
    expect(recorded.at(-1)?.settlement).toBe("settled");
    expect(recorded.at(-1)?.release).toBe("unknown");
  });
});

describe("D-6: UI notice model and copy", () => {
  it("unavailable wins over truncated; mock circles (no flags) show nothing", () => {
    expect(
      eventHistoryNotice({
        eventHistoryAvailable: false,
        eventHistoryTruncated: true,
      }),
    ).toBe("unavailable");
    expect(
      eventHistoryNotice({
        eventHistoryAvailable: true,
        eventHistoryTruncated: true,
      }),
    ).toBe("truncated");
    expect(
      eventHistoryNotice({
        eventHistoryAvailable: true,
        eventHistoryTruncated: false,
      }),
    ).toBeNull();
    expect(eventHistoryNotice({})).toBeNull();
  });

  it("en.json has calm, accurate truncation copy for home and the Forming panel", () => {
    const home = enMessages.home as Record<string, string>;
    expect(home.historyTruncatedTitle).toBeTruthy();
    expect(home.historyTruncatedBody).toMatch(/not all of it could be loaded/);
    expect(home.historyTruncatedBody).toMatch(
      /read straight from the circle rules/,
    );
    const forming = enMessages.forming as Record<string, string>;
    expect(forming.pendingRequestsTruncated).toMatch(
      /join requests may be incomplete/,
    );
  });
});

describe("D-6: stats uses the explicit flag", () => {
  it("partial=true only when a scan reports truncated", async () => {
    const chain = new FakeChain();
    chain.events = [
      {
        fromAddress: TEST_CONFIG.factoryAddress,
        keys: [selector("CircleCreated"), ORG, VAULT],
        data: [],
        blockNumber: 5,
      },
    ];
    const opts = {
      rpc: chain,
      config: TEST_CONFIG,
      getLatestBlock: async () => ({
        blockNumber: 10,
        timestamp: 1_900_000_000,
      }),
    };
    expect((await computeOnChainStats(opts)).partial).toBe(false);
    chain.eventsTruncated = true;
    expect((await computeOnChainStats(opts)).partial).toBe(true);
  });

  it("a truncated factory scan alone, or a truncated vault scan alone, sets partial", async () => {
    for (const truncatedAt of [TEST_CONFIG.factoryAddress, VAULT]) {
      class PerAddressChain extends FakeChain {
        override async getEvents(filter?: {
          address: string;
        }): Promise<EventScan> {
          return {
            events: this.events,
            truncated: BigInt(filter?.address ?? 0) === BigInt(truncatedAt),
          };
        }
      }
      const chain = new PerAddressChain();
      chain.events = [
        {
          fromAddress: TEST_CONFIG.factoryAddress,
          keys: [selector("CircleCreated"), ORG, VAULT],
          data: [],
          blockNumber: 5,
        },
      ];
      const stats = await computeOnChainStats({
        rpc: chain,
        config: TEST_CONFIG,
        getLatestBlock: async () => ({
          blockNumber: 10,
          timestamp: 1_900_000_000,
        }),
      });
      expect(stats.partial, truncatedAt).toBe(true);
    }
  });
});

describe("D-8: DEFAULT_CIRCLE_ID lives in circleRules.ts", () => {
  it("mock.ts re-exports the same value and the demo circle still uses it", async () => {
    const mock = await import("../mock");
    expect(mock.DEFAULT_CIRCLE_ID).toBe(RULES_DEFAULT_ID);
    expect(RULES_DEFAULT_ID).toBe("our-circle-001");
    expect(await mock.circleService.getCircle(RULES_DEFAULT_ID)).not.toBeNull();
  });
});
