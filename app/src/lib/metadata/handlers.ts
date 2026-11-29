import { timingSafeEqual } from "node:crypto";
import { normalizeFelt, sameFelt, type ChainConfig } from "../chain/config";
import type { ChainRpc } from "../chain/rpc";
import { isHexAddress, readVaultOrganizer, verifyVaultPin } from "../chain/vaultPin";
import { validateCircleName } from "../mock";
import type { MetadataStore } from "./store";
import {
  buildCircleActionTypedData,
  sha256Hex,
  SIGNATURE_MAX_AGE_SECONDS,
  validateDisplayName,
} from "./typedData";
import type {
  AddInviteCodeBody,
  CircleMetadataRecord,
  CircleMetadataView,
  ClaimBody,
  MemberClaim,
  RegisterCircleBody,
} from "./types";
import { verifyAccountSignature } from "./verify";

export interface MetadataDeps {
  config: ChainConfig;
  rpc: ChainRpc;
  store: MetadataStore;
  now?: () => number;
}

export interface HandlerResult<T = unknown> {
  status: number;
  body: T | { error: string };
}

/** Hard cap so a leaked invite code cannot grow one record without bound. */
export const MAX_CLAIMS_PER_CIRCLE = 64;
/** Extra invite codes an organizer may add from other devices (device-bound invites). */
export const MAX_EXTRA_INVITE_CODES = 4;
const INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const LOCAL_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function fail(status: number, error: string): HandlerResult<never> {
  return { status, body: { error } };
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
    value.length <= 64 &&
    value.every((v) => typeof v === "string" && /^0x[0-9a-fA-F]{1,64}$/.test(v))
  );
}

function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function toView(record: CircleMetadataRecord): CircleMetadataView {
  return {
    vault: record.vault,
    name: record.name,
    homeTimezone: record.homeTimezone,
    localTime: record.localTime,
    organizer: record.organizer,
    fromBlock: record.fromBlock,
    claims: Object.values(record.claims).map((c) => ({
      address: c.address,
      displayName: c.displayName,
      verified: c.verified,
      source: c.source,
    })),
  };
}

