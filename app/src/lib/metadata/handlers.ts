import { timingSafeEqual } from "node:crypto";
import { normalizeFelt, sameFelt, type ChainConfig } from "../chain/config";
import { VAULT_VIEW_ENTRYPOINTS } from "../contract/names";
import type { ChainRpc } from "../chain/rpc";
import {
  isHexAddress,
  readVaultOrganizer,
  readVaultOrganizerCached,
  verifyVaultPin,
  verifyVaultPinCached,
  type VaultMode,
} from "../chain/vaultPin";
import { validateCircleName } from "../circleRules";
import type { MetadataStore } from "./store";
import {
  buildCircleActionTypedData,
  sha256Hex,
  SIGNATURE_MAX_AGE_SECONDS,
  SIGNATURE_MAX_FUTURE_SKEW_SECONDS,
  validateDisplayName,
} from "./typedData";
import type {
  CircleMetadataRecord,
  CircleMetadataView,
  ClaimBody,
  MemberClaim,
  MetadataErrorCode,
  PrivateClaimBody,
  RegisterCircleBody,
  ReleaseClaimBody,
  RotateInviteCodeBody,
} from "./types";
import { displayNameKey } from "./displayNameKey";
import { NAME_TAKEN_ERROR } from "./types";
import { SignatureCheckUnavailableError, verifyAccountSignature, type SignatureVerdict } from "./verify";
import type { Strk20Infrastructure } from "../strk20/config";
import { checkClaimProof } from "../strk20/claimProof";
import { cachedShadowAccount, ensureServerInfra, FELT_PRIME, isNonZeroFeltHex } from "./privateClaimChecks";
import { MAX_ACCOUNT_SIGNATURE_FELTS } from "../signatureLimits";

export interface MetadataDeps {
  config: ChainConfig;
  rpc: ChainRpc;
  store: MetadataStore;
  /**
   * STRK20 infrastructure when private mode (beta) is on for this deployment; null or
   * absent keeps the private-claim route closed (404).
   */
  strk20?: Strk20Infrastructure | null;
  now?: () => number;
  /**
   * Per-vault rate limit (server.ts limitVault, R7 O-1). Returns Retry-After seconds when
   * refused, null otherwise. Called only after cheap checks passed (invite code matched for
   * claims and views; signature valid for organizer writes). Absent in
   * unit tests that do not exercise it.
   */
  limitVault?: (kind: VaultLimitKind, vault: string, subject?: string) => Promise<number | null>;
  /**
   * Opt-in bounded positive caches for immutable on-chain reads (vault pins, organizers,
   * and deployed-account existence). Enabled in production (metadata/server.ts); off by
   * default so tests mutating a fake chain between calls stay live.
   */
  cacheImmutableChainReads?: boolean;
}

/** "privateClaim": private mode (beta) has its own, stricter bucket (PR1 review A6). */
/**
 * "claim": unverified claims per vault; "claimAccount": verified claims and releases per
 * (vault, account), so a flood of unverified claims cannot block members (2026-12-04 audit).
 */
export type VaultLimitKind = "organizer" | "claim" | "claimAccount" | "releaseAccount" | "privateClaim" | "view";

export interface HandlerResult<T = unknown> {
  status: number;
  body: T | { error: string; code?: MetadataErrorCode };
  /** Extra response headers (Retry-After on a per-vault 429). */
  headers?: Record<string, string>;
}

const VAULT_RATE_LIMITED = "Too many requests for this circle. Try again later.";

/** 429 + Retry-After when the per-vault limit refuses, else null. */
async function vaultLimited(
  deps: MetadataDeps,
  kind: VaultLimitKind,
  vault: string,
  subject?: string,
  code?: MetadataErrorCode
): Promise<HandlerResult<never> | null> {
  const retryAfter = deps.limitVault ? await deps.limitVault(kind, vault, subject) : null;
  if (retryAfter === null) return null;
  const body = code ? { error: VAULT_RATE_LIMITED, code } : { error: VAULT_RATE_LIMITED };
  return { status: 429, body, headers: { "retry-after": String(retryAfter) } };
}

/** Hard cap so a leaked invite code cannot grow one record without bound. */
export const MAX_CLAIMS_PER_CIRCLE = 64;
/** Extra invite codes an organizer may add from other devices (device-bound invites). */
export const MAX_EXTRA_INVITE_CODES = 4;
export const INVITE_CODE_TTL_SECONDS = 30 * 24 * 60 * 60;
/**
 * Cap on live unverified claims (accounts not deployed yet) per circle (R7 O-1). A real
 * unverified claim lives only between the first claim and the verified re-claim that
 * follows request_join (starknetCircleService.requestJoin), usually seconds. Ten covers a
 * burst of members joining at the same time while keeping random addresses from filling
 * the circle: deployed accounts (verified claims) never count against it.
 */
export const MAX_UNVERIFIED_CLAIMS_PER_CIRCLE = 10;
/**
 * An unverified claim that is never upgraded expires after one hour and is pruned on the
 * next write; it then frees its slot and its display name. Verified claims never expire.
 */
export const UNVERIFIED_CLAIM_TTL_SECONDS = 3_600;
const SIGNATURE_UNAVAILABLE = "Signature check temporarily unavailable. Try again shortly.";
/** Any RPC failure before the signature check: 503 and nothing stored (R12 F-02, from PR #14). */
const CHAIN_CHECK_UNAVAILABLE = "On-chain check temporarily unavailable. Try again shortly.";
const INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const LOCAL_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function fail(status: number, error: string, code?: MetadataErrorCode): HandlerResult<never> {
  return { status, body: code ? { error, code } : { error } };
}

function nameTaken(): HandlerResult<never> {
  return fail(409, NAME_TAKEN_ERROR, "NAME_TAKEN");
}

// displayNameKey moved to ./displayNameKey (shared with the client, R8 round 5 F3).
export { displayNameKey };

function isExpiredUnverified(claim: MemberClaim, now: number): boolean {
  return isUnverifiedClaim(claim) && now - claim.claimedAt > UNVERIFIED_CLAIM_TTL_SECONDS;
}

/** Drops expired unverified claims from a (cloned) record. Never touches verified or seed claims. */
function pruneExpiredClaims(claims: Record<string, MemberClaim>, now: number): void {
  for (const [address, claim] of Object.entries(claims)) {
    if (isExpiredUnverified(claim, now)) delete claims[address];
  }
}

function isUnverifiedClaim(claim: MemberClaim): boolean {
  return !claim.verified && claim.source === "unverifiable";
}

interface NameConflict {
  /** Another address holds the name and may not be displaced: answer 409 NAME_TAKEN. */
  taken: boolean;
  /** Other addresses' unverified claims on this name that a verified writer displaces. */
  evict: string[];
}

