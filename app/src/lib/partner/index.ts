// Partner (white-label) client, API version 1 (docs/PARTNER_SDK.md). A typed facade over the same
// pinned reads and call builders the app uses, for a licensed partner's own app or backend.
// Trust boundary (AGENTS.md): it never takes a private key and never signs. Every write is a list
// of unsigned calls that the member's own wallet signs; reads return on-chain state only (member
// names stay behind the invite code, in the app's metadata store).
import { normalizeFelt, type ChainConfig } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import { createGuardedChainRpc, type ChainRpc } from "../chain/rpc";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { verifyVaultPin } from "../chain/vaultPin";
import {
  buildApproveMemberCall,
  buildCancelCall,
  buildConfirmOrderCall,
  buildContributeMulticall,
  buildCreateCircleCall,
  buildLeaveCall,
  buildPayArrearsMulticall,
  buildRejectRequestCall,
  buildReleasePayoutCall,
  buildRequestJoinCall,
  buildSetPayoutOrderCall,
  buildSettleRoundCall,
  buildStartCall,
  type ContractCall,
} from "../contract/callBuilder";
import { isMainnetIdentifier } from "../contract/network";
import { formatMoney, parseUsdcAmount } from "../dates";
import type { CircleMetadataClient } from "../metadata/types";
import type { Address, PeriodKind, Phase } from "../types";

export const PARTNER_API_VERSION = 1 as const;

export interface PartnerConfig {
  /** Test networks only; mainnet is refused (AGENTS.md hard bans). */
  network: "devnet" | "sepolia";
  rpcUrl: string;
  /** The rotating-circle factory every vault must come from. */
  factoryAddress: Address;
  usdcAddress: Address;
  /** The pinned CircleVault class hash; any other class is refused. */
  vaultClassHash: string;
  /** Lower bound for event scans (the factory's deploy block). */
  factoryDeployBlock?: number;
}

export interface PartnerRound {
  round: number;
  recipient: Address;
  deadline: number;
  closesAt?: number;
  settled: boolean;
  payoutOwedBaseUnits: string;
  paidCount: number;
  expectedPayers: number;
}

export interface PartnerCircleSummary {
  vault: Address;
  phase: Phase;
  memberCapacity: number;
  size: number;
  contributionBaseUnits: string;
  /** Display form, e.g. "$25" (USDC: 1 USDC = $1). */
  contribution: string;
  periodKind: PeriodKind;
  currentRound: number;
  orderVersion: number;
  payoutOrder: Address[];
  deadlines: number[];
  rounds: PartnerRound[];
}

export interface PartnerCalls {
  createCircle(input: { memberCapacity: number; contributionUsd: string; periodKind: PeriodKind }): ContractCall[];
  requestJoin(vault: Address): ContractCall[];
  approveMember(vault: Address, member: Address): ContractCall[];
  rejectRequest(vault: Address, member: Address): ContractCall[];
  setPayoutOrder(vault: Address, order: readonly Address[], deadlines: readonly number[]): ContractCall[];
  confirmOrder(vault: Address, orderVersion: number): ContractCall[];
  start(vault: Address): ContractCall[];
  /** Approve exactly one contribution, then contribute: the member's wallet signs both. */
  contribute(vault: Address, round: number, contributionBaseUnits: string): ContractCall[];
  payArrears(vault: Address, round: number, contributionBaseUnits: string): ContractCall[];
  settleRound(vault: Address, round: number): ContractCall[];
  releasePayout(vault: Address, round: number): ContractCall[];
  leave(vault: Address): ContractCall[];
  cancel(vault: Address): ContractCall[];
}

export interface PartnerClient {
  readonly version: typeof PARTNER_API_VERSION;
  readonly config: Readonly<PartnerConfig>;
  /** True only for a vault registered by the configured factory with the pinned class. */
  verifyCircle(vault: Address): Promise<boolean>;
  /** On-chain state of a verified circle. Throws for anything else. */
  readCircle(vault: Address): Promise<PartnerCircleSummary>;
  readonly calls: PartnerCalls;
}

