/**
 * Audit 2026-12-20 (docs/reviews/audit-2026-12-20-server.md): server, privacy and transaction
 * reliability findings, each with a test that fails on the code before the fix.
 */
import { describe, expect, it, vi } from "vitest";
import { isCountryBlocked, parseBlockedCountries } from "../countryBlock";
import { txStatusBus, type TxEvent } from "../chain/signer";
import { normalizeFelt } from "../chain/config";
import { CircleTxError } from "../chain/errors";
import { MemoryInviteKeyring } from "../chain/keyring";
import { createChainRpc, type ChainReceipt } from "../chain/rpc";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { FACTORY, FakeChain, FakeSigner, installVault, selector, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";

describe("S-1: a create_circle whose receipt wait failed is looked up, not sent again", () => {
  const INPUT = {
    name: "Synthetic circle",
    memberCapacity: 5,
    contributionUsdc: "100",
    periodKind: "Monthly" as const,
    homeTimezone: "UTC",
    firstDeadlineDate: "2030-01-01",
    localTime: "18:30",
    plannedStartAt: 0,
    memberNames: ["Member A"],
    organizerDisplayName: "Member A",
    organizerIsMember: false,
  };
  const NEW_VAULT = "0x0ce1";

  function setup(options: { waitFailures?: number } = {}) {
    const chain = new FakeChain();
    const orgKey = "0x5eed";
    chain.addAccount(ORG, orgKey);
    let created = 0;
    /** What the node knows about each create hash once the wallet returned it. */
    let landed: (hash: string) => ChainReceipt | null = (hash) => ({
      transactionHash: hash,
      executionStatus: "SUCCEEDED",
      finalityStatus: "ACCEPTED_ON_L2",
      events: [{ fromAddress: FACTORY, keys: [selector("CircleCreated"), ORG, NEW_VAULT], data: [] }],
    });
    const signer = new FakeSigner(ORG, chain, orgKey, (calls, hash) => {
      if (calls[0].entrypoint !== "create_circle") return;
      created += 1;
      const receipt = landed(hash);
      if (receipt?.executionStatus === "SUCCEEDED") {
        installVault(chain, { vault: NEW_VAULT, organizer: ORG });
        chain.setView(NEW_VAULT, "is_pending", ["0x0"]);
      }
      if (receipt) chain.receipts.set(hash, receipt);
    });
    // The first receipt wait times out (the wallet already returned the hash).
    let waitFailures = options.waitFailures ?? 1;
    const wait = chain.waitForTransaction.bind(chain);
    chain.waitForTransaction = async (hash) => {
      if (waitFailures > 0) {
        waitFailures -= 1;
        throw new Error("waitForTransaction timed-out with retries 200");
      }
      return wait(hash);
    };
    const store = new MemoryMetadataStore();
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: new InProcessMetadataClient({ config: TEST_CONFIG, rpc: chain, store, now: () => chain.timestamp }),
      keyring: new MemoryInviteKeyring(),
      now: () => chain.timestamp,
    });
    return {
      chain,
      service,
      store,
      creates: () => created,
      setLanded: (fn: typeof landed) => {
        landed = fn;
      },
    };
  }

  it("finishes the circle from the earlier transaction when it landed", async () => {
    const { service, store, creates } = setup();
    const first = await service.createCircle(INPUT, ORG).catch((e: unknown) => e);
    expect(first).toBeInstanceOf(CircleTxError);
    expect((first as CircleTxError).key).toBe("NETWORK");
    expect(creates()).toBe(1);

    const events: TxEvent[] = [];
    const off = txStatusBus.subscribe((e) => events.push(e));
    let details;
    try {
      details = await service.createCircle(INPUT, ORG);
    } finally {
      off();
    }
    expect(creates()).toBe(1);
    expect(details.circle.id).toBe(normalizeFelt(NEW_VAULT));
    expect(await store.get(NEW_VAULT)).toMatchObject({ name: "Synthetic circle" });
    // The earlier transaction is reported as confirmed; no new submission is shown.
    expect(events.filter((e) => e.label === "createCircle").map((e) => e.status)).toEqual(["confirmed"]);
    expect(events[0].transactionHash).toMatch(/^0x/);
  });

  it("sends nothing while the earlier transaction is known but not final, then reuses it", async () => {
    const { chain, service, creates } = setup();
    let pendingHash = "";
    // The node holds the earlier create in a pre-confirmed block only.
    const receiptOf = chain.getTransactionReceipt.bind(chain);
    let final = false;
    chain.getTransactionReceipt = async (hash) => {
      pendingHash = hash;
      const receipt = await receiptOf(hash);
      return receipt && !final ? { ...receipt, finalityStatus: "PRE_CONFIRMED" } : receipt;
    };
    await expect(service.createCircle(INPUT, ORG)).rejects.toBeInstanceOf(CircleTxError);
    await expect(service.createCircle(INPUT, ORG)).rejects.toMatchObject({ key: "NETWORK" });
    expect(creates()).toBe(1);
    expect(pendingHash).not.toBe("");

    final = true;
    const details = await service.createCircle(INPUT, ORG);
    expect(creates()).toBe(1);
    expect(details.circle.id).toBe(normalizeFelt(NEW_VAULT));
  });

  it("sends nothing while the earlier transaction cannot be looked up", async () => {
    const { chain, service, creates } = setup();
    await expect(service.createCircle(INPUT, ORG)).rejects.toBeInstanceOf(CircleTxError);
    const receiptOf = chain.getTransactionReceipt.bind(chain);
    chain.getTransactionReceipt = async () => {
      throw new Error("fetch failed");
    };
    await expect(service.createCircle(INPUT, ORG)).rejects.toMatchObject({ key: "NETWORK" });
    expect(creates()).toBe(1);
    chain.getTransactionReceipt = receiptOf;
    await service.createCircle(INPUT, ORG);
    expect(creates()).toBe(1);
  });

  it("sends a new create when the earlier one reverted or the node never saw it", async () => {
    const reverted = setup();
    reverted.setLanded((hash) => ({
      transactionHash: hash,
      executionStatus: "REVERTED",
      finalityStatus: "ACCEPTED_ON_L2",
      revertReason: "INVALID_CONFIG",
      events: [],
    }));
    await expect(reverted.service.createCircle(INPUT, ORG)).rejects.toBeInstanceOf(CircleTxError);
    reverted.setLanded((hash) => ({
      transactionHash: hash,
      executionStatus: "SUCCEEDED",
      finalityStatus: "ACCEPTED_ON_L2",
      events: [{ fromAddress: FACTORY, keys: [selector("CircleCreated"), ORG, NEW_VAULT], data: [] }],
    }));
    await reverted.service.createCircle(INPUT, ORG);
    expect(reverted.creates()).toBe(2);

    const unseen = setup();
    unseen.setLanded(() => null);
    await expect(unseen.service.createCircle(INPUT, ORG)).rejects.toBeInstanceOf(CircleTxError);
    unseen.setLanded((hash) => ({
      transactionHash: hash,
      executionStatus: "SUCCEEDED",
      finalityStatus: "ACCEPTED_ON_L2",
      events: [{ fromAddress: FACTORY, keys: [selector("CircleCreated"), ORG, NEW_VAULT], data: [] }],
    }));
    await unseen.service.createCircle(INPUT, ORG);
    expect(unseen.creates()).toBe(2);
  });

  it("a create with other on-chain parameters is a new create", async () => {
    const { service, creates } = setup();
    await expect(service.createCircle(INPUT, ORG)).rejects.toBeInstanceOf(CircleTxError);
    await service.createCircle({ ...INPUT, memberCapacity: 6 }, ORG);
    expect(creates()).toBe(2);
  });

  it("a reverted receipt is final: the next create is sent", async () => {
    const { service, creates, setLanded } = setup({ waitFailures: 0 });
    setLanded((hash) => ({
      transactionHash: hash,
      executionStatus: "REVERTED",
      finalityStatus: "ACCEPTED_ON_L2",
      events: [],
    }));
    await expect(service.createCircle(INPUT, ORG)).rejects.toBeInstanceOf(CircleTxError);
    await expect(service.createCircle(INPUT, ORG)).rejects.toBeInstanceOf(CircleTxError);
    expect(creates()).toBe(2);
  });
});

