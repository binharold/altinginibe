import type { Address } from "../types";
import { normalizeFelt, type ChainConfig } from "./config";

/** Default upper bound on known vaults returned by InviteKeyring.listVaults. */
export const DEFAULT_MAX_KNOWN_VAULTS = 20;
/**
 * Upper bound on stored invite codes (2026-12-01 audit, Bulgu 11: the code map used to grow
 * without limit). Codes are kept least-recently-used first; beyond the cap the oldest go, but
 * never the last used circle or one in the recent list. Well above the recent list, because a
 * dropped code also drops the names of that circle on this device.
 */
export const MAX_STORED_INVITE_CODES = 64;

/** Canonical localStorage namespace for a network + factory pair. */
export function keyringNamespace(
  config: Pick<ChainConfig, "network" | "factoryAddress">
): string {
  let factory = config.factoryAddress;
  try {
    factory = normalizeFelt(config.factoryAddress);
  } catch {
    // Keep raw string if non-hex in tests.
  }
  return `${config.network}:${factory}`;
}

/**
 * On-device list of the circles this browser created or joined, with their invite
 * codes. It never leaves the device (there is no server-side listing, red line 4).
 */
export interface InviteKeyring {
  get(vault: Address): string | null;
  set(vault: Address, inviteCode: string): void;
  lastUsed(): Address | null;
  setLastUsed(vault: Address): void;
  /**
   * Lists known vaults for this keyring, normalized, most recent first, bounded.
   */
  listVaults(limit?: number): Address[];
}

interface KeyringState {
  codes: Record<string, string>;
  last: string | null;
  /** Normalized vault addresses ordered most-recent-first. */
  recent: string[];
}

function dedupeNormalized(values: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    if (!raw) continue;
    let norm: string;
    try {
      norm = normalizeFelt(raw);
    } catch {
      continue;
    }
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export class MemoryInviteKeyring implements InviteKeyring {
  protected state: KeyringState = { codes: {}, last: null, recent: [] };

  get(vault: Address): string | null {
    return this.state.codes[normalizeFelt(vault)] ?? null;
  }

  set(vault: Address, inviteCode: string): void {
    const norm = normalizeFelt(vault);
    // Re-inserted so the code map stays least-recently-used first (object key order).
    delete this.state.codes[norm];
    this.state.codes[norm] = inviteCode;
    this.touchRecent(norm);
    this.pruneCodes();
    this.persist();
  }

  lastUsed(): Address | null {
    return this.state.last;
  }

  setLastUsed(vault: Address): void {
    const norm = normalizeFelt(vault);
    this.state.last = norm;
    const code = this.state.codes[norm];
    if (code !== undefined) {
      delete this.state.codes[norm];
      this.state.codes[norm] = code;
    }
    this.touchRecent(norm);
    this.persist();
  }

  listVaults(limit: number = DEFAULT_MAX_KNOWN_VAULTS): Address[] {
    const cap = Number.isInteger(limit) && limit >= 0 ? limit : DEFAULT_MAX_KNOWN_VAULTS;
    if (cap === 0) return [];
    const ordered = dedupeNormalized([
      this.state.last,
      ...this.state.recent,
      ...Object.keys(this.state.codes),
    ]);
    return ordered.slice(0, cap);
  }

  private touchRecent(normVault: string): void {
    this.state.recent = [
      normVault,
      ...this.state.recent.filter((v) => v !== normVault),
    ].slice(0, DEFAULT_MAX_KNOWN_VAULTS);
  }

  /** Drops the least recently used codes beyond MAX_STORED_INVITE_CODES (Bulgu 11). */
  protected pruneCodes(): void {
    const keys = Object.keys(this.state.codes);
    let excess = keys.length - MAX_STORED_INVITE_CODES;
    if (excess <= 0) return;
    const keep = new Set<string>(this.state.recent);
    if (this.state.last) keep.add(this.state.last);
    for (const key of keys) {
      if (excess <= 0) break;
      if (keep.has(key)) continue;
      delete this.state.codes[key];
      excess -= 1;
    }
  }

  protected persist(): void {}
}

const STORAGE_KEY = "savings-circle-invites-v1";

export class LocalStorageInviteKeyring extends MemoryInviteKeyring {
  constructor(private readonly namespace: string) {
    super();
    try {
      const raw = window.localStorage.getItem(this.key());
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<KeyringState>;
        const codes: Record<string, string> = {};
        if (parsed.codes && typeof parsed.codes === "object" && !Array.isArray(parsed.codes)) {
          for (const [key, value] of Object.entries(parsed.codes)) {
            if (
              key !== "__proto__" &&
              key !== "constructor" &&
              key !== "prototype" &&
              typeof value === "string"
            ) {
              codes[key] = value;
            }
          }
        }
        const last = typeof parsed.last === "string" ? parsed.last : null;
        const storedRecent = Array.isArray(parsed.recent)
          ? parsed.recent.filter((v): v is string => typeof v === "string")
          : [];
        this.state = {
          codes,
          last,
          recent: dedupeNormalized([last, ...storedRecent, ...Object.keys(codes)]).slice(
            0,
            DEFAULT_MAX_KNOWN_VAULTS
          ),
        };
        // Storage written before the cap may hold more codes; trimmed on the next write.
        this.pruneCodes();
      }
    } catch {
      // Corrupt or unavailable storage: start empty.
    }
  }

  private key(): string {
    return `${STORAGE_KEY}:${this.namespace}`;
  }

  protected persist(): void {
    try {
      window.localStorage.setItem(this.key(), JSON.stringify(this.state));
    } catch {
      // Storage full or disabled: keep the in-memory copy.
    }
  }
}

/**
 * Reads known vaults from localStorage for the given network + factory.
 * Returns an empty list during SSR or when storage is unavailable.
 */
export function readKnownVaultsForConfig(
  config: Pick<ChainConfig, "network" | "factoryAddress">,
  limit: number = DEFAULT_MAX_KNOWN_VAULTS
): Address[] {
  if (typeof window === "undefined") return [];
  return new LocalStorageInviteKeyring(keyringNamespace(config)).listVaults(limit);
}
