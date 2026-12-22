import { hash } from "starknet";
/**
 * Date-locked savings mode against a fake chain: the pin check tells the two vault classes apart
 * and binds each to its own factory, savings vaults are read with SavingsVault views, and the
 * writes send exactly the calls the interface defines.
 */
import { describe, expect, it, vi } from "vitest";
import { normalizeFelt, readChainConfig, type ChainConfig } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { verifyVaultPin } from "../chain/vaultPin";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { releaseSavingsOrRefresh } from "../savings/release";
import { SESSION_VAULT_METHODS } from "../wallets/starkzapWallet";
import { FACTORY, FakeChain, FakeSigner, felt, installVault, TEST_CONFIG, TOKEN, VAULT, VAULT_CLASS } from "./fakeChain";

const SAVINGS_FACTORY = "0x5afac7";
const SAVINGS_CLASS = "0x5a51c1a55";
const SAVINGS_VAULT = "0x5a7a017";
const ORG = "0xa11ce";
const BOB = "0xb0b";
const CONFIG: ChainConfig = {
  ...TEST_CONFIG,
  savingsFactoryAddress: SAVINGS_FACTORY,
  savingsVaultClassHash: SAVINGS_CLASS,
};

function installSavingsVault(
  chain: FakeChain,
  opts: {
    phase?: number;
    roster?: string[];
    currentRound?: number;
    version?: number;
    deadlines?: number[];
    unlockAt?: number;
    saved?: Record<string, bigint>;
    paid?: (round: number, member: string) => boolean;
    factory?: string;
    registeredBy?: string;
  } = {}
) {
  const roster = opts.roster ?? [ORG];
  const deadlines = opts.deadlines ?? [];
  chain.classHashes.set(normalizeFelt(SAVINGS_VAULT), SAVINGS_CLASS);
  chain.setView(opts.registeredBy ?? SAVINGS_FACTORY, "is_circle", (cd) =>
    BigInt(cd[0]) === BigInt(SAVINGS_VAULT) ? ["0x1"] : ["0x0"]
  );
  chain.setView(SAVINGS_VAULT, "factory", [opts.factory ?? SAVINGS_FACTORY]);
  chain.setView(SAVINGS_VAULT, "token", [TOKEN]);
  chain.setView(SAVINGS_VAULT, "organizer", [ORG]);
  chain.setView(SAVINGS_VAULT, "config", [ORG, TOKEN, felt(5), felt(BigInt(50_000_000)), "0x0"]);
  chain.setView(SAVINGS_VAULT, "phase", [felt(opts.phase ?? 0)]);
  chain.setView(SAVINGS_VAULT, "approved_count", [felt(roster.length)]);
  chain.setView(SAVINGS_VAULT, "current_round", [felt(opts.currentRound ?? 0)]);
  chain.setView(SAVINGS_VAULT, "started_at", [felt(opts.phase ? 1_899_000_000 : 0)]);
  chain.setView(SAVINGS_VAULT, "members", [felt(roster.length), ...roster]);
  chain.setView(SAVINGS_VAULT, "schedule_version", [felt(opts.version ?? 0)]);
  chain.setView(SAVINGS_VAULT, "proposed_schedule", [
    felt(deadlines.length),
    ...deadlines.map(felt),
    felt(opts.unlockAt ?? 0),
  ]);
  chain.setView(SAVINGS_VAULT, "round_count", [felt(deadlines.length)]);
  const saved = opts.saved ?? {};
  const total = Object.values(saved).reduce((a, b) => a + b, BigInt(0));
  chain.setView(SAVINGS_VAULT, "total_saved", [felt(total), "0x0"]);
  chain.setView(SAVINGS_VAULT, "saved_of", (cd) => [felt(saved[normalizeFelt(cd[0])] ?? BigInt(0)), "0x0"]);
  chain.setView(SAVINGS_VAULT, "is_confirmed", ["0x1"]);
  chain.setView(SAVINGS_VAULT, "exit_round", ["0x0"]);
  chain.setView(SAVINGS_VAULT, "is_pending", ["0x0"]);
  chain.setView(SAVINGS_VAULT, "is_member", (cd) =>
    roster.some((m) => BigInt(m) === BigInt(cd[0])) ? ["0x1"] : ["0x0"]
  );
  chain.setView(SAVINGS_VAULT, "has_paid", (cd) => [opts.paid?.(Number(cd[0]), normalizeFelt(cd[1])) ? "0x1" : "0x0"]);
  chain.setView(SAVINGS_VAULT, "round_info", (cd) => {
    const r = Number(cd[0]);
    return [felt(r === 1 ? 1_899_000_000 : deadlines[r - 2]), felt(deadlines[r - 1]), "0x1", felt(BigInt(50_000_000)), "0x0"];
  });
}

