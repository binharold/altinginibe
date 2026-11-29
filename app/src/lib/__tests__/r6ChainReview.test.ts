/**
 * R6 independent review of the R5-C-01/02/03 chain-service fixes
 * (docs/reviews/R6-chain-fixes-review.md). One block per finding fixed in review.
 */
import { describe, expect, it } from "vitest";
import enMessages from "../../../messages/en.json";
import {
  KNOWN_FACTORY_DEPLOYMENTS,
  normalizeFelt,
  readChainConfig,
  type ChainConfig,
} from "../chain/config";
import { contributionStatusKey, releaseUnknownRounds } from "../chain/historyStatus";
import { MemoryInviteKeyring } from "../chain/keyring";
import type { ChainEvent, EventScan } from "../chain/rpc";
import { StarknetCircleService } from "../chain/starknetCircleService";
import type { CircleMetadataClient, CircleMetadataView, ClaimBody } from "../metadata/types";
import type { RoundState } from "../types";
import { FakeChain, FakeSigner, installVault, selector, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const DAVE = "0xda7e";
const NOW = 1_900_000_000;
const CODE = "0123456789abcdef0123456789abcdef";
const SEPOLIA_FACTORY = KNOWN_FACTORY_DEPLOYMENTS[0].factoryAddress;
const KNOWN_BLOCK = KNOWN_FACTORY_DEPLOYMENTS[0].deployBlock;

const SEPOLIA_ENV = {
  NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
  NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.example/sepolia",
  NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: SEPOLIA_FACTORY,
  NEXT_PUBLIC_USDC_TOKEN_ADDRESS: "0x0def",
  NEXT_PUBLIC_VAULT_CLASS_HASH: "0x0123",
};

class RecordingEventsChain extends FakeChain {
  fromBlocks: Array<number | undefined> = [];
  override async getEvents(filter?: { fromBlock?: number }): Promise<EventScan> {
    this.fromBlocks.push(filter?.fromBlock);
    return { events: this.events, truncated: this.eventsTruncated };
  }
}

function readService(chain: FakeChain, config: ChainConfig) {
  const metadata: CircleMetadataClient = {
    register: async () => undefined,
    view: async () => null,
    addInviteCode: async () => undefined,
    claim: async () => ({ verified: true }),
  };
  return new StarknetCircleService({
    config,
    rpc: chain,
    getSigner: () => null,
    metadata,
    keyring: new MemoryInviteKeyring(),
    now: () => NOW,
  });
}

function metaView(fromBlock: unknown): CircleMetadataView {
  return {
    vault: VAULT,
    name: "Our susu",
    homeTimezone: "UTC",
    localTime: "12:00",
    organizer: ORG,
    fromBlock: fromBlock as number,
    claims: [],
  };
}

// ---------------------------------------------------------------- R6-01

describe("R6-01: the scan bound for the known Sepolia factory can only move earlier", () => {
  it("caps an explicit value later than the verified deploy block", () => {
    expect(
      readChainConfig({ ...SEPOLIA_ENV, NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: "18866611" })?.deployBlock
    ).toBe(KNOWN_BLOCK);
  });

  it("an explicit 0 does not disable the bound (would hide every event)", () => {
    expect(
      readChainConfig({ ...SEPOLIA_ENV, NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: "0" })?.deployBlock
    ).toBe(KNOWN_BLOCK);
    expect(
      readChainConfig({ ...SEPOLIA_ENV, NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: "000" })?.deployBlock
    ).toBe(KNOWN_BLOCK);
  });

  it("an explicit earlier value still wins; empty/whitespace means the default", () => {
    expect(
      readChainConfig({ ...SEPOLIA_ENV, NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: "18000000" })?.deployBlock
    ).toBe(18000000);
    for (const blank of ["", "   "]) {
      expect(
        readChainConfig({ ...SEPOLIA_ENV, NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: blank })?.deployBlock
      ).toBe(KNOWN_BLOCK);
    }
  });

  it("negative, hex, decimal and non-numeric values fail closed", () => {
    for (const bad of ["-1", "0x11fe0cf", "1.5", "1e7", "abc", "18866511abc"]) {
      expect(() =>
        readChainConfig({ ...SEPOLIA_ENV, NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: bad })
      ).toThrow(/NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK/);
    }
  });

  it("other factories and devnet keep the explicit value unchanged", () => {
    expect(
      readChainConfig({
        ...SEPOLIA_ENV,
        NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: "0x0abc",
        NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: "19000000",
      })?.deployBlock
    ).toBe(19000000);
    expect(
      readChainConfig({
        ...SEPOLIA_ENV,
        NEXT_PUBLIC_STARKNET_NETWORK: "devnet",
        NEXT_PUBLIC_STARKNET_RPC_URL: "http://127.0.0.1:5050/rpc",
        NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK: "19000000",
      })?.deployBlock
    ).toBe(19000000);
  });

  it("malformed metadata fromBlock never scans from 0 or hides events", async () => {
    const config: ChainConfig = { ...TEST_CONFIG, network: "sepolia", deployBlock: KNOWN_BLOCK };
    for (const bad of [0, -5, Number.NaN, 1.5, "18866000", "0x10"]) {
      const chain = new RecordingEventsChain();
      installVault(chain, { organizer: ORG, phase: 0, roster: [ORG] });
      chain.events = [{ fromAddress: VAULT, keys: [selector("JoinRequested"), DAVE], data: [] }];
      const d = await readService(chain, config).readDetails(VAULT, metaView(bad));
      expect(chain.fromBlocks).toEqual([KNOWN_BLOCK]);
      expect(d.members.some((m) => m.status === "pending")).toBe(true);
    }
    // A later metadata value cannot move the bound past the factory block.
    const chain = new RecordingEventsChain();
    installVault(chain, { organizer: ORG, phase: 0, roster: [ORG] });
    await readService(chain, config).readDetails(VAULT, metaView(KNOWN_BLOCK + 1000));
    expect(chain.fromBlocks).toEqual([KNOWN_BLOCK]);
  });

  it("Sepolia without any bound and malformed metadata: history unavailable, no scan", async () => {
    const config: ChainConfig = { ...TEST_CONFIG, network: "sepolia", deployBlock: undefined };
    const chain = new RecordingEventsChain();
    installVault(chain, { organizer: ORG, phase: 0, roster: [ORG] });
    const d = await readService(chain, config).readDetails(VAULT, metaView("12"));
    expect(chain.fromBlocks).toEqual([]);
    expect(d.circle.eventHistoryAvailable).toBe(false);
  });
});

// ---------------------------------------------------------------- R6-02 / R6-03 / R6-04

describe("R6-02/03/04: signed metadata writes never hang", () => {
  function harness(opts: {
    clock: { now: number };
    onClaim: (body: ClaimBody) => Promise<{ verified: boolean }>;
    advanceOnSleep?: boolean;
    slotWaitTimeoutMs?: number;
  }) {
    const chain = new FakeChain();
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, CODE);
    keyring.set("0x7777", CODE);
    const sleeps: number[] = [];
    const svc = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => new FakeSigner(BOB, chain, BOB_KEY),
      metadata: {
        register: async () => undefined,
        view: async () => null,
        addInviteCode: async () => undefined,
        claim: (_vault, body) => opts.onClaim(body),
      },
      keyring,
      now: () => opts.clock.now,
      sleep: async (ms) => {
        sleeps.push(ms);
        if (opts.advanceOnSleep !== false) opts.clock.now += Math.ceil(ms / 1000);
      },
      slotWaitTimeoutMs: opts.slotWaitTimeoutMs,
    });
    return { svc, sleeps };
  }

  it("R6-02: a clock moved back by an hour does not make the next write wait an hour", async () => {
    const clock = { now: NOW };
    const sent: number[] = [];
    const { svc, sleeps } = harness({
      clock,
      onClaim: async (b) => {
        sent.push(b.issuedAt);
        return { verified: true };
      },
    });
    await svc.claimName(VAULT, "Bob");
    clock.now = NOW - 3600; // device clock corrected backwards
    await svc.claimName(VAULT, "Bob");
    expect(sleeps).toEqual([]);
    expect(sent).toEqual([NOW, NOW - 3600]); // the server's replay check decides
  });

  it("R6-02: a burst still reaches +600 s and waits at most about one second per write", async () => {
    const clock = { now: NOW };
    const leads: number[] = [];
    const { svc, sleeps } = harness({
      clock,
      onClaim: async (b) => {
        leads.push(b.issuedAt - clock.now);
        return { verified: true };
      },
    });
    for (let i = 0; i < 602; i += 1) await svc.claimName(VAULT, "Bob");
    expect(Math.max(...leads)).toBe(600);
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeLessThanOrEqual(1000);
  });

  it("R6-02: a clock that never advances fails after bounded waits instead of spinning", async () => {
    const clock = { now: NOW };
    let accepted = 0;
    const { svc, sleeps } = harness({
      clock,
      advanceOnSleep: false,
      onClaim: async () => {
        accepted += 1;
        return { verified: true };
      },
    });
    for (let i = 0; i < 601; i += 1) await svc.claimName(VAULT, "Bob");
    await expect(svc.claimName(VAULT, "Bob")).rejects.toThrow(/clock is not advancing/);
    expect(sleeps).toHaveLength(3);
    expect(accepted).toBe(601);
    // The slot is not left blocked: once the clock moves, writes resume.
    clock.now += 2;
    await svc.claimName(VAULT, "Bob");
    expect(accepted).toBe(602);
  });

  it("R6-03: a write that never settles blocks its slot only up to the cap", async () => {
    const clock = { now: NOW };
    const sent: number[] = [];
    const { svc } = harness({
      clock,
      slotWaitTimeoutMs: 20,
      onClaim: (b) => {
        sent.push(b.issuedAt);
        // The first request hangs forever (e.g. a wallet prompt that never answers).
        return sent.length === 1 ? new Promise(() => undefined) : Promise.resolve({ verified: true });
      },
    });
    // claimName hashes with WebCrypto before entering the slot, so either caller may
    // take the slot first (and get the hanging request). Whichever is second must settle.
    const calls = [svc.claimName(VAULT, "Bob"), svc.claimName(VAULT, "Bob")];
    await expect(Promise.any(calls)).resolves.toEqual({ verified: true });
    expect(sent).toEqual([NOW, NOW + 1]); // still strictly increasing
  });

  it("R6-04: per-slot issued_at state is pruned once the clock passes it", async () => {
    const clock = { now: NOW };
    const { svc } = harness({ clock, onClaim: async () => ({ verified: true }) });
    await svc.claimName(VAULT, "Bob");
    await svc.claimName("0x7777", "Bob");
    const internals = svc as unknown as {
      lastIssuedAt: Map<string, number>;
      slotQueues: Map<string, Promise<unknown>>;
    };
    expect(internals.lastIssuedAt.size).toBe(2);
    clock.now += 5;
    await svc.claimName(VAULT, "Bob");
    expect(internals.lastIssuedAt.size).toBe(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(internals.slotQueues.size).toBe(0);
  });
});

