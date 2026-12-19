import { hash } from "starknet";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeFelt, readChainConfig } from "../chain/config";
import { CircleTxError, mapTxError, type TxErrorKey } from "../chain/errors";
import { MemoryInviteKeyring } from "../chain/keyring";
import { txStatusBus, type TxEvent } from "../chain/signer";
import {
  parseCircleCreated,
  predictNetPayout,
  RegistrationPendingError,
  StarknetCircleService,
} from "../chain/starknetCircleService";
import { CONTRACT_ERRORS } from "../contract/names";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { MetadataError, type CircleMetadataClient } from "../metadata/types";
import { generateProposalDeadlines, getSpacingBounds } from "../schedule";
import enMessages from "../../../messages/en.json";
import {
  FACTORY,
  FakeChain,
  FakeSigner,
  felt,
  installVault,
  roundInfoFelts,
  selector,
  TEST_CONFIG,
  TOKEN,
  VAULT,
  VAULT_CLASS,
} from "./fakeChain";

const ORG = "0xa11ce";
const BOB = "0xb0b";
const CAROL = "0xca201";

function makeService(chain: FakeChain, signer: FakeSigner | null) {
  const store = new MemoryMetadataStore();
  const keyring = new MemoryInviteKeyring();
  const service = new StarknetCircleService({
    config: TEST_CONFIG,
    rpc: chain,
    getSigner: () => signer,
    metadata: new InProcessMetadataClient({ config: TEST_CONFIG, rpc: chain, store, now: () => chain.timestamp }),
    keyring,
    now: () => chain.timestamp,
  });
  return { service, store, keyring };
}

describe("chain config", () => {
  it("returns null until every NEXT_PUBLIC chain variable is set and rejects bad hex", () => {
    expect(readChainConfig({ NEXT_PUBLIC_STARKNET_NETWORK: "devnet" })).toBeNull();
    const env = {
      NEXT_PUBLIC_STARKNET_NETWORK: "devnet",
      NEXT_PUBLIC_STARKNET_RPC_URL: "http://127.0.0.1:5050/rpc",
      NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: "0x0abc",
      NEXT_PUBLIC_USDC_TOKEN_ADDRESS: "0x0def",
      NEXT_PUBLIC_VAULT_CLASS_HASH: "0x0123",
    };
    expect(readChainConfig(env)).toMatchObject({ factoryAddress: "0xabc", vaultClassHash: "0x123" });
    expect(() => readChainConfig({ ...env, NEXT_PUBLIC_VAULT_CLASS_HASH: "abc" })).toThrow(/hex/);
    expect(() =>
      readChainConfig({
        ...env,
        NEXT_PUBLIC_USDC_TOKEN_ADDRESS:
          "0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8",
      })
    ).toThrow(/mainnet/i);
    expect(() => readChainConfig({ ...env, NEXT_PUBLIC_STARKNET_NETWORK: "mainnet" })).toThrow();
  });
});

describe("CircleCreated parsing", () => {
  const ev = (from: string, organizer: string, vault: string) => ({
    fromAddress: from,
    keys: [selector("CircleCreated"), organizer, vault],
    data: [],
  });

  it("reads the vault from exactly one factory event for this organizer", () => {
    expect(parseCircleCreated([ev(FACTORY, ORG, "0x0777")], FACTORY, ORG)).toBe("0x777");
  });

  it("rejects events from another emitter, another organizer, or ambiguous receipts", () => {
    expect(() => parseCircleCreated([ev("0xbad", ORG, "0x1")], FACTORY, ORG)).toThrow();
    expect(() => parseCircleCreated([ev(FACTORY, BOB, "0x1")], FACTORY, ORG)).toThrow();
    expect(() =>
      parseCircleCreated([ev(FACTORY, ORG, "0x1"), ev(FACTORY, ORG, "0x2")], FACTORY, ORG)
    ).toThrow();
    expect(() => parseCircleCreated([], FACTORY, ORG)).toThrow();
  });
});