describe("S-1 (savings): the savings create path uses the same lookup", () => {
  it("does not send a second savings create_circle after a failed receipt wait", async () => {
    const SAVINGS_FACTORY = "0x5afac7";
    const config = { ...TEST_CONFIG, savingsFactoryAddress: SAVINGS_FACTORY, savingsVaultClassHash: "0x5a51c1a55" };
    const chain = new FakeChain();
    let creates = 0;
    const signer = new FakeSigner(ORG, chain, "0x5eed", (calls, hash) => {
      if (calls[0].entrypoint !== "create_circle") return;
      creates += 1;
      chain.receipts.set(hash, {
        transactionHash: hash,
        executionStatus: "SUCCEEDED",
        finalityStatus: "ACCEPTED_ON_L2",
        // The new vault is not installed in the fake, so the flow stops at the pin check.
        events: [{ fromAddress: SAVINGS_FACTORY, keys: [selector("CircleCreated"), ORG, "0x5a7a017"], data: [] }],
      });
    });
    let waitFailures = 1;
    const wait = chain.waitForTransaction.bind(chain);
    chain.waitForTransaction = async (hash) => {
      if (waitFailures-- > 0) throw new Error("waitForTransaction timed-out with retries 200");
      return wait(hash);
    };
    const service = new StarknetCircleService({
      config,
      rpc: chain,
      getSigner: () => signer,
      metadata: new InProcessMetadataClient({ config, rpc: chain, store: new MemoryMetadataStore(), now: () => chain.timestamp }),
      keyring: new MemoryInviteKeyring(),
      now: () => chain.timestamp,
    });
    const input = {
      name: "Synthetic savings",
      memberCapacity: 3,
      contributionUsdc: "1",
      periodKind: "Weekly" as const,
      homeTimezone: "UTC",
      localTime: "12:00",
      firstDeadlineDate: "2030-01-07",
      roundCount: 2,
      unlockDelayDays: 1,
      organizerDisplayName: "Member A",
    };
    await expect(service.createSavingsCircle(input, ORG)).rejects.toMatchObject({ key: "NETWORK" });
    await expect(service.createSavingsCircle(input, ORG)).rejects.toThrow(/pin check/);
    expect(creates).toBe(1);
  });
});

