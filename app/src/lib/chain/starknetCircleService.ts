import type {
  CircleService,
  InviteLookupResult,
  PayContributionResult,
} from "../circleService";
import {
  buildApproveMemberCall,
  buildCancelCall,
  buildConfirmOrderCall,
  buildContributeMulticall,
  buildCreateCircleCall,
  buildLeaveCall,
  buildMockMintCall,
  buildPayArrearsMulticall,
  buildRejectRequestCall,
  buildReleasePayoutCall,
  buildRemoveMemberCall,
  buildRequestJoinCall,
  buildSetPayoutOrderCall,
  buildSettleRoundCall,
  buildStartCall,
  TEST_USDC_MINT_AMOUNT,
  type ContractCall,
} from "../contract/callBuilder";
import {
  CONTRACT_EVENTS,
  ERC20_ENTRYPOINTS,
  SAVINGS_CONTRACT_EVENTS,
  SAVINGS_VAULT_VIEW_ENTRYPOINTS,
  VAULT_VIEW_ENTRYPOINTS,
} from "../contract/names";
import {
  buildConfirmScheduleCall,
  buildReleaseSavingsCall,
  buildSavingsContributeCalls,
  buildSetScheduleCall,
  decodeSavingsRoundInfo,
  decodeSavingsSchedule,
} from "../savings/calls";
import {
  generateSavingsSchedule,
  savingsEligible,
  validateSavingsSchedule,
} from "../savings/schedule";
import { canMintTestUsdc } from "../wallets/starkzapWallet";
import { MAX_MEMBER_COUNT, MIN_MEMBER_COUNT, parseUsdcAmount } from "../dates";
import { generateInviteCode, validateCircleName } from "../circleRules";
import {
  buildCircleActionTypedData,
  sha256Hex,
  SIGNATURE_MAX_FUTURE_SKEW_SECONDS,
  validateDisplayName,
} from "../metadata/typedData";
import { displayNameKey } from "../metadata/displayNameKey";
import {
  MetadataError,
  MetadataTransportError,
  NAME_TAKEN_ERROR,
  type CircleMetadataClient,
  type CircleMetadataView,
  type PrivateClaimBody,
} from "../metadata/types";
import type {
  Address,
  Circle,
  CircleDetails,
  Contribution,
  CreateCircleInput,
  CreateSavingsCircleInput,
  Member,
  Phase,
  RoundState,
  SavingsRoundSummary,
} from "../types";
import {
  decodeConfig,
  decodePhase,
  decodeRoundInfo,
  decodeSchedule,
  FeltReader,
  type RoundInfo,
  type VaultConfig,
} from "./codec";
import { normalizeFelt, sameFelt, type ChainConfig } from "./config";
import { CircleTxError, PRIVATE_TX_ERROR_KEYS, toCircleTxError } from "./errors";
import { keyringNamespace, type InviteKeyring } from "./keyring";
import {
  buildClaimProofCall,
  checkClaimProof,
  claimProofTarget,
  generateClaimSecret,
} from "../strk20/claimProof";
import {
  LocalStoragePrivateClaimStore,
  MemoryPrivateClaimStore,
  type PrivateClaimStore,
} from "../strk20/pendingClaims";
import { selectorOf, type ChainEvent, type ChainReceipt, type ChainRpc } from "./rpc";
import { txStatusBus, type CircleSigner } from "./signer";
import {
  isHexAddress,
  isRegisteredCircle,
  verifyVaultPin,
  type VaultCheck,
} from "./vaultPin";

export type { VaultCheck };

export interface StarknetCircleServiceDeps {
  config: ChainConfig;
  rpc: ChainRpc;
  /** Returns the connected account, or null when read-only. */
  getSigner: () => CircleSigner | null;
  metadata: CircleMetadataClient;
  keyring: InviteKeyring;
  /** Injectable clock for metadata signatures (UNIX seconds). */
  now?: () => number;
  /** Injectable sleep used while waiting for the next real second (R5-C-03). */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Longest time a signed metadata write waits for an earlier write in the same
   * replay slot before going ahead anyway (R6-03). Default SLOT_WAIT_TIMEOUT_MS.
   */
  slotWaitTimeoutMs?: number;
  /**
   * Optional hook called after a new vault is created and before vault writes
   * (request_join / approve_member) so passkey session policies can include the
   * brand-new vault address (U-1). No-op on devnet or when omitted.
   */
  ensureSessionCovers?: (vault: Address) => Promise<void>;
  /**
   * On-device store of the display name this account last used per circle (R7 X-7).
   * Default: localStorage in the browser, memory elsewhere. It never holds invite codes.
   */
  displayNames?: DisplayNameStore;
  /**
   * Private mode (beta): on-device pending private name claims (claim secret, name, join
   * transaction) between the private join and the stored name (PR1 review A1). Default:
   * localStorage in the browser, memory elsewhere.
   */
  privateClaims?: PrivateClaimStore;
  /** Logger for best-effort failures (default console.warn). Never given invite codes. */
  warn?: (message: string) => void;
}

/**
 * Last display name per (circle, account) on this device (R7 X-7). Used to re-claim a
 * verified name when the server copy is missing or still unverified. Names only: the
 * invite code stays in the InviteKeyring and is never written here.
 */
export interface DisplayNameStore {
  get(vault: Address, account: Address): string | null;
  set(vault: Address, account: Address, displayName: string): void;
}

export class MemoryDisplayNameStore implements DisplayNameStore {
  protected names: Record<string, string> = {};

  protected static key(vault: Address, account: Address): string {
    return `${normalizeFelt(vault)}|${normalizeFelt(account)}`;
  }

  get(vault: Address, account: Address): string | null {
    return this.names[MemoryDisplayNameStore.key(vault, account)] ?? null;
  }

  set(vault: Address, account: Address, displayName: string): void {
    this.names[MemoryDisplayNameStore.key(vault, account)] = displayName;
    this.persist();
  }

  protected persist(): void {}
}

const DISPLAY_NAME_STORAGE_KEY = "savings-circle-display-names-v1";
/** Bound on stored names so the entry cannot grow without limit. */
const MAX_STORED_DISPLAY_NAMES = 100;

export class LocalStorageDisplayNameStore extends MemoryDisplayNameStore {
  constructor(private readonly namespace: string) {
    super();
    try {
      const raw = window.localStorage.getItem(this.storageKey());
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === "string") this.names[k] = v;
        }
      }
    } catch {
      // Unreadable storage: start empty.
    }
  }

  private storageKey(): string {
    return `${DISPLAY_NAME_STORAGE_KEY}:${this.namespace}`;
  }

  protected persist(): void {
    const entries = Object.entries(this.names);
    if (entries.length > MAX_STORED_DISPLAY_NAMES) {
      this.names = Object.fromEntries(entries.slice(-MAX_STORED_DISPLAY_NAMES));
    }
    try {
      window.localStorage.setItem(this.storageKey(), JSON.stringify(this.names));
    } catch {
      // Storage full or blocked: the name stays in memory for this page load.
    }
  }
}

/**
 * Waits before each verified re-claim attempt after request_join (R7 X-7, R8 round 3 F2):
 * about 2 s, 5 s, 12 s and 25 s (44 s in total, four attempts). The first wait also gives
 * the RPC node time to see the account that request_join just deployed; the longer tail
 * covers a metadata server whose RPC node lags the client's by more than a few seconds.
 */
export const VERIFIED_RECLAIM_DELAYS_MS: readonly number[] = [2_000, 5_000, 12_000, 25_000];

/** Result of a verified display-name re-claim (R7 X-7). Never carries the invite code. */
export type VerifiedReclaimOutcome =
  | { status: "verified"; attempts: number }
  | {
      status: "failed";
      attempts: number;
      /** "unverified": the server still saw an undeployed account; otherwise the last error. */
      reason: "unverified" | "network" | "http" | "other";
      /** HTTP status of the last metadata error, if any. */
      httpStatus?: number;
    };

/**
 * Private mode (beta) claim attempts after the join receipt (PR1 review O4): the first at
 * once, because the client already holds the SUCCEEDED receipt, then backoff for a
 * metadata server whose RPC node lags (403 "not found yet").
 */
export const PRIVATE_CLAIM_DELAYS_MS: readonly number[] = [0, 2_000, 5_000, 12_000, 25_000];

/** A user-started "Save my name" retry: one quick attempt, then two short waits. */
export const PRIVATE_CLAIM_RETRY_DELAYS_MS: readonly number[] = [0, 3_000, 8_000];

/**
 * Waits before each attempt to release a stale name after a rejection, a removal or a leave
 * while Forming (G1, 2026-12-01 audit). The metadata server checks the chain itself, and its
 * RPC node may lag the client's by a few seconds, so "still linked" is retried twice.
 */
export const RELEASE_STALE_NAME_DELAYS_MS: readonly number[] = [1_000, 4_000, 12_000];

/**
 * Result of a private-mode name claim (beta). Never carries the name, the claim secret or
 * the invite code. Reasons that end the claim for good (the pending entry is deleted):
 * "proof" (HTTP 422) and "exists" (another name is already stored for this address).
 * "nameTaken" keeps the entry so the member can pick another name and retry.
 */
export type PrivateClaimOutcome =
  | { status: "stored"; attempts: number }
  | {
      status: "failed";
      attempts: number;
      reason:
        | "network"
        | "http"
        | "other"
        | "unsupported"
        | "proof"
        | "exists"
        | "nameTaken"
        | "noPending"
        | "noJoin";
      httpStatus?: number;
    };

/**
 * Transport failures tagged at the metadata client boundary, HTTP 429 and HTTP 500-599
 * may succeed later; nothing else does (XCF-5). A TypeError thrown by the signer or by
 * signature formatting is not a network error and is never retried.
 */
/**
 * 2026-12-04 audit F-B: waits between attempts of the organizer's register write once the
 * new vault exists (first attempt immediately). Only rate limits (429), server errors (5xx)
 * and transport failures are retried; each attempt is signed again with a fresh issued_at.
 */
export const REGISTER_RETRY_DELAYS_MS: readonly number[] = [0, 2_000, 6_000];
/** A Retry-After longer than this is not waited out inside one create flow. */
export const REGISTER_MAX_RETRY_AFTER_SECONDS = 30;

/**
 * The vault exists on-chain but its name, timezone and invite-code hash are not stored yet
 * (F-B). Nothing is lost: the fields stay on this service and finishPendingSetup(vault) stores
 * them and finishes the organizer's own setup, without deploying a second vault.
 */
export class RegistrationPendingError extends CircleTxError {
  constructor(
    public readonly vault: Address,
    options?: { cause?: unknown }
  ) {
    super("METADATA_PENDING", { cause: options?.cause, message: "Circle created; its details are not saved yet." });
    this.name = "RegistrationPendingError";
  }
}

/** What finishPendingSetup still has to do for a vault whose register write failed. */
interface PendingSetup {
  organizer: Address;
  fields: {
    name: string;
    homeTimezone: string;
    localTime: string;
    inviteCodeHash: string;
    organizerName: string;
  };
  mode: "rotating" | "savings";
  /** Rotating circles: the organizer also joins (CreateCircleInput.organizerIsMember). */
  organizerJoins: boolean;
  /** Savings circles: the first schedule to propose and confirm. */
  schedule?: { deadlines: number[]; unlockAt: number };
}

/** 429 UNVERIFIED_CAP from the claim route (see MetadataErrorCode). */
export function isUnverifiedCapError(err: unknown): boolean {
  return err instanceof MetadataError && err.status === 429 && err.code === "UNVERIFIED_CAP";
}

export function isRetryableClaimError(err: unknown): boolean {
  if (err instanceof MetadataError) {
    return err.status === 429 || (err.status >= 500 && err.status <= 599);
  }
  return err instanceof MetadataTransportError;
}

function claimFailureReason(err: unknown): "network" | "http" | "other" {
  if (err instanceof MetadataError) return "http";
  return err instanceof MetadataTransportError ? "network" : "other";
}

/** Private claim failure reason; see PrivateClaimOutcome for which ones end the claim. */
function privateClaimFailureReason(
  err: unknown
): "network" | "http" | "other" | "proof" | "exists" | "nameTaken" {
  if (err instanceof MetadataError) {
    if (err.status === 422) return "proof";
    if (err.status === 409) return err.code === "NAME_TAKEN" ? "nameTaken" : "exists";
    return "http";
  }
  return err instanceof MetadataTransportError ? "network" : "other";
}

/**
 * True when the join certainly never reached the chain: the user refused in the wallet, or
 * the app or wallet guards of private mode stopped it before submission.
 */
function isNotSubmitted(err: unknown): boolean {
  return (
    err instanceof CircleTxError &&
    (err.key === "USER_REJECTED" ||
      err.key === "WRONG_ACCOUNT" ||
      (PRIVATE_TX_ERROR_KEYS as readonly string[]).includes(err.key))
  );
}

/** Default cap on waiting for a stuck earlier write in the same replay slot (R6-03). */
export const SLOT_WAIT_TIMEOUT_MS = 60_000;

/**
 * A legitimate burst never needs more than one wait for the next second, so a
 * few rounds bound the issued_at wait even if the clock stops advancing (R6-02).
 */
const MAX_ISSUED_AT_WAIT_ROUNDS = 3;

/**
 * Maximum lead of a metadata issued_at over the local clock (R5-C-03). The server
 * accepts issued_at at most SIGNATURE_MAX_FUTURE_SKEW_SECONDS (30 s) ahead of its clock
 * (R8 A-3); the client stays 10 s below that so a honest burst plus small clock drift
 * still passes. Beyond the lead, it waits for the next real second.
 */