/**
 * Display-name conflict with other addresses (first claim wins, O-2). R8 F3: a verified
 * writer (linked on chain) displaces other addresses' UNVERIFIED claims on the same name,
 * so an unlinked squatter cannot hold a real member's name by renewing its claim. A
 * verified or seed holder always keeps the name, and an unverified writer never displaces
 * anyone.
 */
function nameConflict(
  claims: Record<string, MemberClaim>,
  address: string,
  displayName: string,
  writerVerified: boolean
): NameConflict {
  const key = displayNameKey(displayName);
  const holders = Object.entries(claims).filter(
    ([, c]) => !sameFelt(c.address, address) && displayNameKey(c.displayName) === key
  );
  if (holders.length === 0) return { taken: false, evict: [] };
  if (!writerVerified || holders.some(([, c]) => !isUnverifiedClaim(c))) return { taken: true, evict: [] };
  return { taken: false, evict: holders.map(([slot]) => slot) };
}

/** Signature verdict, or null when the chain could not be asked (answer 503, store nothing). */
async function checkSignature(
  ...args: Parameters<typeof verifyAccountSignature>
): Promise<SignatureVerdict | null> {
  try {
    return await verifyAccountSignature(...args);
  } catch (err) {
    if (err instanceof SignatureCheckUnavailableError) return null;
    throw err;
  }
}

function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length === 0 || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function isSignatureArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= MAX_ACCOUNT_SIGNATURE_FELTS &&
    value.every(
      (v) =>
        typeof v === "string" &&
        /^0x[0-9a-fA-F]{1,64}$/.test(v) &&
        BigInt(v) < FELT_PRIME
    )
  );
}

function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function toView(record: CircleMetadataRecord, now: number): CircleMetadataView {
  return {
    vault: record.vault,
    name: record.name,
    homeTimezone: record.homeTimezone,
    localTime: record.localTime,
    organizer: record.organizer,
    fromBlock: record.fromBlock,
    claims: Object.values(record.claims)
      .filter((c) => !isExpiredUnverified(c, now))
      .map((c) => ({
      address: c.address,
      displayName: c.displayName,
      verified: c.verified,
      source: c.source,
    })),
  };
}

/**
 * Freshness window for every signed write: at most SIGNATURE_MAX_AGE_SECONDS in the past
 * and at most SIGNATURE_MAX_FUTURE_SKEW_SECONDS in the future (R8 A-3), both inclusive.
 */
function checkFreshness(issuedAt: unknown, now: number): boolean {
  return (
    typeof issuedAt === "number" &&
    Number.isInteger(issuedAt) &&
    now - issuedAt <= SIGNATURE_MAX_AGE_SECONDS &&
    issuedAt - now <= SIGNATURE_MAX_FUTURE_SKEW_SECONDS
  );
}

function isTrueFelt(felts: string[]): boolean {
  try {
    return BigInt(felts[0] ?? "0") !== BigInt(0);
  } catch {
    return false;
  }
}

/**
 * True when the address is linked to the vault on-chain (R8 A-3): vault.organizer(),
 * is_member (stays true after start, also for members who exited) or is_pending.
 * Throws on any RPC failure; the caller answers 503 and stores nothing (fail closed).
 */
async function isLinkedOnChain(
  rpc: ChainRpc,
  vault: string,
  address: string,
  cacheImmutable = false
): Promise<boolean> {
  const view = (entrypoint: string) =>
    rpc.callContract({ contractAddress: vault, entrypoint, calldata: [address] });
  const readOrganizer = cacheImmutable ? readVaultOrganizerCached : readVaultOrganizer;
  const [organizer, member, pending] = await Promise.all([
    readOrganizer(rpc, vault),
    view(VAULT_VIEW_ENTRYPOINTS.isMember),
    view(VAULT_VIEW_ENTRYPOINTS.isPending),
  ]);
  return sameFelt(organizer, address) || isTrueFelt(member) || isTrueFelt(pending);
}

/**
 * Upper bound on stored holders re-checked on-chain per blocked write (Codex review, finding 1).
 * A name conflict usually involves one holder; a full record re-checks its oldest claims.
 */
export const MAX_REVALIDATIONS_PER_WRITE = 16;
/**
 * A holder confirmed as still linked is not asked again for this long (per RPC client, server
 * clock), so repeated blocked writes cannot multiply RPC calls; a release after a rejection can
 * therefore take up to this long.
 */
export const LINK_CACHE_TTL_SECONDS = 30;
const LINK_CACHE_MAX_ENTRIES = 10_000;
const LINK_CACHE_EVICT_TARGET = 9_000;
const linkCaches = new WeakMap<ChainRpc, Map<string, number>>();

/** Written as chain-linked (signature-verified or private): such a claim can go stale later. */
function isChainLinkedClaim(claim: MemberClaim): boolean {
  return claim.verified || claim.source === "private";
}

/** In-flight link checks per RPC client, keyed by vault and address (single flight). */
const linkChecksInFlight = new WeakMap<ChainRpc, Map<string, Promise<boolean>>>();

function linkKey(vault: string, address: string): string {
  return `${normalizeFelt(vault)}:${normalizeFelt(address)}`;
}

/**
 * True when `address` is still a member or pending on the vault. Throws on RPC failure.
 * Concurrent checks of the same holder share one pair of RPC reads (2026-12-01 audit,
 * operations note: blocked writes and releases racing on one vault do not multiply calls).
 */
async function isMemberOrPending(rpc: ChainRpc, vault: string, address: string): Promise<boolean> {
  let inFlight = linkChecksInFlight.get(rpc);
  if (!inFlight) {
    inFlight = new Map();
    linkChecksInFlight.set(rpc, inFlight);
  }
  const checks = inFlight;
  const key = linkKey(vault, address);
  const running = checks.get(key);
  if (running) return running;
  const view = (entrypoint: string) =>
    rpc.callContract({ contractAddress: vault, entrypoint, calldata: [address] });
  const check = Promise.all([view(VAULT_VIEW_ENTRYPOINTS.isMember), view(VAULT_VIEW_ENTRYPOINTS.isPending)])
    .then(([member, pending]) => isTrueFelt(member) || isTrueFelt(pending))
    .finally(() => checks.delete(key));
  checks.set(key, check);
  return check;
}

function linkCacheFor(rpc: ChainRpc): Map<string, number> {
  let cache = linkCaches.get(rpc);
  if (!cache) {
    cache = new Map();
    linkCaches.set(rpc, cache);
  }
  return cache;
}

/** Remembers a holder confirmed as linked; keeps cache bounded even during a burst. */
function rememberLinked(cache: Map<string, number>, vault: string, address: string, now: number): void {
  const k = linkKey(vault, address);
  cache.delete(k);
  cache.set(k, now + LINK_CACHE_TTL_SECONDS);
  if (cache.size > LINK_CACHE_MAX_ENTRIES) {
    for (const [key, expiresAt] of cache) if (expiresAt <= now) cache.delete(key);
    for (const key of cache.keys()) {
      if (cache.size <= LINK_CACHE_EVICT_TARGET) break;
      cache.delete(key);
    }
  }
}