describe("invite pin checks", () => {
  let chain: FakeChain;
  beforeEach(() => {
    chain = new FakeChain();
    installVault(chain, { organizer: ORG });
  });

  it("accepts a pinned, registered vault of our factory and token", async () => {
    const { service } = makeService(chain, null);
    expect(await service.verifyVault(VAULT)).toEqual({ ok: true, mode: "rotating" });
  });

  it.each([
    ["NOT_DEPLOYED", (c: FakeChain) => c.classHashes.delete(normalizeFelt(VAULT))],
    ["CLASS_MISMATCH", (c: FakeChain) => c.classHashes.set(normalizeFelt(VAULT), "0xdead")],
    ["NOT_REGISTERED", (c: FakeChain) => c.setView(FACTORY, "is_circle", ["0x0"])],
    ["FACTORY_MISMATCH", (c: FakeChain) => c.setView(VAULT, "factory", ["0xf00"])],
    ["TOKEN_MISMATCH", (c: FakeChain) => c.setView(VAULT, "token", ["0xf00"])],
  ] as const)("refuses %s", async (reason, mutate) => {
    mutate(chain);
    const { service } = makeService(chain, null);
    expect(await service.verifyVault(VAULT)).toEqual({ ok: false, reason });
    const lookup = await service.getCircleByInvite(VAULT, "a".repeat(32));
    expect(lookup).toEqual({ verifiedVault: false, validInviteCode: false, details: null });
  });

  it("refuses malformed addresses without any RPC call", async () => {
    const { service } = makeService(chain, null);
    expect(await service.verifyVault("not-an-address")).toEqual({
      ok: false,
      reason: "INVALID_ADDRESS",
    });
    expect(chain.reads).toHaveLength(0);
  });

  it("preserves temporary RPC and metadata errors for the invite retry screen", async () => {
    const { service, store } = makeService(chain, null);
    const invite = "a".repeat(32);
    const getClass = chain.getClassHashAt.bind(chain);
    chain.getClassHashAt = async () => { throw new Error("RPC timed out"); };
    await expect(service.getCircleByInvite(VAULT, invite)).rejects.toThrow("RPC timed out");
    chain.getClassHashAt = getClass;
    store.get = async () => { throw new Error("Store unavailable"); };
    await expect(service.getCircleByInvite(VAULT, invite)).rejects.toThrow("Store unavailable");
  });

  it("reports a wrong or missing invite code without details", async () => {
    const { service } = makeService(chain, null);
    expect(await service.getCircleByInvite(VAULT, null)).toMatchObject({
      verifiedVault: true,
      validInviteCode: false,
      details: null,
    });
    expect(await service.getCircleByInvite(VAULT, "b".repeat(32))).toMatchObject({
      verifiedVault: true,
      validInviteCode: false,
    });
  });
});

