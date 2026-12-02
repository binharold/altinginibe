/**
 * Round keeper: plans only the permissionless calls the interface allows (settle a closed round,
 * release what a settled round owes, release unlocked savings to their own members), loops with a
 * fresh read after each call, and stops at the first failure.
 */
import { describe, expect, it } from "vitest";
import { normalizeFelt } from "../chain/config";
import { planKeeperActions } from "../keeper/plan";
import { createKeeperService, KEEPER_MAX_ACTIONS_PER_CIRCLE, runKeeperOnce } from "../keeper/run";
import type { CircleDetails, RoundState } from "../types";
import { FakeChain, FakeSigner, felt, installVault, roundInfoFelts, TEST_CONFIG, VAULT } from "./fakeChain";

const NOW = 1_900_000_000;
const ORG = "0xa11ce";
const BOB = "0xb0b";
const KEEPER = "0x6ee9e7";

function round(r: number, over: Partial<RoundState>): RoundState {
  return {
    round: r,
    recipient: ORG,
    deadline: NOW - 10 * 86_400,
    closesAt: NOW - 9 * 86_400,
    settled: false,
    payoutOwed: "0",
    payoutReleased: false,
    expectedPayers: 1,
    paidCount: 0,
    ...over,
  };
}

function rotating(rounds: RoundState[], phase: CircleDetails["circle"]["phase"] = "Active"): CircleDetails {
  return {
    circle: {
      id: VAULT,
      vaultAddress: VAULT,
      inviteCode: "",
      name: "c",
      organizer: ORG,
      token: "0x1",
      tokenSymbol: "USDC",
      memberCapacity: 3,
      size: 2,
      contribution: "1000000",
      periodKind: "Weekly",
      homeTimezone: "UTC",
      localTime: "12:00",
      startedAt: NOW - 20 * 86_400,
      graceSeconds: 86_400,
      phase,
      currentRound: 2,
      orderVersion: 1,
      payoutOrder: [ORG, BOB],
      deadlines: rounds.map((r) => r.deadline),
    },
    members: [],
    contributions: [],
    rounds,
  };
}

describe("keeper plan", () => {
  it("settles closed rounds and releases what settled rounds still owe, oldest first", () => {
    const plan = planKeeperActions(
      rotating([
        round(3, { closesAt: NOW + 100 }),
        round(2, { settled: false }),
        round(1, { settled: true, payoutOwed: "2000000" }),
      ]),
      NOW
    );
    expect(plan).toEqual([
      { kind: "release", round: 1 },
      { kind: "settle", round: 2 },
    ]);
  });

  it("does nothing while forming, for released or forfeited rounds, or for open rounds", () => {
    expect(planKeeperActions(rotating([round(1, {})], "Forming"), NOW)).toEqual([]);
    expect(
      planKeeperActions(
        rotating([round(1, { settled: true, payoutOwed: "0" }), round(2, { closesAt: NOW + 1 })]),
        NOW
      )
    ).toEqual([]);
  });

  it("releases unlocked savings to each member with a positive total, and nothing before unlock", () => {
    const savings: CircleDetails = {
      ...rotating([]),
      circle: { ...rotating([]).circle, mode: "savings", phase: "Completed" },
      savings: {
        unlockAt: NOW,
        roundCount: 2,
        scheduleVersion: 1,
        totalSavedBaseUnits: "3",
        savedOf: { [normalizeFelt(ORG)]: "3", [normalizeFelt(BOB)]: "0" },
        releasedOf: {},
        rounds: [],
      },
    };
    expect(planKeeperActions(savings, NOW)).toEqual([{ kind: "releaseSavings", member: normalizeFelt(ORG) }]);
    expect(planKeeperActions(savings, NOW - 1)).toEqual([]);
  });
});