/**
 * A chain-linked claim that may be released once the chain shows its address is neither a
 * member nor pending. Never the organizer's claim, seed claims or unverified claims (those
 * expire on their own).
 */
function isReleasableClaim(claim: MemberClaim, organizer: string): boolean {
  return claim.source !== "seed" && isChainLinkedClaim(claim) && !sameFelt(claim.address, organizer);
}

/**
 * Codex review, finding 1: a claim is chain-linked when written (organizer, member or pending),
 * but an applicant the organizer rejected, removed, or who left while Forming stops being linked
 * while the claim stayed forever, holding its display name and a slot under
 * MAX_CLAIMS_PER_CIRCLE. When a write is blocked (its name is held by a holder it may not
 * displace, or the record is full and the writer needs a new slot), the blocking chain-linked
 * holders are re-checked on-chain and every one that is no longer a member or pending is
 * returned for release. The organizer and seed claims are never released; unverified claims keep
 * their own rules (expiry, displaced by verified writers). Bounded by
 * MAX_REVALIDATIONS_PER_WRITE; any RPC failure releases nothing, so the original 409/429 stands.
 */
async function findUnlinkedBlockers(
  rpc: ChainRpc,
  vault: string,
  record: CircleMetadataRecord,
  writer: { address: string; displayName: string; verified: boolean; needsSlot: boolean },
  now: number
): Promise<Map<string, MemberClaim>> {
  const claims: Record<string, MemberClaim> = { ...record.claims };
  pruneExpiredClaims(claims, now);
  const linkCache = linkCacheFor(rpc);
  const candidates = new Map<string, MemberClaim>();
  const consider = (slot: string, claim: MemberClaim) => {
    if (candidates.size >= MAX_REVALIDATIONS_PER_WRITE) return;
    if (!isReleasableClaim(claim, record.organizer) || sameFelt(claim.address, writer.address)) return;
    // Recently confirmed as linked: skip it, so repeated attempts move on to other holders.
    if ((linkCache.get(linkKey(vault, claim.address)) ?? 0) > now) return;
    candidates.set(slot, claim);
  };
  const key = displayNameKey(writer.displayName);
  for (const [slot, claim] of Object.entries(claims)) {
    if (displayNameKey(claim.displayName) !== key) continue;
    // A verified writer displaces unverified holders anyway; only the others block it.
    if (writer.verified && isUnverifiedClaim(claim)) continue;
    consider(slot, claim);
  }
  const hasSlot = Object.keys(claims).some((slot) => sameFelt(slot, writer.address));
  if (writer.needsSlot && !hasSlot && Object.keys(claims).length >= MAX_CLAIMS_PER_CIRCLE) {
    const oldestFirst = Object.entries(claims).sort(([, a], [, b]) => a.claimedAt - b.claimedAt);
    for (const [slot, claim] of oldestFirst) consider(slot, claim);
  }
  if (candidates.size === 0) return candidates;

  const unlinked = new Map<string, MemberClaim>();
  try {
    // One holder at a time: a blocked write never fans out more than two reads at once.
    for (const [slot, claim] of candidates) {
      if (await isMemberOrPending(rpc, vault, claim.address)) {
        rememberLinked(linkCache, vault, claim.address, now);
      } else {
        unlinked.set(slot, claim);
      }
    }
  } catch {
    return new Map();
  }
  return unlinked;
}

const MAX_REPLAY_WATERMARKS = 200;

function pruneReplayWatermarks(
  watermarks: Record<string, number> | undefined,
  now: number
): Record<string, number> | undefined {
  if (!watermarks) return undefined;
  const cutoff = now - (SIGNATURE_MAX_AGE_SECONDS + SIGNATURE_MAX_FUTURE_SKEW_SECONDS);
  const kept = Object.entries(watermarks)
    .filter(([, ts]) => typeof ts === "number" && Number.isFinite(ts) && ts >= cutoff)
    .sort(([, a], [, b]) => b - a)
    .slice(0, MAX_REPLAY_WATERMARKS);
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
}

function recordSpentProofTx(
  spent: Record<string, number> | undefined,
  proofTx: string,
  now: number
): Record<string, number> {
  const next: Record<string, number> = { ...(spent ?? {}), [normalizeFelt(proofTx)]: now };
  const entries = Object.entries(next);
  if (entries.length <= MAX_REPLAY_WATERMARKS) return next;
  return Object.fromEntries(entries.sort(([, a], [, b]) => b - a).slice(0, MAX_REPLAY_WATERMARKS));
}

/**
 * Deletes the released holders, but only if their claim is still the exact one that was checked.
 * Retains short-lived issued_at / proofTx watermarks so released claims cannot be replayed.
 */
function releaseUnlinked(
  claims: Record<string, MemberClaim>,
  released: Map<string, MemberClaim>,
  record?: Pick<CircleMetadataRecord, "lastClaimIssuedAt" | "spentPrivateProofTxs">,
  now?: number
): void {
  for (const [slot, checked] of released) {
    const current = claims[slot];
    if (
      current &&
      current.claimedAt === checked.claimedAt &&
      current.displayName === checked.displayName &&
      current.source === checked.source &&
      current.verified === checked.verified &&
      current.issuedAt === checked.issuedAt &&
      current.proofTx === checked.proofTx
    ) {
      delete claims[slot];
      if (record && typeof current.issuedAt === "number") {
        record.lastClaimIssuedAt ??= {};
        const prev = record.lastClaimIssuedAt[slot];
        record.lastClaimIssuedAt[slot] =
          prev === undefined ? current.issuedAt : Math.max(prev, current.issuedAt);
      }
      if (record && current.source === "private" && current.proofTx) {
        record.spentPrivateProofTxs = recordSpentProofTx(
          record.spentPrivateProofTxs,
          current.proofTx,
          now ?? current.claimedAt
        );
      }
    }
  }
  if (record && now !== undefined) {
    record.lastClaimIssuedAt = pruneReplayWatermarks(record.lastClaimIssuedAt, now);
  }
}

/**
 * Organizer write: registers (or updates) a circle's name, timezone and invite-code
 * hash. The signer must be vault.organizer() and its signature must be VALID.
 */
