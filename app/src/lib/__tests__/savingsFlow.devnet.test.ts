/**
 * Date-locked savings mode end to end on starknet-devnet through StarknetCircleService:
 * create through the savings factory, join, agree, start, pay (on time, late and not at all),
 * the unlock date, and release by anyone to each member only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { FeltReader } from "../chain/codec";
import { readChainConfig, sameFelt, type ChainConfig } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import { createGuardedChainRpc, type ChainRpc } from "../chain/rpc";
import type { CircleSigner } from "../chain/signer";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { savedOfMember } from "../savings/mockSavings";
import { buildMintCall, connectDevnetWallet, isDevnetAvailable } from "../wallets/devnetWallet";
import { readMemberFacts } from "../disclosure/readFacts";
import { buildMemberRecord, serializeMemberRecord } from "../disclosure/record";
import { createPartnerClient } from "../partner";
import type { Address } from "../types";

const config: ChainConfig | null = (() => {
  if (process.env.NEXT_PUBLIC_STARKNET_NETWORK !== "devnet") return null;
  try {
    const cfg = readChainConfig(process.env);
    return cfg?.savingsFactoryAddress ? cfg : null;
  } catch {
    return null;
  }
})();

if (!config) {
  console.log("SKIP savings devnet flow: the savings factory variables are not set.");
}

const DAY = 86_400;
const AMOUNT = BigInt(3_000_000); // 3 mock USDC per payment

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

describe.skipIf(!config)("savings mode on starknet-devnet", () => {
  const cfg = config as ChainConfig;
  let rpc: ChainRpc;
  let service: StarknetCircleService;
  let current: CircleSigner | null = null;
  let saver: CircleSigner;
  let late: CircleSigner;
  let stranger: CircleSigner;

  async function balanceOf(address: Address): Promise<bigint> {
    const felts = await rpc.callContract({ contractAddress: cfg.tokenAddress, entrypoint: "balance_of", calldata: [address] });
    return new FeltReader(felts).u256("balance");
  }

  async function advanceTo(target: number) {
    const now = await rpc.getBlockTimestamp();
    // devnet_increaseTime also mines a block with the new timestamp.
    if (target > now) await rpcCall(cfg.rpcUrl, "devnet_increaseTime", { time: target - now });
  }

  beforeAll(async () => {
    expect(await isDevnetAvailable(cfg)).toBe(true);
    rpc = createGuardedChainRpc(cfg);
    const wallet = await connectDevnetWallet(cfg);
    // Personas 7..9 keep this file independent of the rotating flow (1..6).
    [saver, late, stranger] = [7, 8, 9].map((i) => wallet.signerFor(i));
    service = new StarknetCircleService({
      config: cfg,
      rpc,
      getSigner: () => current,
      metadata: new InProcessMetadataClient({ config: cfg, rpc, store: new MemoryMetadataStore() }),
      keyring: new MemoryInviteKeyring(),
    });
    current = saver;
    for (const p of [saver, late]) {
      await service.send("mint", [buildMintCall(cfg.tokenAddress, p.address, AMOUNT * BigInt(10))]);
    }
  });

  it("locks savings until the unlock date and returns each member's own total only", async () => {
    expect(service.savingsAvailable()).toBe(true);
    const now = await rpc.getBlockTimestamp();
    const firstDeadlineDate = new Date((now + 3 * DAY) * 1000).toISOString().slice(0, 10);

    current = saver;
    const created = await service.createSavingsCircle(
      {
        name: "Devnet savings",
        memberCapacity: 3,
        contributionUsdc: "3",
        periodKind: "Weekly",
        homeTimezone: "UTC",
        localTime: "12:00",
        firstDeadlineDate,
        roundCount: 2,
        unlockDelayDays: 1,
        organizerDisplayName: "Saver",
      },
      saver.address
    );
    const vault = created.circle.vaultAddress;
    expect(created.circle.mode).toBe("savings");
    expect(await service.verifyVault(vault)).toEqual({ ok: true, mode: "savings" });
    expect(created.savings).toMatchObject({ roundCount: 2, scheduleVersion: 1 });
    expect(created.members.find((m) => sameFelt(m.address, saver.address))?.confirmedOrderVersion).toBe(1);

    current = late;
    await service.requestJoin(vault, { address: late.address, displayName: "Late" });
    current = saver;
    let d = await service.approveMember(vault, late.address);
    expect(d.savings!.scheduleVersion).toBe(1);
    current = late;
    d = await service.confirmSavingsSchedule(vault, late.address, 1);
    current = saver;
    d = await service.startCircle(vault);
    expect(d.circle.phase).toBe("Active");
    expect(d.circle.currentRound).toBe(1);

    // Round 1: both save on time.
    d = await service.contributeSavings(vault, 1, saver.address);
    current = late;
    d = await service.contributeSavings(vault, 1, late.address);
    expect(d.savings!.totalSavedBaseUnits).toBe((AMOUNT * BigInt(2)).toString());

    // Round 2 opens at the first deadline; only the saver pays it. Release is still locked.
    await advanceTo(d.circle.deadlines[0] + 60);
    current = saver;
    d = await service.contributeSavings(vault, 2, saver.address);
    expect(d.circle.currentRound).toBe(2);
    await expect(service.releaseSavings(vault, saver.address)).rejects.toMatchObject({ key: "TOO_EARLY" });

    // Unlock: a stranger releases both totals; each goes to its own member.
    await advanceTo(d.savings!.unlockAt + 60);
    const [saverBefore, lateBefore] = await Promise.all([balanceOf(saver.address), balanceOf(late.address)]);
    current = stranger;
    d = await service.releaseSavings(vault, saver.address);
    d = await service.releaseSavings(vault, late.address);
    expect(d.circle.phase).toBe("Completed");
    expect(d.savings!.totalSavedBaseUnits).toBe("0");
    expect(savedOfMember(d, saver.address)).toBe(BigInt(0));
    expect((await balanceOf(saver.address)) - saverBefore).toBe(AMOUNT * BigInt(2));
    expect((await balanceOf(late.address)) - lateBefore).toBe(AMOUNT);
    // Asking again is not an error: the vault refuses it and the app shows that it is already done.
    d = await service.releaseSavings(vault, late.address);
    expect(savedOfMember(d, late.address)).toBe(BigInt(0));
    expect((await balanceOf(late.address)) - lateBefore).toBe(AMOUNT);

    // The late member's own record, checked by a partner on the real chain.
    const facts = await readMemberFacts({ rpc, config: cfg, vault, member: late.address });
    expect(facts.rounds.map((r) => r.status)).toEqual(["paidOnTime", "missed"]);
    expect(facts.savings).toMatchObject({ heldBaseUnits: "0", releasedBaseUnits: AMOUNT.toString() });
    const partner = createPartnerClient({
      network: "devnet",
      rpcUrl: cfg.rpcUrl,
      factoryAddress: cfg.factoryAddress,
      usdcAddress: cfg.tokenAddress,
      vaultClassHash: cfg.vaultClassHash,
      savingsFactoryAddress: cfg.savingsFactoryAddress,
      savingsVaultClassHash: cfg.savingsVaultClassHash,
    });
    const text = serializeMemberRecord(buildMemberRecord(facts, Math.floor(Date.now() / 1000)));
    expect(await partner.checkMemberRecord(text)).toMatchObject({ status: "checked", outcome: "match" });
  });
});
