/**
 * Private mode (beta), PR1 review A1: the device-side half of a private name claim.
 *
 * From just before the private join until the server stored the name, this device keeps,
 * per (circle, shadow address): the random claim secret, the chosen name and, once the
 * join succeeded, its transaction hash. Nothing else: no main-wallet address, no
 * commitment and no invite code (the keyring holds that). The entry is deleted as soon as
 * the server stored the name or refused the proof for good, so it normally lives for
 * seconds. If it is lost before that (storage cleared, another device), the member stays
 * "Private member" without a name: the server accepts a private name only with the proof.
 */
import { BrowserEntries } from "../browserEntries";
import { normalizeFelt } from "../chain/config";
import { validateDisplayName } from "../metadata/typedData";

export interface PendingPrivateClaim {
  vault: string;
  /** The circle's shadow account (public on-chain once it joined). */
  address: string;
  displayName: string;
  claimSecret: string;
  /** The SUCCEEDED join transaction that carried the proof; null until it is known. */
  joinTx: string | null;
  /** UNIX seconds. */
  createdAt: number;
}

export interface PrivateClaimStore {
  get(vault: string, address: string): PendingPrivateClaim | null;
  put(entry: PendingPrivateClaim): void;
  delete(vault: string, address: string): void;
}

/** Entries older than this are dropped when the store loads (storage hygiene only). */
export const PENDING_CLAIM_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
/** Bound on stored entries so the record cannot grow without limit. */
export const MAX_PENDING_CLAIMS = 20;

const HEX = /^0x[0-9a-f]{1,64}$/;

function keyOf(vault: string, address: string): string {
  return `${normalizeFelt(vault)}|${normalizeFelt(address)}`;
}

/** Validated copy, or null when anything is malformed. */
export function parsePendingClaim(value: unknown): PendingPrivateClaim | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  try {
    if (typeof v.vault !== "string" || typeof v.address !== "string") return null;
    if (typeof v.claimSecret !== "string" || typeof v.displayName !== "string") return null;
    const vault = normalizeFelt(v.vault);
    const address = normalizeFelt(v.address);
    const claimSecret = normalizeFelt(v.claimSecret);
    const joinTx = typeof v.joinTx === "string" ? normalizeFelt(v.joinTx) : null;
    if (![vault, address, claimSecret, joinTx ?? "0x1"].every((h) => HEX.test(h))) return null;
    if (BigInt(claimSecret) === BigInt(0)) return null;
    const createdAt = typeof v.createdAt === "number" && Number.isInteger(v.createdAt) ? v.createdAt : null;
    if (createdAt === null) return null;
    return { vault, address, displayName: validateDisplayName(v.displayName), claimSecret, joinTx, createdAt };
  } catch {
    return null;
  }
}

export class MemoryPrivateClaimStore implements PrivateClaimStore {
  protected entries = new Map<string, PendingPrivateClaim>();

  get(vault: string, address: string): PendingPrivateClaim | null {
    const entry = this.entries.get(keyOf(vault, address));
    return entry ? { ...entry } : null;
  }

  put(entry: PendingPrivateClaim): void {
    const clean = parsePendingClaim(entry);
    if (!clean) throw new Error("Invalid pending private claim.");
    const key = keyOf(clean.vault, clean.address);
    this.entries.delete(key);
    this.entries.set(key, clean);
    while (this.entries.size > MAX_PENDING_CLAIMS) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  delete(vault: string, address: string): void {
    this.entries.delete(keyOf(vault, address));
  }
}

const STORAGE_KEY = "altinginibe:private-claims:v1";

/** Browser store, namespaced per network and deployment like the invite keyring. */
export class LocalStoragePrivateClaimStore extends MemoryPrivateClaimStore {
  private readonly storage: BrowserEntries;
  private readonly legacyKey: string;
  private readonly legacy = new Map<string, PendingPrivateClaim>();
  private readonly now: () => number;

  constructor(namespace: string, nowSeconds?: number) {
    super();
    this.legacyKey = `${STORAGE_KEY}:${namespace}`;
    this.storage = new BrowserEntries(`${this.legacyKey}:entry:`);
    this.now = () => nowSeconds ?? Math.floor(Date.now() / 1000);
    this.refreshLegacy();
  }

  private refreshLegacy(): void {
    try {
      const raw = window.localStorage.getItem(this.legacyKey);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      this.legacy.clear();
      if (Array.isArray(parsed)) {
        for (const item of parsed.slice(-MAX_PENDING_CLAIMS)) {
          const entry = parsePendingClaim(item);
          if (entry && this.now() - entry.createdAt <= PENDING_CLAIM_MAX_AGE_SECONDS) {
            this.legacy.set(keyOf(entry.vault, entry.address), entry);
          }
        }
        if (this.legacy.size !== parsed.length) {
          this.writeLegacy([...this.legacy.values()]);
        }
      }
    } catch {
      // Ignore unavailable or invalid legacy data.
    }
  }

  private refresh(): void {
    this.refreshLegacy();
    const now = this.now();
    const current = new Map(this.legacy);
    for (const [key, raw] of this.storage.read()) {
      if (raw === "null") {
        current.delete(key);
        continue;
      }
      try {
        const entry = parsePendingClaim(JSON.parse(raw));
        if (entry && key === keyOf(entry.vault, entry.address)) current.set(key, entry);
      } catch {
        // Ignore an invalid record.
      }
    }
    for (const [key, entry] of current) {
      if (now - entry.createdAt <= PENDING_CLAIM_MAX_AGE_SECONDS) continue;
      this.forget(key);
      current.delete(key);
    }
    this.entries = new Map([...current].sort(([, a], [, b]) => a.createdAt - b.createdAt));
  }

  private writeLegacy(entries: PendingPrivateClaim[]): void {
    if (entries.length) window.localStorage.setItem(this.legacyKey, JSON.stringify(entries));
    else window.localStorage.removeItem(this.legacyKey);
  }

  private forget(key: string): void {
    const wasLegacy = this.legacy.has(key);
    this.storage.write(key, wasLegacy ? "null" : null);
    if (!wasLegacy) return;
    try {
      const saved: unknown = JSON.parse(window.localStorage.getItem(this.legacyKey) ?? "null");
      if (!Array.isArray(saved)) return;
      const remaining = saved.flatMap((raw) => {
        const entry = parsePendingClaim(raw);
        return entry && keyOf(entry.vault, entry.address) !== key ? [entry] : [];
      });
      this.writeLegacy(remaining);
    } catch {
      // The tombstone still prevents a stale tab from loading the old proof.
    }
  }

  override get(vault: string, address: string): PendingPrivateClaim | null {
    this.refresh();
    return super.get(vault, address);
  }

  override put(entry: PendingPrivateClaim): void {
    this.refresh();
    const previous = [...this.entries.keys()];
    super.put(entry);
    const key = keyOf(entry.vault, entry.address);
    this.storage.write(key, JSON.stringify(this.entries.get(key)));
    for (const old of previous) if (!this.entries.has(old)) this.forget(old);
  }

  override delete(vault: string, address: string): void {
    this.refreshLegacy();
    this.forget(keyOf(vault, address));
  }
}
