import type {
  CircleService,
  InviteLookupResult,
  PayContributionResult,
} from "../circleService";
import {
  assertExactApproveCall,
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
  CONTRACT_ERRORS,
  CONTRACT_EVENTS,
  ERC20_ENTRYPOINTS,
  INVITE_ENTRYPOINTS,
  SAVINGS_VAULT_VIEW_ENTRYPOINTS,
  VAULT_VIEW_ENTRYPOINTS,
} from "../contract/names";
import {
  buildRoundClosingCalls,
  isPastGrace,
  payoutsAfterClosing,
  planRoundClosing,
  sameCalls,
} from "../contract/roundClosing";
import {
  buildRequestJoinWithTicketCall,
  encodeSignedInviteTicket,
  INVITE_TICKET_TTL_SECONDS,
  inviteTicketMessageHash,
  inviteTicketState,
  inviteTicketTypedData,
  issuedTicketStatus,
  MAX_INVITE_SIGNATURE_LEN,
  type InviteTicketState,
  type IssuedTicketStatus,
  type SignedInviteTicket,
} from "../contract/inviteTicket";
import {
  LocalStorageIssuedTicketStore,
  MemoryIssuedTicketStore,
  type IssuedTicketStore,
} from "./issuedTickets";
import {
  buildConfirmScheduleCall,
  buildReleaseSavingsCall,
  buildSavingsContributeCalls,
  buildSetScheduleCall,
} from "../savings/calls";
import {
  generateSavingsSchedule,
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
  type PendingPrivateClaim,
} from "../strk20/pendingClaims";
import { selectorOf, type ChainEvent, type ChainReceipt, type ChainRpc } from "./rpc";
import { txStatusBus, type CircleSigner } from "./signer";
import {
  isHexAddress,
  isRegisteredCircle,
  readVaultOrganizer,
  verifyVaultPin,
  type VaultCheck,
} from "./vaultPin";
import { hash, shortString } from "starknet";

import {
  MAX_CLAIMED_PENDING_CHECKS,
  MAX_UNCLAIMED_PENDING_CHECKS,
  pendingCheckCandidates,
  PENDING_CHECK_CHUNK_SIZE,
  shortAddress,
} from "./circleReadHelpers";
import { readSavingsDetails } from "../savings/readDetails";
import { collectPrivatePayout } from "../strk20/collectPayout";

export { pendingCheckCandidates, PENDING_CHECK_CHUNK_SIZE, MAX_CLAIMED_PENDING_CHECKS, MAX_UNCLAIMED_PENDING_CHECKS } from "./circleReadHelpers";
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
  /**
   * V2 invite tickets the organizer signed on this device (lib/chain/issuedTickets.ts).
   * Default: localStorage in the browser, memory elsewhere.
   */
  issuedTickets?: IssuedTicketStore;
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

/** Bound on stored names so the entry cannot grow without limit. */
export const MAX_STORED_DISPLAY_NAMES = 100;

export class MemoryDisplayNameStore implements DisplayNameStore {
  protected names: Record<string, string> = {};

  protected static key(vault: Address, account: Address): string {
    return `${normalizeFelt(vault)}|${normalizeFelt(account)}`;
  }

  /**
   * Validates and canonicalizes a persisted `vault|account` key (R7 XCF-7).
   * Rejects malformed strings, extra separators, or non-hex keys so corrupted
   * or unexpected storage entries are never retained.
   */
  protected static parseStorageKey(rawKey: string): string | null {
    const parts = rawKey.split("|");
    if (parts.length !== 2) return null;
    const [vault, account] = parts;
    if (!isHexAddress(vault) || !isHexAddress(account)) return null;
    return MemoryDisplayNameStore.key(vault, account);
  }

  protected trimToCap(): void {
    const entries = Object.entries(this.names);
    if (entries.length > MAX_STORED_DISPLAY_NAMES) {
      this.names = Object.fromEntries(entries.slice(-MAX_STORED_DISPLAY_NAMES));
    }
  }

  get(vault: Address, account: Address): string | null {
    return this.names[MemoryDisplayNameStore.key(vault, account)] ?? null;
  }

  set(vault: Address, account: Address, displayName: string): void {
    const clean = validateDisplayName(displayName);
    const key = MemoryDisplayNameStore.key(vault, account);
    delete this.names[key];
    this.names[key] = clean;
    this.trimToCap();
    this.persist();
  }

  protected persist(): void {}
}

const DISPLAY_NAME_STORAGE_KEY = "savings-circle-display-names-v1";

export class LocalStorageDisplayNameStore extends MemoryDisplayNameStore {
  constructor(private readonly namespace: string) {
    super();
    try {
      const raw = window.localStorage.getItem(this.storageKey());
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          const normalizedKey = MemoryDisplayNameStore.parseStorageKey(k);
          if (!normalizedKey || typeof v !== "string") continue;
          try {
            const clean = validateDisplayName(v);
            delete this.names[normalizedKey];
            this.names[normalizedKey] = clean;
          } catch {
            // Skip invalid display names in persisted storage (XCF-7).
          }
        }
        this.trimToCap();
      }
    } catch {
      // Unreadable storage: start empty.
    }
  }

  private storageKey(): string {
    return `${DISPLAY_NAME_STORAGE_KEY}:${this.namespace}`;
  }

  protected persist(): void {
    this.trimToCap();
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
};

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

/** Finality statuses after which a receipt no longer changes (RPC 0.9). */
const FINAL_TX_STATUSES: ReadonlySet<string> = new Set(["ACCEPTED_ON_L2", "ACCEPTED_ON_L1"]);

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

/**
 * The same rule for a payment that also closes overdue rounds. settle_round and release_payout can
 * raise these themselves (WRONG_PHASE when someone else closed the last round first), so the
 * payment is tried again without them. All payment calls revert together, and the vault accepts
 * one payment per member and round, so nothing can be charged twice.
 */