// ---------------------------------------------------------------- R6-05

describe("R6-05: unknown history never renders as on time, released or empty", () => {
  const plain = { memberLeft: false, isRecipient: false };

  it("a paid contribution with unknown late flag is not 'Paid'", () => {
    expect(contributionStatusKey({ paid: true, late: null }, plain)).toBe("statusPaidLateUnknown");
    // Anything that is not an explicit boolean is treated as unknown (fail safe).
    expect(
      contributionStatusKey({ paid: true, late: undefined as unknown as null }, plain)
    ).toBe("statusPaidLateUnknown");
    expect(contributionStatusKey({ paid: true, late: false }, plain)).toBe("statusPaid");
    expect(contributionStatusKey({ paid: true, late: true }, plain)).toBe("statusPaidLate");
  });

  it("unpaid, left and recipient states are unchanged", () => {
    expect(contributionStatusKey({ paid: false, late: false }, plain)).toBe("statusUnpaid");
    expect(contributionStatusKey({ paid: false, late: null }, plain)).toBe("statusUnpaid");
    expect(contributionStatusKey({ paid: false, late: true }, plain)).toBe("statusLate");
    expect(contributionStatusKey(undefined, plain)).toBe("statusUnpaid");
    expect(contributionStatusKey({ paid: true, late: null }, { ...plain, memberLeft: true })).toBe(
      "statusLeft"
    );
    expect(contributionStatusKey({ paid: true, late: null }, { ...plain, isRecipient: true })).toBe(
      "statusRecipient"
    );
  });

  it("only null payout releases are listed as unknown", () => {
    const r = (round: number, payoutReleased: boolean | null) =>
      ({ round, payoutReleased }) as RoundState;
    expect(releaseUnknownRounds([r(1, true), r(2, null), r(3, false)]).map((x) => x.round)).toEqual([
      2,
    ]);
  });

  it("every status, history and toast key exists in en.json (including dynamic toast keys)", () => {
    const en = enMessages as unknown as Record<string, Record<string, unknown>>;
    for (const key of [
      "statusPaidLateUnknown",
      "statusPaid",
      "statusPaidLate",
      "statusLate",
      "statusUnpaid",
      "statusLeft",
      "statusRecipient",
      "historyUnavailableTitle",
      "historyUnavailableBody",
      "payoutReleaseUnknown",
    ]) {
      expect(typeof en.home[key], key).toBe("string");
    }
    expect(typeof en.forming.pendingRequestsUnavailable).toBe("string");
    const tx = en.tx as Record<string, Record<string, string> | string>;
    expect(typeof tx.alreadyRecorded).toBe("string");
    for (const s of ["settled", "open", "unknown"]) {
      expect(typeof (tx.settlement as Record<string, string>)[s], s).toBe("string");
    }
    for (const s of ["released", "notReleased", "unknown"]) {
      expect(typeof (tx.release as Record<string, string>)[s], s).toBe("string");
    }
    // The "recorded" notice must not reuse the confirmation wording.
    expect(tx.alreadyRecorded).not.toMatch(/Transaction confirmed/i);
  });

  it("devnet history stays available; malformed metadata on devnet does not disable it", async () => {
    const chain = new RecordingEventsChain();
    installVault(chain, { organizer: ORG, phase: 0, roster: [ORG] });
    const d = await readService(chain, TEST_CONFIG).readDetails(VAULT, metaView(-1));
    expect(d.circle.eventHistoryAvailable).toBe(true);
    expect(normalizeFelt(d.circle.id)).toBe(normalizeFelt(VAULT));
  });
});

describe("R6-06: devnet never forwards a malformed fromBlock to the RPC", () => {
  it("negative / non-integer metadata fromBlock scans from genesis on devnet", async () => {
    for (const bad of [-1, 0, 2.5]) {
      const chain = new RecordingEventsChain();
      installVault(chain, { organizer: ORG, phase: 0, roster: [ORG] });
      await readService(chain, TEST_CONFIG).readDetails(VAULT, metaView(bad));
      expect(chain.fromBlocks).toEqual([undefined]);
    }
  });
});