export async function handleRegister(
  raw: unknown,
  deps: MetadataDeps
): Promise<HandlerResult<{ ok: true }>> {
  const now = (deps.now ?? (() => Math.floor(Date.now() / 1000)))();
  if (!raw || typeof raw !== "object") return fail(400, "Invalid body.");
  const body = raw as Partial<RegisterCircleBody>;
  if (!isHexAddress(body.vault) || !isHexAddress(body.address)) {
    return fail(400, "Invalid address.");
  }
  if (!isSignatureArray(body.signature)) return fail(400, "Invalid signature.");
  if (!checkFreshness(body.issuedAt, now)) return fail(401, "Signature expired.");
  if (!isValidTimeZone(body.homeTimezone)) return fail(400, "Invalid timezone.");
  if (typeof body.localTime !== "string" || !LOCAL_TIME_PATTERN.test(body.localTime)) {
    return fail(400, "Invalid local time.");
  }
  if (typeof body.inviteCodeHash !== "string" || !SHA256_PATTERN.test(body.inviteCodeHash)) {
    return fail(400, "Invalid invite code hash.");
  }
  if (typeof body.name !== "string" || typeof body.organizerName !== "string") {
    return fail(400, "Invalid name.");
  }
  let name: string;
  let organizerName: string;
  try {
    name = validateCircleName(body.name);
    organizerName = validateDisplayName(body.organizerName);
  } catch {
    return fail(400, "Invalid name.");
  }
  if ("inviteTicket" in body) return fail(400, "Invite tickets belong in the invite link.");

  const vault = normalizeFelt(body.vault);
  const address = normalizeFelt(body.address);
  // R12 F-02: an RPC outage here is a 503, never an unhandled 500.
  let organizer: string;
  let chainId: string;
  let pinMode: VaultMode;
  try {
    const verify = deps.cacheImmutableChainReads ? verifyVaultPinCached : verifyVaultPin;
    const readOrganizer = deps.cacheImmutableChainReads ? readVaultOrganizerCached : readVaultOrganizer;
    const pin = await verify(deps.rpc, deps.config, vault);
    if (!pin.ok) return fail(404, "Unknown circle.");
    pinMode = pin.mode;
    organizer = await readOrganizer(deps.rpc, vault);
    chainId = await deps.rpc.getChainId();
  } catch {
    return fail(503, CHAIN_CHECK_UNAVAILABLE);
  }
  if (!sameFelt(organizer, address)) return fail(403, "Only the organizer can do this.");

  const typedData = buildCircleActionTypedData({
    chainId,
    action: "register",
    vault,
    fields: {
      name: String(body.name),
      homeTimezone: body.homeTimezone,
      localTime: body.localTime,
      inviteCodeHash: body.inviteCodeHash,
      organizerName: String(body.organizerName),
    },
    issuedAt: body.issuedAt as number,
  });
  const verdict = await checkSignature(deps.rpc, address, typedData, body.signature, {
    cacheDeployedAccounts: Boolean(deps.cacheImmutableChainReads),
  });
  if (verdict === null) return fail(503, SIGNATURE_UNAVAILABLE);
  if (verdict !== "valid") return fail(401, "Signature rejected.");
  const limited = await vaultLimited(deps, "organizer", vault);
  if (limited) return limited;

  const issuedAt = body.issuedAt as number;
  const existingRecord = await deps.store.get(vault);
  const released = existingRecord
    ? await findUnlinkedBlockers(
        deps.rpc,
        vault,
        existingRecord,
        { address, displayName: organizerName, verified: true, needsSlot: false },
        now
      )
    : new Map<string, MemberClaim>();
  const homeTimezone = body.homeTimezone;
  const localTime = body.localTime;
  const inviteCodeHash = body.inviteCodeHash;
  const deployBlock =
    pinMode === "savings" ? deps.config.savingsDeployBlock : deps.config.deployBlock;
  const factoryBound =
    typeof deployBlock === "number" && Number.isInteger(deployBlock) && deployBlock > 0
      ? deployBlock
      : undefined;
  // Atomic read-modify-write: a concurrent claim can never be lost (F2-REV).
  return deps.store.update<HandlerResult<{ ok: true }>>(vault, (existing) => {
    if (isReplay(issuedAt, existing?.organizerIssuedAt)) {
      return { record: null, result: fail(409, "Stale or replayed signature.") };
    }
    const claims: Record<string, MemberClaim> = existing?.claims ?? {};
    const watermarkState: Pick<CircleMetadataRecord, "lastClaimIssuedAt" | "spentPrivateProofTxs"> = {
      lastClaimIssuedAt: existing?.lastClaimIssuedAt ? { ...existing.lastClaimIssuedAt } : undefined,
      spentPrivateProofTxs: existing?.spentPrivateProofTxs ? { ...existing.spentPrivateProofTxs } : undefined,
    };
    pruneExpiredClaims(claims, now);
    releaseUnlinked(claims, released, watermarkState, now);
    // The organizer's name is reserved once registered; it may not take a member's name either.
    // R8 F3: the organizer is verified, so it displaces an unverified squatter on its name.
    const conflict = nameConflict(claims, address, organizerName, true);
    if (conflict.taken) {
      return { record: null, result: nameTaken() };
    }
    for (const slot of conflict.evict) delete claims[slot];
    claims[address] = {
      address,
      displayName: organizerName,
      verified: true,
      source: "signature",
      claimedAt: now,
      issuedAt,
      signatureConfirmed: true,
    };
    const extraInviteCodeHashes = existing?.extraInviteCodeHashes?.filter(
      (hash) => hash !== inviteCodeHash && isLiveInviteCode(existing, hash, now)
    );
    const acceptedCodes = new Set([inviteCodeHash, ...(extraInviteCodeHashes ?? [])]);
    return {
      record: {
        vault,
        name,
        homeTimezone,
        localTime,
        inviteCodeHash,
        extraInviteCodeHashes,
        inviteCodeExpiresAt: inviteExpirations(existing, inviteCodeHash, now, acceptedCodes),
        organizer,
        createdAt: existing?.createdAt ?? now,
        organizerIssuedAt: issuedAt,
        // R5-C-01: only a bound that is guaranteed <= the vault's creation block.
        // The vault passed the pin check for this factory, so the factory deploy
        // block qualifies; anything else (including an older stored value) is dropped.
        ...(factoryBound === undefined ? {} : { fromBlock: factoryBound }),
        claims,
        ...(watermarkState.lastClaimIssuedAt ? { lastClaimIssuedAt: watermarkState.lastClaimIssuedAt } : {}),
        ...(watermarkState.spentPrivateProofTxs
          ? { spentPrivateProofTxs: watermarkState.spentPrivateProofTxs }
          : {}),
      },
      result: { status: 200, body: { ok: true as const } },
    };
  });
}

/**
 * Replay guard on top of the freshness window: a signature is accepted only if
 * its issued_at is strictly newer than the last accepted one for the same slot
 * (organizer writes per circle, claims per member). A captured request can
 * therefore never be replayed, nor roll back a newer write.
 */
function isReplay(issuedAt: number, lastAccepted: number | undefined): boolean {
  return lastAccepted !== undefined && issuedAt <= lastAccepted;
}

/**
 * Organizer adds one more invite code, typically from a second device that does
 * not hold the original code. Signed by vault.organizer() (SNIP-12, action
 * "add_code"). Only the SHA-256 travels; old codes keep working so members are
 * not cut off. Capped at MAX_EXTRA_INVITE_CODES. This never lists anything and
 * only the on-chain organizer can do it, so invite-only is unchanged.
 */
