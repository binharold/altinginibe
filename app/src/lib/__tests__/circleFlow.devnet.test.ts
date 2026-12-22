/**
 * Devnet integration: drives the app's own StarknetCircleService with the local
 * test wallet against a running starknet-devnet (seed 42, chain-id TESTNET) where
 * scripts/deploy-testnet.sh deployed MockUSDC and the factory.
 *
 * Run: NEXT_PUBLIC_STARKNET_NETWORK=devnet NEXT_PUBLIC_STARKNET_RPC_URL=... \
 *      NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS=... NEXT_PUBLIC_USDC_TOKEN_ADDRESS=... \
 *      NEXT_PUBLIC_VAULT_CLASS_HASH=... npm run test:devnet
 * Without those variables it prints SKIP and exits 0. It creates its own circles
 * and never relies on demo data.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { readChainConfig, sameFelt, type ChainConfig } from "../chain/config";
import { FeltReader } from "../chain/codec";
import { MemoryInviteKeyring } from "../chain/keyring";
import { createGuardedChainRpc, type ChainRpc } from "../chain/rpc";
import { SN_MAIN_CHAIN_ID } from "../contract/network";
import type { CircleSigner } from "../chain/signer";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { CircleTxError } from "../chain/errors";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { buildMintCall, connectDevnetWallet, isDevnetAvailable, type DevnetWallet } from "../wallets/devnetWallet";
import { generateDeadlines } from "../schedule";
import { readMemberFacts } from "../disclosure/readFacts";
import { buildMemberRecord, serializeMemberRecord } from "../disclosure/record";
import { createPartnerClient } from "../partner";
import type { Address } from "../types";

const config: ChainConfig | null = (() => {
  if (process.env.NEXT_PUBLIC_STARKNET_NETWORK !== "devnet") return null;
  try {
    return readChainConfig(process.env);
  } catch {
    return null;
  }
})();

if (!config) {
  console.log(
    "SKIP test:devnet: set NEXT_PUBLIC_STARKNET_NETWORK=devnet, NEXT_PUBLIC_STARKNET_RPC_URL, NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS, NEXT_PUBLIC_USDC_TOKEN_ADDRESS and NEXT_PUBLIC_VAULT_CLASS_HASH."
  );
}

const DAY = 86_400;
const CONTRIBUTION = BigInt(2_500_000); // 2.5 mock USDC

async function rpcCall(url: string, method: string, params: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = (await res.json()) as { result?: unknown; error?: unknown };
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json.result;
}

describe.skipIf(!config)("StarknetCircleService on starknet-devnet", () => {
  const cfg = config as ChainConfig;
  let rpc: ChainRpc;
  let wallet: DevnetWallet;
  let current: CircleSigner | null = null;
  let service: StarknetCircleService;
  let personas: CircleSigner[];

  const as = (signer: CircleSigner) => {
    current = signer;
  };

  async function balanceOf(address: Address): Promise<bigint> {
    const felts = await rpc.callContract({
      contractAddress: cfg.tokenAddress,
      entrypoint: "balance_of",
      calldata: [address],
    });
    return new FeltReader(felts).u256("balance");
  }

  async function advanceTo(target: number) {
    const now = await rpc.getBlockTimestamp();
    if (target > now) {
      await rpcCall(cfg.rpcUrl, "devnet_increaseTime", { time: target - now });
    }
  }

  let metadata: InProcessMetadataClient;

  beforeAll(async () => {
    expect(await isDevnetAvailable(cfg)).toBe(true);
    // F2R-01: the production chain-id guard is in the loop for every read.
    rpc = createGuardedChainRpc(cfg);
    expect(BigInt(await rpc.getChainId())).not.toBe(BigInt(SN_MAIN_CHAIN_ID));
    wallet = await connectDevnetWallet(cfg);
    expect(wallet.personas.length).toBeGreaterThanOrEqual(8);
    // Persona 0 is the deployer; tests use 1..6 so reruns on one node stay independent of it.
    personas = [1, 2, 3, 4, 5, 6].map((i) => wallet.signerFor(i));
    service = new StarknetCircleService({
      config: cfg,
      rpc,
      getSigner: () => current,
      metadata: (metadata = new InProcessMetadataClient({ config: cfg, rpc, store: new MemoryMetadataStore() })),
      keyring: new MemoryInviteKeyring(),
    });
    // MockUSDC exposes public test minting: mint(recipient, amount: u256).
    as(personas[0]);
    for (const p of personas.slice(0, 3)) {
      await service.send("mint", [buildMintCall(cfg.tokenAddress, p.address, CONTRIBUTION * BigInt(10))]);
    }
  });

  it("refuses an invite whose address is not a pinned, registered vault", async () => {
    const lookup = await service.getCircleByInvite(cfg.tokenAddress, "0".repeat(32));
    expect(lookup.verifiedVault).toBe(false);
    expect((await service.verifyVault(cfg.tokenAddress)).ok).toBe(false);
  });

  it("runs a 3-member circle from creation to Completed, including a late payment and arrears", async () => {
    const [p1, p2, p3] = personas;

    // --- create (organizer p1 also joins through request + approval)
    as(p1);
    const created = await service.createCircle(
      {
        name: "Devnet integration circle",
        memberCapacity: 3,
        contributionUsdc: "2.5",
        periodKind: "Weekly",
        homeTimezone: "Europe/Istanbul",
        firstDeadlineDate: "2030-01-01",
        localTime: "12:00",
        plannedStartAt: 0,
        memberNames: ["Organizer"],
        organizerDisplayName: "Organizer",
      },
      p1.address
    );
    const vault = created.circle.vaultAddress;
    expect(created.circle.phase).toBe("Forming");
    const approved = created.members.filter((m) => m.status === "approved");
    expect(approved).toHaveLength(1);
    expect(sameFelt(approved[0].address, p1.address)).toBe(true);
    const code = created.circle.inviteCode;
    expect(code).toMatch(/^[0-9a-f]{32}$/);

    // --- invite verification + join requests
    const wrong = await service.getCircleByInvite(vault, "f".repeat(32));
    expect(wrong).toMatchObject({ verifiedVault: true, validInviteCode: false });
    const ok = await service.getCircleByInvite(vault, code);
    expect(ok.verifiedVault && ok.validInviteCode).toBe(true);

    // F2R-06: the organizer on a second device (empty keyring) adds its own code;
    // the original link keeps working and a non-organizer cannot do it.
    const secondDevice = new StarknetCircleService({
      config: cfg,
      rpc,
      getSigner: () => current,
      metadata,
      keyring: new MemoryInviteKeyring(),
    });
    expect((await secondDevice.getCircle(vault))!.circle.inviteCode).toBe("");
    as(p2);
    await expect(secondDevice.addDeviceInviteCode(vault)).rejects.toMatchObject({ key: "WRONG_ACCOUNT" });
    as(p1);
    const onSecond = await secondDevice.addDeviceInviteCode(vault);
    expect(onSecond.circle.inviteCode).not.toBe(code);
    expect(onSecond.circle.name).toBe("Devnet integration circle");
    expect((await metadata.view(vault, onSecond.circle.inviteCode))?.name).toBe("Devnet integration circle");
    expect((await metadata.view(vault, code))?.name).toBe("Devnet integration circle");

    // Since the audit follow-up (PR #2) a name is stored as verified only once its account is
    // pending on-chain, so the signed re-claim runs in the background right after request_join
    // (XCF-6). Wait for it before switching signer, then read fresh details.
    as(p2);
    await service.requestJoin(vault, { address: p2.address, displayName: "Member Two" });
    expect((await service.pendingNameReclaimForTests())?.status).toBe("verified");
    as(p3);
    await service.requestJoin(vault, { address: p3.address, displayName: "Member Three" });
    expect((await service.pendingNameReclaimForTests())?.status).toBe("verified");
    const afterRequests = (await service.getCircle(vault))!;
    const pending = afterRequests.members.filter((m) => m.status === "pending");
    expect(pending).toHaveLength(2);
    expect(pending.every((m) => m.claimMatched && m.nameVerified)).toBe(true);

    // --- approve, order, confirm x3, start
    as(p1);
    await service.approveMember(vault, p2.address);
    await service.approveMember(vault, p3.address);
    const chainNow = await service.getChainTime();
    const first = new Date((chainNow + 2 * DAY) * 1000).toISOString().slice(0, 10);
    const deadlines = generateDeadlines({
      periodKind: "Weekly",
      roundCount: 3,
      homeTimezone: "UTC",
      firstDeadlineDate: first,
      localTime: "12:00",
    });
    const order = [p1.address, p2.address, p3.address];
    const proposed = await service.setPayoutOrder(vault, order, deadlines);
    const version = proposed.circle.orderVersion;
    expect(proposed.circle.payoutOrder).toHaveLength(3);
    for (const p of [p1, p2, p3]) {
      as(p);
      await service.confirmOrder(vault, p.address, version);
    }
    as(p1);
    const started = await service.startCircle(vault);
    expect(started.circle.phase).toBe("Active");
    expect(started.circle.currentRound).toBe(1);
    // F1-03: no pending entries are surfaced after Forming.
    expect(started.members.some((m) => m.status === "pending")).toBe(false);

    // --- round 1: recipient p1; the final payer's bundle releases the pot
    const p1Before = await balanceOf(p1.address);
    as(p2);
    const pay1 = await service.payContribution(vault, 1, p2.address);
    expect(pay1.calls.map((c) => c.entrypoint)).toEqual(["approve", "contribute"]);
    as(p3);
    const pay2 = await service.payContribution(vault, 1, p3.address);
    expect(pay2.calls.map((c) => c.entrypoint)).toEqual(["approve", "contribute", "release_payout"]);
    expect(pay2.roundSettled).toBe(true);
    expect(pay2.payoutReleased).toBe(true);
    expect((await balanceOf(p1.address)) - p1Before).toBe(CONTRIBUTION * BigInt(2));

    // --- round 2 (recipient p2): p1 pays late, p3 never pays
    await advanceTo(deadlines[1] + 3600);
    as(p1);
    const late = await service.payContribution(vault, 2, p1.address);
    expect(late.contribution.late).toBe(true);
    expect(late.calls.map((c) => c.entrypoint)).toEqual(["approve", "contribute"]);

    // Paying twice is rejected by the contract and mapped to a stable error key...
    const p1Bal = await balanceOf(p1.address);
    await expect(service.send("contribute", late.calls, p1.address)).rejects.toMatchObject({
      key: "ALREADY_PAID",
    });
    // ...and the app's pay flow reports the existing payment instead of an error,
    // without charging again (F2R-03).
    const again = await service.payContribution(vault, 2, p1.address);
    expect(again.alreadyOnChain).toBe(true);
    expect(await balanceOf(p1.address)).toBe(p1Bal);
    // Settling before close is TOO_EARLY.
    await expect(service.settleRound(vault, 2)).rejects.toBeInstanceOf(CircleTxError);

    await advanceTo(deadlines[1] + DAY + 60);
    const p2Before = await balanceOf(p2.address);
    const settled = await service.settleRound(vault, 2);
    const r2 = settled.rounds.find((r) => r.round === 2)!;
    expect(r2.settled).toBe(true);
    expect(BigInt(r2.payoutOwed)).toBe(CONTRIBUTION);
    await service.releasePayout(vault, 2);
    expect((await balanceOf(p2.address)) - p2Before).toBe(CONTRIBUTION);

    // --- arrears: p3 pays round 2 directly to its recipient p2
    expect(await service.owes(vault, 2, p3.address)).toBe(true);
    as(p3);
    const arrears = await service.payArrears(vault, 2, p3.address);
    expect(arrears.calls.map((c) => c.entrypoint)).toEqual(["approve", "pay_arrears"]);
    expect((await balanceOf(p2.address)) - p2Before).toBe(CONTRIBUTION * BigInt(2));
    expect(await service.hasPaid(vault, 2, p3.address)).toBe(true);

    // --- round 3 (recipient p3) closes the circle
    const p3Before = await balanceOf(p3.address);
    as(p1);
    await service.payContribution(vault, 3, p1.address);
    as(p2);
    const last = await service.payContribution(vault, 3, p2.address);
    expect(last.payoutReleased).toBe(true);
    expect((await balanceOf(p3.address)) - p3Before).toBe(CONTRIBUTION * BigInt(2));

    const done = await service.readDetails(vault);
    expect(done.circle.phase).toBe("Completed");
    expect(done.circle.currentRound).toBe(0);
    const names = new Map(done.members.map((m) => [m.address, m.displayName]));
    expect(names.get(done.circle.payoutOrder[1])).toBe("Member Two");

    // --- member records: each member's own activity, checked by a partner on the real chain
    const partner = createPartnerClient({
      network: "devnet",
      rpcUrl: cfg.rpcUrl,
      factoryAddress: cfg.factoryAddress,
      usdcAddress: cfg.tokenAddress,
      vaultClassHash: cfg.vaultClassHash,
    });
    const recordOf = async (p: CircleSigner) => {
      const facts = await readMemberFacts({ rpc, config: cfg, vault, member: p.address });
      const text = serializeMemberRecord(buildMemberRecord(facts, Math.floor(Date.now() / 1000)));
      const checked = await partner.checkMemberRecord(text);
      expect(checked).toMatchObject({ status: "checked", outcome: "match" });
      for (const other of personas) {
        if (other !== p) expect(text).not.toContain(BigInt(other.address).toString(16));
      }
      return { facts, text };
    };
    const [r1, r2m, r3] = [await recordOf(p1), await recordOf(p2), await recordOf(p3)];
    expect(r1.facts.rounds.map((r) => r.status)).toEqual(["payoutRound", "paidLate", "paidOnTime"]);
    expect(r2m.facts.rounds.map((r) => r.status)).toEqual(["paidOnTime", "payoutRound", "paidOnTime"]);
    expect(r3.facts.rounds.map((r) => r.status)).toEqual(["paidOnTime", "paidAfterClose", "payoutRound"]);
    // p2 got one contribution from the vault and p3's arrears straight from p3.
    expect(r2m.facts.payout).toMatchObject({
      waitingBaseUnits: "0",
      releasedBaseUnits: CONTRIBUTION.toString(),
      receivedDirectlyBaseUnits: CONTRIBUTION.toString(),
    });
    // An edited file is caught, and later blocks do not spoil an honest one. A node that keeps old
    // state answers "match"; a default starknet-devnet drops it, so the honest answer there is
    // "couldNotCheck" (run it with --state-archive-capacity full for "match").
    const forged = await partner.checkMemberRecord(r3.text.replace("paidAfterClose", "paidOnTime"));
    expect(forged).toMatchObject({ status: "checked", outcome: "mismatch" });
    await advanceTo((await rpc.getBlockTimestamp()) + DAY);
    const older = await partner.checkMemberRecord(r3.text);
    if (older.status !== "checked") throw new Error("the honest record was refused");
    expect(["match", "couldNotCheck"]).toContain(older.outcome);
    expect(older.fields.filter((f) => f.outcome === "mismatch")).toEqual([]);
  });

  it("covers leave and cancel while Forming", async () => {
    const [, , , p4, p5] = personas;
    as(p4);
    const created = await service.createCircle(
      {
        name: "Cancelled circle",
        memberCapacity: 2,
        contributionUsdc: "1",
        periodKind: "Monthly",
        homeTimezone: "UTC",
        firstDeadlineDate: "2030-01-01",
        localTime: "09:00",
        plannedStartAt: 0,
        memberNames: ["Org"],
        organizerDisplayName: "Org",
        organizerIsMember: false,
      },
      p4.address
    );
    const vault = created.circle.vaultAddress;
    as(p5);
    const joined = await service.requestJoin(vault, { address: p5.address, displayName: "Leaver" });
    expect(joined.members.some((m) => sameFelt(m.address, p5.address) && m.status === "pending")).toBe(true);
    const left = await service.leaveCircle(vault, p5.address);
    expect(left.members.some((m) => sameFelt(m.address, p5.address))).toBe(false);

    // Only the organizer may cancel.
    await expect(service.cancelCircle(vault)).rejects.toMatchObject({ key: "ORGANIZER_ONLY" });
    as(p4);
    const cancelled = await service.cancelCircle(vault);
    expect(cancelled.circle.phase).toBe("Cancelled");
  });
});
