/**
 * Overdue rounds on starknet-devnet, against the real CircleVault: a member's payment for the next
 * round also closes the round nobody finished and pays its recipient, a lost race never strands or
 * repeats the payment, and one tap closes a round and sends its pot.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { FeltReader } from "../chain/codec";
import { readChainConfig, type ChainConfig } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import { createGuardedChainRpc, type ChainRpc } from "../chain/rpc";
import type { CircleSigner } from "../chain/signer";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { generateDeadlines } from "../schedule";
import type { Address } from "../types";
import { buildMintCall, connectDevnetWallet, isDevnetAvailable, type DevnetWallet } from "../wallets/devnetWallet";

const config: ChainConfig | null = (() => {
  if (process.env.NEXT_PUBLIC_STARKNET_NETWORK !== "devnet") return null;
  try {
    return readChainConfig(process.env);
  } catch {
    return null;
  }
})();
const DAY = 86_400;
const AMOUNT = BigInt(2_000_000);

describe.skipIf(!config)("overdue rounds on starknet-devnet", () => {
  const cfg = config as ChainConfig;
  let rpc: ChainRpc;
  let wallet: DevnetWallet;
  let service: StarknetCircleService;
  let current: CircleSigner | null = null;

  async function balanceOf(address: Address): Promise<bigint> {
    const felts = await rpc.callContract({ contractAddress: cfg.tokenAddress, entrypoint: "balance_of", calldata: [address] });
    return new FeltReader(felts).u256("balance");
  }
  async function advanceTo(timestamp: number) {
    const time = timestamp - (await rpc.getBlockTimestamp());
    const res = await fetch(cfg.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "devnet_increaseTime", params: { time } }),
    });
    const json = (await res.json()) as { error?: unknown };
    if (json.error) throw new Error(JSON.stringify(json.error));
  }

  beforeAll(async () => {
    expect(await isDevnetAvailable(cfg)).toBe(true);
    rpc = createGuardedChainRpc(cfg);
    wallet = await connectDevnetWallet(cfg);
    service = new StarknetCircleService({
      config: cfg,
      rpc,
      getSigner: () => current,
      metadata: new InProcessMetadataClient({ config: cfg, rpc, store: new MemoryMetadataStore() }),
      keyring: new MemoryInviteKeyring(),
    });
  });

  it("closes overdue rounds with a payment, survives a lost race, and closes with one tap", async () => {
    const [p1, p2, p3] = [7, 8, 9].map((i) => wallet.signerFor(i));
    for (const p of [p1, p2, p3]) {
      current = p;
      await service.send("mint", [buildMintCall(cfg.tokenAddress, p.address, AMOUNT * BigInt(5))]);
    }
    current = p1;
    const created = await service.createCircle(
      {
        name: "Overdue circle", memberCapacity: 3, contributionUsdc: "2", periodKind: "Weekly", homeTimezone: "UTC",
        firstDeadlineDate: "2030-01-01", localTime: "12:00", plannedStartAt: 0, memberNames: ["One"], organizerDisplayName: "One",
      },
      p1.address
    );
    const vault = created.circle.vaultAddress;
    for (const [p, displayName] of [[p2, "Two"], [p3, "Three"]] as const) {
      current = p;
      await service.requestJoin(vault, { address: p.address, displayName });
      await service.pendingNameReclaimForTests();
    }
    current = p1;
    await service.approveMember(vault, p2.address);
    await service.approveMember(vault, p3.address);
    const now = await service.getChainTime();
    const deadlines = generateDeadlines({
      periodKind: "Weekly", roundCount: 3, homeTimezone: "UTC", localTime: "12:00",
      firstDeadlineDate: new Date((now + 2 * DAY) * 1000).toISOString().slice(0, 10),
    });
    const proposed = await service.setPayoutOrder(vault, [p1, p2, p3].map((p) => p.address), deadlines);
    for (const p of [p1, p2, p3]) {
      current = p;
      await service.confirmOrder(vault, p.address, proposed.circle.orderVersion);
    }
    current = p1;
    await service.startCircle(vault);

    // Round 1 (pot to p1): only p2 pays. After the grace period p3 pays round 2.
    current = p2;
    await service.payContribution(vault, 1, p2.address);
    await advanceTo(deadlines[0] + DAY + 60);
    const [p1Before, p3Before] = await Promise.all([balanceOf(p1.address), balanceOf(p3.address)]);
    current = p3;
    const paid = await service.payContribution(vault, 2, p3.address);
    expect(paid.calls.map((c) => c.entrypoint)).toEqual(["approve", "contribute", "settle_round", "release_payout"]);
    expect((await balanceOf(p1.address)) - p1Before).toBe(AMOUNT);
    expect(p3Before - (await balanceOf(p3.address))).toBe(AMOUNT);
    expect(await service.readRoundInfo(vault, 1)).toMatchObject({ settled: true, payoutOwed: BigInt(0) });
    expect(await service.readRoundInfo(vault, 2)).toMatchObject({ settled: false, payers: 1 });

    // Round 2 (pot to p2) stays partial. p1's bundle for round 3 loses the race: the round is
    // closed by p2 between building and sending. The payment is rebuilt and lands exactly once.
    await advanceTo(deadlines[1] + DAY + 60);
    const submitted: string[][] = [];
    current = {
      address: p1.address,
      signTypedData: (td) => p1.signTypedData(td),
      async execute(calls) {
        submitted.push(calls.map((c) => c.entrypoint));
        if (submitted.length === 1) {
          const settle = await p2.execute([{ contractAddress: vault, entrypoint: "settle_round", calldata: ["2"] }]);
          await rpc.waitForTransaction(settle.transactionHash);
        }
        return p1.execute(calls);
      },
    };
    const p1Mid = await balanceOf(p1.address);
    const raced = await service.payContribution(vault, 3, p1.address);
    expect(submitted).toEqual([
      ["approve", "contribute", "settle_round", "release_payout"],
      ["approve", "contribute"],
    ]);
    expect(raced.contribution).toMatchObject({ round: 3, paid: true });
    expect(p1Mid - (await balanceOf(p1.address))).toBe(AMOUNT);
    // The pot the other member settled but did not send is one tap away, and repeating is harmless.
    const p2Before = await balanceOf(p2.address);
    current = p1;
    await service.releasePayout(vault, 2);
    expect((await balanceOf(p2.address)) - p2Before).toBe(AMOUNT);
    expect((await service.releasePayout(vault, 2)).rounds[1].payoutOwed).toBe("0");
    expect((await balanceOf(p2.address)) - p2Before).toBe(AMOUNT);

    // Round 3 (pot to p3, who still owes round 1): one tap settles it. The pot first covers p3's
    // debt to p1 (C-01 netting), and that money is sent in the same transaction.
    await expect(service.closeRound(vault, 3)).rejects.toMatchObject({ key: "TOO_EARLY" });
    await advanceTo(deadlines[2] + DAY + 60);
    const beforeClose = await balanceOf(p1.address);
    current = p2;
    const done = await service.closeRound(vault, 3);
    expect(done.circle.phase).toBe("Completed");
    expect((await balanceOf(p1.address)) - beforeClose).toBe(AMOUNT);
    expect(await balanceOf(vault)).toBe(BigInt(0));
  });
});