export async function handleAddInviteCode(
  vaultRaw: unknown,
  raw: unknown,
  deps: MetadataDeps,
  action: "add_code" | "rotate_code" = "add_code"
): Promise<HandlerResult<{ ok: true }>> {
  const now = (deps.now ?? (() => Math.floor(Date.now() / 1000)))();
  if (!raw || typeof raw !== "object") return fail(400, "Invalid body.");
  const body = raw as Partial<RotateInviteCodeBody>;
  if (!isHexAddress(vaultRaw) || !isHexAddress(body.address)) {
    return fail(400, "Invalid address.");
  }
  if (!isSignatureArray(body.signature)) return fail(400, "Invalid signature.");
  if (!checkFreshness(body.issuedAt, now)) return fail(401, "Signature expired.");
  if (typeof body.inviteCodeHash !== "string" || !SHA256_PATTERN.test(body.inviteCodeHash)) {
    return fail(400, "Invalid invite code hash.");
  }
  const previous = action === "rotate_code" ? body.previousInviteCodeHash : undefined;
  if (action === "rotate_code" && (typeof previous !== "string" || !SHA256_PATTERN.test(previous) || previous === body.inviteCodeHash)) {
    return fail(400, "Invalid previous invite code hash.");
  }
  const vault = normalizeFelt(vaultRaw);
  const address = normalizeFelt(body.address);
  // R12 F-02: an RPC outage here is a 503, never an unhandled 500.
  let organizer: string;
  let chainId: string;
  try {
    const verify = deps.cacheImmutableChainReads ? verifyVaultPinCached : verifyVaultPin;
    const readOrganizer = deps.cacheImmutableChainReads ? readVaultOrganizerCached : readVaultOrganizer;
    const pin = await verify(deps.rpc, deps.config, vault);
    if (!pin.ok) return fail(404, "Not found.");
    organizer = await readOrganizer(deps.rpc, vault);
    chainId = await deps.rpc.getChainId();
  } catch {
    return fail(503, CHAIN_CHECK_UNAVAILABLE);
  }
  if (!sameFelt(organizer, address)) return fail(403, "Only the organizer can do this.");
  const typedData = buildCircleActionTypedData({
    chainId,
    action,
    vault,
    fields: {
      inviteCodeHash: body.inviteCodeHash,
      ...(previous === undefined ? {} : { previousInviteCodeHash: previous }),
    },
    issuedAt: body.issuedAt as number,
  });
  const verdict = await checkSignature(deps.rpc, address, typedData, body.signature, {
    cacheDeployedAccounts: Boolean(deps.cacheImmutableChainReads),
  });
  if (verdict === null) return fail(503, SIGNATURE_UNAVAILABLE);
  if (verdict !== "valid") return fail(401, "Signature rejected.");
  const limited = await vaultLimited(deps, "organizer", vault);
  if (limited) return limited;

  const issuedAt = body.issuedAt as number;
  const hash = body.inviteCodeHash;
  return deps.store.update<HandlerResult<{ ok: true }>>(vault, (existing) => {
    // Same 404 as an unknown vault: nothing registered yet means nothing to extend.
    if (!existing) return { record: null, result: fail(404, "Not found.") };
    if (isReplay(issuedAt, existing.organizerIssuedAt)) {
      return { record: null, result: fail(409, "Stale or replayed signature.") };
    }
    const primary = existing.inviteCodeHash;
    const storedExtras = existing.extraInviteCodeHashes ?? [];
    if (previous !== undefined && previous !== primary && !storedExtras.includes(previous)) {
      return { record: null, result: fail(404, "Invite code not found.") };
    }
    if (hash === primary || storedExtras.includes(hash)) {
      return {
        record: null,
        result: action === "add_code" && matchingCodeHash(existing, hash, now)
          ? { status: 200, body: { ok: true as const } }
          : fail(409, "Choose a fresh invite code."),
      };
    }
    const extra = storedExtras.filter((candidate) =>
      candidate !== previous && isLiveInviteCode(existing, candidate, now)
    );
    const replacingPrimary = previous === primary;
    if (!replacingPrimary && extra.length >= MAX_EXTRA_INVITE_CODES) {
      return { record: null, result: fail(429, "Too many invite codes for this circle.") };
    }
    if (!replacingPrimary) extra.push(hash);
    const nextPrimary = replacingPrimary ? hash : primary;
    const accepted = new Set([nextPrimary, ...extra]);
    return {
      record: {
        ...existing,
        inviteCodeHash: nextPrimary,
        extraInviteCodeHashes: extra,
        inviteCodeExpiresAt: inviteExpirations(existing, hash, now, accepted),
        organizerIssuedAt: issuedAt,
      },
      result: { status: 200, body: { ok: true as const } },
    };
  });
}

function inviteExpirations(
  existing: CircleMetadataRecord | null,
  hash: string,
  now: number,
  accepted?: ReadonlySet<string>
): Record<string, number> {
  const expirations = { ...existing?.inviteCodeExpiresAt };
  if (!existing || !matchingCodeHash(existing, hash, now)) {
    expirations[hash] = now + INVITE_CODE_TTL_SECONDS;
  }
  const allowed =
    accepted ?? new Set([hash, existing?.inviteCodeHash, ...(existing?.extraInviteCodeHashes ?? [])]);
  return Object.fromEntries(Object.entries(expirations).filter(([code]) => allowed.has(code)));
}

function isLiveInviteCode(record: CircleMetadataRecord, hash: string, now: number): boolean {
  const expiry = record.inviteCodeExpiresAt?.[hash];
  return expiry === undefined || now < expiry;
}

async function loadWithCode(
  vaultRaw: unknown,
  code: unknown,
  deps: MetadataDeps,
  now: number
): Promise<{ record: CircleMetadataRecord; codeHash: string } | null> {
  if (!isHexAddress(vaultRaw) || typeof code !== "string" || !INVITE_CODE_PATTERN.test(code)) {
    return null;
  }
  const record = await deps.store.get(normalizeFelt(vaultRaw));
  if (!record) return null;
  const codeHash = await sha256Hex(code);
  return matchingCodeHash(record, codeHash, now) ? { record, codeHash } : null;
}

/** Constant-time match against every accepted code hash; returns the matching hash. */
function matchingCodeHash(record: CircleMetadataRecord, hash: string, now: number): string | null {
  let found: string | null = null;
  for (const candidate of [record.inviteCodeHash, ...(record.extraInviteCodeHashes ?? [])]) {
    // Compare against all candidates (no early exit) so timing does not reveal which one matched.
    if (safeEqualHex(hash, candidate) && isLiveInviteCode(record, candidate, now) && found === null) found = candidate;
  }
  return found;
}

/**
 * Invite holder read. Unknown vault and wrong code give the same 404 so the
 * endpoint cannot be used to probe which vaults have metadata.
 */
