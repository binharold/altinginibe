/**
 * Partner (white-label) client: reads only pinned circles, never holds a key or signs, and every
 * write is a list of unsigned calls for the member's own wallet (AGENTS.md trust boundary).
 */
import { describe, expect, it } from "vitest";
import { normalizeFelt } from "../chain/config";
import { createPartnerClient, PARTNER_API_VERSION, type PartnerConfig } from "../partner";
import { FACTORY, FakeChain, installVault, roundInfoFelts, TOKEN, VAULT, VAULT_CLASS } from "./fakeChain";

const ORG = "0xa11ce";
const BOB = "0xb0b";

const CONFIG: PartnerConfig = {
  network: "devnet",
  rpcUrl: "http://127.0.0.1:1/rpc",
  factoryAddress: FACTORY,
  usdcAddress: TOKEN,
  vaultClassHash: VAULT_CLASS,
};

function activeChain(): FakeChain {
  const chain = new FakeChain();
  chain.timestamp = 1_900_000_000;
  installVault(chain, {
    organizer: ORG,
    phase: 1,
    contribution: BigInt(25_000_000),
    capacity: 2,
    roster: [ORG, BOB],
    size: 2,
    currentRound: 1,
    orderVersion: 1,
    order: [ORG, BOB],
    deadlines: [1_900_100_000, 1_900_704_800],
  });
  chain.setView(VAULT, "round_info", (cd) =>
    Number(cd[0]) === 1
      ? roundInfoFelts({ deadline: 1_900_100_000, closesAt: 1_900_186_400, recipient: ORG, requiredPayers: 1, payers: 0, total: BigInt(0) })
      : roundInfoFelts({ deadline: 1_900_704_800, closesAt: 1_900_791_200, recipient: BOB, requiredPayers: 1, payers: 0, total: BigInt(0) })
  );
  return chain;
}

describe("partner client", () => {
  it("refuses anything but devnet and Sepolia", () => {
    for (const network of ["mainnet", "SN_MAIN", "sepolia-mainnet", ""]) {
      expect(() => createPartnerClient({ ...CONFIG, network: network as PartnerConfig["network"] })).toThrow();
    }
  });

  it("has no way to take a key or sign: reads plus unsigned call builders only", () => {
    const client = createPartnerClient(CONFIG, { rpc: new FakeChain() });
    expect(client.version).toBe(PARTNER_API_VERSION);
    expect(PARTNER_API_VERSION).toBe(2);
    expect(Object.keys(client).sort()).toEqual(["calls", "checkMemberRecord", "config", "readCircle", "verifiedContribution", "verifyCircle", "version"]);
    expect(Object.keys(client.calls).sort()).toEqual([
      "approveMember", "cancel", "confirmOrder", "contribute", "createCircle", "leave", "payArrears",
      "rejectRequest", "releasePayout", "requestJoin", "setPayoutOrder", "settleRound", "start",
    ]);
    expect(JSON.stringify(client.config)).not.toMatch(/private|secret|key/i);
    expect(Object.isFrozen(client.config)).toBe(true);
  });

  it("builds a contribution as an exact approve plus contribute, and nothing else", () => {
    const client = createPartnerClient(CONFIG, { rpc: new FakeChain() });
    const calls = client.calls.contribute(VAULT, 1, "25000000");
    expect(calls.map((c) => c.entrypoint)).toEqual(["approve", "contribute"]);
    expect(normalizeFelt(calls[0].contractAddress)).toBe(normalizeFelt(TOKEN));
    expect(calls[0].calldata).toEqual([VAULT, "25000000", "0"]);
    const create = client.calls.createCircle({ memberCapacity: 5, contributionUsd: "25", periodKind: "Weekly" });
    expect(create).toHaveLength(1);
    expect(normalizeFelt(create[0].contractAddress)).toBe(normalizeFelt(FACTORY));
    expect(create[0].calldata.slice(0, 2)).toEqual(["5", "25000000"]);
  });

  it("reads a pinned circle and refuses an address that is not one", async () => {
    const chain = activeChain();
    const client = createPartnerClient(CONFIG, { rpc: chain });
    expect(await client.verifyCircle(VAULT)).toBe(true);
    const circle = await client.readCircle(VAULT);
    expect(circle).toMatchObject({
      phase: "Active",
      size: 2,
      contributionBaseUnits: "25000000",
      contribution: "$25",
      periodKind: "Weekly",
      currentRound: 1,
    });
    expect(circle.payoutOrder.map((a) => normalizeFelt(a))).toEqual([normalizeFelt(ORG), normalizeFelt(BOB)]);
    expect(circle.rounds[0]).toMatchObject({ round: 1, settled: false, payoutOwedBaseUnits: "0" });

    expect(await client.verifyCircle("0xdead")).toBe(false);
    await expect(client.readCircle("0xdead")).rejects.toThrow(/Not a circle/);
  });

  it("verifiedContribution takes the round and the amount from the chain and refuses unpinned vaults", async () => {
    const client = createPartnerClient(CONFIG, { rpc: activeChain() });
    const calls = await client.verifiedContribution(VAULT);
    expect(calls.map((c) => c.entrypoint)).toEqual(["approve", "contribute"]);
    expect(calls[0].calldata.slice(1)).toEqual(["25000000", "0"]);
    expect(normalizeFelt(calls[0].calldata[0])).toBe(normalizeFelt(VAULT));
    await expect(client.verifiedContribution("0xdead")).rejects.toThrow(/Not a circle/);
    const forming = new FakeChain();
    installVault(forming, { organizer: ORG });
    await expect(
      createPartnerClient(CONFIG, { rpc: forming }).verifiedContribution(VAULT)
    ).rejects.toThrow(/not taking contributions/);
  });
});