describe("phase-aware reads (F1-03)", () => {
  it("starts chain reads while off-chain metadata is still loading", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    const { service, store, keyring } = makeService(chain, null);
    keyring.set(VAULT, "a".repeat(32));
    const pendingMetadata = Promise.withResolvers<null>();
    store.get = () => pendingMetadata.promise;
    const loading = service.readDetails(VAULT);
    try {
      await vi.waitFor(() => {
        expect(chain.reads.some((call) => call.entrypoint === "config")).toBe(true);
      });
    } finally {
      pendingMetadata.resolve(null);
      await loading;
    }
  });

  it("surfaces pending requests only while Forming", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG, roster: [ORG] });
    chain.events = [{ fromAddress: VAULT, keys: [selector("JoinRequested"), BOB], data: [] }];
    const { service } = makeService(chain, null);

    const forming = await service.readDetails(VAULT, null);
    expect(forming.members.find((m) => m.status === "pending")?.address).toBe(normalizeFelt(BOB));
    expect(forming.members.find((m) => m.status === "pending")?.claimMatched).toBe(false);

    chain.setView(VAULT, "phase", ["0x1"]);
    chain.reads.length = 0;
    const active = await service.readDetails(VAULT, null);
    expect(active.members.some((m) => m.status === "pending")).toBe(false);
    expect(chain.reads.some((r) => r.entrypoint === "is_pending")).toBe(false);
  });

  it("maps phase tags and decodes rounds, net payout and late flags", async () => {
    const chain = new FakeChain();
    installVault(chain, {
      organizer: ORG,
      phase: 1,
      roster: [ORG, BOB],
      size: 2,
      currentRound: 2,
      orderVersion: 3,
      order: [ORG, BOB],
      deadlines: [1_900_100_000, 1_900_700_000],
    });
    chain.setView(VAULT, "round_info", (cd) =>
      Number(cd[0]) === 1
        ? roundInfoFelts({ opensAt: 1, recipient: ORG, requiredPayers: 1, payers: 1, total: BigInt(1_000_000), settled: true, payoutOwed: BigInt(0) })
        : roundInfoFelts({ opensAt: 1_900_100_000, deadline: 1_900_700_000, recipient: BOB, requiredPayers: 1, payers: 0, total: BigInt(0) })
    );
    chain.setView(VAULT, "has_paid", (cd) => [Number(cd[0]) === 1 && BigInt(cd[1]) === BigInt(BOB) ? "0x1" : "0x0"]);
    chain.events = [
      { fromAddress: VAULT, keys: [selector("Contributed"), "0x1", BOB], data: ["0xf4240", "0x1"] },
      { fromAddress: VAULT, keys: [selector("PayoutReleased"), "0x1"], data: [ORG, "0xf4240", "0x0"] },
    ];
    const { service } = makeService(chain, null);
    const d = await service.readDetails(VAULT, null);
    expect(d.circle.phase).toBe("Active");
    expect(d.circle.orderVersion).toBe(3);
    expect(d.rounds[0]).toMatchObject({ settled: true, payoutReleased: true, expectedPayers: 1 });
    expect(d.contributions.find((c) => c.round === 1)).toMatchObject({ paid: true, late: true });
    // The complete round needs no per-member reads and the next round is still closed.
    expect(chain.reads.filter((r) => r.entrypoint === "has_paid")).toEqual([]);
    expect(d.contributions.some((c) => c.round === 2)).toBe(false);

    // Arrears can mark a member paid even when the round was only partially funded.
    chain.setView(VAULT, "round_info", (cd) =>
      Number(cd[0]) === 1
        ? roundInfoFelts({ opensAt: 1, recipient: ORG, requiredPayers: 1, payers: 0, total: BigInt(0), settled: true })
        : roundInfoFelts({ opensAt: 1_900_100_000, recipient: BOB, requiredPayers: 1, payers: 0, total: BigInt(0) })
    );
    chain.events = [];
    const partial = await service.readDetails(VAULT, null);
    expect(partial.contributions.find((c) => c.round === 1)).toMatchObject({ paid: true });
    expect(chain.reads.filter((r) => r.entrypoint === "has_paid")).toHaveLength(1);
  });
});