function makeService(chain: FakeChain, signer: FakeSigner | null, config: ChainConfig = CONFIG) {
  return new StarknetCircleService({
    config,
    rpc: chain,
    getSigner: () => signer,
    metadata: new InProcessMetadataClient({ config, rpc: chain, store: new MemoryMetadataStore(), now: () => chain.timestamp }),
    keyring: new MemoryInviteKeyring(),
    now: () => chain.timestamp,
  });
}

describe("savings config and pin check", () => {
  it("reads the savings factory pair together, and refuses half a pair or bad hex", () => {
    const env = {
      NEXT_PUBLIC_STARKNET_NETWORK: "devnet",
      NEXT_PUBLIC_STARKNET_RPC_URL: "http://127.0.0.1:5050/rpc",
      NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: "0x0abc",
      NEXT_PUBLIC_USDC_TOKEN_ADDRESS: "0x0def",
      NEXT_PUBLIC_VAULT_CLASS_HASH: "0x0123",
    };
    expect(readChainConfig(env)).not.toHaveProperty("savingsFactoryAddress");
    expect(
      readChainConfig({ ...env, NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS: "0x05a", NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH: "0x05b" })
    ).toMatchObject({ savingsFactoryAddress: "0x5a", savingsVaultClassHash: "0x5b" });
    expect(() => readChainConfig({ ...env, NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS: "0x05a" })).toThrow(/together/);
    expect(() =>
      readChainConfig({ ...env, NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS: "zz", NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH: "0x05b" })
    ).toThrow(/hex/);
  });

  it("tells the two classes apart and binds each one to its own factory", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    installSavingsVault(chain);
    expect(await verifyVaultPin(chain, CONFIG, VAULT)).toEqual({ ok: true, mode: "rotating" });
    expect(await verifyVaultPin(chain, CONFIG, SAVINGS_VAULT)).toEqual({ ok: true, mode: "savings" });
    // Without the savings pair a savings vault is just another class.
    expect(await verifyVaultPin(chain, TEST_CONFIG, SAVINGS_VAULT)).toEqual({ ok: false, reason: "CLASS_MISMATCH" });
  });

  it("refuses a savings vault registered by the rotating factory or pointing at it", async () => {
    const chain = new FakeChain();
    installSavingsVault(chain, { registeredBy: FACTORY });
    chain.setView(SAVINGS_FACTORY, "is_circle", ["0x0"]);
    expect(await verifyVaultPin(chain, CONFIG, SAVINGS_VAULT)).toEqual({ ok: false, reason: "NOT_REGISTERED" });
    const chain2 = new FakeChain();
    installSavingsVault(chain2, { factory: FACTORY });
    expect(await verifyVaultPin(chain2, CONFIG, SAVINGS_VAULT)).toEqual({ ok: false, reason: "FACTORY_MISMATCH" });
    // A rotating-class vault is never accepted through the savings factory either.
    const chain3 = new FakeChain();
    installVault(chain3, { organizer: ORG });
    chain3.setView(FACTORY, "is_circle", ["0x0"]);
    chain3.setView(SAVINGS_FACTORY, "is_circle", ["0x1"]);
    expect(await verifyVaultPin(chain3, CONFIG, VAULT)).toEqual({ ok: false, reason: "NOT_REGISTERED" });
  });

  it("passkey sessions may call the savings writes but still never leave", () => {
    expect(SESSION_VAULT_METHODS).toEqual(expect.arrayContaining(["set_schedule", "confirm_schedule", "release_savings"]));
    expect(SESSION_VAULT_METHODS).not.toContain("leave");
  });
});

