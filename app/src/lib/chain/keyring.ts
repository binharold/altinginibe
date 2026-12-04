import { BrowserEntries } from "../browserEntries";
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

}

const STORAGE_KEY = "savings-circle-invites-v1";

type StoredInvite = { code: string | null; touched: number };

export class LocalStorageInviteKeyring extends MemoryInviteKeyring {
  private readonly entries: BrowserEntries;
  private readonly legacy = new Map<string, StoredInvite>();
  private legacyLast: Address | null = null;

  constructor(namespace: string) {
    super();
    const key = `${STORAGE_KEY}:${namespace}`;
    this.entries = new BrowserEntries(`${key}:entry:`);
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return;
      const saved = JSON.parse(raw) as Partial<KeyringState>;
      const codes = new Map<string, string>();
      if (saved.codes && typeof saved.codes === "object" && !Array.isArray(saved.codes)) {
        for (const [address, code] of Object.entries(saved.codes)) {
          const [vault] = dedupeNormalized([address]);
          if (vault && typeof code === "string") codes.set(vault, code);
        }
      }
      this.legacyLast = dedupeNormalized([typeof saved.last === "string" ? saved.last : null])[0] ?? null;
      const recent = Array.isArray(saved.recent) ? saved.recent.filter((v) => typeof v === "string") : [];
      const newestFirst = dedupeNormalized([this.legacyLast, ...recent, ...Array.from(codes.keys()).reverse()]);
      newestFirst.forEach((vault, index) => {
        this.legacy.set(vault, { code: codes.get(vault) ?? null, touched: newestFirst.length - index });
      });
    } catch {
      // Ignore unavailable or invalid legacy data.
    }
  }

  private refresh(): Map<string, StoredInvite> {
    const data = new Map(this.legacy);
    const stored = this.entries.read();
    for (const [key, raw] of stored) {
      if (key === "last" || key.startsWith("touch:")) continue;
      if (raw === "null") {
        data.delete(key);
        continue;
      }
      try {
        const entry = JSON.parse(raw) as StoredInvite | null;
        if (entry && (entry.code === null || typeof entry.code === "string") && Number.isFinite(entry.touched)) {
          data.set(key, entry);
        }
      } catch {
        // Ignore an invalid record.
      }
    }
    for (const [key, value] of stored) {
      if (!key.startsWith("touch:")) continue;
      const address = key.slice("touch:".length);
      const current = data.get(address);
      const touched = Number(value);
      if (Number.isFinite(touched) && touched > (current?.touched ?? 0)) {
        data.set(address, { code: current?.code ?? null, touched });
      }
    }
    const sorted = [...data].sort(([, a], [, b]) => a.touched - b.touched);
    this.state = {
      codes: Object.fromEntries(sorted.flatMap(([vault, entry]) => entry.code === null ? [] : [[vault, entry.code]])),
      last: dedupeNormalized([stored.get("last") ?? this.legacyLast])[0] ?? null,
      recent: sorted.slice(-DEFAULT_MAX_KNOWN_VAULTS).reverse().map(([vault]) => vault),
    };
    return data;
  }

  override get(vault: Address): string | null {
    this.refresh();
    return super.get(vault);
  }

  override lastUsed(): Address | null {
    this.refresh();
    return super.lastUsed();
  }

  override listVaults(limit?: number): Address[] {
    this.refresh();
    return super.listVaults(limit);
  }

  private save(vault: Address, code: string | undefined, markLast: boolean): void {
    const known = this.refresh();
    const key = normalizeFelt(vault);
    const touched = Math.max(Date.now(), ...Array.from(known.values(), (entry) => entry.touched + 1));
    if (markLast) {
      this.entries.write(`touch:${key}`, String(touched));
      this.entries.write("last", key);
    } else {
      this.entries.write(key, JSON.stringify({ code, touched }));
    }
    const current = this.refresh();
    this.pruneCodes();
    for (const [address, entry] of current) {
      if (this.state.last === address || this.state.recent.includes(address)) continue;
      if (entry.code !== null && this.state.codes[address] !== undefined) continue;
      // A tombstone prevents a pruned legacy value from coming back.
      this.entries.write(address, this.legacy.has(address) ? "null" : null);
      this.entries.write(`touch:${address}`, null);
    }
  }

  override set(vault: Address, code: string): void {
    this.save(vault, code, false);
  }

  override setLastUsed(vault: Address): void {
    this.save(vault, undefined, true);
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