describe("contribution bundles", () => {
  const c = BigInt(1_000_000);

  function setup(info: Parameters<typeof roundInfoFelts>[0], currentRound: number, owes = false) {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG, phase: 1, contribution: c, currentRound, size: 3 });
    chain.setView(VAULT, "round_info", roundInfoFelts(info));
    chain.setView(VAULT, "owes", [owes ? "0x1" : "0x0"]);
    return makeService(chain, new FakeSigner(BOB, chain)).service;
  }

  it("bundles release_payout only for the last payer of the head round", async () => {
    const last = await setup({ recipient: CAROL, requiredPayers: 2, payers: 1, total: c }, 2)
      .buildContributionCalls(VAULT, 2);
    expect(last.calls.map((x) => x.entrypoint)).toEqual(["approve", "contribute", "release_payout"]);
    expect(last.calls[0]).toEqual({ contractAddress: TOKEN, entrypoint: "approve", calldata: [VAULT, "1000000", "0"] });
    expect(last.calls[1].calldata).toEqual(["2"]);

    const notLast = await setup({ recipient: CAROL, requiredPayers: 3, payers: 1, total: c }, 2)
      .buildContributionCalls(VAULT, 2);
    expect(notLast.calls.map((x) => x.entrypoint)).toEqual(["approve", "contribute"]);

    // A later round that fills while an earlier one is still open waits: no release.
    const notHead = await setup({ recipient: CAROL, requiredPayers: 2, payers: 1, total: c }, 1)
      .buildContributionCalls(VAULT, 2);
    expect(notHead.includesRelease).toBe(false);
  });

  it("skips release when C-01 netting would leave nothing owed", async () => {
    // 2-member style: one payer, recipient owes round 1 -> net payout 0 -> NOTHING_OWED.
    const bundle = await setup({ recipient: CAROL, requiredPayers: 1, payers: 0, total: BigInt(0) }, 2, true)
      .buildContributionCalls(VAULT, 2);
    expect(bundle.includesRelease).toBe(false);
  });

  it("predicts the netted payout exactly", () => {
    expect(predictNetPayout(c * BigInt(3), c, 0)).toBe(c * BigInt(3));
    expect(predictNetPayout(c * BigInt(3), c, 1)).toBe(c * BigInt(2));
    expect(predictNetPayout(c * BigInt(2), c, 5)).toBe(BigInt(0));
    expect(predictNetPayout(BigInt(0), c, 1)).toBe(BigInt(0));
  });

  it("retries without the release when the bundled transaction fails", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG, phase: 1, contribution: c, currentRound: 1, size: 2 });
    chain.setView(VAULT, "round_info", roundInfoFelts({ recipient: CAROL, requiredPayers: 1, payers: 0, total: BigInt(0) }));
    const signer = new FakeSigner(BOB, chain);
    signer.nextFailure = new Error("Execution failed: 0x544f4b454e5f4641494c4544 ('TOKEN_FAILED')");
    const { service } = makeService(chain, signer);
    const result = await service.payContribution(VAULT, 1, BOB);
    expect(result.calls.map((x) => x.entrypoint)).toEqual(["approve", "contribute"]);
    expect(signer.executed).toHaveLength(1);
  });
});

describe("transaction errors and states", () => {
  it("maps every contract error from text and from its hex felt", () => {
    for (const name of Object.keys(CONTRACT_ERRORS)) {
      const hex = `0x${Buffer.from(name, "ascii").toString("hex")}`;
      expect(mapTxError(new Error(`Failure reason: ${hex}.`))).toBe(name);
      expect(mapTxError(new Error(`execution reverted: '${name}'`))).toBe(name);
    }
    expect(mapTxError(new Error("User rejected request"))).toBe("USER_REJECTED");
    expect(mapTxError(new Error("u256_sub Overflow"))).toBe("INSUFFICIENT_BALANCE");
    expect(mapTxError(new Error("fetch failed"))).toBe("NETWORK");
    expect(mapTxError(new Error("???"))).toBe("UNKNOWN");
  });

  it("has an English message for every error key", () => {
    const keys: TxErrorKey[] = [
      ...(Object.keys(CONTRACT_ERRORS) as TxErrorKey[]),
      "USER_REJECTED",
      "INSUFFICIENT_BALANCE",
      "NETWORK",
      "WRONG_ACCOUNT",
      "UNKNOWN",
    ];
    for (const k of keys) {
      expect((enMessages.txErrors as Record<string, string>)[k], k).toBeTruthy();
    }
  });

  it("emits pending then failed with the mapped key for a reverted receipt", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    const signer = new FakeSigner(BOB, chain, "0x1234", (_calls, hash) => {
      chain.receipts.set(hash, {
        transactionHash: hash,
        executionStatus: "REVERTED",
        revertReason: "Error in the called contract: 0x4f5247414e495a45525f4f4e4c59",
        events: [],
      });
    });
    const { service } = makeService(chain, signer);
    const seen: TxEvent[] = [];
    const off = txStatusBus.subscribe((e) => seen.push(e));
    await expect(service.startCircle(VAULT)).rejects.toMatchObject({ key: "ORGANIZER_ONLY" });
    off();
    expect(seen.map((e) => e.status)).toEqual(["pending", "pending", "failed"]);
    expect(seen[2].errorKey).toBe("ORGANIZER_ONLY");
    expect(signer.executed[0]).toEqual([{ contractAddress: VAULT, entrypoint: "start", calldata: [] }]);
  });

  it("refuses to act for another member than the connected account", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    const { service } = makeService(chain, new FakeSigner(BOB, chain));
    await expect(service.confirmOrder(VAULT, CAROL, 1)).rejects.toBeInstanceOf(CircleTxError);
    await expect(service.confirmOrder(VAULT, CAROL, 1)).rejects.toMatchObject({ key: "WRONG_ACCOUNT" });
  });
});