describe("S-2: a late payment whose receipt was lost is read back from the chain", () => {
  const BOB = "0xb0b";

  function setup(fail: (calls: number) => Error | null) {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG, phase: 1, roster: [ORG, BOB], size: 2, currentRound: 2 });
    let paid = false;
    chain.setView(VAULT, "has_paid", () => [paid ? "0x1" : "0x0"]);
    let sent = 0;
    const signer = new FakeSigner(BOB, chain, "0xb0b5eed", (calls) => {
      if (calls.some((c) => c.entrypoint === "pay_arrears")) sent += 1;
    });
    const wait = chain.waitForTransaction.bind(chain);
    chain.waitForTransaction = async (hash) => {
      const err = fail(sent);
      if (err) throw err;
      return wait(hash);
    };
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: new InProcessMetadataClient({ config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => chain.timestamp }),
      keyring: new MemoryInviteKeyring(),
      now: () => chain.timestamp,
    });
    return { service, signer, markPaid: () => { paid = true; }, sentCount: () => sent };
  }

  it("reports the payment as recorded when the chain shows it after a failed receipt wait", async () => {
    const { service, markPaid, sentCount } = setup(() => {
      // The transaction landed; only the receipt wait failed.
      markPaid();
      return new Error("waitForTransaction timed-out with retries 200");
    });
    const events: TxEvent[] = [];
    const off = txStatusBus.subscribe((e) => events.push(e));
    try {
      const result = await service.payArrears(VAULT, 1, BOB);
      expect(result.alreadyOnChain).toBe(true);
      expect(result.contribution).toMatchObject({ round: 1, member: BOB, paid: true, late: null });
    } finally {
      off();
    }
    expect(sentCount()).toBe(1);
    expect(events.map((e) => e.status)).toEqual(["pending", "pending", "failed", "recorded"]);
    expect(events.at(-1)).toMatchObject({ label: "payArrears", status: "recorded" });
    expect(events.at(-1)).not.toHaveProperty("transactionHash");
  });

  it("keeps the original error when the chain does not show the payment", async () => {
    const { service } = setup(() => new Error("waitForTransaction timed-out with retries 200"));
    await expect(service.payArrears(VAULT, 1, BOB)).rejects.toMatchObject({ key: "NETWORK" });
  });

  it("keeps a wallet rejection as a rejection", async () => {
    const { service, signer, markPaid } = setup(() => null);
    markPaid();
    signer.nextFailure = new Error("User rejected the request");
    await expect(service.payArrears(VAULT, 1, BOB)).rejects.toMatchObject({ key: "USER_REJECTED" });
  });
});

describe("S-1: receipts carry the node's finality status", () => {
  it("keeps finality_status from the node and leaves it out when the node omits it", async () => {
    const answers: unknown[] = [
      { execution_status: "SUCCEEDED", finality_status: "PRE_CONFIRMED", events: [] },
      { execution_status: "SUCCEEDED", events: [] },
    ];
    const provider = { getTransactionReceipt: async () => answers.shift() };
    const rpc = createChainRpc(provider as unknown as Parameters<typeof createChainRpc>[0]);
    expect(await rpc.getTransactionReceipt("0x1")).toMatchObject({ finalityStatus: "PRE_CONFIRMED" });
    expect(await rpc.getTransactionReceipt("0x2")).not.toHaveProperty("finalityStatus");
  });
});

describe("S-3: a typo in BLOCKED_COUNTRIES never unblocks the default countries", () => {
  it("keeps IN, GH and ZA blocked when one entry of the list is malformed", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // ";" instead of ",": before the fix only IN stayed blocked.
      const parsed = parseBlockedCountries("IN,GH;ZA");
      expect([...parsed].sort()).toEqual(["GH", "IN", "ZA"]);
      expect(isCountryBlocked("GH", "IN,GH;ZA")).toBe(true);
      expect(isCountryBlocked("ZA", "PK,Z A")).toBe(true);
      // Valid extra entries are still added.
      expect(isCountryBlocked("PK", "PK,Z A")).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  it("a well-formed list is used as written (the list stays configurable)", () => {
    expect([...parseBlockedCountries("IN,GH")].sort()).toEqual(["GH", "IN"]);
    expect(isCountryBlocked("ZA", "IN,GH")).toBe(false);
  });

  it("warns once per configured value, not on every request", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (let i = 0; i < 5; i += 1) isCountryBlocked("GB", "IN,GH,Z4-once");
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).not.toContain("GB");
    } finally {
      warn.mockRestore();
    }
  });
});