export const MAX_ISSUED_AT_LEAD_SECONDS = SIGNATURE_MAX_FUTURE_SKEW_SECONDS - 10;

const SEL = {
  circleCreated: selectorOf(CONTRACT_EVENTS.circleCreated),
  joinRequested: selectorOf(CONTRACT_EVENTS.joinRequested),
  contributed: selectorOf(CONTRACT_EVENTS.contributed),
  arrearsPaid: selectorOf(CONTRACT_EVENTS.arrearsPaid),
  roundSettled: selectorOf(CONTRACT_EVENTS.roundSettled),
  payoutReleased: selectorOf(CONTRACT_EVENTS.payoutReleased),
  savingsReleased: selectorOf(SAVINGS_CONTRACT_EVENTS.savingsReleased),
};

/** is_pending calls per JSON-RPC batch while reading join requests (R8 A-2). */
export const PENDING_CHECK_CHUNK_SIZE = 20;
/**
 * Cap on join requesters without a metadata claim that get an is_pending check (R8 A-2).
 * Anyone can emit JoinRequested; real members claim a name before request_join, so
 * claimed addresses (bounded by MAX_CLAIMS_PER_CIRCLE) are always checked first.
 */
export const MAX_UNCLAIMED_PENDING_CHECKS = 20;
/**
 * Cap on join requesters WITH a metadata claim that get an is_pending check (R8 round 3 F5).
 * Same value as the server's MAX_CLAIMS_PER_CIRCLE; defense in depth against a
 * misbehaving metadata endpoint returning thousands of claims.
 */
export const MAX_CLAIMED_PENDING_CHECKS = 64;

/**
 * Join requesters (JoinRequested, not on the roster) to check with is_pending (R8 A-2):
 * addresses with a metadata claim first, then the others newest request first, capped at
 * MAX_UNCLAIMED_PENDING_CHECKS. Claimed addresses are capped too (newest first, at
 * MAX_CLAIMED_PENDING_CHECKS). The kept set is returned in first-request order.
 * `dropped` counts unclaimed requesters left out; `droppedClaimed` counts claimed ones.
 */
export function pendingCheckCandidates(
  events: readonly ChainEvent[],
  roster: readonly Address[],
  claims: ReadonlyMap<string, unknown>,
  vault?: Address
): { candidates: Address[]; dropped: number; droppedClaimed: number } {
  const fromVault = (e: ChainEvent) => !vault || sameFelt(e.fromAddress, vault);
  const newestFirst: Address[] = [];
  const seen = new Set<string>();
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    if (!fromVault(e) || !sameFelt(e.keys[0], SEL.joinRequested) || !e.keys[1]) continue;
    let address: Address;
    try {
      address = normalizeFelt(e.keys[1]);
    } catch {
      continue;
    }
    if (seen.has(address)) continue;
    seen.add(address);
    if (roster.some((m) => sameFelt(m, address))) continue;
    newestFirst.push(address);
  }
  const claimed = newestFirst.filter((a) => claims.has(a));
  const unclaimed = newestFirst.filter((a) => !claims.has(a));
  const kept = new Set([
    ...claimed.slice(0, MAX_CLAIMED_PENDING_CHECKS),
    ...unclaimed.slice(0, MAX_UNCLAIMED_PENDING_CHECKS),
  ]);
  // Same order as before the cap (first request first), so small circles read unchanged.
  const firstRequested: Address[] = [];
  const seenFirst = new Set<string>();
  for (const e of events) {
    if (!fromVault(e) || !sameFelt(e.keys[0], SEL.joinRequested) || !e.keys[1]) continue;
    let address: Address;
    try {
      address = normalizeFelt(e.keys[1]);
    } catch {
      continue;
    }
    if (seenFirst.has(address)) continue;
    seenFirst.add(address);
    firstRequested.push(address);
  }
  return {
    candidates: firstRequested.filter((a) => kept.has(a)),
    dropped: unclaimed.length - Math.min(unclaimed.length, MAX_UNCLAIMED_PENDING_CHECKS),
    droppedClaimed: claimed.length - Math.min(claimed.length, MAX_CLAIMED_PENDING_CHECKS),
  };
}

function shortAddress(address: string): string {
  const hex = normalizeFelt(address);
  return `${hex.slice(0, 6)}…${hex.slice(-4)}`;
}

/**
 * Reads CircleCreated(organizer, vault) emitted by `factory` in a receipt.
 * Exactly one matching event is required; anything else is treated as failure.
 */