describe("circle actions after a session refresh", () => {
  it("does not submit an organizer operation with a newly selected account", async () => {
    const chain = new FakeChain();
    const original = new FakeSigner(ORG, chain);
    const replacement = new FakeSigner(BOB, chain);
    let current = original;
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      metadata: new InProcessMetadataClient({
        config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(),
      }),
      keyring: new MemoryInviteKeyring(),
      getSigner: () => current,
      ensureSessionCovers: async () => { current = replacement; },
    });

    await expect(service.startCircle(VAULT)).rejects.toMatchObject({ key: "WRONG_ACCOUNT" });
    expect(original.executed).toHaveLength(0);
    expect(replacement.executed).toHaveLength(0);
  });
});

describe("proposal snapshot", () => {
  it("pins the proposal reads to one block, and rejects a mismatching schedule hash", async () => {
    const chain = new FakeChain();
    const blockHash = "0x123";
    const deadlines = [1_900_172_800, 1_900_777_600];
    const order = [ORG, BOB];
    installVault(chain, { organizer: ORG, roster: order, orderVersion: 2, order, deadlines });
    const matchingHash = hash.computePoseidonHashOnElements([2, ...order, 2, ...deadlines]);
    chain.setView(VAULT, "order_hash", [matchingHash]);
    const { service } = makeService(Object.assign(chain, { getLatestBlockHash: async () => blockHash }), null);
    expect((await service.readDetails(VAULT, null)).circle).toMatchObject({ orderVersion: 2, payoutOrder: order });
    const reads = chain.reads.filter(({ entrypoint }) => ["order_version", "order_hash", "proposed_schedule"].includes(entrypoint));
    expect(reads).toHaveLength(3);
    expect(reads.every((call) => call.blockHash === blockHash)).toBe(true);

    chain.setView(VAULT, "order_hash", [hash.computePoseidonHashOnElements([2, BOB, ORG, 2, ...deadlines])]);
    await expect(service.readDetails(VAULT, null)).rejects.toMatchObject({ key: "STALE_VERSION" });
  });
});