describe("keeper run", () => {
  it("re-reads after each call: settle, then release, then stops", async () => {
    const chain = new FakeChain();
    chain.timestamp = NOW;
    installVault(chain, { organizer: ORG, phase: 1, roster: [ORG, BOB], size: 2, currentRound: 2, order: [ORG, BOB], deadlines: [NOW - 3 * 86_400, NOW + 4 * 86_400] });
    let settled = false;
    let owed = BigInt(0);
    chain.setView(VAULT, "round_info", (cd) =>
      Number(cd[0]) === 1
        ? roundInfoFelts({ deadline: NOW - 3 * 86_400, closesAt: NOW - 2 * 86_400, recipient: ORG, requiredPayers: 1, payers: 0, total: BigInt(0), settled, payoutOwed: owed })
        : roundInfoFelts({ deadline: NOW + 4 * 86_400, closesAt: NOW + 5 * 86_400, recipient: BOB, requiredPayers: 1, payers: 0, total: BigInt(0) })
    );
    const signer = new FakeSigner(KEEPER, chain, "0x1234", (calls) => {
      for (const c of calls) {
        if (c.entrypoint === "settle_round") {
          settled = true;
          owed = BigInt(500_000);
        }
        if (c.entrypoint === "release_payout") owed = BigInt(0);
      }
    });
    const report = await runKeeperOnce(createKeeperService(TEST_CONFIG, chain, signer), chain, [VAULT]);
    expect(report.outcomes.map((o) => [o.action.kind, o.ok])).toEqual([
      ["settle", true],
      ["release", true],
    ]);
    expect(signer.executed.map((calls) => calls.map((c) => c.entrypoint))).toEqual([["settle_round"], ["release_payout"]]);
    // The keeper never builds a transfer, an approve or any call outside the vault.
    expect(signer.executed.flat().every((c) => normalizeFelt(c.contractAddress) === normalizeFelt(VAULT))).toBe(true);
  });

  it("stops a circle at the first failure and bounds the calls per circle", async () => {
    const chain = new FakeChain();
    chain.timestamp = NOW;
    installVault(chain, { organizer: ORG, phase: 1, roster: [ORG, BOB], size: 2, currentRound: 2, order: [ORG, BOB], deadlines: [NOW - 3 * 86_400, NOW + 4 * 86_400] });
    chain.setView(VAULT, "round_info", () =>
      roundInfoFelts({ deadline: NOW - 3 * 86_400, closesAt: NOW - 2 * 86_400, recipient: ORG, requiredPayers: 1, payers: 0, total: BigInt(0) })
    );
    const failing = new FakeSigner(KEEPER, chain);
    failing.nextFailure = new Error("execution reverted: WRONG_ROUND");
    const report = await runKeeperOnce(createKeeperService(TEST_CONFIG, chain, failing), chain, [VAULT]);
    expect(report.outcomes).toHaveLength(1);
    expect(report.outcomes[0]).toMatchObject({ ok: false });

    // A vault whose state never changes cannot make the keeper loop forever.
    const stuck = new FakeSigner(KEEPER, chain);
    const looped = await runKeeperOnce(createKeeperService(TEST_CONFIG, chain, stuck), chain, [VAULT]);
    expect(looped.outcomes.length).toBe(KEEPER_MAX_ACTIONS_PER_CIRCLE);
    void felt;
  });

  it("a dry run lists the plan and sends nothing", async () => {
    const chain = new FakeChain();
    chain.timestamp = NOW;
    installVault(chain, { organizer: ORG, phase: 1, roster: [ORG, BOB], size: 2, currentRound: 2, order: [ORG, BOB], deadlines: [NOW - 3 * 86_400, NOW + 4 * 86_400] });
    chain.setView(VAULT, "round_info", () =>
      roundInfoFelts({ deadline: NOW - 3 * 86_400, closesAt: NOW - 2 * 86_400, recipient: ORG, requiredPayers: 1, payers: 0, total: BigInt(0) })
    );
    const signer = new FakeSigner(KEEPER, chain);
    const report = await runKeeperOnce(createKeeperService(TEST_CONFIG, chain, signer), chain, [VAULT], { dryRun: true });
    expect(report.dryRun).toBe(true);
    expect(report.outcomes.length).toBeGreaterThan(0);
    expect(signer.executed).toEqual([]);
  });
});