export async function handleView(
  vault: unknown,
  raw: unknown,
  deps: MetadataDeps,
  /** The caller's rate-limit id (metadataClientId): one client cannot use up a circle's reads. */
  clientId?: string
): Promise<HandlerResult<CircleMetadataView>> {
  const now = (deps.now ?? (() => Math.floor(Date.now() / 1000)))();
  const code = raw && typeof raw === "object" ? (raw as { inviteCode?: unknown }).inviteCode : undefined;
  const loaded = await loadWithCode(vault, code, deps, now);
  if (!loaded) return fail(404, "Not found.");
  const { record } = loaded;
  const limited = await vaultLimited(deps, "view", normalizeFelt(record.vault), clientId);
  if (limited) return limited;
  return { status: 200, body: toView(record, now) };
}

/**
 * Member join claim: binds a display name to the signing account under a valid
 * invite code. A deployed account must produce a VALID signature; the claim is verified
 * only if the address is also vault.organizer(), is_member or is_pending (R8 A-3). A VALID
 * signature from an address that is no longer linked replaces its own stale verified claim
 * (re-application after a rejection, G1).
 * A valid signature from an address not linked yet, and an undeployed
 * account (the RPC answers CONTRACT_NOT_FOUND), is stored as unverified, can never
 * replace a verified name, counts against MAX_UNVERIFIED_CLAIMS_PER_CIRCLE and expires
 * after UNVERIFIED_CLAIM_TTL_SECONDS unless upgraded. Any other RPC failure -> 503.
 * Display names are unique per circle (displayNameKey); the first holder keeps the name,
 * except that a verified claim evicts other addresses' unverified claims on it (R8 F3).
 */
export async function handleClaim(
  vaultRaw: unknown,
  raw: unknown,
  deps: MetadataDeps
): Promise<HandlerResult<{ verified: boolean }>> {
  const now = (deps.now ?? (() => Math.floor(Date.now() / 1000)))();
  if (!raw || typeof raw !== "object") return fail(400, "Invalid body.");
  const body = raw as Partial<ClaimBody>;
  const loaded = await loadWithCode(vaultRaw, body.inviteCode, deps, now);
  if (!loaded) return fail(404, "Not found.");
  const { record, codeHash } = loaded;
  if (!isHexAddress(body.address)) return fail(400, "Invalid address.");
  if (!isSignatureArray(body.signature)) return fail(400, "Invalid signature.");
  if (!checkFreshness(body.issuedAt, now)) return fail(401, "Signature expired.");
  if (typeof body.displayName !== "string") return fail(400, "Invalid name.");
  let displayName: string;
  try {
    displayName = validateDisplayName(body.displayName);
  } catch {
    return fail(400, "Invalid name.");
  }

  const vault = normalizeFelt(record.vault);
  const address = normalizeFelt(body.address);
  let chainId: string;
  try {
    chainId = await deps.rpc.getChainId();
  } catch {
    return fail(503, SIGNATURE_UNAVAILABLE);
  }
  const typedData = buildCircleActionTypedData({
    chainId,
    action: "claim",
    vault,
    fields: {
      displayName: body.displayName,
      inviteCodeHash: codeHash,
    },
    issuedAt: body.issuedAt as number,
  });
  const signatureVerdict = await checkSignature(deps.rpc, address, typedData, body.signature, {
    cacheDeployedAccounts: Boolean(deps.cacheImmutableChainReads),
  });
  if (signatureVerdict === null) return fail(503, SIGNATURE_UNAVAILABLE);
  if (signatureVerdict === "invalid") return fail(401, "Signature rejected.");
  // R8 A-3: a valid signature is "verified" only for an address linked to the vault on
  // chain. A deployed account that has not sent request_join yet (the client claims
  // first) is stored like an undeployed one: unverified, capped, expiring. The re-claim
  // after request_join upgrades it.
  let verified = false;
  if (signatureVerdict === "valid") {
    try {
      verified = await isLinkedOnChain(deps.rpc, vault, address, Boolean(deps.cacheImmutableChainReads));
    } catch {
      return fail(503, SIGNATURE_UNAVAILABLE);
    }
  }
  // 2026-12-04 audit, finding 4: counted only now, after the signature check. A verified claim
  // (an account linked to this vault) counts per account, so an invite holder flooding the circle
  // cannot block members' names. Unverified claims share the per-vault bucket; when it is full
  // the answer carries UNVERIFIED_CAP, so the app goes on with request_join and the verified
  // re-claim after it (which counts per account) stores the name.
  const limited = verified
    ? await vaultLimited(deps, "claimAccount", vault, address)
    : await vaultLimited(deps, "claim", vault, undefined, "UNVERIFIED_CAP");
  if (limited) return limited;

  const issuedAt = body.issuedAt as number;
  const released = await findUnlinkedBlockers(
    deps.rpc,
    vault,
    record,
    { address, displayName, verified, needsSlot: true },
    now
  );
  // Atomic read-modify-write on the CURRENT record: concurrent claims are never lost
  // and the cap cannot be overshot by racing requests (F2-REV).
  return deps.store.update<HandlerResult<{ verified: boolean }>>(vault, (current) => {
    if (!current || !matchingCodeHash(current, codeHash, deps.now?.() ?? Math.floor(Date.now() / 1000))) {
      return { record: null, result: fail(404, "Not found.") };
    }
    pruneExpiredClaims(current.claims, now);
    releaseUnlinked(current.claims, released, current, now);
    current.lastClaimIssuedAt = pruneReplayWatermarks(current.lastClaimIssuedAt, now);
    const existing = current.claims[address];
    // 2026-12-01 audit, G1: the account itself (VALID signature) is no longer linked on-chain
    // (just checked: the organizer rejected or removed it, or it left while Forming), so its
    // own verified claim is stale. A re-application replaces it with an unverified claim that
    // the re-claim after request_join verifies again. Without a link check (undeployed
    // verdict) the verified claim stays protected.
    const replacesOwnStale = !verified && signatureVerdict === "valid" && existing?.verified === true;
    if (!verified && existing?.verified && !replacesOwnStale) {
      return { record: null, result: fail(409, "A verified name already exists for this account.") };
    }
    // Private mode (beta): a shadow account's name is write-once; the signed route never
    // replaces it (a keyless shadow account cannot sign anyway).
    if (existing?.source === "private") {
      return { record: null, result: fail(409, "A name already exists for this account.") };
    }
    // R8 A-3: a verified claim replaces an unconfirmed (undeployed) unverified claim even if
    // that squatter carried a newer issued_at. Once a signature was confirmed on-chain (or
    // recorded in the post-release watermark), older signatures can never roll it back.
    const upgradesUnconfirmed =
      verified && existing !== undefined && !existing.verified && existing.signatureConfirmed !== true;
    const watermark = current.lastClaimIssuedAt?.[address];
    const lastAccepted =
      existing?.issuedAt !== undefined && watermark !== undefined
        ? Math.max(existing.issuedAt, watermark)
        : existing?.issuedAt ?? watermark;
    if (lastAccepted !== undefined && !upgradesUnconfirmed && isReplay(issuedAt, lastAccepted)) {
      return { record: null, result: fail(409, "Stale or replayed signature.") };
    }
    const conflict = nameConflict(current.claims, address, displayName, verified);
    if (conflict.taken) {
      return { record: null, result: nameTaken() };
    }
    // Evicted squatters (verified writers only) free their slots before the caps are checked.
    for (const slot of conflict.evict) delete current.claims[slot];
    if (!existing && Object.keys(current.claims).length >= MAX_CLAIMS_PER_CIRCLE) {
      return { record: null, result: fail(429, "Too many claims for this circle.") };
    }
    // An address replacing its own unverified claim does not take a new slot.
    const replacesOwnUnverified = existing !== undefined && isUnverifiedClaim(existing);
    if (!verified && !replacesOwnUnverified) {
      const unverified = Object.values(current.claims).filter(isUnverifiedClaim).length;
      if (unverified >= MAX_UNVERIFIED_CLAIMS_PER_CIRCLE) {
        return {
          record: null,
          result: fail(429, "Too many pending unverified claims for this circle.", "UNVERIFIED_CAP"),
        };
      }
    }
    current.claims[address] = {
      address,
      displayName,
      verified,
      source: verified ? "signature" : "unverifiable",
      claimedAt: now,
      issuedAt,
      signatureConfirmed: signatureVerdict === "valid",
    };
    return { record: current, result: { status: 200, body: { verified } } };
  });
}