describe("createCircle", () => {
  it("sends create_circle, reads the vault from the receipt and registers signed metadata", async () => {
    const chain = new FakeChain();
    const orgKey = "0x5eed";
    chain.addAccount(ORG, orgKey);
    const newVault = "0x0ce1";
    const signer = new FakeSigner(ORG, chain, orgKey, (calls, hash) => {
      if (calls[0].entrypoint === "create_circle") {
        installVault(chain, { vault: newVault, organizer: ORG });
        chain.receipts.set(hash, {
          transactionHash: hash,
          executionStatus: "SUCCEEDED",
          events: [{ fromAddress: FACTORY, keys: [selector("CircleCreated"), ORG, newVault], data: [] }],
        });
      }
    });
    const { service, store, keyring } = makeService(chain, signer);
    const details = await service.createCircle(
      {
        name: "Family tanda",
        memberCapacity: 5,
        contributionUsdc: "100",
        periodKind: "Monthly",
        homeTimezone: "America/Mexico_City",
        firstDeadlineDate: "2030-01-01",
        localTime: "18:30",
        plannedStartAt: 0,
        memberNames: ["Lupe"],
        organizerDisplayName: "Lupe",
      },
      ORG
    );
    expect(signer.executed[0]).toEqual([
      { contractAddress: FACTORY, entrypoint: "create_circle", calldata: ["5", "100000000", "1"] },
    ]);
    expect(signer.executed.map((c) => c[0].entrypoint)).toEqual([
      "create_circle",
      "request_join",
      "approve_member",
    ]);
    expect(details.circle.vaultAddress).toBe("0xce1");
    const code = keyring.get(newVault)!;
    expect(code).toMatch(/^[0-9a-f]{32}$/);
    const record = await store.get(newVault);
    expect(record).toMatchObject({ name: "Family tanda", homeTimezone: "America/Mexico_City", localTime: "18:30" });
    // Only the hash of the invite code is stored.
    expect(JSON.stringify(record)).not.toContain(code);
    expect(record!.claims[normalizeFelt(ORG)]).toMatchObject({ displayName: "Lupe", verified: true });
    expect(details.circle.name).toBe("Family tanda");
    expect(VAULT_CLASS).toBeTruthy();
  });
});

describe("proposal deadlines", () => {
  it.each(["Weekly", "Monthly"] as const)(
    "%s: first deadline 2-3 days after chain time, spacing inside the contract bounds",
    (kind) => {
      const now = 1_900_000_000;
      const d = generateProposalDeadlines(now, kind, 4, "Asia/Karachi", "09:00");
      expect(d[0] - now).toBeGreaterThanOrEqual(2 * 86400);
      expect(d[0] - now).toBeLessThan(3 * 86400);
      const { min, max } = getSpacingBounds(kind);
      for (let i = 1; i < d.length; i += 1) {
        expect(d[i] - d[i - 1]).toBeGreaterThanOrEqual(min);
        expect(d[i] - d[i - 1]).toBeLessThanOrEqual(max);
      }
      expect(felt(d[0])).toMatch(/^0x/);
    }
  );
});