async function checkFreshness(issuedAt: unknown, now: number): Promise<boolean> {
  return (
    typeof issuedAt === "number" &&
    Number.isInteger(issuedAt) &&
    Math.abs(now - issuedAt) <= SIGNATURE_MAX_AGE_SECONDS
  );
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
  if (!(await checkFreshness(body.issuedAt, now))) return fail(401, "Signature expired.");
  if (!isValidTimeZone(body.homeTimezone)) return fail(400, "Invalid timezone.");
  if (typeof body.localTime !== "string" || !LOCAL_TIME_PATTERN.test(body.localTime)) {
    return fail(400, "Invalid local time.");
  }
  if (typeof body.inviteCodeHash !== "string" || !SHA256_PATTERN.test(body.inviteCodeHash)) {
    return fail(400, "Invalid invite code hash.");
  }
  let name: string;
  let organizerName: string;
  try {
    name = validateCircleName(String(body.name ?? ""));
    organizerName = validateDisplayName(String(body.organizerName ?? ""));
  } catch {
    return fail(400, "Invalid name.");
  }

  const vault = normalizeFelt(body.vault);
  const address = normalizeFelt(body.address);
  const pin = await verifyVaultPin(deps.rpc, deps.config, vault);
  if (!pin.ok) return fail(404, "Unknown circle.");
  const organizer = await readVaultOrganizer(deps.rpc, vault);
  if (!sameFelt(organizer, address)) return fail(403, "Only the organizer can do this.");

  const typedData = buildCircleActionTypedData({
    chainId: await deps.rpc.getChainId(),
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
  const verdict = await verifyAccountSignature(deps.rpc, address, typedData, body.signature);
  if (verdict !== "valid") return fail(401, "Signature rejected.");

  const issuedAt = body.issuedAt as number;
  const homeTimezone = body.homeTimezone;
  const localTime = body.localTime;
  const inviteCodeHash = body.inviteCodeHash;
  const deployBlock = deps.config.deployBlock;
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
    claims[address] = {
      address,
      displayName: organizerName,
      verified: true,
      source: "signature",
      claimedAt: now,
      issuedAt,
    };
    return {
      record: {
        vault,
        name,
        homeTimezone,
        localTime,
        inviteCodeHash,
        extraInviteCodeHashes: existing?.extraInviteCodeHashes,
        organizer,
        createdAt: existing?.createdAt ?? now,
        organizerIssuedAt: issuedAt,
        // R5-C-01: only a bound that is guaranteed <= the vault's creation block.
        // The vault passed the pin check for this factory, so the factory deploy
        // block qualifies; anything else (including an older stored value) is dropped.
        ...(factoryBound === undefined ? {} : { fromBlock: factoryBound }),
        claims,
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
  deps: MetadataDeps
): Promise<HandlerResult<{ ok: true }>> {
  const now = (deps.now ?? (() => Math.floor(Date.now() / 1000)))();
  if (!raw || typeof raw !== "object") return fail(400, "Invalid body.");
  const body = raw as Partial<AddInviteCodeBody>;
  if (!isHexAddress(vaultRaw) || !isHexAddress(body.address)) {
    return fail(400, "Invalid address.");
  }
  if (!isSignatureArray(body.signature)) return fail(400, "Invalid signature.");
  if (!(await checkFreshness(body.issuedAt, now))) return fail(401, "Signature expired.");
  if (typeof body.inviteCodeHash !== "string" || !SHA256_PATTERN.test(body.inviteCodeHash)) {
    return fail(400, "Invalid invite code hash.");
  }
  const vault = normalizeFelt(vaultRaw);
  const address = normalizeFelt(body.address);
  const pin = await verifyVaultPin(deps.rpc, deps.config, vault);
  if (!pin.ok) return fail(404, "Not found.");
  const organizer = await readVaultOrganizer(deps.rpc, vault);
  if (!sameFelt(organizer, address)) return fail(403, "Only the organizer can do this.");
  const typedData = buildCircleActionTypedData({
    chainId: await deps.rpc.getChainId(),
    action: "add_code",
    vault,
    fields: { inviteCodeHash: body.inviteCodeHash },
    issuedAt: body.issuedAt as number,
  });
  const verdict = await verifyAccountSignature(deps.rpc, address, typedData, body.signature);
  if (verdict !== "valid") return fail(401, "Signature rejected.");

  const issuedAt = body.issuedAt as number;
  const hash = body.inviteCodeHash;
  return deps.store.update<HandlerResult<{ ok: true }>>(vault, (existing) => {
    // Same 404 as an unknown vault: nothing registered yet means nothing to extend.
    if (!existing) return { record: null, result: fail(404, "Not found.") };
    if (isReplay(issuedAt, existing.organizerIssuedAt)) {
      return { record: null, result: fail(409, "Stale or replayed signature.") };
    }
    const extra = existing.extraInviteCodeHashes ?? [];
    if (hash === existing.inviteCodeHash || extra.includes(hash)) {
      return { record: null, result: { status: 200, body: { ok: true as const } } };
    }
    if (extra.length >= MAX_EXTRA_INVITE_CODES) {
      return { record: null, result: fail(429, "Too many invite codes for this circle.") };
    }
    return {
      record: { ...existing, extraInviteCodeHashes: [...extra, hash], organizerIssuedAt: issuedAt },
      result: { status: 200, body: { ok: true as const } },
    };
  });
}

async function loadWithCode(
  vaultRaw: unknown,
  code: unknown,
  deps: MetadataDeps
): Promise<CircleMetadataRecord | null> {
  if (!isHexAddress(vaultRaw) || typeof code !== "string" || !INVITE_CODE_PATTERN.test(code)) {
    return null;
  }
  const record = await deps.store.get(normalizeFelt(vaultRaw));
  if (!record) return null;
  return matchingCodeHash(record, await sha256Hex(code)) ? record : null;
}

/** Constant-time match against every accepted code hash; returns the matching hash. */
function matchingCodeHash(record: CircleMetadataRecord, hash: string): string | null {
  let found: string | null = null;
  for (const candidate of [record.inviteCodeHash, ...(record.extraInviteCodeHashes ?? [])]) {
    // Compare against all candidates (no early exit) so timing does not reveal which one matched.
    if (safeEqualHex(hash, candidate) && found === null) found = candidate;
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
  deps: MetadataDeps
): Promise<HandlerResult<CircleMetadataView>> {
  const code = raw && typeof raw === "object" ? (raw as { inviteCode?: unknown }).inviteCode : undefined;
  const record = await loadWithCode(vault, code, deps);
  if (!record) return fail(404, "Not found.");
  return { status: 200, body: toView(record) };
}

/**
 * Member join claim: binds a display name to the signing account under a valid
 * invite code. A deployed account must produce a VALID signature; an undeployed
 * account (no contract to ask) is stored as unverified and can never replace a
 * verified name.
 */
export async function handleClaim(
  vaultRaw: unknown,
  raw: unknown,
  deps: MetadataDeps
): Promise<HandlerResult<{ verified: boolean }>> {
  const now = (deps.now ?? (() => Math.floor(Date.now() / 1000)))();
  if (!raw || typeof raw !== "object") return fail(400, "Invalid body.");
  const body = raw as Partial<ClaimBody>;
  const record = await loadWithCode(vaultRaw, body.inviteCode, deps);
  if (!record) return fail(404, "Not found.");
  if (!isHexAddress(body.address)) return fail(400, "Invalid address.");
  if (!isSignatureArray(body.signature)) return fail(400, "Invalid signature.");
  if (!(await checkFreshness(body.issuedAt, now))) return fail(401, "Signature expired.");
  let displayName: string;
  try {
    displayName = validateDisplayName(String(body.displayName ?? ""));
  } catch {
    return fail(400, "Invalid name.");
  }

  const vault = normalizeFelt(record.vault);
  const address = normalizeFelt(body.address);
  const codeHash = await sha256Hex(String(body.inviteCode));
  const typedData = buildCircleActionTypedData({
    chainId: await deps.rpc.getChainId(),
    action: "claim",
    vault,
    fields: {
      displayName: String(body.displayName),
      inviteCodeHash: codeHash,
    },
    issuedAt: body.issuedAt as number,
  });
  const verdict = await verifyAccountSignature(deps.rpc, address, typedData, body.signature);
  if (verdict === "invalid") return fail(401, "Signature rejected.");

  const issuedAt = body.issuedAt as number;
  // Atomic read-modify-write on the CURRENT record: concurrent claims are never lost
  // and the cap cannot be overshot by racing requests (F2-REV).
  return deps.store.update<HandlerResult<{ verified: boolean }>>(vault, (current) => {
    if (!current || !matchingCodeHash(current, codeHash)) {
      return { record: null, result: fail(404, "Not found.") };
    }
    const existing = current.claims[address];
    if (verdict === "unverifiable" && existing?.verified) {
      return { record: null, result: fail(409, "A verified name already exists for this account.") };
    }
    if (existing && isReplay(issuedAt, existing.issuedAt)) {
      return { record: null, result: fail(409, "Stale or replayed signature.") };
    }
    if (!existing && Object.keys(current.claims).length >= MAX_CLAIMS_PER_CIRCLE) {
      return { record: null, result: fail(429, "Too many claims for this circle.") };
    }
    current.claims[address] = {
      address,
      displayName,
      verified: verdict === "valid",
      source: verdict === "valid" ? "signature" : "unverifiable",
      claimedAt: now,
      issuedAt,
    };
    return { record: current, result: { status: 200, body: { verified: verdict === "valid" } } };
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