export function parseCircleCreated(
  events: readonly ChainEvent[],
  factory: Address,
  organizer: Address
): Address {
  const matches = events.filter(
    (e) =>
      sameFelt(e.fromAddress, factory) &&
      e.keys.length === 3 &&
      sameFelt(e.keys[0], SEL.circleCreated) &&
      sameFelt(e.keys[1], organizer)
  );
  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly one CircleCreated event from the factory, found ${matches.length}`
    );
  }
  return normalizeFelt(matches[0].keys[2]);
}

/**
 * Amount the round's recipient would actually be owed after C-01 arrears netting,
 * given the round total after this contribution and the recipient's open debts.
 */
export function predictNetPayout(
  totalAfter: bigint,
  contribution: bigint,
  recipientDebts: number
): bigint {
  if (contribution <= BigInt(0)) return totalAfter;
  const coverable = totalAfter / contribution;
  const netted = BigInt(Math.max(0, recipientDebts)) < coverable
    ? BigInt(Math.max(0, recipientDebts))
    : coverable;
  return totalAfter - netted * contribution;
}

/**
 * Failures that come from approve/contribute themselves, so a resubmission
 * without release_payout would fail the same way (no pointless second prompt).
 * WRONG_ROUND, NOTHING_OWED and TOKEN_FAILED are not listed: release_payout can
 * raise them too, so they still get the release-free retry.
 */
const CONTRIBUTION_FATAL_ERRORS: ReadonlySet<string> = new Set([
  "ALREADY_PAID",
  "INSUFFICIENT_BALANCE",
  "TOO_EARLY",
  "WRONG_PHASE",
  "BAD_MEMBER",
  "BAD_AMOUNT",
  // A network/timeout failure is not caused by a reverting recipient; retrying blindly
  // without release_payout could race an in-flight bundle already in the mempool.
  "NETWORK",
  // STRK20 private mode (beta): the wallet or the app's guard would refuse the
  // release-free retry for the same reason, so no second wallet prompt.
  ...PRIVATE_TX_ERROR_KEYS,
]);

/** The user (or account guard) stopped the submission; never reinterpreted as success. */
function isUserStop(err: unknown): boolean {
  return (
    err instanceof CircleTxError && (err.key === "USER_REJECTED" || err.key === "WRONG_ACCOUNT")
  );
}

function extractReleasedRounds(
  events: readonly ChainEvent[],
  vault: Address
): Set<number> {
  const released = new Set<number>();
  for (const e of events) {
    if (!sameFelt(e.fromAddress, vault)) continue;
    if (!sameFelt(e.keys[0], SEL.payoutReleased) || e.keys.length < 2) continue;
    try {
      released.add(Number(BigInt(e.keys[1])));
    } catch {
      continue;
    }
  }
  return released;
}

/**
 * Released state of a round. Contract views settle every case except "settled,
 * nothing owed, money collected": that is either a release or full C-01 netting,
 * and only PayoutReleased events tell them apart. `released` is null when the event
 * history is unavailable, which then yields null (unknown) instead of false.
 */
export function payoutReleasedFor(
  info: Pick<RoundInfo, "settled" | "forfeited" | "payoutOwed" | "total">,
  released: boolean | null
): boolean | null {
  if (!info.settled || info.forfeited || info.payoutOwed > BigInt(0) || info.total === BigInt(0)) {
    return false;
  }
  return released;
}

/**
 * Milliseconds until the next whole second of `nowSeconds` (1..1000). An integer clock
 * (the production default) gives 1000; a non-finite value also gives 1000.
 */
export function msUntilNextSecond(nowSeconds: number): number {
  if (!Number.isFinite(nowSeconds)) return 1000;
  const intoSecond = ((Math.round(nowSeconds * 1000) % 1000) + 1000) % 1000;
  return 1000 - intoSecond;
}

export class StarknetCircleService implements CircleService {
  private readonly config: ChainConfig;
  private readonly rpc: ChainRpc;
  private readonly getSigner: () => CircleSigner | null;
  private readonly metadata: CircleMetadataClient;
  private readonly keyring: InviteKeyring;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  /** Vaults created on this device whose register write has not succeeded yet (F-B). */
  private readonly pendingSetups = new Map<Address, PendingSetup>();
  private readonly slotWaitTimeoutMs: number;
  private readonly ensureSessionCovers?: (vault: Address) => Promise<void>;
  private readonly displayNames: DisplayNameStore;
  private readonly privateClaims: PrivateClaimStore;
  private readonly warn: (message: string) => void;
  /** Detached post-join name re-claim (XCF-6); never rejects. Exposed for tests only. */
  private backgroundReclaim: Promise<VerifiedReclaimOutcome | null> | null = null;
  private backgroundPrivateClaim: Promise<PrivateClaimOutcome | null> | null = null;
  /** Detached release of a stale name (G1); resolves true once released, never rejects. */
  private backgroundRelease: Promise<boolean> | null = null;
  /** Ref-count of "vault|address" private claims being sent right now (the UI hides its retry). */
  private readonly privateClaimsInFlight = new Map<string, number>();
  private chainIdCache: string | null = null;
  /** Last issued_at per server replay slot (organizer per vault, claim per vault+member). */
  private readonly lastIssuedAt = new Map<string, number>();
  /** Tail of the serialized write queue per replay slot. */
  private readonly slotQueues = new Map<string, Promise<unknown>>();

  constructor(deps: StarknetCircleServiceDeps) {
    this.config = deps.config;
    this.rpc = deps.rpc;
    this.getSigner = deps.getSigner;
    this.metadata = deps.metadata;
    this.keyring = deps.keyring;
    this.now = deps.now ?? (() => Math.floor(Date.now() / 1000));
    this.sleep =
      deps.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.slotWaitTimeoutMs = deps.slotWaitTimeoutMs ?? SLOT_WAIT_TIMEOUT_MS;
    this.ensureSessionCovers = deps.ensureSessionCovers;
    this.displayNames =
      deps.displayNames ??
      (typeof window === "undefined"
        ? new MemoryDisplayNameStore()
        : new LocalStorageDisplayNameStore(keyringNamespace(deps.config)));
    this.privateClaims =
      deps.privateClaims ??
      (typeof window === "undefined"
        ? new MemoryPrivateClaimStore()
        : new LocalStoragePrivateClaimStore(keyringNamespace(deps.config)));
    this.warn = deps.warn ?? ((message) => console.warn(message));
  }

  // ------------------------------------------------------------------ reads

  private async view(
    contractAddress: Address,
    entrypoint: string,
    calldata: string[] = []
  ): Promise<string[]> {
    return this.rpc.callContract({ contractAddress, entrypoint, calldata });
  }

  private async viewBool(
    contractAddress: Address,
    entrypoint: string,
    calldata: string[] = []
  ): Promise<boolean> {
    return new FeltReader(await this.view(contractAddress, entrypoint, calldata)).bool(
      entrypoint
    );
  }

  private async viewInt(
    contractAddress: Address,
    entrypoint: string,
    calldata: string[] = []
  ): Promise<number> {
    return new FeltReader(await this.view(contractAddress, entrypoint, calldata)).int(
      entrypoint
    );
  }

  async isCircle(vaultAddress: Address): Promise<boolean> {
    return isRegisteredCircle(this.rpc, this.config, vaultAddress);
  }

  /** Invite acceptance pin check (class hash, registry, factory, token). */
  async verifyVault(vaultAddress: Address): Promise<VaultCheck> {
    return verifyVaultPin(this.rpc, this.config, vaultAddress);
  }

  async getChainTime(): Promise<number> {
    return this.rpc.getBlockTimestamp();
  }

  async readVaultConfig(vault: Address): Promise<VaultConfig> {
    return decodeConfig(await this.view(vault, VAULT_VIEW_ENTRYPOINTS.config));
  }

  async readPhase(vault: Address): Promise<Phase> {
    return decodePhase(await this.view(vault, VAULT_VIEW_ENTRYPOINTS.phase));
  }

  async readRoundInfo(vault: Address, round: number): Promise<RoundInfo> {
    return decodeRoundInfo(
      await this.view(vault, VAULT_VIEW_ENTRYPOINTS.roundInfo, [String(round)])
    );
  }

  async hasPaid(vault: Address, round: number, member: Address): Promise<boolean> {
    return this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.hasPaid, [
      String(round),
      normalizeFelt(member),
    ]);
  }

  async owes(vault: Address, round: number, member: Address): Promise<boolean> {
    return this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.owes, [
      String(round),
      normalizeFelt(member),
    ]);
  }

  private async loadMetadata(vault: Address): Promise<CircleMetadataView | null> {
    const code = this.keyring.get(vault);
    if (!code) return null;
    try {
      return await this.metadata.view(vault, code);
    } catch {
      return null;
    }
  }

  /**
   * Lower bound for vault event scans (R5-C-01). Uses the earliest known bound that
   * cannot be later than the vault's creation block: the configured factory deploy
   * block (including the built-in default for the known Sepolia deployment) and the
   * metadata record's fromBlock. Outside devnet, no bound means "history unavailable",
   * never a silent empty list and never a scan from block 0.
   */
  private resolveEventFromBlock(
    metadataFromBlock?: number,
    factoryDeployBlock: number | undefined = this.config.deployBlock
  ): {
    canScan: boolean;
    fromBlock: number | undefined;
  } {
    const positive = (n?: number): number | undefined =>
      typeof n === "number" && Number.isInteger(n) && n > 0 ? n : undefined;
    const candidates = [positive(metadataFromBlock), positive(factoryDeployBlock)].filter(
      (n): n is number => n !== undefined
    );
    if (candidates.length > 0) {
      return { canScan: true, fromBlock: Math.min(...candidates) };
    }
    // Local devnet starts at block 0 with only a handful of blocks.
    // On any other network (e.g. Sepolia), never scan from block 0.
    if (this.config.network === "devnet") {
      // R6-06: only non-positive or malformed values reach this point; never
      // forward them (e.g. -1) to the RPC. undefined scans the whole local chain.
      return { canScan: true, fromBlock: undefined };
    }
    return { canScan: false, fromBlock: undefined };
  }

  /**
   * PayoutReleased rounds from a bounded scan; null when no scan is possible.
   * `truncated` (D-6) means rounds missing from `released` are unknown, not "not released".
   */
  private async readReleasedRounds(
    vault: Address,
    metadataFromBlock?: number
  ): Promise<{ released: Set<number>; truncated: boolean } | null> {
    const { canScan, fromBlock } = this.resolveEventFromBlock(metadataFromBlock);
    if (!canScan) return null;
    const scan = await this.rpc.getEvents({
      address: vault,
      keys: [[SEL.payoutReleased]],
      fromBlock,
    });
    return { released: extractReleasedRounds(scan.events, vault), truncated: scan.truncated };
  }

  /** Builds the UI model entirely from chain state plus optional off-chain names. */
  async readDetails(
    vaultAddress: Address,
    meta?: CircleMetadataView | null
  ): Promise<CircleDetails> {
    const vault = normalizeFelt(vaultAddress);
    if ((await this.vaultMode(vault)) === "savings") return this.readSavingsDetails(vault, meta);
    const [metadata, cfg, phase, size, approvedCount, currentRound, startedAt, grace, roster, orderVersion, schedule, now] =
      await Promise.all([
        meta === undefined ? this.loadMetadata(vault) : meta,
        this.readVaultConfig(vault),
        this.readPhase(vault),
        this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.size),
        this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.approvedCount),
        this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.currentRound),
        this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.startedAt),
        this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.graceSeconds),
        this.view(vault, VAULT_VIEW_ENTRYPOINTS.members).then((f) =>
          new FeltReader(f).addressArray("members")
        ),
        this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.orderVersion),
        this.view(vault, VAULT_VIEW_ENTRYPOINTS.proposedSchedule).then(decodeSchedule),
        this.rpc.getBlockTimestamp(),
      ]);

    // Scope event selectors by phase so JoinRequested spam during Forming cannot push
    // Contributed / PayoutReleased events past the 50x500 page cap once Active/Completed
    // (closes XR4-1). Without a bound (R5-C-01) event-derived state stays unknown, not empty.
    const { canScan, fromBlock } = this.resolveEventFromBlock(metadata?.fromBlock);
    const historyAvailable = canScan;
    const eventSelectors =
      phase === "Forming"
        ? [SEL.joinRequested]
        : phase === "Cancelled"
          ? []
          : [SEL.contributed, SEL.arrearsPaid, SEL.payoutReleased];
    const [scan, confirmed, exitRounds, infos] = await Promise.all([
      canScan && eventSelectors.length > 0
        ? this.rpc.getEvents({
            address: vault,
            keys: [eventSelectors],
            fromBlock,
          })
        : { events: [], truncated: false },
      Promise.all(roster.map((m) => this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.isConfirmed, [m]))),
      // exit_round is always 0 during Forming/Cancelled (leaving while Forming removes from roster).
      phase === "Forming" || phase === "Cancelled"
        ? roster.map(() => 0)
        : Promise.all(roster.map((m) => this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.exitRound, [m]))),
      Promise.all(Array.from({ length: size }, (_, i) => this.readRoundInfo(vault, i + 1))),
    ]);
    const events = scan.events;
    // D-6: a truncated scan is never complete history. Absent events mean "unknown".
    const historyTruncated = canScan && scan.truncated;
    const releasedRounds = canScan ? extractReleasedRounds(events, vault) : null;
    const releasedKnown = (r: number): boolean | null =>
      releasedRounds === null
        ? null
        : releasedRounds.has(r)
          ? true
          : historyTruncated
            ? null
            : false;

    const claims = new Map(
      (metadata?.claims ?? []).map((c) => [normalizeFelt(c.address), c])
    );
    const nameOf = (addr: Address) =>
      claims.get(normalizeFelt(addr))?.displayName ?? shortAddress(addr);

    const members: Member[] = roster.map((address, i) => {
      const claim = claims.get(address);
      return {
        address,
        displayName: nameOf(address),
        status: exitRounds[i] > 0 ? "left" : "approved",
        confirmedOrderVersion: confirmed[i] ? orderVersion : 0,
        exitEffectiveRound: exitRounds[i],
        nameVerified: claim?.verified ?? false,
        nameSource: claim?.source,
        claimMatched: Boolean(claim),
      };
    });

    // F1-03: pending requests only exist while Forming; is_pending is meaningless afterwards.
    // R8 round 3 F1: requesters left out by the caps make the join-request list possibly
    // incomplete, so the circle is flagged like a truncated event scan.
    let pendingTruncated = false;
    if (phase === "Forming") {
      const requested = pendingCheckCandidates(events, roster, claims, vault);
      if (requested.dropped > 0 || requested.droppedClaimed > 0) {
        pendingTruncated = true;
        // No addresses or names in the log: only counts. A failing logger never breaks the read.
        try {
          const parts: string[] = [];
          if (requested.dropped > 0) {
            parts.push(`${requested.dropped} unclaimed join request(s) not checked (cap ${MAX_UNCLAIMED_PENDING_CHECKS})`);
          }
          if (requested.droppedClaimed > 0) {
            parts.push(`${requested.droppedClaimed} claimed join request(s) not checked (cap ${MAX_CLAIMED_PENDING_CHECKS})`);
          }
          this.warn(`[circle] ${parts.join("; ")}`);
        } catch {
          // ignore
        }
      }
      const stillPending = await this.readPendingInChunks(vault, requested.candidates);
      requested.candidates.forEach((address, i) => {
        if (!stillPending[i]) return;
        const claim = claims.get(address);
        members.push({
          address,
          displayName: nameOf(address),
          status: "pending",
          confirmedOrderVersion: 0,
          exitEffectiveRound: 0,
          nameVerified: claim?.verified ?? false,
          nameSource: claim?.source,
          claimMatched: Boolean(claim),
        });
      });
    }

    const lateFlags = new Map<string, boolean>();
    for (const e of events) {
      if (!sameFelt(e.fromAddress, vault) || e.keys.length < 3) {
        continue;
      }
      try {
        if (sameFelt(e.keys[0], SEL.contributed) && e.data.length >= 2) {
          const round = Number(BigInt(e.keys[1]));
          const member = normalizeFelt(e.keys[2]);
          lateFlags.set(`${round}:${member}`, BigInt(e.data[1]) === BigInt(1));
        } else if (sameFelt(e.keys[0], SEL.arrearsPaid)) {
          const round = Number(BigInt(e.keys[1]));
          const member = normalizeFelt(e.keys[2]);
          lateFlags.set(`${round}:${member}`, true);
        }
      } catch {
        continue;
      }
    }

    const rounds: RoundState[] = [];
    const contributions: Contribution[] = [];
    if (size > 0) {
      for (let i = 0; i < infos.length; i += 1) {
        const r = i + 1;
        const info = infos[i];
        rounds.push({
          round: r,
          recipient: info.recipient,
          deadline: info.deadline,
          opensAt: info.opensAt,
          closesAt: info.closesAt,
          settled: info.settled,
          forfeited: info.forfeited,
          payoutOwed: info.payoutOwed.toString(),
          payoutReleased: payoutReleasedFor(info, releasedKnown(r)),
          expectedPayers: info.requiredPayers,
          paidCount: info.payers,
        });
      }
      const pairs: Array<{ r: number; m: Address }> = [];
      const paid: boolean[] = [];
      const unresolved: Array<{ index: number; round: number; member: Address }> = [];
      for (const round of rounds) {
        if (round.forfeited || (round.opensAt ?? 0) > now) continue;
        const eligible = roster.filter((member, i) =>
          !sameFelt(member, round.recipient) && (exitRounds[i] === 0 || round.round < exitRounds[i])
        );
        // The vault counts each eligible payer only once. A fully funded round with
        // a matching roster proves every eligible member paid. Partial rounds still
        // need has_paid because arrears do not increment the contribution count.
        const allPaid = round.paidCount === round.expectedPayers && eligible.length === round.expectedPayers;
        for (const member of eligible) {
          if (!allPaid) unresolved.push({ index: pairs.length, round: round.round, member });
          pairs.push({ r: round.round, m: member });
          paid.push(allPaid);
        }
      }
      const batchSize = 20;
      for (let i = 0; i < unresolved.length; i += batchSize) {
        const batch = unresolved.slice(i, i + batchSize);
        const values = await Promise.all(batch.map(({ round, member }) => this.hasPaid(vault, round, member)));
        batch.forEach(({ index }, j) => { paid[index] = values[j]; });
      }
      pairs.forEach((p, i) => {
        contributions.push({
          round: p.r,
          member: p.m,
          paid: paid[i],
          late: !paid[i]
            ? false
            : historyAvailable
              ? (lateFlags.get(`${p.r}:${p.m}`) ?? (historyTruncated ? null : false))
              : null,
        });
      });
    }

    const circle: Circle = {
      id: vault,
      vaultAddress: vault,
      inviteCode: this.keyring.get(vault) ?? "",
      name: metadata?.name ?? `Circle ${shortAddress(vault)}`,
      organizer: cfg.organizer,
      token: cfg.token,
      tokenSymbol: "USDC",
      memberCapacity: cfg.memberCapacity,
      size: size > 0 ? size : approvedCount,
      contribution: cfg.contribution.toString(),
      periodKind: cfg.periodKind,
      homeTimezone: metadata?.homeTimezone ?? "UTC",
      localTime: metadata?.localTime ?? "12:00",
      startedAt,
      graceSeconds: grace,
      phase,
      currentRound,
      orderVersion,
      payoutOrder: schedule.order,
      deadlines: schedule.deadlines,
      chainTime: now,
      metadataAvailable: Boolean(metadata),
      eventHistoryAvailable: historyAvailable,
      eventHistoryTruncated: historyTruncated || pendingTruncated,
    };

    return { circle, members, contributions, rounds };
  }

  /**
   * is_pending for each candidate in sequential chunks of PENDING_CHECK_CHUNK_SIZE (R8 A-2):
   * the provider batches concurrent reads (rpc.ts batch: 0), so one chunk is one JSON-RPC
   * batch of at most PENDING_CHECK_CHUNK_SIZE calls.
   */
  private async readPendingInChunks(vault: Address, candidates: readonly Address[]): Promise<boolean[]> {
    const out: boolean[] = [];
    for (let i = 0; i < candidates.length; i += PENDING_CHECK_CHUNK_SIZE) {
      const chunk = candidates.slice(i, i + PENDING_CHECK_CHUNK_SIZE);
      out.push(
        ...(await Promise.all(
          chunk.map((a) => this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.isPending, [a]))
        ))
      );
    }
    return out;
  }

  async getCircle(circleIdOrVault: string): Promise<CircleDetails | null> {
    if (!isHexAddress(circleIdOrVault)) return null;
    const check = await this.verifyVault(circleIdOrVault);
    if (!check.ok) return null;
    // XCF-2: a circle read never asks for a signature (no load-time name re-claim).
    return this.readDetails(circleIdOrVault);
  }

  async getDefaultCircle(): Promise<CircleDetails | null> {
    const last = this.keyring.lastUsed();
    return last ? this.getCircle(last) : null;
  }

  async getCircleByInvite(
    vaultAddress: Address,
    inviteCode?: string | null
  ): Promise<InviteLookupResult> {
    const check = await this.verifyVault(vaultAddress);
    if (!check.ok) {
      return { verifiedVault: false, validInviteCode: false, details: null };
    }
    const vault = normalizeFelt(vaultAddress);
    if (!inviteCode) return { verifiedVault: true, validInviteCode: false, details: null };
    const meta = await this.metadata.view(vault, inviteCode);
    if (!meta) return { verifiedVault: true, validInviteCode: false, details: null };
    this.keyring.set(vault, inviteCode);
    const details = await this.readDetails(vault, meta);
    return { verifiedVault: true, validInviteCode: true, details };
  }

  // ------------------------------------------------------------------ writes

  private requireSigner(expected?: Address): CircleSigner {
    const signer = this.getSigner();
    if (!signer) throw new CircleTxError("WRONG_ACCOUNT", { message: "No wallet connected" });
    if (expected && !sameFelt(signer.address, expected)) {
      throw new CircleTxError("WRONG_ACCOUNT", {
        message: "Connected account does not match the requested member",
      });
    }
    return signer;
  }

  private async sendTracked(
    id: number,
    label: string,
    calls: ContractCall[],
    expected?: Address
  ): Promise<ChainReceipt> {
    const signer = this.requireSigner(expected);
    return this.trackSubmission(id, label, () => signer.execute(calls));
  }

  /** Emits pending/confirmed/failed around one submission and returns its successful receipt. */
  private async trackSubmission(
    id: number,
    label: string,
    submit: () => Promise<{ transactionHash: string }>
  ): Promise<ChainReceipt> {
    txStatusBus.emit({ id, label, status: "pending" });
    let transactionHash: string | undefined;
    try {
      ({ transactionHash } = await submit());
      txStatusBus.emit({ id, label, status: "pending", transactionHash });
      const receipt = await this.rpc.waitForTransaction(transactionHash);
      if (receipt.executionStatus !== "SUCCEEDED") {
        throw new Error(receipt.revertReason ?? "Transaction reverted");
      }
      txStatusBus.emit({ id, label, status: "confirmed", transactionHash });
      return receipt;
    } catch (err) {
      const mapped = toCircleTxError(err);
      txStatusBus.emit({ id, label, status: "failed", transactionHash, errorKey: mapped.key });
      throw mapped;
    }
  }

  /** Submits calls, emits pending/confirmed/failed and returns the successful receipt. */
  async send(label: string, calls: ContractCall[], expected?: Address): Promise<ChainReceipt> {
    return this.sendTracked(txStatusBus.newId(), label, calls, expected);
  }

  /** XCF-4: throws WRONG_ACCOUNT unless both the captured and the current signer are `expected`. */
  private assertStillAccount(signer: CircleSigner, expected: Address): void {
    const current = this.getSigner();
    if (!sameFelt(signer.address, expected) || !current || !sameFelt(current.address, expected)) {
      throw new CircleTxError("WRONG_ACCOUNT", {
        message: "Connected account changed; name claim aborted",
      });
    }
  }

  private async chainId(): Promise<string> {
    if (!this.chainIdCache) this.chainIdCache = await this.rpc.getChainId();
    return this.chainIdCache;
  }

  /**
   * Runs one signed metadata write in its server replay slot (R5-C-03). Writes in
   * the same slot are serialized, so issued_at reaches the server in strictly
   * increasing order even if callers overlap. issued_at is monotonic per slot (X-01)
   * but never more than MAX_ISSUED_AT_LEAD_SECONDS ahead of the local clock: when a
   * burst would exceed that, the write waits for the next real second.
   */
  private signedWrite<T>(
    signer: CircleSigner,
    action: "register" | "claim" | "add_code",
    vault: Address,
    fields: Record<string, string>,
    submit: (signed: { issuedAt: number; signature: string[] }) => Promise<T>,
    expectedAccount?: Address
  ): Promise<T> {
    const v = normalizeFelt(vault);
    // Mirrors the server: organizer writes share organizerIssuedAt per vault,
    // claims are tracked per vault and member.
    const slot =
      action === "claim" ? `claim:${v}:${normalizeFelt(signer.address)}` : `organizer:${v}`;
    const previous = this.slotQueues.get(slot);
    // R6-03: a stuck earlier write (wallet prompt or request that never settles)
    // must not block the slot forever. After the cap the write goes ahead; the
    // server's replay check still rejects anything out of order.
    const waitForPrevious = previous
      ? new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, this.slotWaitTimeoutMs);
          void previous.then(
            () => {
              clearTimeout(timer);
              resolve();
            },
            () => {
              clearTimeout(timer);
              resolve();
            }
          );
        })
      : Promise.resolve();
    const run = waitForPrevious.then(async () => {
      const issuedAt = await this.nextIssuedAt(slot);
      const typedData = buildCircleActionTypedData({
        chainId: await this.chainId(),
        action,
        vault: v,
        fields,
        issuedAt,
      });
      // XCF-4: the account may have switched while this write waited in its slot or while the
      // signing prompt was open. Checked before signing and before submitting, for every write.
      const account = expectedAccount ?? signer.address;
      this.assertStillAccount(signer, account);
      const signature = (await signer.signTypedData(typedData)).map((x) => normalizeFelt(x));
      this.assertStillAccount(signer, account);
      return submit({ issuedAt, signature });
    });
    const tail = run.catch(() => undefined);
    this.slotQueues.set(slot, tail);
    void tail.then(() => {
      if (this.slotQueues.get(slot) === tail) this.slotQueues.delete(slot);
    });
    return run;
  }

  /**
   * Clock for issued_at (R8 round 3 F4): the device clock corrected by the metadata
   * server's offset when one is known, so a phone running fast still signs within the
   * server's SIGNATURE_MAX_FUTURE_SKEW_SECONDS. Without an offset: the device clock.
   */
  private signingNow(): number {
    let offset: number | null = null;
    try {
      offset = this.metadata.serverOffsetSeconds?.() ?? null;
    } catch {
      offset = null;
    }
    const base = Math.floor(this.now());
    return typeof offset === "number" && Number.isInteger(offset) ? base + offset : base;
  }

  private async nextIssuedAt(slot: string): Promise<number> {
    const nowSeconds = this.signingNow();
    // Entries at or below the clock - 1 no longer constrain max(now, last + 1).
    for (const [key, value] of this.lastIssuedAt) {
      if (value < nowSeconds) this.lastIssuedAt.delete(key);
    }
    let issuedAt = Math.max(nowSeconds, (this.lastIssuedAt.get(slot) ?? 0) + 1);
    // R6-02: a burst leaves the lead at most one second over the bound. A larger
    // lead means the device clock moved back (e.g. corrected after running fast);
    // waiting for it to catch up could take hours, so restart from the clock and
    // let the server's replay check decide instead of hanging.
    if (issuedAt - nowSeconds > MAX_ISSUED_AT_LEAD_SECONDS + 1) issuedAt = nowSeconds;
    // Failed signatures also consume a value, so the lead is bounded on every path.
    for (let round = 0; ; round += 1) {
      const lead = issuedAt - this.signingNow();
      if (lead <= MAX_ISSUED_AT_LEAD_SECONDS) break;
      if (round >= MAX_ISSUED_AT_WAIT_ROUNDS) {
        throw new Error("The device clock is not advancing; metadata write not signed.");
      }
      // R8 round 5 F4: measure the wait on the same injected clock the loop checks,
      // never on the real Date.now(), so tests with a fake clock are deterministic.
      const msToNextSecond = msUntilNextSecond(this.now());
      await this.sleep(Math.max(1, (lead - MAX_ISSUED_AT_LEAD_SECONDS - 1) * 1000 + msToNextSecond));
    }
    this.lastIssuedAt.set(slot, issuedAt);
    return issuedAt;
  }

  /**
   * The organizer's register write for a vault this service just created (F-B). Retries
   * rate limits, server errors and transport failures (REGISTER_RETRY_DELAYS_MS, honouring a
   * short Retry-After). When it still fails, the fields stay in pendingSetups and a
   * RegistrationPendingError tells the caller to offer finishPendingSetup(vault); a permanent
   * refusal from the server (4xx other than 429) is thrown as it is.
   */
  private async registerNewVault(
    signer: CircleSigner,
    vault: Address,
    organizerAddress: Address,
    pending: PendingSetup
  ): Promise<void> {
    const key = normalizeFelt(vault);
    this.pendingSetups.set(key, pending);
    try {
      await this.registerWithRetry(signer, key, pending.fields, organizerAddress);
    } catch (err) {
      // The server refused these fields for good (bad input, not the organizer, replay):
      // retrying cannot help, so the caller sees that error. Anything else (rate limit,
      // outage, network, a cancelled signing prompt) leaves the setup pending.
      if (err instanceof MetadataError && err.status >= 400 && err.status < 500 && err.status !== 429) {
        this.pendingSetups.delete(key);
        throw err;
      }
      throw new RegistrationPendingError(key, { cause: err });
    }
    this.pendingSetups.delete(key);
  }

  private async registerWithRetry(
    signer: CircleSigner,
    vault: Address,
    fields: PendingSetup["fields"],
    organizerAddress: Address
  ): Promise<void> {
    let lastError: unknown;
    let retryAfterMs = 0;
    for (let i = 0; i < REGISTER_RETRY_DELAYS_MS.length; i += 1) {
      const delay = Math.max(REGISTER_RETRY_DELAYS_MS[i], retryAfterMs);
      if (delay > 0) await this.sleep(delay);
      try {
        await this.signedWrite(
          signer,
          "register",
          vault,
          fields,
          (signed) =>
            this.metadata.register({
              vault,
              ...fields,
              address: normalizeFelt(signer.address),
              ...signed,
            }),
          organizerAddress
        );
        return;
      } catch (err) {
        lastError = err;
        if (!isRetryableClaimError(err)) throw err;
        const wait = err instanceof MetadataError ? err.retryAfterSeconds : undefined;
        if (wait !== undefined && wait > REGISTER_MAX_RETRY_AFTER_SECONDS) break;
        retryAfterMs = wait === undefined ? 0 : wait * 1000;
      }
    }
    throw lastError;
  }

  /** True when this device created `vault` and its register write still has to succeed. */
  hasPendingSetup(vault: Address): boolean {
    return this.pendingSetups.has(normalizeFelt(vault));
  }

  /**
   * Finishes a circle whose register write failed after the vault was created (F-B): stores
   * the name, timezone and invite-code hash, then runs the organizer's own setup that the
   * create flow skipped (join for a rotating circle; join, schedule and consent for a savings
   * circle). Safe to repeat: only the missing steps run. Throws RegistrationPendingError again
   * while the metadata server keeps refusing with a retryable error.
   */
  async finishPendingSetup(vaultAddress: Address): Promise<CircleDetails> {
    const vault = normalizeFelt(vaultAddress);
    const pending = this.pendingSetups.get(vault);
    if (!pending) return this.readDetails(vault);
    const signer = this.requireSigner(pending.organizer);
    await this.registerNewVault(signer, vault, pending.organizer, pending);
    if (pending.mode === "savings") {
      await this.ensureSessionCovers?.(vault);
      await this.finishSavingsSetup(vault, pending.organizer, pending.schedule);
      return this.readDetails(vault);
    }
    if (pending.organizerJoins) return this.ensureOrganizerJoined(vault);
    this.keyring.setLastUsed(vault);
    return this.readDetails(vault);
  }

  async createCircle(
    input: CreateCircleInput,
    organizerAddress: Address
  ): Promise<CircleDetails> {
    const signer = this.requireSigner(organizerAddress);
    const name = validateCircleName(input.name);
    const organizerName = validateDisplayName(
      input.organizerDisplayName ?? input.memberNames[input.organizerSlotIndex ?? 0] ?? "Organizer"
    );
    if (
      !Number.isInteger(input.memberCapacity) ||
      input.memberCapacity < MIN_MEMBER_COUNT ||
      input.memberCapacity > MAX_MEMBER_COUNT
    ) {
      throw new CircleTxError("INVALID_CONFIG");
    }
    const contribution = BigInt(parseUsdcAmount(input.contributionUsdc));
    const receipt = await this.send(
      "createCircle",
      [
        buildCreateCircleCall(
          this.config.factoryAddress,
          input.memberCapacity,
          contribution,
          input.periodKind
        ),
      ],
      organizerAddress
    );
    const vault = parseCircleCreated(receipt.events, this.config.factoryAddress, signer.address);
    const check = await this.verifyVault(vault);
    if (!check.ok) throw new Error(`New vault failed the pin check: ${check.reason}`);

    const inviteCode = generateInviteCode();
    this.keyring.set(vault, inviteCode);
    this.keyring.setLastUsed(vault);

    const fields = {
      name,
      homeTimezone: input.homeTimezone,
      localTime: input.localTime,
      inviteCodeHash: await sha256Hex(inviteCode),
      organizerName,
    };
    await this.registerNewVault(signer, vault, organizerAddress, {
      organizer: normalizeFelt(signer.address),
      fields,
      mode: "rotating",
      organizerJoins: input.organizerIsMember !== false,
    });

    if (input.organizerIsMember !== false) {
      // Refresh passkey session policies so request_join & approve_member on the
      // brand-new vault are covered (U-1). No-op on devnet or when already covered.
      await this.ensureSessionCovers?.(vault);
      // The organizer joins through the same on-chain request/approval as everyone else.
      await this.send("requestJoin", [buildRequestJoinCall(vault)], organizerAddress);
      await this.send(
        "approveMember",
        [buildApproveMemberCall(vault, normalizeFelt(signer.address))],
        organizerAddress
      );
    }
    return this.readDetails(vault);
  }

  /**
   * Mints fixed test USDC (MockUSDC) to the connected account.
   * Allowed ONLY on devnet or Sepolia when the chain ID is not mainnet and the
   * token is the configured non-mainnet MockUSDC.
   */
  async mintTestUsdc(amountBaseUnits: bigint = TEST_USDC_MINT_AMOUNT): Promise<ChainReceipt> {
    if (!canMintTestUsdc(this.config)) {
      throw new Error("Test USDC minting is only available on devnet and Sepolia.");
    }
    const chainId = await this.chainId();
    if (!canMintTestUsdc({ ...this.config, chainId })) {
      throw new Error("Test USDC minting is disabled on this chain.");
    }
    const signer = this.requireSigner();
    const recipient = normalizeFelt(signer.address);
    return this.send(
      "mint",
      [buildMockMintCall(this.config.tokenAddress, recipient, amountBaseUnits)],
      signer.address
    );
  }

  /**
   * Registers a display name for the connected account under a valid invite code.
   * With `expectedAccount` (XCF-4) the write aborts with WRONG_ACCOUNT, before the device
   * store write and before signing, if the connected account is not that account.
   */
  async claimName(
    vault: Address,
    displayName: string,
    expectedAccount?: Address
  ): Promise<{ verified: boolean }> {
    const signer = this.requireSigner(expectedAccount);
    const code = this.keyring.get(vault);
    if (!code) throw new Error("Invite code missing for this circle");
    const clean = validateDisplayName(displayName);
    // Remembered on this device (name only, no invite code) for a later re-claim (R7 X-7).
    if (expectedAccount) this.assertStillAccount(signer, expectedAccount);
    this.displayNames.set(vault, signer.address, clean);
    const fields = { displayName: clean, inviteCodeHash: await sha256Hex(code) };
    return this.signedWrite(
      signer,
      "claim",
      vault,
      fields,
      (signed) =>
        this.metadata.claim(normalizeFelt(vault), {
          address: normalizeFelt(signer.address),
          inviteCode: code,
          displayName: clean,
          ...signed,
        }),
      expectedAccount
    );
  }

  /**
   * Device-bound invites (F2-REV): the organizer, on a device that does not hold
   * the original invite code, adds a fresh code for this device. Only its SHA-256
   * goes to the server, signed by vault.organizer(); existing links keep working.
   */
  async addDeviceInviteCode(vaultAddress: Address): Promise<CircleDetails> {
    const vault = normalizeFelt(vaultAddress);
    const check = await this.verifyVault(vault);
    if (!check.ok) throw new Error(`Vault failed the pin check: ${check.reason}`);
    const cfg = await this.readVaultConfig(vault);
    const signer = this.requireSigner(cfg.organizer);
    const inviteCode = generateInviteCode();
    const fields = { inviteCodeHash: await sha256Hex(inviteCode) };
    await this.signedWrite(
      signer,
      "add_code",
      vault,
      fields,
      (signed) =>
        this.metadata.addInviteCode(vault, {
          ...fields,
          address: normalizeFelt(signer.address),
          ...signed,
        }),
      cfg.organizer
    );
    this.keyring.set(vault, inviteCode);
    this.keyring.setLastUsed(vault);
    return this.readDetails(vault);
  }

  async requestJoin(
    circleId: string,
    member: { address: Address; displayName: string }
  ): Promise<CircleDetails> {
    // XCF-4: the account that starts the join is the only one that may claim the name.
    const joiningSigner = this.requireSigner(member.address);
    if (joiningSigner.privateShadow) {
      return this.requestJoinPrivately(normalizeFelt(circleId), member.displayName, joiningSigner);
    }
    const expectedAccount = normalizeFelt(joiningSigner.address);
    const vault = normalizeFelt(circleId);
    await this.ensureSessionCovers?.(vault);
    let first: { verified: boolean };
    try {
      first = await this.claimName(vault, member.displayName, expectedAccount);
    } catch (error) {
      // R8 round 5 F3: before request_join the claim is always unverified, and an
      // unverified writer never displaces anyone, so another address's unverified squat
      // answers 409 NAME_TAKEN. Continue only when every other holder of the name is
      // unverified: the verified re-claim after request_join then evicts the squatter
      // (server rule R8 F3). A verified or seed holder, or an unreadable list, keeps
      // the error so the user picks another name.
      // 2026-12-04 audit F-C: the per-circle cap on unverified claims refuses this first
      // (unverified) claim with 429 UNVERIFIED_CAP when others filled it. Only undeployed
      // accounts write unverified claims and the verified re-claim after request_join is
      // not counted against that cap, so the join goes ahead and the name follows.
      const unverifiedCapFull = isUnverifiedCapError(error);
      if (
        !unverifiedCapFull &&
        !(await this.nameHeldOnlyByUnverified(vault, member.displayName, expectedAccount, error))
      ) {
        throw error;
      }
      first = { verified: false };
    }
    await this.send("requestJoin", [buildRequestJoinCall(vault)], member.address);
    this.keyring.setLastUsed(vault);
    if (!first.verified) {
      // A counterfactual (not yet deployed) account can only leave an "unverified"
      // claim. request_join has deployed it, so sign again to make the name verified.
      // XCF-6: the on-chain request already succeeded, so the join never waits on this
      // optional step and it can never reject the join. It retries with backoff and logs
      // (R7 X-7). XCF-2: there is no load-time retry; an unverified name keeps its badge.
      this.startBackgroundReclaim(vault, member.displayName, expectedAccount);
    }
    return this.readDetails(vault);
  }

  /**
   * Private mode (beta): request_join from this circle's STRK20 shadow account. The shadow
   * account has no keys, so there is no SNIP-12 claim. Instead the join carries a
   * join-bound claim proof (PR1 review A1): a zero-value token transfer to
   * claimProofTarget(secret) in the same STRK20 transaction. After the SUCCEEDED receipt
   * the name goes to the private-claim route with the secret; the server checks the
   * receipt, the anonymizer registry and is_pending. The secret and the chosen name wait in
   * the pending-claim store until the server stored the name. If an earlier private join
   * from this device is already on-chain (the page closed before the name was stored),
   * nothing is joined twice: only the claim is sent again. Nothing about the member's main
   * wallet is sent anywhere, and the name is not written to the device name store.
   */
  private async requestJoinPrivately(
    vault: Address,
    displayName: string,
    signer: CircleSigner
  ): Promise<CircleDetails> {
    const shadow = signer.privateShadow;
    if (!shadow || !sameFelt(shadow.vault, vault)) {
      throw new CircleTxError("WRONG_ACCOUNT", {
        message: "The private identity belongs to another circle",
      });
    }
    const pin = await this.verifyVault(vault);
    if (!pin.ok || pin.mode !== "rotating") {
      throw new CircleTxError("PRIVATE_CALL_REJECTED", {
        message: "Private mode is only available for rotating circles.",
      });
    }
    const code = this.keyring.get(vault);
    if (!code) throw new Error("Invite code missing for this circle");
    const clean = validateDisplayName(displayName);
    const address = normalizeFelt(signer.address);
    const pending = this.privateClaims.get(vault, address);
    let alreadyJoined = false;
    if (pending) {
      try {
        alreadyJoined = await this.isLinkedForClaim(vault, address);
      } catch (err) {
        throw toCircleTxError(err);
      }
    }
    if (pending && alreadyJoined) {
      if (pending.displayName !== clean) this.privateClaims.put({ ...pending, displayName: clean });
      this.keyring.setLastUsed(vault);
      this.startPrivateClaim(vault, address, shadow.commitment);
      return this.readDetails(vault);
    }
    await this.assertNameFreeForPrivateClaim(vault, code, clean, address);
    // An earlier attempt's secret is reused, so whichever join lands carries the proof the
    // stored entry can open. Saved before the wallet prompt: a page closed mid-join can
    // still claim the name later.
    const entry = {
      vault,
      address,
      displayName: clean,
      claimSecret: pending?.claimSecret ?? generateClaimSecret(),
      joinTx: pending?.joinTx ?? null,
      createdAt: pending?.createdAt ?? Math.floor(this.now()),
    };
    this.privateClaims.put(entry);
    const calls = [
      buildRequestJoinCall(vault),
      buildClaimProofCall(this.config.tokenAddress, claimProofTarget(entry.claimSecret)),
    ];
    let receipt: ChainReceipt;
    try {
      receipt = await this.send("requestJoin", calls, address);
    } catch (err) {
      // Nothing was sent for a refusal or a private-mode guard error: forget a fresh secret.
      if (!pending && isNotSubmitted(err)) this.privateClaims.delete(vault, address);
      throw err;
    }
    this.privateClaims.put({ ...entry, joinTx: normalizeFelt(receipt.transactionHash) });
    this.keyring.setLastUsed(vault);
    this.startPrivateClaim(vault, address, shadow.commitment);
    return this.readDetails(vault);
  }

  /** is_pending or is_member (what the private-claim route requires). Throws on RPC failure. */
  private async isLinkedForClaim(vault: Address, address: Address): Promise<boolean> {
    const [pending, member] = await Promise.all([
      this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.isPending, [normalizeFelt(address)]),
      this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.isMember, [normalizeFelt(address)]),
    ]);
    return pending || member;
  }

  /**
   * Before a private join: refuse a name another member already holds (verified, seed or
   * private), since the private claim could not take it after the join. An unverified
   * squatter does not block: the chain-linked private claim displaces it. If the list
   * cannot be read, the join goes ahead and the server decides.
   * Bulgu 3 (2026-12-01 audit): a holder the chain no longer links (rejected, removed, left
   * while Forming) does not block either: the server releases that stale name when the private
   * claim arrives (Codex finding 1). The organizer's and seed names always block, and so does a
   * holder whose link cannot be read.
   */
  private async assertNameFreeForPrivateClaim(
    vault: Address,
    code: string,
    displayName: string,
    account: Address
  ): Promise<void> {
    let view: CircleMetadataView | null;
    try {
      view = await this.metadata.view(normalizeFelt(vault), code);
    } catch {
      return;
    }
    if (!view || !Array.isArray(view.claims)) return;
    const key = displayNameKey(displayName);
    const holders = view.claims.filter(
      (c) =>
        typeof c?.address === "string" &&
        typeof c.displayName === "string" &&
        !sameFelt(c.address, account) &&
        displayNameKey(c.displayName) === key &&
        !(c.verified === false && c.source === "unverifiable")
    );
    const taken = () => new MetadataError(409, NAME_TAKEN_ERROR, "NAME_TAKEN");
    // Names are unique per circle, so this is one holder in practice; the cap bounds the reads.
    if (holders.length > 2) throw taken();
    for (const holder of holders) {
      if (holder.source === "seed" || (typeof view.organizer === "string" && sameFelt(holder.address, view.organizer))) {
        throw taken();
      }
      let linked = true;
      try {
        linked = await this.isLinkedForClaim(vault, holder.address);
      } catch {
        linked = true;
      }
      if (linked) throw taken();
    }
  }

  /** XCF-6 style: the private claim runs detached after the join and never throws. */
  private startPrivateClaim(vault: Address, address: Address, commitment: string): void {
    try {
      this.backgroundPrivateClaim = Promise.resolve()
        .then(() => this.submitPendingPrivateClaim(vault, address, commitment))
        .catch(() => null);
    } catch {
      this.backgroundPrivateClaim = null;
    }
  }

  private static claimKey(vault: Address, address: Address): string {
    return `${normalizeFelt(vault)}|${normalizeFelt(address)}`;
  }

  /** Test hook: the last detached private claim, or null. The promise never rejects. */
  pendingPrivateClaimForTests(): Promise<PrivateClaimOutcome | null> | null {
    return this.backgroundPrivateClaim;
  }

  /**
   * Private mode (beta): the name this device still has to store for this circle's
   * private identity, or null. The UI shows "Save my name" while it is set.
   */
  pendingPrivateClaim(
    vaultAddress: Address,
    address: Address
  ): { displayName: string; inFlight: boolean } | null {
    try {
      const entry = this.privateClaims.get(normalizeFelt(vaultAddress), normalizeFelt(address));
      if (!entry) return null;
      const inFlight =
        (this.privateClaimsInFlight.get(StarknetCircleService.claimKey(vaultAddress, address)) ?? 0) > 0;
      return { displayName: entry.displayName, inFlight };
    } catch {
      return null;
    }
  }

  /**
   * Private mode (beta): "Save my name". Sends this device's pending claim for the bound
   * private identity again, optionally with another name (after NAME_TAKEN).
   */
  async retryPrivateClaim(
    circleId: string,
    displayName?: string,
    delaysMs: readonly number[] = PRIVATE_CLAIM_RETRY_DELAYS_MS
  ): Promise<PrivateClaimOutcome> {
    const vault = normalizeFelt(circleId);
    const signer = this.requireSigner();
    const shadow = signer.privateShadow;
    if (!shadow || !sameFelt(shadow.vault, vault)) {
      throw new CircleTxError("WRONG_ACCOUNT", {
        message: "Saving a private name needs this circle's private identity",
      });
    }
    const address = normalizeFelt(signer.address);
    const entry = this.privateClaims.get(vault, address);
    if (!entry) return { status: "failed", attempts: 0, reason: "noPending" };
    if (displayName !== undefined) {
      const clean = validateDisplayName(displayName);
      if (clean !== entry.displayName) this.privateClaims.put({ ...entry, displayName: clean });
    }
    return this.submitPendingPrivateClaim(vault, address, shadow.commitment, delaysMs);
  }

  /**
   * Sends the pending private claim of (vault, address) until it is stored. Finds the join
   * transaction by its proof when this device does not know it yet. Deletes the pending
   * entry once the name is stored or can never be (422 proof, 409 other name stored).
   */
  async submitPendingPrivateClaim(
    vaultAddress: Address,
    addressRaw: Address,
    commitment: string,
    delaysMs: readonly number[] = PRIVATE_CLAIM_DELAYS_MS
  ): Promise<PrivateClaimOutcome> {
    const vault = normalizeFelt(vaultAddress);
    const address = normalizeFelt(addressRaw);
    const key = StarknetCircleService.claimKey(vault, address);
    this.privateClaimsInFlight.set(key, (this.privateClaimsInFlight.get(key) ?? 0) + 1);
    try {
      return await this.sendPendingPrivateClaim(vault, address, commitment, delaysMs);
    } finally {
      const remaining = (this.privateClaimsInFlight.get(key) ?? 1) - 1;
      if (remaining <= 0) {
        this.privateClaimsInFlight.delete(key);
      } else {
        this.privateClaimsInFlight.set(key, remaining);
      }
    }
  }

  private async sendPendingPrivateClaim(
    vault: Address,
    address: Address,
    commitment: string,
    delaysMs: readonly number[]
  ): Promise<PrivateClaimOutcome> {
    const entry = this.privateClaims.get(vault, address);
    if (!entry) return { status: "failed", attempts: 0, reason: "noPending" };
    const code = this.keyring.get(vault);
    if (!code) return this.logPrivateClaim(vault, { status: "failed", attempts: 0, reason: "other" });
    let joinTx = entry.joinTx;
    if (!joinTx) {
      try {
        joinTx = await this.findPrivateJoinTx(vault, address, entry.claimSecret);
      } catch {
        return this.logPrivateClaim(vault, { status: "failed", attempts: 0, reason: "network" });
      }
      if (!joinTx) return this.logPrivateClaim(vault, { status: "failed", attempts: 0, reason: "noJoin" });
      this.privateClaims.put({ ...entry, joinTx });
    }
    const outcome = await this.submitPrivateClaim(
      vault,
      {
        address,
        commitment: normalizeFelt(commitment),
        inviteCode: code,
        displayName: entry.displayName,
        joinTx,
        claimSecret: entry.claimSecret,
      },
      delaysMs
    );
    if (
      outcome.status === "stored" ||
      (outcome.status === "failed" && (outcome.reason === "proof" || outcome.reason === "exists"))
    ) {
      this.privateClaims.delete(vault, address);
    }
    return outcome;
  }

  /**
   * The SUCCEEDED join transaction of `address` whose receipt carries the proof for
   * `secret`, from the vault's JoinRequested events; null when none is visible (yet).
   * Throws on RPC failure.
   */
  private async findPrivateJoinTx(vault: Address, address: Address, secret: string): Promise<string | null> {
    const meta = await this.loadMetadata(vault);
    const { canScan, fromBlock } = this.resolveEventFromBlock(meta?.fromBlock);
    if (!canScan) return null;
    const scan = await this.rpc.getEvents({
      address: vault,
      keys: [[SEL.joinRequested], [normalizeFelt(address)]],
      fromBlock,
    });
    const hashes = [
      ...new Set(
        scan.events
          .filter((e) => sameFelt(e.fromAddress, vault) && sameFelt(e.keys[1], address))
          .map((e) => e.transactionHash)
          .filter((h): h is string => typeof h === "string")
      ),
    ].reverse();
    for (const hash of hashes.slice(0, 5)) {
      const receipt = await this.rpc.getTransactionReceipt(hash);
      if (!receipt) continue;
      const verdict = checkClaimProof(receipt, {
        vault,
        token: this.config.tokenAddress,
        address,
        secret,
      });
      if (verdict === "ok") return normalizeFelt(hash);
    }
    return null;
  }

  /**
   * Sends one private claim body until it is stored. Retries network errors, 429, 5xx and
   * 403 (the metadata server's RPC node may not see the join yet); stops on anything else.
   * Logs only the vault, counts and HTTP status: never the name, secret or invite code.
   */
  async submitPrivateClaim(
    vault: Address,
    body: PrivateClaimBody,
    delaysMs: readonly number[] = PRIVATE_CLAIM_DELAYS_MS
  ): Promise<PrivateClaimOutcome> {
    const send = this.metadata.privateClaim?.bind(this.metadata);
    let outcome: PrivateClaimOutcome = { status: "failed", attempts: 0, reason: "other" };
    if (!send) {
      outcome = { status: "failed", attempts: 0, reason: "unsupported" };
    } else {
      let retryAfterMs = 0;
      for (let i = 0; i < delaysMs.length; i += 1) {
        const delay = Math.max(delaysMs[i], retryAfterMs);
        try {
          if (delay > 0) await this.sleep(delay);
        } catch {
          break;
        }
        const attempts = i + 1;
        try {
          await send(normalizeFelt(vault), body);
          return { status: "stored", attempts };
        } catch (err) {
          outcome = {
            status: "failed",
            attempts,
            reason: privateClaimFailureReason(err),
            httpStatus: err instanceof MetadataError ? err.status : undefined,
          };
          const notVisibleYet = err instanceof MetadataError && err.status === 403;
          if (!isRetryableClaimError(err) && !notVisibleYet) break;
          const wait = err instanceof MetadataError && err.status === 429 ? err.retryAfterSeconds : undefined;
          if (wait !== undefined && wait > 120) break;
          retryAfterMs = wait === undefined ? 0 : wait * 1000 + Math.floor(Math.random() * 1000);
        }
      }
    }
    return this.logPrivateClaim(vault, outcome);
  }

  private logPrivateClaim(vault: Address, outcome: PrivateClaimOutcome): PrivateClaimOutcome {
    if (outcome.status === "stored") return outcome;
    try {
      const status = outcome.httpStatus ? ` (HTTP ${outcome.httpStatus})` : "";
      this.warn(
        `[circle] private name claim for ${shortAddress(normalizeFelt(vault))} failed after ${outcome.attempts} attempt(s): ${outcome.reason}${status}`
      );
    } catch {
      // A throwing logger must not turn a finished join into a failure.
    }
    return outcome;
  }

  /** Public balance of the circle token at `owner` (u256). */
  async readTokenBalance(owner: Address): Promise<bigint> {
    const felts = await this.view(this.config.tokenAddress, ERC20_ENTRYPOINTS.balanceOf, [
      normalizeFelt(owner),
    ]);
    return new FeltReader(felts).u256("balance");
  }

  /**
   * Private mode (beta): "Return to private balance". Releases every payout still owed to
   * this circle's shadow account and moves the shadow account's whole token balance back
   * into the member's shielded balance in one STRK20 transaction (one open note).
   */
  async returnPotToPrivate(circleId: string): Promise<{
    details: CircleDetails;
    status: "collected" | "releasedElsewhere";
  }> {
    const vault = normalizeFelt(circleId);
    const signer = this.requireSigner();
    const shadow = signer.privateShadow;
    if (!shadow || !sameFelt(shadow.vault, vault)) {
      throw new CircleTxError("WRONG_ACCOUNT", {
        message: "Return to private balance needs this circle's private identity",
      });
    }
    const pin = await this.verifyVault(vault);
    if (!pin.ok || pin.mode !== "rotating") {
      throw new CircleTxError("PRIVATE_CALL_REJECTED", {
        message: "Private mode is only available for rotating circles.",
      });
    }
    // PR1 review O1: the payout order is fixed (proposed_schedule stays frozen after start
    // and a round keeps its recipient even when forfeited), so only this account's own
    // slot(s) are read instead of every round. Check size() first: while Forming or
    // Cancelled, proposed_schedule can already be populated while size() is 0, and
    // round_info(round) would revert with WRONG_ROUND and block shadow balance recovery.
    const [size, schedule] = await Promise.all([
      this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.size),
      this.view(vault, VAULT_VIEW_ENTRYPOINTS.proposedSchedule).then(decodeSchedule),
    ]);
    const ownRounds =
      size > 0
        ? schedule.order
            .map((recipient, i) => ({ recipient, round: i + 1 }))
            .filter(({ recipient, round }) => round <= size && sameFelt(recipient, signer.address))
            .map(({ round }) => round)
        : [];
    const infos = await Promise.all(ownRounds.map((round) => this.readRoundInfo(vault, round)));
    const releaseRounds = infos
      .map((info, i) => ({ info, round: ownRounds[i] }))
      .filter(
        ({ info }) =>
          info.settled &&
          !info.forfeited &&
          info.payoutOwed > BigInt(0) &&
          sameFelt(info.recipient, signer.address)
      )
      .map(({ round }) => round);
    const balance = await this.readTokenBalance(signer.address);
    if (balance === BigInt(0) && releaseRounds.length === 0) {
      throw new CircleTxError("NOTHING_OWED");
    }
    try {
      await this.trackSubmission(txStatusBus.newId(), "returnToPrivate", () =>
        shadow.collectToPrivate(releaseRounds)
      );
    } catch (err) {
      if (!releaseRounds.length || !(err instanceof CircleTxError) || err.key !== "NOTHING_OWED") {
        throw err;
      }
      const details = await this.readDetails(vault);
      const released = details.rounds.some(
        (round) => releaseRounds.includes(round.round) && round.settled && !round.forfeited &&
          sameFelt(round.recipient, signer.address) && round.payoutOwed === "0"
      );
      if (!released) throw err;
      // The next attempt will build from fresh state and requires another user action.
      return { details, status: "releasedElsewhere" };
    }
    return { details: await this.readDetails(vault), status: "collected" };
  }

  /**
   * R8 round 5 F3: true only when `error` is 409 NAME_TAKEN and the circle's claim list
   * (read with the invite code) shows at least one other holder of this name and every
   * such holder is unverified (not verified, not seed). Any read failure gives false.
   */
  private async nameHeldOnlyByUnverified(
    vault: Address,
    displayName: string,
    account: Address,
    error: unknown
  ): Promise<boolean> {
    if (!(error instanceof MetadataError) || error.status !== 409 || error.code !== "NAME_TAKEN") {
      return false;
    }
    try {
      const code = this.keyring.get(vault);
      if (!code) return false;
      const view = await this.metadata.view(normalizeFelt(vault), code);
      if (!view || !Array.isArray(view.claims)) return false;
      const key = displayNameKey(validateDisplayName(displayName));
      const holders = view.claims.filter(
        (c) =>
          typeof c?.address === "string" &&
          typeof c.displayName === "string" &&
          !sameFelt(c.address, account) &&
          displayNameKey(c.displayName) === key
      );
      return (
        holders.length > 0 &&
        holders.every((c) => c.verified === false && c.source === "unverifiable")
      );
    } catch {
      return false;
    }
  }

  /** The name this device remembers for `account` in this circle (no network), or null. */
  rememberedName(vault: Address, account: Address): string | null {
    try {
      return this.displayNames.get(normalizeFelt(vault), account);
    } catch {
      return null;
    }
  }

  /**
   * Bulgu 1 (2026-12-01 audit): "Verify my name", started by a tap. The re-claim after
   * request_join runs in the background, but a passkey asks for the signature with a prompt that
   * phones may only show after a user gesture, so it can stop before the name is verified (and
   * an unverified name expires after an hour). This sends one claim for the connected account
   * from the button's click; nothing is retried in the background. Returns the server's answer.
   */
  async verifyOwnName(vault: Address, displayName: string): Promise<{ verified: boolean }> {
    const account = normalizeFelt(this.requireSigner().address);
    return this.claimName(normalizeFelt(vault), displayName, account);
  }

  /** XCF-6: runs the post-join re-claim detached and fully caught. Never throws. */
  private startBackgroundReclaim(vault: Address, displayName: string, expectedAccount: Address) {
    try {
      this.backgroundReclaim = Promise.resolve()
        .then(() => this.reclaimVerifiedName(vault, displayName, undefined, expectedAccount))
        .catch(() => null);
    } catch {
      this.backgroundReclaim = null;
    }
  }

  /** Test hook: the last detached post-join re-claim, or null. The promise never rejects. */
  pendingNameReclaimForTests(): Promise<VerifiedReclaimOutcome | null> | null {
    return this.backgroundReclaim;
  }

  /**
   * Re-claims a display name until the server stores it as verified (R7 X-7). Up to
   * VERIFIED_RECLAIM_DELAYS_MS.length attempts, waiting before each. Retries network
   * errors, 429, 5xx and a still-unverified answer; stops at once on any other error
   * (other 4xx, a rejected signature, a missing invite code). Never throws.
   */
  async reclaimVerifiedName(
    vault: Address,
    displayName: string,
    delaysMs: readonly number[] = VERIFIED_RECLAIM_DELAYS_MS,
    expectedAccount?: Address
  ): Promise<VerifiedReclaimOutcome> {
    let outcome: VerifiedReclaimOutcome = { status: "failed", attempts: 0, reason: "other" };
    let retryAfterMs = 0;
    for (let i = 0; i < delaysMs.length; i += 1) {
      const waitMs = Math.max(delaysMs[i], retryAfterMs);
      retryAfterMs = 0;
      try {
        await this.sleep(waitMs);
      } catch {
        // XCF-6: a failing timer ends the optional retry instead of throwing.
        break;
      }
      const attempts = i + 1;
      let retry: boolean;
      try {
        const { verified } = await this.claimName(vault, displayName, expectedAccount);
        if (verified) return { status: "verified", attempts };
        outcome = { status: "failed", attempts, reason: "unverified" };
        retry = true;
      } catch (err) {
        outcome = {
          status: "failed",
          attempts,
          reason: claimFailureReason(err),
          httpStatus: err instanceof MetadataError ? err.status : undefined,
        };
        retry = isRetryableClaimError(err);
        if (retry && err instanceof MetadataError && err.status === 429 && err.retryAfterSeconds !== undefined) {
          if (err.retryAfterSeconds > 120) {
            retry = false;
          } else {
            retryAfterMs = err.retryAfterSeconds * 1000;
          }
        }
      }
      if (!retry) break;
    }
    this.logReclaimFailure(vault, outcome);
    return outcome;
  }

  /** Logs a failed re-claim. Only the vault, counts and HTTP status: no invite code, no name. */
  private logReclaimFailure(vault: Address, outcome: VerifiedReclaimOutcome): void {
    if (outcome.status !== "failed") return;
    const status = outcome.httpStatus ? ` (HTTP ${outcome.httpStatus})` : "";
    try {
      this.warn(
        `[circle] verified name re-claim for ${shortAddress(normalizeFelt(vault))} failed after ${outcome.attempts} attempt(s): ${outcome.reason}${status}`
      );
    } catch {
      // XCF-6: a throwing logger must not turn a finished join into a failure.
    }
  }

  private async organizerAction(
    label: string,
    circleId: string,
    call: (vault: Address) => ContractCall
  ): Promise<CircleDetails> {
    const vault = normalizeFelt(circleId);
    const expected = this.requireSigner().address;
    await this.ensureSessionCovers?.(vault);
    await this.send(label, [call(vault)], expected);
    return this.readDetails(vault);
  }

  approveMember(circleId: string, memberAddress: Address) {
    return this.organizerAction("approveMember", circleId, (v) =>
      buildApproveMemberCall(v, normalizeFelt(memberAddress))
    );
  }

  /**
   * Bulgu 5 (2026-12-01 audit): the organizer's own join after creating a circle, made safe to
   * repeat. Reads is_member and is_pending first and sends only what is missing: request_join
   * (no name claim: the organizer's name was registered with the circle) and approve_member. A
   * second press after a half-finished attempt no longer reverts with BAD_MEMBER. Only the
   * vault's organizer can run it (WRONG_ACCOUNT otherwise).
   */
  async ensureOrganizerJoined(circleId: string): Promise<CircleDetails> {
    const vault = normalizeFelt(circleId);
    const cfg = await this.readVaultConfig(vault);
    const organizer = normalizeFelt(this.requireSigner(cfg.organizer).address);
    await this.ensureSessionCovers?.(vault);
    const [member, pending] = await Promise.all([
      this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.isMember, [organizer]),
      this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.isPending, [organizer]),
    ]);
    if (!member) {
      if (!pending) await this.send("requestJoin", [buildRequestJoinCall(vault)], organizer);
      await this.send("approveMember", [buildApproveMemberCall(vault, organizer)], organizer);
    }
    this.keyring.setLastUsed(vault);
    return this.readDetails(vault);
  }

  async rejectRequest(circleId: string, memberAddress: Address) {
    const details = await this.organizerAction("rejectRequest", circleId, (v) =>
      buildRejectRequestCall(v, normalizeFelt(memberAddress))
    );
    this.startReleaseStaleName(normalizeFelt(circleId), memberAddress);
    return details;
  }

  async removeMember(circleId: string, memberAddress: Address) {
    const details = await this.organizerAction("removeMember", circleId, (v) =>
      buildRemoveMemberCall(v, normalizeFelt(memberAddress))
    );
    this.startReleaseStaleName(normalizeFelt(circleId), memberAddress);
    return details;
  }

  setPayoutOrder(circleId: string, order: Address[], deadlines: number[]) {
    return this.organizerAction("setPayoutOrder", circleId, (v) =>
      buildSetPayoutOrderCall(v, order.map((a) => normalizeFelt(a)), deadlines)
    );
  }

  async confirmOrder(
    circleId: string,
    memberAddress: Address,
    orderVersion: number
  ): Promise<CircleDetails> {
    const vault = normalizeFelt(circleId);
    await this.ensureSessionCovers?.(vault);
    await this.send("confirmOrder", [buildConfirmOrderCall(vault, orderVersion)], memberAddress);
    return this.readDetails(vault);
  }

  startCircle(circleId: string) {
    return this.organizerAction("start", circleId, buildStartCall);
  }

  cancelCircle(circleId: string) {
    return this.organizerAction("cancel", circleId, buildCancelCall);
  }

  async leaveCircle(circleId: string, memberAddress: Address): Promise<CircleDetails> {
    const vault = normalizeFelt(circleId);
    await this.ensureSessionCovers?.(vault);
    await this.send("leave", [buildLeaveCall(vault)], memberAddress);
    const details = await this.readDetails(vault);
    // Leaving while Forming unlinks the address; after start it stays a member on-chain.
    if (details.circle.phase === "Forming") this.startReleaseStaleName(vault, memberAddress);
    return details;
  }

  /**
   * G1 (2026-12-01 audit): invite holders should only see intended names. After a rejection, a
   * removal or a leave while Forming, asks the metadata server to drop that address's name; the
   * server releases it only if the chain shows the address is neither a member nor pending.
   * Detached and fully caught: the on-chain action already succeeded, and a name the server
   * keeps is still released by the next write it blocks. Never sends the invite code anywhere
   * but the metadata server.
   */
  private startReleaseStaleName(vault: Address, address: Address): void {
    try {
      const release = this.metadata.releaseClaim?.bind(this.metadata);
      const inviteCode = this.keyring.get(vault);
      if (!release || !inviteCode) return;
      const body = { inviteCode, address: normalizeFelt(address) };
      this.backgroundRelease = (async () => {
        for (const delayMs of RELEASE_STALE_NAME_DELAYS_MS) {
          await this.sleep(delayMs);
          try {
            if ((await release(normalizeFelt(vault), body)).released) return true;
          } catch (err) {
            if (!isRetryableClaimError(err)) return false;
          }
        }
        return false;
      })().catch(() => false);
    } catch {
      this.backgroundRelease = null;
    }
  }

  /** Test hook: the last detached name release, or null. The promise never rejects. */
  pendingNameReleaseForTests(): Promise<boolean> | null {
    return this.backgroundRelease;
  }

  settleRound(circleId: string, round: number) {
    return this.organizerAction("settleRound", circleId, (v) => buildSettleRoundCall(v, round));
  }

  releasePayout(circleId: string, round: number) {
    return this.organizerAction("releasePayout", circleId, (v) =>
      buildReleasePayoutCall(v, round)
    );
  }

  /**
   * Builds the member's contribution bundle. release_payout is appended only when
   * this payment is the last one for the head round AND the net payout after C-01
   * netting stays positive; otherwise release would revert (WRONG_ROUND /
   * NOTHING_OWED) and take the contribution down with it.
   */
  async buildContributionCalls(
    vault: Address,
    round: number
  ): Promise<{ calls: ContractCall[]; includesRelease: boolean }> {
    const [cfg, currentRound, info] = await Promise.all([
      this.readVaultConfig(vault),
      this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.currentRound),
      this.readRoundInfo(vault, round),
    ]);
    let includesRelease = false;
    if (
      round === currentRound &&
      !info.settled &&
      info.payers + 1 === info.requiredPayers
    ) {
      const debtFlags = await Promise.all(
        Array.from({ length: round - 1 }, (_, j) => this.owes(vault, j + 1, info.recipient))
      );
      const debts = debtFlags.filter(Boolean).length;
      includesRelease =
        predictNetPayout(info.total + cfg.contribution, cfg.contribution, debts) > BigInt(0);
    }
    const calls = buildContributeMulticall({
      tokenAddress: this.config.tokenAddress,
      vaultAddress: vault,
      round,
      contributionBaseUnits: cfg.contribution,
      includeReleasePayout: includesRelease,
    });
    return { calls, includesRelease };
  }

  private resultFromReceipt(
    receipt: ChainReceipt,
    vault: Address,
    round: number,
    member: Address,
    calls: ContractCall[]
  ): PayContributionResult {
    const fromVault = receipt.events.filter((e) => sameFelt(e.fromAddress, vault));
    const has = (sel: string) =>
      fromVault.some((e) => sameFelt(e.keys[0], sel) && Number(BigInt(e.keys[1] ?? "0")) === round);
    const contributed = fromVault.find(
      (e) => sameFelt(e.keys[0], SEL.contributed) && Number(BigInt(e.keys[1] ?? "0")) === round
    );
    return {
      contribution: {
        round,
        member,
        paid: true,
        late: contributed ? BigInt(contributed.data[1] ?? "0") === BigInt(1) : false,
        paidAt: this.now(),
      },
      calls,
      roundSettled: has(SEL.roundSettled),
      payoutReleased: has(SEL.payoutReleased),
    };
  }

  /**
   * Result for a payment the chain already records although our own transaction
   * failed or has no receipt (X-03, R5-C-02). The payment may come from another
   * device, so the outcome is never tied to this submission: the failed toast for
   * our hash stays, and a separate "contribution already recorded" notice without
   * any hash is shown. Settlement and release are reported independently.
   */
  private async alreadyPaidResult(
    vault: Address,
    round: number,
    member: Address,
    calls: ContractCall[]
  ): Promise<PayContributionResult | null> {
    const paid = await this.hasPaid(vault, round, member).catch(() => false);
    if (!paid) return null;

    let roundSettled: boolean | undefined;
    let payoutReleased: boolean | undefined;

    const info = await this.readRoundInfo(vault, round).catch(() => null);
    if (info) {
      roundSettled = info.settled;
      const definitive = payoutReleasedFor(info, null);
      if (definitive === false) {
        payoutReleased = false;
      } else {
        // Settled with total > 0 and payoutOwed == 0: confirm PayoutReleased via bounded scan.
        const metadata = await this.loadMetadata(vault);
        const released = await this.readReleasedRounds(vault, metadata?.fromBlock).catch(
          () => null
        );
        payoutReleased =
          released === null
            ? undefined
            : released.released.has(round)
              ? true
              : released.truncated
                ? undefined
                : false;
      }
    }

    txStatusBus.emit({
      id: txStatusBus.newId(),
      label: "contribute",
      status: "recorded",
      settlement: roundSettled === undefined ? "unknown" : roundSettled ? "settled" : "open",
      release: !roundSettled
        ? undefined
        : payoutReleased === undefined
          ? "unknown"
          : payoutReleased
            ? "released"
            : "notReleased",
    });

    return {
      // The late flag belongs to whichever transaction paid; it is unknown here.
      contribution: { round, member, paid: true, late: null, paidAt: this.now() },
      calls,
      roundSettled,
      payoutReleased,
      alreadyOnChain: true,
    };
  }

  async payContribution(
    circleId: string,
    round: number,
    memberAddress: Address
  ): Promise<PayContributionResult> {
    const vault = normalizeFelt(circleId);
    this.requireSigner(memberAddress);
    await this.ensureSessionCovers?.(vault);
    const { calls, includesRelease } = await this.buildContributionCalls(vault, round);
    const txId = txStatusBus.newId();
    try {
      const receipt = await this.sendTracked(txId, "contribute", calls, memberAddress);
      return this.resultFromReceipt(receipt, vault, round, memberAddress, calls);
    } catch (err) {
      if (isUserStop(err)) throw err;
      // The bundle is atomic, so a reverted bundle charged nothing. But the failure
      // may be a lost receipt after inclusion, or ALREADY_PAID from another device:
      // ask the chain before retrying so we never resubmit a payment that exists.
      const onChain = await this.alreadyPaidResult(vault, round, memberAddress, calls);
      if (onChain) return onChain;
      const key = err instanceof CircleTxError ? err.key : "UNKNOWN";
      // CONTRACT_INTERFACE predicate 6: a reverting recipient (e.g. blocklisted)
      // must not block the contribution. Retry once without the bundled release;
      // anyone can call release_payout later. Errors that the contribution itself
      // would hit again are not retried.
      if (!includesRelease || CONTRIBUTION_FATAL_ERRORS.has(key)) throw err;
      const plain = calls.slice(0, 2);
      const retryId = txStatusBus.newId();
      try {
        const receipt = await this.sendTracked(retryId, "contribute", plain, memberAddress);
        return this.resultFromReceipt(receipt, vault, round, memberAddress, plain);
      } catch (retryErr) {
        // Same rule as the first attempt: a wallet rejection stays a rejection.
        if (isUserStop(retryErr)) throw retryErr;
        const landed = await this.alreadyPaidResult(vault, round, memberAddress, plain);
        if (landed) return landed;
        throw retryErr;
      }
    }
  }

  async payArrears(
    circleId: string,
    round: number,
    memberAddress: Address
  ): Promise<PayContributionResult> {
    const vault = normalizeFelt(circleId);
    this.requireSigner(memberAddress);
    await this.ensureSessionCovers?.(vault);
    const cfg = await this.readVaultConfig(vault);
    const calls = buildPayArrearsMulticall({
      tokenAddress: this.config.tokenAddress,
      vaultAddress: vault,
      round,
      contributionBaseUnits: cfg.contribution,
    });
    const receipt = await this.send("payArrears", calls, memberAddress);
    return this.resultFromReceipt(receipt, vault, round, memberAddress, calls);
  }

  // ---------------------------------------------------------------------------------------------
  // Date-locked savings mode (SavingsVault, docs/CONTRACT_INTERFACE.md). The Forming calls it shares
  // with CircleVault (request_join, approve_member, reject_request, remove_member, start, cancel,
  // leave) go through the methods above; these add what differs.
  // ---------------------------------------------------------------------------------------------

  private readonly vaultModes = new Map<string, "rotating" | "savings">();

  savingsAvailable(): boolean {
    return Boolean(this.config.savingsFactoryAddress && this.config.savingsVaultClassHash);
  }

  /** "savings" when the vault's class is the pinned SavingsVault class (cached per vault). */
  private async vaultMode(vault: Address): Promise<"rotating" | "savings"> {
    if (!this.savingsAvailable()) return "rotating";
    const cached = this.vaultModes.get(vault);
    if (cached) return cached;
    const classHash = await this.rpc.getClassHashAt(vault);
    const mode = sameFelt(classHash, this.config.savingsVaultClassHash) ? "savings" : "rotating";
    this.vaultModes.set(vault, mode);
    return mode;
  }

  private async readSavingsDetails(vault: Address, meta?: CircleMetadataView | null): Promise<CircleDetails> {
    const SV = SAVINGS_VAULT_VIEW_ENTRYPOINTS;
    const u256Of = (entrypoint: string, calldata: string[] = []) =>
      this.view(vault, entrypoint, calldata).then((f) => new FeltReader(f).u256(entrypoint));
    const [metadata, cfg, phase, approvedCount, currentRound, startedAt, roster, version, schedule, roundCount, totalSaved, now] =
      await Promise.all([
        meta === undefined ? this.loadMetadata(vault) : meta,
        this.readVaultConfig(vault),
        this.readPhase(vault),
        this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.approvedCount),
        this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.currentRound),
        this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.startedAt),
        this.view(vault, VAULT_VIEW_ENTRYPOINTS.members).then((f) => new FeltReader(f).addressArray("members")),
        this.viewInt(vault, SV.scheduleVersion),
        this.view(vault, VAULT_VIEW_ENTRYPOINTS.proposedSchedule).then(decodeSavingsSchedule),
        this.viewInt(vault, SV.roundCount),
        u256Of(SV.totalSaved),
        this.rpc.getBlockTimestamp(),
      ]);
    const forming = phase === "Forming";
    const started = phase === "Active" || phase === "Completed";
    const [confirmed, exitRounds, saved] = await Promise.all([
      forming
        ? Promise.all(roster.map((m) => this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.isConfirmed, [m])))
        : roster.map(() => false),
      started
        ? Promise.all(roster.map((m) => this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.exitRound, [m])))
        : roster.map(() => 0),
      Promise.all(roster.map((m) => u256Of(SV.savedOf, [m]))),
    ]);

    const { canScan, fromBlock } = this.resolveEventFromBlock(metadata?.fromBlock, this.config.savingsDeployBlock);
    const selectors = forming ? [SEL.joinRequested] : started ? [SEL.contributed, SEL.savingsReleased] : [];
    const scan =
      canScan && selectors.length > 0
        ? await this.rpc.getEvents({ address: vault, keys: [selectors], fromBlock })
        : { events: [], truncated: false };
    const historyTruncated = canScan && scan.truncated;

    const claims = new Map((metadata?.claims ?? []).map((c) => [normalizeFelt(c.address), c]));
    const nameOf = (addr: Address) => claims.get(normalizeFelt(addr))?.displayName ?? shortAddress(addr);
    const members: Member[] = roster.map((address, i) => {
      const claim = claims.get(address);
      return {
        address,
        displayName: nameOf(address),
        status: exitRounds[i] > 0 ? "left" : "approved",
        confirmedOrderVersion: confirmed[i] ? version : 0,
        exitEffectiveRound: exitRounds[i],
        nameVerified: claim?.verified ?? false,
        nameSource: claim?.source,
        claimMatched: Boolean(claim),
      };
    });

    let pendingTruncated = false;
    if (forming) {
      const requested = pendingCheckCandidates(scan.events, roster, claims, vault);
      pendingTruncated = requested.dropped > 0 || requested.droppedClaimed > 0;
      const stillPending = await this.readPendingInChunks(vault, requested.candidates);
      requested.candidates.forEach((address, i) => {
        if (!stillPending[i]) return;
        const claim = claims.get(address);
        members.push({
          address,
          displayName: nameOf(address),
          status: "pending",
          confirmedOrderVersion: 0,
          exitEffectiveRound: 0,
          nameVerified: claim?.verified ?? false,
          nameSource: claim?.source,
          claimMatched: Boolean(claim),
        });
      });
    }

    const lateFlags = new Map<string, boolean>();
    const releasedOf: Record<string, string> = {};
    for (const e of scan.events) {
      if (!sameFelt(e.fromAddress, vault)) continue;
      try {
        if (sameFelt(e.keys[0], SEL.contributed) && e.keys.length >= 3 && e.data.length >= 2) {
          lateFlags.set(`${Number(BigInt(e.keys[1]))}:${normalizeFelt(e.keys[2])}`, BigInt(e.data[1]) === BigInt(1));
        } else if (sameFelt(e.keys[0], SEL.savingsReleased) && e.keys.length >= 2 && e.data.length >= 2) {
          const member = normalizeFelt(e.keys[1]);
          const amount = new FeltReader(e.data).u256("amount");
          releasedOf[member] = (BigInt(releasedOf[member] ?? "0") + amount).toString();
        }
      } catch {
        continue;
      }
    }

    // Opened rounds: up to current_round while Active, every round once unlocked (Completed).
    const lastOpened = phase === "Completed" ? roundCount : phase === "Active" ? currentRound : 0;
    const roundSummaries: SavingsRoundSummary[] = [];
    for (let r = 1; r <= lastOpened; r += 20) {
      const batch = Array.from({ length: Math.min(20, lastOpened - r + 1) }, (_, i) => r + i);
      const infos = await Promise.all(
        batch.map((round) =>
          this.view(vault, VAULT_VIEW_ENTRYPOINTS.roundInfo, [String(round)]).then(decodeSavingsRoundInfo)
        )
      );
      infos.forEach((info, i) =>
        roundSummaries.push({
          round: batch[i],
          opensAt: info.opensAt,
          deadline: info.deadline,
          payers: info.payers,
          totalBaseUnits: info.total.toString(),
        })
      );
    }

    // has_paid stays bounded: every member for the current round, and every opened round for
    // the connected account (its own unpaid rounds). Others' totals come from saved_of.
    const contributions: Contribution[] = [];
    const viewer = this.getSigner()?.address;
    const viewerIndex = viewer ? roster.findIndex((m) => sameFelt(m, viewer)) : -1;
    const pairs: Array<{ round: number; member: Address }> = [];
    if (phase === "Active" && currentRound > 0) {
      roster.forEach((m, i) => {
        if (savingsEligible(currentRound, exitRounds[i])) pairs.push({ round: currentRound, member: m });
      });
    }
    if (viewerIndex >= 0) {
      for (let r = 1; r <= lastOpened; r += 1) {
        if (r === currentRound && phase === "Active") continue;
        if (savingsEligible(r, exitRounds[viewerIndex])) pairs.push({ round: r, member: roster[viewerIndex] });
      }
    }
    for (let i = 0; i < pairs.length; i += 20) {
      const batch = pairs.slice(i, i + 20);
      const paid = await Promise.all(batch.map((p) => this.hasPaid(vault, p.round, p.member)));
      batch.forEach((p, j) => {
        contributions.push({
          round: p.round,
          member: p.member,
          paid: paid[j],
          late: !paid[j] ? false : canScan ? (lateFlags.get(`${p.round}:${normalizeFelt(p.member)}`) ?? (historyTruncated ? null : false)) : null,
        });
      });
    }

    const savedOf: Record<string, string> = {};
    roster.forEach((m, i) => {
      savedOf[normalizeFelt(m)] = saved[i].toString();
    });

    const circle: Circle = {
      id: vault,
      mode: "savings",
      vaultAddress: vault,
      inviteCode: this.keyring.get(vault) ?? "",
      name: metadata?.name ?? `Savings ${shortAddress(vault)}`,
      organizer: cfg.organizer,
      token: cfg.token,
      tokenSymbol: "USDC",
      memberCapacity: cfg.memberCapacity,
      size: forming ? approvedCount : roster.length,
      contribution: cfg.contribution.toString(),
      periodKind: cfg.periodKind,
      homeTimezone: metadata?.homeTimezone ?? "UTC",
      localTime: metadata?.localTime ?? "12:00",
      startedAt,
      graceSeconds: 0,
      phase,
      currentRound,
      orderVersion: version,
      payoutOrder: [],
      deadlines: schedule.deadlines,
      chainTime: now,
      metadataAvailable: Boolean(metadata),
      eventHistoryAvailable: canScan,
      eventHistoryTruncated: historyTruncated || pendingTruncated,
    };
    return {
      circle,
      members,
      contributions,
      rounds: [],
      savings: {
        unlockAt: schedule.unlockAt,
        roundCount,
        scheduleVersion: version,
        totalSavedBaseUnits: totalSaved.toString(),
        savedOf,
        releasedOf,
        rounds: roundSummaries,
      },
    };
  }

  async createSavingsCircle(input: CreateSavingsCircleInput, organizerAddress: Address): Promise<CircleDetails> {
    const factory = this.config.savingsFactoryAddress;
    if (!factory || !this.savingsAvailable()) throw new Error("Savings circles are not available on this network.");
    const signer = this.requireSigner(organizerAddress);
    const name = validateCircleName(input.name);
    const organizerName = validateDisplayName(input.organizerDisplayName);
    if (
      !Number.isInteger(input.memberCapacity) ||
      input.memberCapacity < MIN_MEMBER_COUNT ||
      input.memberCapacity > MAX_MEMBER_COUNT
    ) {
      throw new CircleTxError("INVALID_CONFIG");
    }
    const contribution = BigInt(parseUsdcAmount(input.contributionUsdc));
    if (contribution <= BigInt(0)) {
      throw new CircleTxError("INVALID_CONFIG");
    }
    const schedule = generateSavingsSchedule({
      periodKind: input.periodKind,
      roundCount: input.roundCount,
      homeTimezone: input.homeTimezone,
      firstDeadlineDate: input.firstDeadlineDate,
      localTime: input.localTime,
      unlockDelayDays: input.unlockDelayDays,
    });
    if (validateSavingsSchedule(schedule, input.periodKind)) throw new CircleTxError("BAD_SCHEDULE");

    const receipt = await this.send(
      "createCircle",
      [buildCreateCircleCall(factory, input.memberCapacity, contribution, input.periodKind)],
      organizerAddress
    );
    const vault = parseCircleCreated(receipt.events, factory, signer.address);
    const check = await this.verifyVault(vault);
    if (!check.ok || check.mode !== "savings") throw new Error("New savings vault failed the pin check.");
    this.vaultModes.set(vault, "savings");

    const inviteCode = generateInviteCode();
    this.keyring.set(vault, inviteCode);
    this.keyring.setLastUsed(vault);
    const fields = {
      name,
      homeTimezone: input.homeTimezone,
      localTime: input.localTime,
      inviteCodeHash: await sha256Hex(inviteCode),
      organizerName,
    };
    await this.registerNewVault(signer, vault, organizerAddress, {
      organizer: normalizeFelt(signer.address),
      fields,
      mode: "savings",
      organizerJoins: true,
      schedule,
    });
    await this.ensureSessionCovers?.(vault);
    await this.finishSavingsSetup(vault, organizerAddress, schedule);
    return this.readDetails(vault);
  }

  /**
   * The organizer's join, the first schedule and their own consent in one transaction, sending only
   * what is still missing (safe to repeat after a failure, like ensureOrganizerJoined).
   */
  async finishSavingsSetup(
    vaultAddress: Address,
    organizerAddress: Address,
    schedule?: { deadlines: number[]; unlockAt: number }
  ): Promise<CircleDetails> {
    const vault = normalizeFelt(vaultAddress);
    const organizer = normalizeFelt(this.requireSigner(organizerAddress).address);
    const [isMember, isPending, version] = await Promise.all([
      this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.isMember, [organizer]),
      this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.isPending, [organizer]),
      this.viewInt(vault, SAVINGS_VAULT_VIEW_ENTRYPOINTS.scheduleVersion),
    ]);
    const calls: ContractCall[] = [];
    if (!isMember) {
      if (!isPending) calls.push(buildRequestJoinCall(vault));
      calls.push(buildApproveMemberCall(vault, organizer));
    }
    let target = version;
    if (version === 0 && schedule) {
      calls.push(buildSetScheduleCall(vault, schedule.deadlines, schedule.unlockAt));
      target = 1;
    }
    if (target > 0) calls.push(buildConfirmScheduleCall(vault, target));
    if (calls.length > 0) await this.send("savingsSetup", calls, organizerAddress);
    return this.readDetails(vault);
  }

  async setSavingsSchedule(circleId: string, deadlines: number[], unlockAt: number): Promise<CircleDetails> {
    const vault = normalizeFelt(circleId);
    const organizer = this.requireSigner().address;
    const [cfg, version, isMember] = await Promise.all([
      this.readVaultConfig(vault),
      this.viewInt(vault, SAVINGS_VAULT_VIEW_ENTRYPOINTS.scheduleVersion),
      this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.isMember, [normalizeFelt(organizer)]),
    ]);
    if (validateSavingsSchedule({ deadlines, unlockAt }, cfg.periodKind)) throw new CircleTxError("BAD_SCHEDULE");
    await this.ensureSessionCovers?.(vault);
    // Proposing is the organizer's consent too, so their confirmation rides in the same transaction.
    const calls = [buildSetScheduleCall(vault, deadlines, unlockAt)];
    if (isMember) calls.push(buildConfirmScheduleCall(vault, version + 1));
    await this.send("setSchedule", calls, organizer);
    return this.readDetails(vault);
  }

  async confirmSavingsSchedule(circleId: string, memberAddress: Address, scheduleVersion: number): Promise<CircleDetails> {
    const vault = normalizeFelt(circleId);
    await this.ensureSessionCovers?.(vault);
    await this.send("confirmSchedule", [buildConfirmScheduleCall(vault, scheduleVersion)], memberAddress);
    return this.readDetails(vault);
  }

  async contributeSavings(circleId: string, round: number, memberAddress: Address): Promise<CircleDetails> {
    const vault = normalizeFelt(circleId);
    this.requireSigner(memberAddress);
    const cfg = await this.readVaultConfig(vault);
    await this.ensureSessionCovers?.(vault);
    const calls = buildSavingsContributeCalls({
      tokenAddress: this.config.tokenAddress,
      vaultAddress: vault,
      round,
      contributionBaseUnits: cfg.contribution,
    });
    await this.send("contribute", calls, memberAddress);
    return this.readDetails(vault);
  }

  async releaseSavings(circleId: string, memberAddress: Address): Promise<CircleDetails> {
    const vault = normalizeFelt(circleId);
    const caller = this.requireSigner().address;
    await this.ensureSessionCovers?.(vault);
    // Anyone may submit it; the vault pays only `memberAddress`, only their own total.
    await this.send("releaseSavings", [buildReleaseSavingsCall(vault, memberAddress)], caller);
    return this.readDetails(vault);
  }

  buildInviteUrl(vaultAddress: Address, inviteCode: string, origin?: string): string {
    const base =
      origin?.replace(/\/$/, "") ||
      process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ||
      "https://circle.example.com";
    // The invite code travels in the fragment so it never reaches server logs (A-05).
    return `${base}/join/${encodeURIComponent(normalizeFelt(vaultAddress))}#t=${encodeURIComponent(inviteCode)}`;
  }
}