const CLOSING_CALL_ERRORS: ReadonlySet<string> = new Set(["WRONG_PHASE", "TOO_EARLY", "BAD_AMOUNT"]);

/**
 * Errors after which nothing of the submission can still reach the chain: its receipt says
 * reverted, or the calls were refused with a contract error before a transaction hash existed.
 * Every other failure (lost receipt, HTTP 502, aborted request) leaves the outcome open: the
 * transaction may still be included, so nothing may be sent again automatically.
 */
const REFUSED_BY_CHAIN = new WeakSet<CircleTxError>();

/** The status message of a failed submission, so "already done" can replace it. */
const SUBMISSION_ID = new WeakMap<CircleTxError, number>();

/** Before a hash exists: the vault, the token or the node's simulation refused the calls. */
function isRefusedBeforeSending(err: CircleTxError): boolean {
  if (Object.prototype.hasOwnProperty.call(CONTRACT_ERRORS, err.key)) return true;
  if (err.key !== "UNKNOWN") return false;
  const cause = err.cause instanceof Error ? err.cause.message : String(err.cause ?? "");
  return /revert|execution (?:error|failed)|contract error|blocklisted/i.test(cause);
}

/** A payment, plus the permissionless calls that travel with it. calls[0..2) is the payment alone. */
interface PaymentBundle {
  calls: ContractCall[];
  /** Rounds this bundle settles because their grace period is over. */
  closesRounds: number[];
}