const LINK_CHECK_UNAVAILABLE = CHAIN_CHECK_UNAVAILABLE;

/**
 * Releases a stale name (2026-12-01 audit, G1: invite holders should only see intended names).
 * After the organizer rejects or removes an applicant, or a member leaves while Forming, the
 * app asks the server to drop that address's name. Nothing is signed: the server checks
 * on-chain that the address is neither a member nor pending, so this can only remove a name
 * the chain already shows as stale, exactly what a blocked write would release
 * (findUnlinkedBlockers). The organizer's name, seed names and unverified names (they expire on
 * their own) are never touched. Same invite-code gate as a claim, limited per (vault, address); an
 * address without a releasable name costs no RPC call. Any RPC failure answers 503 and keeps
 * the name.
 */
export async function handleReleaseClaim(
  vaultRaw: unknown,
  raw: unknown,
  deps: MetadataDeps
): Promise<HandlerResult<{ released: boolean }>> {
  const now = (deps.now ?? (() => Math.floor(Date.now() / 1000)))();
  if (!raw || typeof raw !== "object") return fail(400, "Invalid body.");
  const body = raw as Partial<ReleaseClaimBody>;
  const loaded = await loadWithCode(vaultRaw, body.inviteCode, deps, now);
  if (!loaded) return fail(404, "Not found.");
  const { record, codeHash } = loaded;
  if (!isHexAddress(body.address)) return fail(400, "Invalid address.");
  const vault = normalizeFelt(record.vault);
  const address = normalizeFelt(body.address);
  const kept = { status: 200, body: { released: false } };
  const checked = record.claims[address];
  if (!checked || !isReleasableClaim(checked, record.organizer)) return kept;
  // Unsigned cleanup has its own budget and cannot consume the member's write quota.
  const limited = await vaultLimited(deps, "releaseAccount", vault, address);
  if (limited) return limited;
  // No link cache here: right after a rejection this server's RPC node may still lag, and a
  // cached "linked" would turn the client's short retries into no-ops.
  try {
    if (await isMemberOrPending(deps.rpc, vault, address)) return kept;
  } catch {
    return fail(503, LINK_CHECK_UNAVAILABLE);
  }
  return deps.store.update<HandlerResult<{ released: boolean }>>(vault, (current) => {
    if (!current || !matchingCodeHash(current, codeHash, deps.now?.() ?? Math.floor(Date.now() / 1000))) {
      return { record: null, result: fail(404, "Not found.") };
    }
    const before = current.claims[address];
    releaseUnlinked(current.claims, new Map([[address, checked]]), current, now);
    // A newer claim written meanwhile (a re-application) is a different claim: it stays.
    if (!before || current.claims[address]) return { record: null, result: kept };
    return { record: current, result: { status: 200, body: { released: true } } };
  });
}

const NOT_A_SHADOW_ACCOUNT = "Not a STRK20 shadow account for this commitment.";
const NOT_LINKED_YET = "Join the circle on-chain before claiming a name.";
const JOIN_TX_NOT_FOUND = "Join transaction not found yet.";
const CLAIM_PROOF_MISMATCH = "The claim proof does not match this join.";
const PRIVATE_ROTATING_ONLY = "Private mode is only available for rotating circles.";
/** S1 (PR1 review): this route checks no signature, so say what was unavailable. */
const PRIVATE_CHECK_UNAVAILABLE = "On-chain check temporarily unavailable. Try again shortly.";

/**
 * Private mode (beta) name claim for a STRK20 shadow account, without a signature (a
 * shadow account has no keys). Accepted only when ALL hold:
 * - private mode is on for this deployment (deps.strk20), else 404 like an unknown route;
 * - the invite code matches (same 404 as handleClaim), then the separate per-vault
 *   "privateClaim" rate limit (PR1 review A6);
 * - the vault passes verifyVaultPin as a rotating CircleVault (not a SavingsVault);
 * - the pinned STRK20 infrastructure still matches the chain and the canonical
 *   anonymizer's registry maps `commitment` to `address` (only the anonymizer writes it,
 *   so this proves a real shadow account deployed through the STRK20 pool);
 * - join-bound claim proof (PR1 review A1): `joinTx` is a SUCCEEDED transaction in which
 *   the vault emitted JoinRequested(member = address) AND the circle token emitted exactly
 *   one zero-value Transfer from `address`, to claimProofTarget(claimSecret). Only the
 *   client that built the join knows the secret, so someone who merely watches the chain
 *   and holds the invite link can no longer claim a name for the member;
 * - the address is still pending or a member of the vault on-chain.
 * 403 means "not visible yet" (the client retries while the join propagates), 422 a proof
 * that can never match, and any RPC failure a 503 that stores nothing.
 * Stored as source "private", never verified, never expiring. Write-once: an address
 * that already has a private, verified or seed name keeps it (409); only its own
 * unverified claim may be replaced, and re-sending the same proven claim answers 200.
 * Like a verified writer the claim is chain-linked, so it displaces unverified squatters
 * on its name, but never a verified, seed or private holder (409 NAME_TAKEN).
 */
