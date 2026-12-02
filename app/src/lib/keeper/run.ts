// Round keeper pass for any signer the caller supplies (a member's session in the app, a devnet
// persona in tests). The app holds no keeper key: the unattended keeper is scripts/keeper.sh, which
// signs with a testnet account file from ~/.altinginibe-secrets/. Every call it can make pays only a
// round's fixed recipient or a member's own savings.
import { normalizeFelt, type ChainConfig } from "../chain/config";
import { toCircleTxError } from "../chain/errors";
import { MemoryInviteKeyring } from "../chain/keyring";
import { selectorOf, type ChainRpc } from "../chain/rpc";
import type { CircleSigner } from "../chain/signer";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { CONTRACT_EVENTS } from "../contract/names";
import type { CircleMetadataClient } from "../metadata/types";
import type { Address, CircleDetails } from "../types";
import { planKeeperActions, type KeeperAction } from "./plan";

/** Upper bound on calls per circle and per run, so one misbehaving vault cannot loop. */
export const KEEPER_MAX_ACTIONS_PER_CIRCLE = 8;
/** Upper bound on circles per run (the oldest first); the next run continues. */
export const KEEPER_MAX_CIRCLES = 200;

export interface KeeperOutcome {
  vault: Address;
  action: KeeperAction;
  ok: boolean;
  error?: string;
}

export interface KeeperReport {
  circles: number;
  outcomes: KeeperOutcome[];
  dryRun: boolean;
}

/** The keeper reads no names: metadata needs an invite code it never has. */
const NO_METADATA: CircleMetadataClient = {
  async register() {
    throw new Error("The keeper does not write metadata.");
  },
  async view() {
    return null;
  },
  async claim() {
    throw new Error("The keeper does not write metadata.");
  },
  async addInviteCode() {
    throw new Error("The keeper does not write metadata.");
  },
};

export function createKeeperService(config: ChainConfig, rpc: ChainRpc, signer: CircleSigner): StarknetCircleService {
  return new StarknetCircleService({
    config,
    rpc,
    getSigner: () => signer,
    metadata: NO_METADATA,
    keyring: new MemoryInviteKeyring(),
  });
}

/**
 * Vaults created by the configured factories (rotating and, when set, savings), oldest first.
 * Outside devnet a factory without a known deploy block is skipped: never a scan from block 0.
 */
export async function discoverVaults(rpc: ChainRpc, config: ChainConfig): Promise<Address[]> {
  const factories: Array<{ address: Address; fromBlock?: number }> = [
    { address: config.factoryAddress, fromBlock: config.deployBlock },
  ];
  if (config.savingsFactoryAddress) {
    factories.push({ address: config.savingsFactoryAddress, fromBlock: config.savingsDeployBlock });
  }
  const selector = selectorOf(CONTRACT_EVENTS.circleCreated);
  const vaults: Address[] = [];
  for (const factory of factories) {
    if (config.network !== "devnet" && !factory.fromBlock) continue;
    const scan = await rpc.getEvents({ address: factory.address, keys: [[selector]], fromBlock: factory.fromBlock });
    for (const e of scan.events) {
      if (BigInt(e.fromAddress) !== BigInt(factory.address) || e.keys.length < 3) continue;
      try {
        const vault = normalizeFelt(e.keys[2]);
        if (!vaults.includes(vault)) vaults.push(vault);
      } catch {
        continue;
      }
    }
  }
  return vaults.slice(0, KEEPER_MAX_CIRCLES);
}

async function perform(service: StarknetCircleService, vault: Address, action: KeeperAction): Promise<CircleDetails> {
  switch (action.kind) {
    case "settle":
      return service.settleRound(vault, action.round);
    case "release":
      return service.releasePayout(vault, action.round);
    case "releaseSavings":
      return service.releaseSavings(vault, action.member);
  }
}

/**
 * One keeper pass: for each circle, send the first planned call, re-read the vault, plan again,
 * and stop at the first failure (a later round waits for the earlier one) or after
 * KEEPER_MAX_ACTIONS_PER_CIRCLE calls. A dry run only lists the plan.
 */
export async function runKeeperOnce(
  service: StarknetCircleService,
  rpc: ChainRpc,
  vaults: readonly Address[],
  options: { dryRun?: boolean } = {}
): Promise<KeeperReport> {
  const outcomes: KeeperOutcome[] = [];
  for (const vault of vaults) {
    let details: CircleDetails;
    try {
      details = await service.readDetails(vault, null);
    } catch (err) {
      outcomes.push({ vault, action: { kind: "settle", round: 0 }, ok: false, error: toCircleTxError(err).key });
      continue;
    }
    for (let step = 0; step < KEEPER_MAX_ACTIONS_PER_CIRCLE; step += 1) {
      const now = await rpc.getBlockTimestamp();
      const plan = planKeeperActions(details, now);
      if (plan.length === 0) break;
      if (options.dryRun) {
        for (const action of plan) outcomes.push({ vault, action, ok: true });
        break;
      }
      const action = plan[0];
      try {
        details = await perform(service, vault, action);
        outcomes.push({ vault, action, ok: true });
      } catch (err) {
        outcomes.push({ vault, action, ok: false, error: toCircleTxError(err).key });
        break;
      }
    }
  }
  return { circles: vaults.length, outcomes, dryRun: options.dryRun === true };
}
