/**
 * Round keeper on starknet-devnet: when a payer never pays, nobody has to press anything. After
 * the round closes, the keeper's own account settles it and releases the collected part of the pot
 * to the fixed recipient; the non-payer keeps owing arrears.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { FeltReader } from "../chain/codec";
import { readChainConfig, sameFelt, type ChainConfig } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import { createGuardedChainRpc, type ChainRpc } from "../chain/rpc";
import type { CircleSigner } from "../chain/signer";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { generateDeadlines } from "../schedule";
import { buildMintCall, connectDevnetWallet, isDevnetAvailable, type DevnetWallet } from "../wallets/devnetWallet";
import type { Address } from "../types";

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

describe.skipIf(!config || !process.env.KEEPER_ACCOUNTS_FILE)("round keeper on starknet-devnet", () => {
  const cfg = config as ChainConfig;
  let rpc: ChainRpc;
  let wallet: DevnetWallet;
  let service: StarknetCircleService;
  let current: CircleSigner | null = null;

  async function balanceOf(address: Address): Promise<bigint> {
    const felts = await rpc.callContract({ contractAddress: cfg.tokenAddress, entrypoint: "balance_of", calldata: [address] });
    return new FeltReader(felts).u256("balance");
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

  it("settles a round nobody finished and releases the collected part to its recipient", async () => {
    // Personas 7..9 are circle members here; persona 0 (the deployer) is only the keeper.
    const [org, payer, absent] = [7, 8, 9].map((i) => wallet.signerFor(i));
    current = org;
    for (const p of [org, payer, absent]) {
      await service.send("mint", [buildMintCall(cfg.tokenAddress, p.address, AMOUNT * BigInt(5))]);
    }
    const created = await service.createCircle(
      {
        name: "Keeper circle",
        memberCapacity: 3,
        contributionUsdc: "2",
        periodKind: "Weekly",
        homeTimezone: "UTC",
        firstDeadlineDate: "2030-01-01",
        localTime: "12:00",
        plannedStartAt: 0,
        memberNames: ["Org"],
        organizerDisplayName: "Org",
      },
      org.address
    );
    const vault = created.circle.vaultAddress;
    for (const p of [payer, absent]) {
      current = p;
      await service.requestJoin(vault, { address: p.address, displayName: p === payer ? "Payer" : "Absent" });
      await service.pendingNameReclaimForTests();
    }
    current = org;
    await service.approveMember(vault, payer.address);
    await service.approveMember(vault, absent.address);
    const now = await service.getChainTime();
    const deadlines = generateDeadlines({
      periodKind: "Weekly",
      roundCount: 3,
      homeTimezone: "UTC",
      firstDeadlineDate: new Date((now + 2 * DAY) * 1000).toISOString().slice(0, 10),
      localTime: "12:00",
    });
    const proposed = await service.setPayoutOrder(vault, [org.address, payer.address, absent.address], deadlines);
    for (const p of [org, payer, absent]) {
      current = p;
      await service.confirmOrder(vault, p.address, proposed.circle.orderVersion);
    }
    current = org;
    await service.startCircle(vault);

    // Round 1 (recipient org): only `payer` pays. The round stays open.
    current = payer;
    await service.payContribution(vault, 1, payer.address);

    const script = path.resolve(__dirname, "../../../../scripts/keeper.sh");
    const env = {
      ...process.env,
      DEVNET_PORT: new URL(cfg.rpcUrl).port,
      FACTORY: cfg.factoryAddress,
      SAVINGS_FACTORY: "",
      VAULTS: vault,
      KEEPER_ACCOUNTS_FILE: process.env.KEEPER_ACCOUNTS_FILE,
      KEEPER_ACCOUNT: "local",
    };
    const early = spawnSync("bash", [script], { env, encoding: "utf8" });
    expect(early.status, early.stderr).toBe(0);
    expect(early.stdout).toContain("0 calls planned");

    // After deadline + grace the round is settled and released without any member.
    const details = await service.readDetails(vault);
    const closesAt = details.rounds[0].closesAt!;
    await rpcCall(cfg.rpcUrl, "devnet_increaseTime", { time: closesAt + 60 - (await rpc.getBlockTimestamp()) });
    const orgBefore = await balanceOf(org.address);
    const dry = spawnSync("bash", [script], { env, encoding: "utf8" });
    expect(dry.status, dry.stderr).toBe(0);
    expect(dry.stdout).toContain("settle_round(1)");
    expect(await balanceOf(org.address)).toBe(orgBefore);
    const sent = spawnSync("bash", [script, "--send"], { env, encoding: "utf8" });
    expect(sent.status, sent.stderr).toBe(0);
    expect(sent.stdout).toContain("SENT");
    expect(sent.stdout).toContain("release_payout(1)");
    // The factory scan read every block up to the head verified at the start of the run.
    expect(sent.stdout).toMatch(/SCAN 0x[0-9a-f]+: end, /);
    const orgAfter = await balanceOf(org.address);
    console.info(`keeper devnet: recipient balance ${orgBefore} -> ${orgAfter} (delta ${orgAfter - orgBefore})`);
    expect(orgAfter - orgBefore).toBe(AMOUNT);
    const after = await service.readDetails(vault);
    expect(after.rounds[0].settled).toBe(true);
    expect(after.rounds[0].payoutOwed).toBe("0");
    expect(sameFelt(after.rounds[0].recipient, org.address)).toBe(true);
    // Nothing left to do: a second pass sends nothing.
    const again = spawnSync("bash", [script], { env, encoding: "utf8" });
    expect(again.status, again.stderr).toBe(0);
    expect(again.stdout).toContain("0 calls planned");

    // A dry run over the whole factory (no VAULTS filter) scans every circle on this devnet, ends
    // cleanly, sends nothing and writes no cursor.
    const stateDir = mkdtempSync(path.join(os.tmpdir(), "keeper-state-"));
    try {
      const full = spawnSync("bash", [script], { env: { ...env, VAULTS: "", KEEPER_STATE_DIR: stateDir }, encoding: "utf8" });
      expect(full.status, full.stderr).toBe(0);
      expect(full.stdout).toMatch(/SCAN 0x[0-9a-f]+: (end|batch), /);
      expect(full.stdout).not.toContain("SENT");
      expect(full.stdout).toContain("dry run");
      expect(readdirSync(stateDir)).toEqual([]);
      expect(await balanceOf(org.address)).toBe(orgAfter);
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
