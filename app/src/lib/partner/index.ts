// Partner (white-label) client, API version 2 (docs/PARTNER_SDK.md). A typed facade over the same
// pinned reads and call builders the app uses, for a licensed partner's own app or backend.
// Trust boundary (AGENTS.md): it never takes a private key and never signs. Every write is a list
// of unsigned calls that the member's own wallet signs; reads return on-chain state only (member
// names stay behind the invite code, in the app's metadata store).
import { normalizeFelt, type ChainConfig } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import { createGuardedChainRpc, withChainGuard, type ChainRpc } from "../chain/rpc";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { isHexAddress, verifyVaultPin } from "../chain/vaultPin";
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
import { isForbiddenMainnetToken, isMainnetIdentifier } from "../contract/network";
import { formatMoney, parseUsdcAmount } from "../dates";
import { checkMemberRecord, type MemberRecordCheck } from "../disclosure/check";
import type { CircleMetadataClient } from "../metadata/types";
import type { Address, PeriodKind, Phase } from "../types";

export const PARTNER_API_VERSION = 2 as const;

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
  /**
   * The date-locked savings factory and its pinned SavingsVault class: both or neither. Used only
   * by checkMemberRecord; every other read and call stays on rotating circles.
   */
  savingsFactoryAddress?: Address;
  savingsVaultClassHash?: string;
  savingsFactoryDeployBlock?: number;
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
  /**
   * The safe way to pay: checks the pin, then builds approve + contribute for the current round
   * with the vault's own on-chain contribution. Throws for an unverified vault or a circle that
   * is not Active. `calls.contribute` is a plain builder that trusts its arguments.
   */
  verifiedContribution(vault: Address): Promise<ContractCall[]>;
  /**
   * Checks a member record (the text of the file a member chose to share) against the chain at the
   * pinned factory, field by field. Never throws. The record is a claim: "match" does not say who
   * controls the address or who sent the file. Establish account ownership and identity yourself.
   */
  checkMemberRecord(recordText: unknown): Promise<MemberRecordCheck>;
  /** Plain builders: they check addresses but not the vault pin or the amount (see verifiedContribution). */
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

const FELT_PRIME =
  (BigInt(1) << BigInt(251)) + BigInt(17) * (BigInt(1) << BigInt(192)) + BigInt(1);

function assertClassHashHex(value: string, name = "vaultClassHash"): string {
  const trimmed = value?.trim();
  if (!trimmed || !/^0x[0-9a-fA-F]{1,64}$/.test(trimmed)) {
    throw new Error(`${name} must be a valid hex felt.`);
  }
  const parsed = BigInt(trimmed);
  if (parsed === BigInt(0) || parsed >= FELT_PRIME) {
    throw new Error(`${name} must be a non-zero felt.`);
  }
  return normalizeFelt(trimmed);
}

function toChainConfig(config: PartnerConfig): ChainConfig {
  if (isMainnetIdentifier(config.network) || (config.network !== "devnet" && config.network !== "sepolia")) {
    throw new Error("The partner client runs on devnet or Sepolia only.");
  }
  let rpcUrl: URL;
  try {
    rpcUrl = new URL(config.rpcUrl);
  } catch {
    throw new Error("rpcUrl must be a valid URL.");
  }
  if (config.network === "sepolia") {
    if (rpcUrl.protocol !== "https:") throw new Error("Sepolia rpcUrl must use https.");
  } else if (rpcUrl.protocol !== "http:" && rpcUrl.protocol !== "https:") {
    throw new Error("rpcUrl must use http or https.");
  }
  if (!isHexAddress(config.factoryAddress)) {
    throw new Error("factoryAddress must be a valid non-zero Starknet contract address.");
  }
  if (!isHexAddress(config.usdcAddress)) {
    throw new Error("usdcAddress must be a valid non-zero Starknet contract address.");
  }
  if (isForbiddenMainnetToken(config.usdcAddress)) {
    throw new Error("Mainnet USDC address is forbidden in the partner client.");
  }
  for (const name of ["factoryDeployBlock", "savingsFactoryDeployBlock"] as const) {
    const block = config[name];
    if (block !== undefined && (!Number.isSafeInteger(block) || block < 0)) {
      throw new Error(`${name} must be a non-negative integer.`);
    }
  }
  return {
    network: config.network,
    rpcUrl: config.rpcUrl,
    factoryAddress: normalizeFelt(config.factoryAddress),
    tokenAddress: normalizeFelt(config.usdcAddress),
    vaultClassHash: assertClassHashHex(config.vaultClassHash),
    deployBlock: config.factoryDeployBlock,
    ...savingsChainConfig(config),
  };
}

function savingsChainConfig(
  config: PartnerConfig
): Pick<ChainConfig, "savingsFactoryAddress" | "savingsVaultClassHash" | "savingsDeployBlock"> {
  const { savingsFactoryAddress: factory, savingsVaultClassHash: classHash } = config;
  if (factory === undefined && classHash === undefined) return {};
  if (factory === undefined || classHash === undefined) {
    throw new Error("savingsFactoryAddress and savingsVaultClassHash must be set together.");
  }
  if (!isHexAddress(factory)) {
    throw new Error("savingsFactoryAddress must be a valid non-zero Starknet contract address.");
  }
  return {
    savingsFactoryAddress: normalizeFelt(factory),
    savingsVaultClassHash: assertClassHashHex(classHash, "savingsVaultClassHash"),
    savingsDeployBlock: config.savingsFactoryDeployBlock,
  };
}

export function createPartnerClient(config: PartnerConfig, options: { rpc?: ChainRpc } = {}): PartnerClient {
  const chain = toChainConfig(config);
  const rpc = options.rpc ? withChainGuard(options.rpc, chain.network) : createGuardedChainRpc(chain);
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

  async function readCircle(vault: Address): Promise<PartnerCircleSummary> {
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
  }

  return {
    version: PARTNER_API_VERSION,
    config: Object.freeze({ ...config }),
    verifyCircle,
    readCircle,
    async verifiedContribution(vault) {
      const circle = await readCircle(vault);
      if (circle.phase !== "Active" || circle.currentRound < 1) {
        throw new Error("The circle is not taking contributions.");
      }
      return calls.contribute(circle.vault, circle.currentRound, circle.contributionBaseUnits);
    },
    checkMemberRecord: (recordText) => checkMemberRecord(rpc, chain, recordText),
    calls,
  };
}