/** Reads need no names; the partner keeps its own member records. */
const NO_METADATA: CircleMetadataClient = {
  async register() {
    throw new Error("The partner client does not write app metadata.");
  },
  async view() {
    return null;
  },
  async claim() {
    throw new Error("The partner client does not write app metadata.");
  },
  async addInviteCode() {
    throw new Error("The partner client does not write app metadata.");
  },
};

function toChainConfig(config: PartnerConfig): ChainConfig {
  if (isMainnetIdentifier(config.network) || (config.network !== "devnet" && config.network !== "sepolia")) {
    throw new Error("The partner client runs on devnet or Sepolia only.");
  }
  return {
    network: config.network,
    rpcUrl: config.rpcUrl,
    factoryAddress: normalizeFelt(config.factoryAddress),
    tokenAddress: normalizeFelt(config.usdcAddress),
    vaultClassHash: normalizeFelt(config.vaultClassHash),
    deployBlock: config.factoryDeployBlock,
  };
}

export function createPartnerClient(config: PartnerConfig, options: { rpc?: ChainRpc } = {}): PartnerClient {
  const chain = toChainConfig(config);
  const rpc = options.rpc ?? createGuardedChainRpc(chain);
  const service = new StarknetCircleService({
    config: chain,
    rpc,
    // Read-only: there is no signer, so the service can never send a transaction.
    getSigner: () => null,
    metadata: NO_METADATA,
    keyring: new MemoryInviteKeyring(),
  });
  const token = chain.tokenAddress;

  const calls: PartnerCalls = {
    createCircle: ({ memberCapacity, contributionUsd, periodKind }) => [
      buildCreateCircleCall(chain.factoryAddress, memberCapacity, parseUsdcAmount(contributionUsd), periodKind),
    ],
    requestJoin: (vault) => [buildRequestJoinCall(vault)],
    approveMember: (vault, member) => [buildApproveMemberCall(vault, member)],
    rejectRequest: (vault, member) => [buildRejectRequestCall(vault, member)],
    setPayoutOrder: (vault, order, deadlines) => [buildSetPayoutOrderCall(vault, order, deadlines)],
    confirmOrder: (vault, orderVersion) => [buildConfirmOrderCall(vault, orderVersion)],
    start: (vault) => [buildStartCall(vault)],
    contribute: (vault, round, contributionBaseUnits) =>
      buildContributeMulticall({ tokenAddress: token, vaultAddress: vault, round, contributionBaseUnits }),
    payArrears: (vault, round, contributionBaseUnits) =>
      buildPayArrearsMulticall({ tokenAddress: token, vaultAddress: vault, round, contributionBaseUnits }),
    settleRound: (vault, round) => [buildSettleRoundCall(vault, round)],
    releasePayout: (vault, round) => [buildReleasePayoutCall(vault, round)],
    leave: (vault) => [buildLeaveCall(vault)],
    cancel: (vault) => [buildCancelCall(vault)],
  };

  async function verifyCircle(vault: Address): Promise<boolean> {
    const check = await verifyVaultPin(rpc, chain, vault);
    return check.ok && check.mode !== "savings";
  }

  return {
    version: PARTNER_API_VERSION,
    config: Object.freeze({ ...config }),
    verifyCircle,
    async readCircle(vault) {
      if (!(await verifyCircle(vault))) throw new Error("Not a circle of the configured factory.");
      const { circle, rounds } = await service.readDetails(vault, null);
      return {
        vault: normalizeFelt(circle.vaultAddress),
        phase: circle.phase,
        memberCapacity: circle.memberCapacity,
        size: circle.size,
        contributionBaseUnits: circle.contribution,
        contribution: formatMoney(circle.contribution),
        periodKind: circle.periodKind,
        currentRound: circle.currentRound,
        orderVersion: circle.orderVersion,
        payoutOrder: [...circle.payoutOrder],
        deadlines: [...circle.deadlines],
        rounds: rounds.map((r) => ({
          round: r.round,
          recipient: r.recipient,
          deadline: r.deadline,
          closesAt: r.closesAt,
          settled: r.settled,
          payoutOwedBaseUnits: r.payoutOwed,
          paidCount: r.paidCount,
          expectedPayers: r.expectedPayers,
        })),
      };
    },
    calls,
  };
}