export async function handlePrivateClaim(
  vaultRaw: unknown,
  raw: unknown,
  deps: MetadataDeps
): Promise<HandlerResult<{ ok: true }>> {
  const infra = deps.strk20;
  if (!infra) return fail(404, "Not found.");
  const now = (deps.now ?? (() => Math.floor(Date.now() / 1000)))();
  if (!raw || typeof raw !== "object") return fail(400, "Invalid body.");
  const body = raw as Partial<PrivateClaimBody>;
  const loaded = await loadWithCode(vaultRaw, body.inviteCode, deps, now);
  if (!loaded) return fail(404, "Not found.");
  const { record, codeHash } = loaded;
  if (!isHexAddress(body.address)) return fail(400, "Invalid address.");
  if (!isNonZeroFeltHex(body.commitment)) return fail(400, "Invalid commitment.");
  if (!isNonZeroFeltHex(body.joinTx)) return fail(400, "Invalid join transaction.");
  if (!isNonZeroFeltHex(body.claimSecret)) return fail(400, "Invalid claim proof.");
  if (typeof body.displayName !== "string") return fail(400, "Invalid name.");
  let displayName: string;
  try {
    displayName = validateDisplayName(body.displayName);
  } catch {
    return fail(400, "Invalid name.");
  }

  const vault = normalizeFelt(record.vault);
  const address = normalizeFelt(body.address);
  const limited = await vaultLimited(deps, "privateClaim", vault);
  if (limited) return limited;
  const joinTx = normalizeFelt(body.joinTx);
  const nowMs = now * 1000;
  let linked: boolean;
  try {
    const verify = deps.cacheImmutableChainReads ? verifyVaultPinCached : verifyVaultPin;
    const pin = await verify(deps.rpc, deps.config, vault);
    if (deps.config.inviteTickets || !pin.ok || pin.mode !== "rotating") {
      return fail(403, PRIVATE_ROTATING_ONLY);
    }
    await ensureServerInfra(deps.rpc, infra, nowMs);
    const stored = await cachedShadowAccount(deps.rpc, infra, body.commitment, nowMs);
    if (!stored || !sameFelt(stored, address)) return fail(403, NOT_A_SHADOW_ACCOUNT);
    const receipt = await deps.rpc.getTransactionReceipt(joinTx);
    if (!receipt) return fail(403, JOIN_TX_NOT_FOUND);
    const verdict = checkClaimProof(receipt, {
      vault,
      token: deps.config.tokenAddress,
      address,
      secret: body.claimSecret,
    });
    if (verdict !== "ok") return fail(422, CLAIM_PROOF_MISMATCH);
    linked = await isLinkedOnChain(deps.rpc, vault, address, Boolean(deps.cacheImmutableChainReads));
  } catch {
    return fail(503, PRIVATE_CHECK_UNAVAILABLE);
  }
  if (!linked) return fail(403, NOT_LINKED_YET);
  const released = await findUnlinkedBlockers(
    deps.rpc,
    vault,
    record,
    { address, displayName, verified: true, needsSlot: true },
    now
  );

  return deps.store.update<HandlerResult<{ ok: true }>>(vault, (current) => {
    if (!current || !matchingCodeHash(current, codeHash, deps.now?.() ?? Math.floor(Date.now() / 1000))) {
      return { record: null, result: fail(404, "Not found.") };
    }
    pruneExpiredClaims(current.claims, now);
    releaseUnlinked(current.claims, released, current, now);
    if (current.spentPrivateProofTxs && joinTx in current.spentPrivateProofTxs) {
      return { record: null, result: fail(409, "This join proof was already used.") };
    }
    const existing = current.claims[address];
    if (
      existing?.source === "private" &&
      existing.proofTx !== undefined &&
      sameFelt(existing.proofTx, joinTx) &&
      existing.displayName === displayName
    ) {
      // The same proven claim again (the first answer was lost): nothing to change.
      return { record: null, result: { status: 200, body: { ok: true as const } } };
    }
    if (existing && !isUnverifiedClaim(existing)) {
      return { record: null, result: fail(409, "A name already exists for this account.") };
    }
    const conflict = nameConflict(current.claims, address, displayName, true);
    if (conflict.taken) {
      return { record: null, result: nameTaken() };
    }
    for (const slot of conflict.evict) delete current.claims[slot];
    if (!existing && Object.keys(current.claims).length >= MAX_CLAIMS_PER_CIRCLE) {
      return { record: null, result: fail(429, "Too many claims for this circle.") };
    }
    current.claims[address] = {
      address,
      displayName,
      verified: false,
      source: "private",
      claimedAt: now,
      proofTx: joinTx,
    };
    return { record: current, result: { status: 200, body: { ok: true as const } } };
  });
}

export interface DemoManifest {
  network?: string;
  accounts?: Array<{ index?: number; address?: string; display_name?: string }>;
  circles?: Array<{
    vault?: string;
    name?: string;
    timezone?: string;
    invite_code?: string;
    organizer?: string;
    members?: unknown[];
  }>;
}

/**
 * Seeds demo metadata from the scripts worker's manifest. Devnet only; seeded
 * names are stored as `source: "seed"` and never marked as signature-verified.
 * Unknown fields are ignored; malformed entries are skipped.
 */
export async function seedFromManifest(
  manifest: DemoManifest,
  store: MetadataStore,
  network: string,
  now = Math.floor(Date.now() / 1000)
): Promise<number> {
  if (network !== "devnet" || manifest.network !== "devnet") return 0;
  const names = new Map<string, string>();
  for (const a of manifest.accounts ?? []) {
    if (isHexAddress(a.address) && typeof a.display_name === "string") {
      try {
        names.set(normalizeFelt(a.address), validateDisplayName(a.display_name));
      } catch {
        // skip invalid names
      }
    }
  }
  let seeded = 0;
  for (const c of manifest.circles ?? []) {
    if (!isHexAddress(c.vault) || typeof c.invite_code !== "string" || !INVITE_CODE_PATTERN.test(c.invite_code)) {
      continue;
    }
    if (!isValidTimeZone(c.timezone)) continue;
    let name: string;
    try {
      name = validateCircleName(String(c.name ?? ""));
    } catch {
      continue;
    }
    const vault = normalizeFelt(c.vault);
    if (await store.get(vault)) continue;
    const memberAddresses = new Set<string>();
    if (isHexAddress(c.organizer)) memberAddresses.add(normalizeFelt(c.organizer));
    for (const m of c.members ?? []) {
      const addr =
        typeof m === "string" ? m : m && typeof m === "object" ? (m as { address?: unknown }).address : null;
      if (isHexAddress(addr)) memberAddresses.add(normalizeFelt(addr));
    }
    const claims: Record<string, MemberClaim> = {};
    for (const addr of memberAddresses) {
      const displayName = names.get(addr);
      if (!displayName) continue;
      claims[addr] = { address: addr, displayName, verified: false, source: "seed", claimedAt: now };
    }
    await store.put({
      vault,
      name,
      homeTimezone: c.timezone,
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(c.invite_code),
      organizer: isHexAddress(c.organizer) ? normalizeFelt(c.organizer) : "0x0",
      createdAt: now,
      claims,
    });
    seeded += 1;
  }
  return seeded;
}