describe("2026-12-04 F-B: the register write after create_circle", () => {
  const INPUT = {
    name: "Family tanda",
    memberCapacity: 5,
    contributionUsdc: "100",
    periodKind: "Monthly" as const,
    homeTimezone: "America/Mexico_City",
    firstDeadlineDate: "2030-01-01",
    localTime: "18:30",
    plannedStartAt: 0,
    memberNames: ["Lupe"],
    organizerDisplayName: "Lupe",
  };

  function setup(registerFailures: number, inviteTickets = false) {
    const chain = new FakeChain();
    const orgKey = "0x5eed";
    chain.addAccount(ORG, orgKey);
    const newVault = "0x0ce1";
    const signer = new FakeSigner(ORG, chain, orgKey, (calls, hash) => {
      if (calls[0].entrypoint === "create_circle") {
        installVault(chain, { vault: newVault, organizer: ORG });
        // Nobody has asked to join yet (the fake's default answers "pending").
        chain.setView(newVault, "is_pending", ["0x0"]);
        chain.receipts.set(hash, {
          transactionHash: hash,
          executionStatus: "SUCCEEDED",
          events: [{ fromAddress: FACTORY, keys: [selector("CircleCreated"), ORG, newVault], data: [] }],
        });
      }
    });
    const config = { ...TEST_CONFIG, inviteTickets };
    const store = new MemoryMetadataStore();
    const inner = new InProcessMetadataClient({ config, rpc: chain, store, now: () => chain.timestamp });
    const state = { failuresLeft: registerFailures, registerCalls: 0 };
    const metadata: CircleMetadataClient = {
      view: (...a) => inner.view(...a),
      claim: (...a) => inner.claim(...a),
      addInviteCode: (...a) => inner.addInviteCode(...a),
      register: async (body) => {
        state.registerCalls += 1;
        if (state.failuresLeft > 0) {
          state.failuresLeft -= 1;
          throw new MetadataError(503, "Metadata store unavailable.");
        }
        return inner.register(body);
      },
    };
    const sleeps: number[] = [];
    const service = new StarknetCircleService({
      config,
      rpc: chain,
      getSigner: () => signer,
      metadata,
      keyring: new MemoryInviteKeyring(),
      now: () => chain.timestamp,
      sleep: async (ms) => {
        sleeps.push(ms);
        chain.timestamp += Math.ceil(ms / 1000);
      },
    });
    return { service, signer, store, state, sleeps, newVault };
  }

  it("retries a passing outage and finishes the circle in one go", async () => {
    const { service, signer, store, state, sleeps, newVault } = setup(2);
    const details = await service.createCircle(INPUT, ORG);
    expect(details.circle.name).toBe("Family tanda");
    expect(state.registerCalls).toBe(3);
    expect(sleeps).toEqual(expect.arrayContaining([2_000, 6_000]));
    expect(signer.executed.map((c) => c[0].entrypoint)).toEqual(["create_circle", "request_join", "approve_member"]);
    expect(await store.get(newVault)).toMatchObject({ name: "Family tanda" });
    expect(service.hasPendingSetup(newVault)).toBe(false);
  });

  it("keeps the setup pending after the retries and finishes it later without a second vault", async () => {
    const { service, signer, store, state, newVault } = setup(3);
    const err = await service.createCircle(INPUT, ORG).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RegistrationPendingError);
    expect((err as RegistrationPendingError).key).toBe("METADATA_PENDING");
    expect((err as RegistrationPendingError).vault).toBe(normalizeFelt(newVault));
    expect(service.hasPendingSetup(newVault)).toBe(true);
    expect(signer.executed.map((c) => c[0].entrypoint)).toEqual(["create_circle"]);
    expect(await store.get(newVault)).toBeNull();

    const details = await service.finishPendingSetup(newVault);
    expect(details.circle.name).toBe("Family tanda");
    expect(state.registerCalls).toBe(4);
    expect(signer.executed.map((c) => c[0].entrypoint)).toEqual(["create_circle", "request_join", "approve_member"]);
    expect(service.hasPendingSetup(newVault)).toBe(false);
    expect(await store.get(newVault)).toMatchObject({ name: "Family tanda" });
  });

  it("creates a V2 circle without prompting to sign an unbound ticket", async () => {
    const { service, signer, store, newVault } = setup(0, true);
    const sign = vi.spyOn(signer, "signTypedData");
    await service.createCircle(INPUT, ORG);
    expect(sign.mock.calls.map(([data]) => data.primaryType)).toEqual(["CircleAction"]);
    expect(await store.get(newVault)).not.toHaveProperty("inviteTicket");
    expect(signer.executed.filter(([call]) => call.entrypoint === "create_circle")).toHaveLength(1);
  });

  it("a permanent refusal (4xx) is thrown as it is and nothing stays pending", async () => {
    const { service, newVault } = setup(0);
    const refusal = new MetadataError(400, "Invalid name.");
    (service as unknown as { metadata: CircleMetadataClient }).metadata.register = async () => {
      throw refusal;
    };
    await expect(service.createCircle(INPUT, ORG)).rejects.toBe(refusal);
    expect(service.hasPendingSetup(newVault)).toBe(false);
  });
});
