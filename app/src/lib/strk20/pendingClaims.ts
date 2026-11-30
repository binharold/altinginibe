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
    this.persist();
  }

  delete(vault: string, address: string): void {
    if (this.entries.delete(keyOf(vault, address))) this.persist();
  }

  protected persist(): void {}
}

const STORAGE_KEY = "altinginibe:private-claims:v1";

/** Browser store, namespaced per network and deployment like the invite keyring. */
export class LocalStoragePrivateClaimStore extends MemoryPrivateClaimStore {
  constructor(
    private readonly namespace: string,
    nowSeconds: number = Math.floor(Date.now() / 1000)
  ) {
    super();
    try {
      const raw = window.localStorage.getItem(this.storageKey());
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) {
        for (const item of parsed.slice(-MAX_PENDING_CLAIMS)) {
          const entry = parsePendingClaim(item);
          if (entry && nowSeconds - entry.createdAt <= PENDING_CLAIM_MAX_AGE_SECONDS) {
            this.entries.set(keyOf(entry.vault, entry.address), entry);
          }
        }
        if (this.entries.size !== parsed.length) this.persist();
      } else if (raw !== null) {
        this.persist();
      }
    } catch {
      // Unreadable storage: start empty.
    }
  }

  private storageKey(): string {
    return `${STORAGE_KEY}:${this.namespace}`;
  }

  protected persist(): void {
    try {
      if (this.entries.size === 0) {
        window.localStorage.removeItem(this.storageKey());
      } else {
        window.localStorage.setItem(this.storageKey(), JSON.stringify([...this.entries.values()]));
      }
    } catch {
      // Storage full or blocked: the entry stays in memory for this page load.
    }
  }
}