describe("reading a savings vault", () => {
  it("builds the savings model with saved totals and the viewer's unpaid rounds", async () => {
    const chain = new FakeChain();
    const deadlines = [1_899_100_000, 1_899_700_000, 1_900_300_000];
    installSavingsVault(chain, {
      phase: 1,
      roster: [ORG, BOB],
      currentRound: 2,
      version: 1,
      deadlines,
      unlockAt: 1_900_400_000,
      saved: { [normalizeFelt(ORG)]: BigInt(50_000_000), [normalizeFelt(BOB)]: BigInt(100_000_000) },
      paid: (round, member) => member === normalizeFelt(BOB) || (member === normalizeFelt(ORG) && round === 2),
    });
    const details = await makeService(chain, new FakeSigner(ORG, chain)).readDetails(SAVINGS_VAULT);
    expect(details.circle.mode).toBe("savings");
    expect(details.circle.phase).toBe("Active");
    expect(details.rounds).toEqual([]);
    expect(details.savings).toMatchObject({
      unlockAt: 1_900_400_000,
      roundCount: 3,
      scheduleVersion: 1,
      totalSavedBaseUnits: "150000000",
    });
    expect(details.savings!.savedOf[normalizeFelt(BOB)]).toBe("100000000");
    expect(details.savings!.rounds.map((r) => r.round)).toEqual([1, 2]);
    // Round 1 is the viewer's unpaid catch-up; the current round is read for every member.
    const orgRound1 = details.contributions.find((c) => c.round === 1 && c.member === normalizeFelt(ORG));
    expect(orgRound1?.paid).toBe(false);
    expect(details.contributions.filter((c) => c.round === 2)).toHaveLength(2);
    // No rotating-only views (payout_owed, owes, grace_seconds) are ever read on a savings vault.
    const rotatingOnly = new Set(["payout_owed", "owes", "grace_seconds", "order_version", "size"]);
    expect(chain.reads.filter((r) => rotatingOnly.has(r.entrypoint))).toEqual([]);
  });
});

it("rejects savings dates that do not match the same block's schedule hash", async () => {
  const chain = Object.assign(new FakeChain(), { getLatestBlockHash: async () => "0x124" });
  const deadline = 1_900_100_000;
  const unlockAt = deadline + 86_400;
  installSavingsVault(chain, { deadlines: [deadline], unlockAt, version: 2 });
  chain.setView(SAVINGS_VAULT, "schedule_hash", [hash.computePoseidonHashOnElements([1, deadline, unlockAt])]);
  const service = makeService(chain, null);
  expect((await service.readDetails(SAVINGS_VAULT, null)).savings).toMatchObject({ scheduleVersion: 2, unlockAt });
  chain.setView(SAVINGS_VAULT, "schedule_hash", [hash.computePoseidonHashOnElements([1, deadline, unlockAt + 86_400])]);
  await expect(service.readDetails(SAVINGS_VAULT, null)).rejects.toMatchObject({ key: "STALE_VERSION" });
});