function isRefusedByChain(err: unknown): err is CircleTxError {
  return err instanceof CircleTxError && REFUSED_BY_CHAIN.has(err);
}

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
  /**
   * create_circle transactions whose receipt wait failed after the wallet returned a hash,
   * keyed by organizer, factory and calldata (audit 2026-12-20, S-1). Kept in memory for the
   * open tab, like pendingSetups.
   */
  private readonly unconfirmedCreates = new Map<string, string>();
  private readonly slotWaitTimeoutMs: number;
  private readonly ensureSessionCovers?: (vault: Address) => Promise<void>;
  private readonly displayNames: DisplayNameStore;
  private readonly privateClaims: PrivateClaimStore;
  private readonly issuedTickets: IssuedTicketStore;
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
    this.issuedTickets =
      deps.issuedTickets ??
      (typeof window === "undefined"
        ? new MemoryIssuedTicketStore()
        : new LocalStorageIssuedTicketStore(keyringNamespace(deps.config)));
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

  /** Pairs the displayed schedule with exactly the version the member can confirm. */
  private async readProposal(vault: Address, versionEntry: string, hashEntry: string) {
    const blockHash = await this.rpc.getLatestBlockHash?.();
    const read = (entrypoint: string) => this.rpc.callContract({
      contractAddress: vault,
      entrypoint,
      ...(blockHash ? { blockHash } : {}),
    });
    const readVersion = async () => new FeltReader(await read(versionEntry)).int(versionEntry);

    if (!blockHash) {
      // Custom adapters may only support latest reads. A monotonic version brackets the read.
      const version = await readVersion();
      const schedule = await read(VAULT_VIEW_ENTRYPOINTS.proposedSchedule);
      if (version !== await readVersion()) throw new CircleTxError("STALE_VERSION");
      return { version, schedule };
    }

    const [version, schedule, [storedHash]] = await Promise.all([
      readVersion(), read(VAULT_VIEW_ENTRYPOINTS.proposedSchedule), read(hashEntry),
    ]);
    const empty = schedule.length === 2 && schedule.every((value) => sameFelt(value, "0x0"));
    const displayedHash = empty ? "0x0" : hash.computePoseidonHashOnElements(schedule);
    if (!sameFelt(storedHash, displayedHash)) throw new CircleTxError("STALE_VERSION");
    return { version, schedule };
  }

  async isCircle(vaultAddress: Address): Promise<boolean> {
    return isRegisteredCircle(this.rpc, this.config, vaultAddress);
  }

  /** Invite acceptance pin check (class hash, registry, factory, token). */
  async verifyVault(vaultAddress: Address): Promise<VaultCheck> {
    const check = await verifyVaultPin(this.rpc, this.config, vaultAddress);
    if (check.ok) this.vaultModes.set(normalizeFelt(vaultAddress), check.mode);
    return check;
  }

  async getChainTime(): Promise<number> {
    return this.rpc.getBlockTimestamp();
  }

  /**
   * V2 invite ticket for `vault`, signed by the organizer's own wallet: the vault's current
   * invite_epoch, valid for INVITE_TICKET_TTL_SECONDS. The vault's invite_hash must equal the
   * app's SNIP-12 hash, and the signature must fit MAX_INVITE_SIGNATURE_LEN before the
   * ticket can be shared.
   */
  async signInviteTicket(vaultAddress: Address, applicantAddress: Address): Promise<string> {
    const vault = normalizeFelt(vaultAddress);
    const pin = await this.verifyVault(vault);
    if (!this.config.inviteTickets || !pin.ok || pin.mode !== "rotating" || !isHexAddress(applicantAddress)) {
      throw new CircleTxError("BAD_TICKET");
    }
    const organizer = await readVaultOrganizer(this.rpc, vault);
    const signer = this.requireSigner(organizer);
    const applicant = normalizeFelt(applicantAddress);
    const [epoch, now, chainHex] = await Promise.all([
      this.viewInt(vault, INVITE_ENTRYPOINTS.inviteEpoch),
      this.getChainTime(),
      this.rpc.getChainId(),
    ]);
    const ticket = { vault, applicant, epoch, expiresAt: now + INVITE_TICKET_TTL_SECONDS };
    const chainId = shortString.decodeShortString(chainHex);
    const onChainHash = (
      await this.view(vault, INVITE_ENTRYPOINTS.inviteHash, [vault, applicant, String(epoch), String(ticket.expiresAt)])
    )[0];
    if (!sameFelt(onChainHash, inviteTicketMessageHash(ticket, signer.address, chainId))) {
      throw new Error("The vault's invite_hash differs from the app's ticket hash.");
    }
    this.assertStillAccount(signer, organizer);
    const signature = (await signer.signTypedData(inviteTicketTypedData(ticket, chainId))).map((f) =>
      normalizeFelt(f)
    );
    if (signature.length < 1 || signature.length > MAX_INVITE_SIGNATURE_LEN) {
      throw new CircleTxError("BAD_TICKET", {
        message: `The wallet's signature has ${signature.length} felts; an invite ticket allows 1 to ${MAX_INVITE_SIGNATURE_LEN}.`,
      });
    }
    this.assertStillAccount(signer, organizer);
    const signed = { applicant, epoch, expiresAt: ticket.expiresAt, signature };
    const encoded = encodeSignedInviteTicket(signed);
    this.issuedTickets.save(vault, signed);
    return encoded;
  }

  /** V2: only a pinned CircleVaultV2 (rotating) vault in invite-ticket mode has tickets. */
  private async requireTicketVault(vaultAddress: Address): Promise<Address> {
    const vault = normalizeFelt(vaultAddress);
    const pin = await this.verifyVault(vault);
    if (!this.config.inviteTickets || !pin.ok || pin.mode !== "rotating") {
      throw new CircleTxError("BAD_TICKET");
    }
    return vault;
  }

  /**
   * V2 revoke_invites: the organizer cancels every ticket signed so far (the vault bumps
   * invite_epoch). Pending requests and members stay. Forming only, organizer only; the vault
   * enforces both (WRONG_PHASE, NOT_ORGANIZER).
   */
  async revokeInviteTickets(vaultAddress: Address): Promise<CircleDetails> {
    const vault = await this.requireTicketVault(vaultAddress);
    const organizer = await readVaultOrganizer(this.rpc, vault);
    this.requireSigner(organizer);
    return this.organizerAction("revokeInvites", vault, (v) => ({
      contractAddress: v,
      entrypoint: INVITE_ENTRYPOINTS.revokeInvites,
      calldata: [],
    }));
  }

  /**
   * What the invite link's ticket means for `account` (null: nobody signed in yet), read from
   * the vault the way request_join_with_ticket checks it (inviteTicketState).
   */
  async inviteTicketStateFor(
    vaultAddress: Address,
    ticket: SignedInviteTicket | null,
    account: Address | null
  ): Promise<InviteTicketState> {
    const vault = await this.requireTicketVault(vaultAddress);
    const [organizer, epoch, now, accountRejected] = await Promise.all([
      readVaultOrganizer(this.rpc, vault),
      this.viewInt(vault, INVITE_ENTRYPOINTS.inviteEpoch),
      this.getChainTime(),
      account
        ? this.viewBool(vault, INVITE_ENTRYPOINTS.isRejected, [normalizeFelt(account)])
        : Promise.resolve(false),
    ]);
    return inviteTicketState({ ticket, epoch, now, organizer, account, accountRejected });
  }

  /**
   * The tickets the organizer signed for `vault` on this device, each with where it stands
   * now (issuedTicketStatus) and its encoded form for the invite link.
   */
  async listIssuedTickets(
    vaultAddress: Address
  ): Promise<Array<{ ticket: SignedInviteTicket; encoded: string; status: IssuedTicketStatus }>> {
    const vault = await this.requireTicketVault(vaultAddress);
    const tickets = this.issuedTickets.list(vault);
    if (tickets.length === 0) return [];
    const [epoch, now] = await Promise.all([
      this.viewInt(vault, INVITE_ENTRYPOINTS.inviteEpoch),
      this.getChainTime(),
    ]);
    return Promise.all(
      tickets.map(async (ticket) => {
        const [approved, pending] = await Promise.all([
          this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.isMember, [ticket.applicant]),
          this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.isPending, [ticket.applicant]),
        ]);
        const rejected =
          !approved && !pending && (await this.viewBool(vault, INVITE_ENTRYPOINTS.isRejected, [ticket.applicant]));
        const memberStatus = approved ? "approved" : pending ? "pending" : null;
        return {
          ticket,
          encoded: encodeSignedInviteTicket(ticket),
          status: issuedTicketStatus({ ticket, epoch, now, memberStatus, rejected }),
        };
      })
    );
  }

  /**
   * The join call for `account`: request_join on V1 and savings vaults, and for V2 organizers.
   * Other V2 members use request_join_with_ticket with the applicant's signed ticket. A missing,
   * expired or revoked ticket throws BAD_TICKET before anything is signed.
   */
  private async joinCallFor(vault: Address, account: Address, ticket?: SignedInviteTicket): Promise<ContractCall> {
    if (!this.config.inviteTickets || (await this.vaultMode(vault)) === "savings") {
      return buildRequestJoinCall(vault);
    }
    const organizer = await readVaultOrganizer(this.rpc, vault);
    if (sameFelt(organizer, account)) return buildRequestJoinCall(vault);
    const [epoch, now, accountRejected] = await Promise.all([
      this.viewInt(vault, INVITE_ENTRYPOINTS.inviteEpoch),
      this.getChainTime(),
      this.viewBool(vault, INVITE_ENTRYPOINTS.isRejected, [normalizeFelt(account)]),
    ]);
    const state = inviteTicketState({ ticket: ticket ?? null, epoch, now, organizer, account, accountRejected });
    // A declined account would revert REJECTED: say so before anything is signed.
    if (state === "rejected") throw new CircleTxError("REJECTED");
    if (state !== "valid" || !ticket) throw new CircleTxError("BAD_TICKET");
    return buildRequestJoinWithTicketCall(
      { vault, applicant: ticket.applicant, epoch: ticket.epoch, expiresAt: ticket.expiresAt },
      ticket.signature
    );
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
    const [metadata, cfg, phase, size, approvedCount, currentRound, startedAt, grace, roster, proposal, now] =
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
        this.readProposal(vault, VAULT_VIEW_ENTRYPOINTS.orderVersion, VAULT_VIEW_ENTRYPOINTS.orderHash),
        this.rpc.getBlockTimestamp(),
      ]);

    const orderVersion = proposal.version;
    const schedule = decodeSchedule(proposal.schedule);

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
      // In Active/Completed, start() already proved every frozen roster member confirmed
      // orderVersion; in Cancelled or before an order is proposed, no one is confirmed.
      phase === "Forming" && orderVersion > 0
        ? Promise.all(roster.map((m) => this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.isConfirmed, [m])))
        : phase === "Active" || phase === "Completed"
          ? roster.map(() => true)
          : roster.map(() => false),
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
        // need has_paid because arrears do not increment the contribution count;
        // an unsettled round cannot have arrears (pay_arrears requires settled), so
        // paidCount === 0 there proves nobody paid.
        const allPaid = round.paidCount === round.expectedPayers && eligible.length === round.expectedPayers;
        const nonePaid = !round.settled && round.paidCount === 0;
        for (const member of eligible) {
          if (!allPaid && !nonePaid) unresolved.push({ index: pairs.length, round: round.round, member });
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
      ...(this.config.inviteTickets ? { requiresInviteTicket: true } : {}),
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
    submit: () => Promise<{ transactionHash: string }>,
    wait: (transactionHash: string) => Promise<ChainReceipt> = (h) => this.rpc.waitForTransaction(h)
  ): Promise<ChainReceipt> {
    txStatusBus.emit({ id, label, status: "pending" });
    let transactionHash: string | undefined;
    let reverted = false;
    try {
      ({ transactionHash } = await submit());
      txStatusBus.emit({ id, label, status: "pending", transactionHash });
      const receipt = await wait(transactionHash);
      if (receipt.executionStatus !== "SUCCEEDED") {
        reverted = true;
        throw new Error(receipt.revertReason ?? "Transaction reverted");
      }
      txStatusBus.emit({ id, label, status: "confirmed", transactionHash });
      return receipt;
    } catch (err) {
      const mapped = toCircleTxError(err);
      if (reverted || (transactionHash === undefined && isRefusedBeforeSending(mapped))) {
        REFUSED_BY_CHAIN.add(mapped);
      }
      SUBMISSION_ID.set(mapped, id);
      txStatusBus.emit({ id, label, status: "failed", transactionHash, errorKey: mapped.key });
      throw mapped;
    }
  }

  /** Submits calls, emits pending/confirmed/failed and returns the successful receipt. */
  async send(label: string, calls: ContractCall[], expected?: Address): Promise<ChainReceipt> {
    return this.sendTracked(txStatusBus.newId(), label, calls, expected);
  }

  /**
   * Sends factory.create_circle (audit 2026-12-20, S-1). Unlike every other write, a repeated
   * create does not revert: it deploys a second vault. So when the receipt wait fails after the
   * wallet returned a hash (timeout, node unreachable), the hash is kept, and the next create
   * with the same organizer, factory and parameters first asks the node about that transaction:
   * - final and SUCCEEDED: its receipt is used, nothing new is sent;
   * - final and REVERTED, or unknown to the node: a new create is sent;
   * - known but not final yet, or the lookup fails: NETWORK again, nothing is sent.
   */
  private async sendCreate(factory: Address, call: ContractCall, organizerAddress: Address): Promise<ChainReceipt> {
    const signer = this.requireSigner(organizerAddress);
    const key = [normalizeFelt(signer.address), normalizeFelt(factory), ...call.calldata].join(":");
    const earlier = this.unconfirmedCreates.get(key);
    if (earlier) {
      const receipt = await this.earlierCreateReceipt(key, earlier);
      if (receipt) {
        txStatusBus.emit({ id: txStatusBus.newId(), label: "createCircle", status: "confirmed", transactionHash: earlier });
        return receipt;
      }
    }
    return this.trackSubmission(
      txStatusBus.newId(),
      "createCircle",
      () => signer.execute([call]),
      async (transactionHash) => {
        try {
          return await this.rpc.waitForTransaction(transactionHash);
        } catch (err) {
          this.unconfirmedCreates.set(key, transactionHash);
          throw err;
        }
      }
    );
  }

  /** The earlier create's successful final receipt, or null when a new create may be sent. */
  private async earlierCreateReceipt(key: string, transactionHash: string): Promise<ChainReceipt | null> {
    let receipt: ChainReceipt | null;
    try {
      receipt = await this.rpc.getTransactionReceipt(transactionHash);
    } catch (err) {
      throw toCircleTxError(err);
    }
    const final = receipt?.finalityStatus === undefined || FINAL_TX_STATUSES.has(receipt.finalityStatus);
    if (receipt && !final) {
      throw new CircleTxError("NETWORK", { message: "The earlier create transaction is not final yet" });
    }
    this.unconfirmedCreates.delete(key);
    return receipt?.executionStatus === "SUCCEEDED" ? receipt : null;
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
    action: "register" | "claim" | "add_code" | "rotate_code",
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
    if (contribution <= BigInt(0)) {
      throw new CircleTxError("INVALID_CONFIG");
    }
    const receipt = await this.sendCreate(
      this.config.factoryAddress,
      buildCreateCircleCall(this.config.factoryAddress, input.memberCapacity, contribution, input.periodKind),
      organizerAddress
    );
    const vault = parseCircleCreated(receipt.events, this.config.factoryAddress, signer.address);
    const check = await this.verifyVault(vault);
    if (!check.ok || check.mode !== "rotating") {
      throw new Error(
        `New vault failed the pin check: ${check.ok ? `unexpected mode ${check.mode}` : check.reason}`
      );
    }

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
    return this.writeInviteCode(vaultAddress, false);
  }

  async rotateDeviceInviteCode(vaultAddress: Address): Promise<CircleDetails> {
    return this.writeInviteCode(vaultAddress, true);
  }

  private async writeInviteCode(vaultAddress: Address, rotate: boolean): Promise<CircleDetails> {
    const vault = normalizeFelt(vaultAddress);
    const check = await this.verifyVault(vault);
    if (!check.ok) throw new Error(`Vault failed the pin check: ${check.reason}`);
    const cfg = await this.readVaultConfig(vault);
    const signer = this.requireSigner(cfg.organizer);
    const address = normalizeFelt(signer.address);
    const inviteCode = generateInviteCode();
    const inviteCodeHash = await sha256Hex(inviteCode);
    if (rotate) {
      const current = this.keyring.get(vault);
      if (!current || !this.metadata.rotateInviteCode) throw new Error("Invite rotation is unavailable.");
      const fields = { inviteCodeHash, previousInviteCodeHash: await sha256Hex(current) };
      const rotateCode = this.metadata.rotateInviteCode.bind(this.metadata);
      await this.signedWrite(
        signer, "rotate_code", vault, fields,
        (signed) => rotateCode(vault, { ...fields, address, ...signed }),
        cfg.organizer
      );
    } else {
      const fields = { inviteCodeHash };
      await this.signedWrite(
        signer, "add_code", vault, fields,
        (signed) => this.metadata.addInviteCode(vault, { ...fields, address, ...signed }),
        cfg.organizer
      );
    }
    this.keyring.set(vault, inviteCode);
    this.keyring.setLastUsed(vault);
    return this.readDetails(vault);
  }

  async requestJoin(
    circleId: string,
    member: { address: Address; displayName: string; ticket?: SignedInviteTicket }
  ): Promise<CircleDetails> {
    // XCF-4: the account that starts the join is the only one that may claim the name.
    const joiningSigner = this.requireSigner(member.address);
    if (joiningSigner.privateShadow) {
      return this.requestJoinPrivately(normalizeFelt(circleId), member.displayName, joiningSigner);
    }
    const expectedAccount = normalizeFelt(joiningSigner.address);
    const vault = normalizeFelt(circleId);
    // V2: find the organizer's ticket before anything is signed, so a missing or stale ticket
    // stops the join early with BAD_TICKET instead of after the name claim.
    const joinCall = await this.joinCallFor(vault, expectedAccount, member.ticket);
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
    await this.send("requestJoin", [joinCall], member.address);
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
    if (this.config.inviteTickets) {
      // A shadow account may not call request_join_with_ticket (lib/strk20/actions.ts), and
      // request_join is organizer-only on V2: refuse before anything is sent.
      throw new CircleTxError("PRIVATE_CALL_REJECTED", {
        message: "Private mode does not support invite-ticket circles yet.",
      });
    }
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
      if (!this.samePendingClaim(pending)) return this.readDetails(vault);
      if (pending.displayName !== clean) this.privateClaims.put({ ...pending, displayName: clean });
      this.keyring.setLastUsed(vault);
      this.startPrivateClaim(vault, address, shadow.commitment);
      return this.readDetails(vault);
    }
    if (pending && !this.samePendingClaim(pending)) {
      throw new CircleTxError("PRIVATE_CALL_REJECTED");
    }
    await this.assertNameFreeForPrivateClaim(vault, code, clean, address);
    if (pending ? !this.samePendingClaim(pending) : this.privateClaims.get(vault, address) !== null) {
      throw new CircleTxError("PRIVATE_CALL_REJECTED");
    }
    // An earlier attempt's secret is reused, so whichever join lands carries the proof the
    // stored entry can open. Saved before the wallet prompt: a page closed mid-join can
    // still claim the name later.
    const entry: PendingPrivateClaim = {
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
      if (!pending && isNotSubmitted(err) && this.samePendingClaim(entry)) {
        this.privateClaims.delete(vault, address);
      }
      throw err;
    }
    this.keyring.setLastUsed(vault);
    if (this.samePendingClaim(entry)) {
      this.privateClaims.put({ ...entry, joinTx: normalizeFelt(receipt.transactionHash) });
      this.startPrivateClaim(vault, address, shadow.commitment);
    }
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
    const ownEarlierName = view.claims.some(
      (c) => typeof c?.address === "string" && sameFelt(c.address, account)
    );
    if (ownEarlierName) await this.releaseOwnEarlierName(vault, code, account);
  }

  /**
   * Leave, navigate, join again (private mode): this identity's name from its earlier
   * membership is still stored when the detached release after the leave did not run (the
   * member left the page within a second). The private claim of the new join could not replace
   * it (a private name is write-once per join), so the member would keep the first name. Before
   * the new join, while the chain does not link the account, ask the server to drop it; the
   * server releases it only after checking on-chain that the account is neither a member nor
   * pending. Best effort: a failed release leaves the earlier behaviour (the first name stays).
   */
  private async releaseOwnEarlierName(vault: Address, code: string, account: Address): Promise<void> {
    const release = this.metadata.releaseClaim?.bind(this.metadata);
    if (!release) return;
    try {
      await release(normalizeFelt(vault), { inviteCode: code, address: normalizeFelt(account) });
    } catch {
      // Not released: the join goes ahead, and the server keeps the earlier name.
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

  // Another join or a rename can replace this slot while a receipt or HTTP reply
  // is pending. Only the operation that read this exact revision may update or clean it up.
  // This is a per-store revision check, not an atomic cross-tab lock.
  private samePendingClaim(entry: PendingPrivateClaim): boolean {
    const current = this.privateClaims.get(entry.vault, entry.address);
    return (
      current !== null &&
      current.createdAt === entry.createdAt &&
      sameFelt(current.claimSecret, entry.claimSecret) &&
      ((current.joinTx === null && entry.joinTx === null) ||
        sameFelt(current.joinTx, entry.joinTx)) &&
      current.displayName === entry.displayName
    );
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
        joinTx = await this.findPrivateJoinTx(vault, address, entry.claimSecret, () =>
          this.samePendingClaim(entry)
        );
      } catch {
        if (!this.samePendingClaim(entry)) return { status: "failed", attempts: 0, reason: "noPending" };
        return this.logPrivateClaim(vault, { status: "failed", attempts: 0, reason: "network" });
      }
      if (!this.samePendingClaim(entry)) return { status: "failed", attempts: 0, reason: "noPending" };
      if (!joinTx) return this.logPrivateClaim(vault, { status: "failed", attempts: 0, reason: "noJoin" });
      this.privateClaims.put({ ...entry, joinTx });
    }
    const revision: PendingPrivateClaim = { ...entry, joinTx };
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
      delaysMs,
      () => this.samePendingClaim(revision)
    );
    if (!this.samePendingClaim(revision)) {
      return { status: "failed", attempts: outcome.attempts, reason: "noPending" };
    }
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
  private async findPrivateJoinTx(
    vault: Address,
    address: Address,
    secret: string,
    isCurrent: () => boolean = () => true
  ): Promise<string | null> {
    const meta = await this.loadMetadata(vault);
    if (!isCurrent()) return null;
    const { canScan, fromBlock } = this.resolveEventFromBlock(meta?.fromBlock);
    if (!canScan) return null;
    const scan = await this.rpc.getEvents({
      address: vault,
      keys: [[SEL.joinRequested], [normalizeFelt(address)]],
      fromBlock,
    });
    if (!isCurrent()) return null;
    const hashes = [
      ...new Set(
        scan.events
          .filter((e) => sameFelt(e.fromAddress, vault) && sameFelt(e.keys[1], address))
          .map((e) => e.transactionHash)
          .filter((h): h is string => typeof h === "string")
      ),
    ].reverse();
    for (const hash of hashes.slice(0, 5)) {
      if (!isCurrent()) return null;
      const receipt = await this.rpc.getTransactionReceipt(hash);
      if (!isCurrent()) return null;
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
    delaysMs: readonly number[] = PRIVATE_CLAIM_DELAYS_MS,
    isCurrent: () => boolean = () => true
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
          if (!isCurrent()) return { status: "failed", attempts: i, reason: "noPending" };
          break;
        }
        if (!isCurrent()) return { status: "failed", attempts: i, reason: "noPending" };
        const attempts = i + 1;
        try {
          await send(normalizeFelt(vault), body);
          if (!isCurrent()) return { status: "failed", attempts, reason: "noPending" };
          return { status: "stored", attempts };
        } catch (err) {
          if (!isCurrent()) return { status: "failed", attempts, reason: "noPending" };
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
    return collectPrivatePayout(vault, this.requireSigner(), {
      verifyVault: () => this.verifyVault(vault),
      readSize: () => this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.size),
      readOrder: async () => decodeSchedule(await this.view(vault, VAULT_VIEW_ENTRYPOINTS.proposedSchedule)).order,
      readRoundInfo: (round) => this.readRoundInfo(vault, round),
      readTokenBalance: (owner) => this.readTokenBalance(owner),
      trackSubmission: (submit) => this.trackSubmission(txStatusBus.newId(), "returnToPrivate", submit),
      readDetails: () => this.readDetails(vault),
    });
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

  async releasePayout(circleId: string, round: number): Promise<CircleDetails> {
    const vault = normalizeFelt(circleId);
    try {
      return await this.organizerAction("releasePayout", vault, (v) => buildReleasePayoutCall(v, round));
    } catch (err) {
      return this.unlessAlreadyDone(err, vault, "releasePayout", async () => {
        const info = await this.readRoundInfo(vault, round);
        return info.settled && info.payoutOwed === BigInt(0);
      });
    }
  }

  /**
   * Closes a round whose grace period is over and sends its pot to the fixed recipient, in one
   * transaction. Later rounds that are overdue too are closed with it (up to the per-transaction
   * limit). If that bundle fails, the chain is read again: a round somebody else closed meanwhile
   * is a success, otherwise only settle_round is sent, because a recipient who cannot receive must
   * not keep the round open (CONTRACT_INTERFACE predicate 6). A private identity may only send
   * single calls (STRK20 guard), so it settles here and releases with a second tap.
   */
  async closeRound(circleId: string, round: number): Promise<CircleDetails> {
    const vault = normalizeFelt(circleId);
    const { address, privateShadow } = this.requireSigner();
    if (privateShadow) return this.settleRound(vault, round);
    await this.ensureSessionCovers?.(vault);
    const isSettled = async () => (await this.readRoundInfo(vault, round)).settled;
    const settleOnly = [buildSettleRoundCall(vault, round)];
    const closing = await this.planClosing(vault).catch(() => null);
    const calls = closing?.settles[0] === round ? closing.calls : settleOnly;
    // Closed by someone else since the page was read: nothing to send.
    if (calls === settleOnly && (await isSettled().catch(() => false))) return this.readDetails(vault);
    try {
      await this.send("settleRound", calls, address);
    } catch (err) {
      const done = await this.unlessAlreadyDone(err, vault, "settleRound", isSettled).catch(() => null);
      if (done) return done;
      if (!isRefusedByChain(err) || calls.length === 1) throw err;
      try {
        await this.send("settleRound", settleOnly, address);
      } catch (retryErr) {
        return this.unlessAlreadyDone(retryErr, vault, "settleRound", isSettled);
      }
    }
    return this.readDetails(vault);
  }

  /**
   * A permissionless call failed. When the chain shows that its effect is already there (another
   * member or the keeper was first, or our receipt was lost) the fresh circle is returned with a
   * notice; otherwise `err` is thrown. Only reads the chain, never sends.
   */
  private async unlessAlreadyDone(
    err: unknown,
    vault: Address,
    label: string,
    isDone: () => Promise<boolean>
  ): Promise<CircleDetails> {
    if (!(err instanceof CircleTxError) || isUserStop(err)) throw err;
    if (!(await isDone().catch(() => false))) throw err;
    const details = await this.readDetails(vault);
    txStatusBus.emit({ id: SUBMISSION_ID.get(err) ?? txStatusBus.newId(), label, status: "recorded" });
    return details;
  }

  /**
   * The permissionless calls that close every overdue round at the head of the circle, and pay
   * out what the contract then owes. `payment` is the member's own payment that runs before them
   * in the same transaction. Null when no round is waiting to be closed.
   */
  private async planClosing(
    vault: Address,
    payment?: { kind: "contribute" | "arrears"; round: number; member: Address; contribution: bigint }
  ): Promise<{ calls: ContractCall[]; settles: number[] } | null> {
    const [head, now] = await Promise.all([
      this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.currentRound),
      this.rpc.getBlockTimestamp(),
    ]);
    if (head < 1) return null;
    // Usual case: the head round is still open, so a payment needs only these reads.
    if (payment && !isPastGrace(await this.readRoundInfo(vault, head), now)) return null;
    const [size, contribution] = await Promise.all([
      this.viewInt(vault, VAULT_VIEW_ENTRYPOINTS.size),
      payment?.contribution ?? this.readVaultConfig(vault).then((cfg) => cfg.contribution),
    ]);
    const rounds = await Promise.all(Array.from({ length: size }, (_, i) => this.readRoundInfo(vault, i + 1)));
    const payRound = payment?.kind === "contribute" ? payment.round : undefined;
    const { settles, closed } = planRoundClosing({ head, now, rounds, payRound });
    if (settles.length === 0) return null;
    const debts = new Set<string>();
    await Promise.all(
      closed.flatMap((k) =>
        Array.from({ length: k - 1 }, async (_, i) => {
          const j = i + 1;
          const { recipient } = rounds[k - 1];
          // The member's own payment comes first, so that debt is gone when round k closes.
          if (payment && payment.round === j && sameFelt(payment.member, recipient)) return;
          if (await this.owes(vault, j, recipient)) debts.add(`${j}:${k}`);
        })
      )
    );
    const releases = payoutsAfterClosing({
      closed,
      rounds,
      contribution,
      owes: (j, k) => debts.has(`${j}:${k}`),
      payRound,
    });
    return { calls: buildRoundClosingCalls(vault, settles, releases), settles };
  }

  /**
   * Adds the closing calls to a payment. Closing is a bonus: a private identity (its guard allows
   * only the plain member steps) and any failed read leave the payment exactly as it was.
   */
  private async withClosingCalls(
    payment: ContractCall[],
    vault: Address,
    details: { kind: "contribute" | "arrears"; round: number; member: Address; contribution: bigint }
  ): Promise<PaymentBundle> {
    const signer = this.getSigner();
    if (!signer || signer.privateShadow) return { calls: payment, closesRounds: [] };
    const closing = await this.planClosing(vault, details).catch(() => null);
    if (!closing) return { calls: payment, closesRounds: [] };
    const calls = [...payment, ...closing.calls];
    assertExactApproveCall(calls, vault, details.contribution);
    return { calls, closesRounds: closing.settles };
  }

  /**
   * After a payment bundle failed and the chain shows no payment: what to send next, or null when
   * the payment itself would fail again. A bundle that closes rounds is read and built again once,
   * because somebody else may have closed them first; if nothing changed, or it was already
   * rebuilt, the payment goes alone.
   */
  private async nextPaymentAttempt(
    err: unknown,
    failed: PaymentBundle,
    rebuild: (() => Promise<PaymentBundle>) | null
  ): Promise<PaymentBundle | null> {
    // Unknown outcome: the first transaction may still be included (Codex review, 2026-12-22).
    if (!isRefusedByChain(err)) return null;
    const { key } = err;
    const closing = failed.closesRounds.length > 0;
    if (failed.calls.length <= 2) return null;
    if (CONTRIBUTION_FATAL_ERRORS.has(key) && !(closing && CLOSING_CALL_ERRORS.has(key))) return null;
    if (closing && rebuild) {
      const fresh = await rebuild().catch(() => null);
      if (fresh && !sameCalls(fresh.calls, failed.calls)) return fresh;
    }
    return { calls: failed.calls.slice(0, 2), closesRounds: [] };
  }

  /**
   * Builds the member's contribution bundle. release_payout is appended only when
   * this payment is the last one for the head round AND the net payout after C-01
   * netting stays positive; otherwise release would revert (WRONG_ROUND /
   * NOTHING_OWED) and take the contribution down with it. When earlier rounds are past
   * their grace period, the calls that close them and pay them out follow the payment.
   */
  async buildContributionCalls(
    vault: Address,
    round: number
  ): Promise<PaymentBundle & { includesRelease: boolean }> {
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
    const member = this.getSigner()?.address;
    if (member && currentRound >= 1 && currentRound < round) {
      const bundle = await this.withClosingCalls(calls, vault, {
        kind: "contribute",
        round,
        member,
        contribution: cfg.contribution,
      });
      return { ...bundle, includesRelease: false };
    }
    return { calls, includesRelease, closesRounds: [] };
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
    if (!(await this.hasPaid(vault, round, member))) return null;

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
    const build = () => this.buildContributionCalls(vault, round);
    let attempt: PaymentBundle = await build();
    let rebuild: (() => Promise<PaymentBundle>) | null = build;
    for (;;) {
      const { calls } = attempt;
      try {
        const receipt = await this.send("contribute", calls, memberAddress);
        return this.resultFromReceipt(receipt, vault, round, memberAddress, calls);
      } catch (err) {
        // A wallet rejection stays a rejection, on every attempt.
        if (isUserStop(err)) throw err;
        // The bundle is atomic, so a reverted bundle charged nothing. But the failure
        // may be a lost receipt after inclusion, or ALREADY_PAID from another device:
        // ask the chain before retrying so we never resubmit a payment that exists.
        // When that cannot be read either, the first error stands and nothing is sent.
        const onChain = await this.alreadyPaidResult(vault, round, memberAddress, calls).catch(() => {
          throw err;
        });
        if (onChain) return onChain;
        // CONTRACT_INTERFACE predicate 6: a reverting recipient (e.g. blocklisted), or a round
        // somebody else closed first, must not block the contribution. Retry without the calls
        // that travel with it; anyone can send those later. Errors that the contribution itself
        // would hit again are not retried.
        const next = await this.nextPaymentAttempt(err, attempt, rebuild);
        if (!next) throw err;
        attempt = next;
        rebuild = null;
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
    const build = () =>
      this.withClosingCalls(
        buildPayArrearsMulticall({
          tokenAddress: this.config.tokenAddress,
          vaultAddress: vault,
          round,
          contributionBaseUnits: cfg.contribution,
        }),
        vault,
        { kind: "arrears", round, member: memberAddress, contribution: cfg.contribution }
      );
    let attempt = await build();
    let rebuild: typeof build | null = build;
    for (;;) {
      const { calls } = attempt;
      try {
        const receipt = await this.send("payArrears", calls, memberAddress);
        return this.resultFromReceipt(receipt, vault, round, memberAddress, calls);
      } catch (err) {
        if (isUserStop(err)) throw err;
        // Audit 2026-12-20, S-2: as for payContribution, a lost receipt after inclusion (or
        // ALREADY_PAID from another device) is read back from the chain, so the member is not
        // told to pay a debt that is already settled.
        const paid = await this.hasPaid(vault, round, memberAddress).catch(() => {
          throw err;
        });
        if (!paid) {
          const next = await this.nextPaymentAttempt(err, attempt, rebuild);
          if (!next) throw err;
          attempt = next;
          rebuild = null;
          continue;
        }
        txStatusBus.emit({ id: txStatusBus.newId(), label: "payArrears", status: "recorded" });
        return {
          // The late flag belongs to whichever transaction paid; it is unknown here.
          contribution: { round, member: memberAddress, paid: true, late: null, paidAt: this.now() },
          calls,
          alreadyOnChain: true,
        };
      }
    }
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
    const key = normalizeFelt(vault);
    const cached = this.vaultModes.get(key);
    if (cached) return cached;
    const classHash = await this.rpc.getClassHashAt(key);
    const mode = sameFelt(classHash, this.config.savingsVaultClassHash) ? "savings" : "rotating";
    this.vaultModes.set(key, mode);
    return mode;
  }

  private readSavingsDetails(vault: Address, meta?: CircleMetadataView | null): Promise<CircleDetails> {
    return readSavingsDetails(vault, {
      rpc: this.rpc,
      loadMetadata: () => meta === undefined ? this.loadMetadata(vault) : meta,
      readVaultConfig: () => this.readVaultConfig(vault),
      readPhase: () => this.readPhase(vault),
      view: (entrypoint, calldata) => this.view(vault, entrypoint, calldata),
      viewInt: (entrypoint, calldata) => this.viewInt(vault, entrypoint, calldata),
      viewBool: (entrypoint, calldata) => this.viewBool(vault, entrypoint, calldata),
      eventBounds: (fromBlock) => this.resolveEventFromBlock(fromBlock, this.config.savingsDeployBlock),
      readPending: (candidates) => this.readPendingInChunks(vault, candidates),
      readProposal: () => this.readProposal(
        vault, SAVINGS_VAULT_VIEW_ENTRYPOINTS.scheduleVersion, SAVINGS_VAULT_VIEW_ENTRYPOINTS.scheduleHash,
      ),
      viewerAddress: () => this.getSigner()?.address,
      inviteCode: () => this.keyring.get(vault) ?? "",
      hasPaid: (round, member) => this.hasPaid(vault, round, member),
    });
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

    const receipt = await this.sendCreate(
      factory,
      buildCreateCircleCall(factory, input.memberCapacity, contribution, input.periodKind),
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
    const isConfirmed =
      isMember && version > 0
        ? await this.viewBool(vault, VAULT_VIEW_ENTRYPOINTS.isConfirmed, [organizer])
        : false;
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
    if (target > 0 && (version === 0 || !isConfirmed)) {
      calls.push(buildConfirmScheduleCall(vault, target));
    }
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
    try {
      await this.send("releaseSavings", [buildReleaseSavingsCall(vault, memberAddress)], caller);
    } catch (err) {
      // The keeper or another member can be faster than the page on screen.
      return this.unlessAlreadyDone(err, vault, "releaseSavings", async () => {
        const saved = await this.view(vault, SAVINGS_VAULT_VIEW_ENTRYPOINTS.savedOf, [normalizeFelt(memberAddress)]);
        return saved.length === 2 && saved.every((part) => BigInt(part) === BigInt(0));
      });
    }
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