describe("savings writes", () => {
  it("a savings member joins without a ticket when the rotating factory uses V2", async () => {
    const chain = new FakeChain();
    installSavingsVault(chain);
    const signer = new FakeSigner(BOB, chain);
    const service = makeService(chain, signer, { ...CONFIG, inviteTickets: true });
    vi.spyOn(service, "claimName").mockResolvedValue({ verified: true });

    await service.requestJoin(SAVINGS_VAULT, { address: BOB, displayName: "Bob" });

    expect(signer.executed).toEqual([[{
      contractAddress: normalizeFelt(SAVINGS_VAULT),
      entrypoint: "request_join",
      calldata: [],
    }]]);
    expect(chain.reads.some((call) => call.entrypoint === "invite_epoch")).toBe(false);
  });

  it("setup joins the organizer, proposes the schedule and confirms it in one transaction", async () => {
    const chain = new FakeChain();
    installSavingsVault(chain, { roster: [] });
    const signer = new FakeSigner(ORG, chain);
    await makeService(chain, signer).finishSavingsSetup(SAVINGS_VAULT, ORG, { deadlines: [1_900_100_000], unlockAt: 1_900_200_000 });
    expect(signer.executed).toHaveLength(1);
    expect(signer.executed[0].map((c) => c.entrypoint)).toEqual([
      "request_join",
      "approve_member",
      "set_schedule",
      "confirm_schedule",
    ]);
    expect(signer.executed[0][3].calldata).toEqual(["1"]);
  });

  it("a new proposal carries the organizer's consent; contribute approves exactly one amount; release names the member", async () => {
    const chain = new FakeChain();
    const deadlines = [1_900_100_000, 1_900_704_800];
    const unlockAt = deadlines[1] + 86_400;
    installSavingsVault(chain, { phase: 0, roster: [ORG, BOB], version: 2, deadlines, unlockAt });
    const signer = new FakeSigner(ORG, chain);
    const service = makeService(chain, signer);
    await service.setSavingsSchedule(SAVINGS_VAULT, deadlines, unlockAt);
    expect(signer.executed[0].map((c) => c.entrypoint)).toEqual(["set_schedule", "confirm_schedule"]);
    expect(signer.executed[0][1].calldata).toEqual(["3"]);
    await expect(service.setSavingsSchedule(SAVINGS_VAULT, deadlines, deadlines[1] + 10)).rejects.toMatchObject({
      key: "BAD_SCHEDULE",
    });

    await service.contributeSavings(SAVINGS_VAULT, 1, ORG);
    const pay = signer.executed.at(-1)!;
    expect(pay.map((c) => c.entrypoint)).toEqual(["approve", "contribute"]);
    expect(pay[0].calldata).toEqual([normalizeFelt(SAVINGS_VAULT), "50000000", "0"]);

    await service.releaseSavings(SAVINGS_VAULT, BOB);
    const release = signer.executed.at(-1)!;
    expect(release).toEqual([{ contractAddress: normalizeFelt(SAVINGS_VAULT), entrypoint: "release_savings", calldata: [normalizeFelt(BOB)] }]);
  });

  it("shows the fresh circle when somebody else already sent the savings, and any other failure as a failure", async () => {
    const chain = new FakeChain();
    const saved: Record<string, bigint> = { [normalizeFelt(BOB)]: BigInt(50_000_000) };
    installSavingsVault(chain, { phase: 2, roster: [ORG, BOB], version: 1, deadlines: [1_899_100_000], unlockAt: 1_899_400_000, saved });
    const signer = new FakeSigner(BOB, chain);
    const service = makeService(chain, signer);
    signer.nextFailure = new Error("Execution failed: 'NOTHING_OWED'");
    await expect(releaseSavingsOrRefresh(service, SAVINGS_VAULT, BOB)).rejects.toMatchObject({ key: "NOTHING_OWED" });
    // The keeper was faster: the member sees the fresh circle, not an error, and nothing is resent.
    saved[normalizeFelt(BOB)] = BigInt(0);
    signer.nextFailure = new Error("Execution failed: 'NOTHING_OWED'");
    expect((await releaseSavingsOrRefresh(service, SAVINGS_VAULT, BOB)).circle.phase).toBe("Completed");
    signer.nextFailure = new Error("User rejected request");
    await expect(releaseSavingsOrRefresh(service, SAVINGS_VAULT, BOB)).rejects.toMatchObject({ key: "USER_REJECTED" });
    expect(signer.executed).toHaveLength(0);
  });

  it("is not offered without the savings factory", async () => {
    const chain = new FakeChain();
    const service = makeService(chain, new FakeSigner(ORG, chain), TEST_CONFIG);
    expect(service.savingsAvailable()).toBe(false);
    await expect(
      service.createSavingsCircle(
        {
          name: "x",
          memberCapacity: 3,
          contributionUsdc: "1",
          periodKind: "Weekly",
          homeTimezone: "UTC",
          localTime: "12:00",
          firstDeadlineDate: "2030-01-01",
          roundCount: 2,
          unlockDelayDays: 1,
          organizerDisplayName: "A",
        },
        ORG
      )
    ).rejects.toThrow(/not available/);
  });
});

// Keep the rotating vault class referenced so a rename of the fixture fails loudly here too.
void VAULT_CLASS;
