import type { Address } from "../types";
import { normalizeFelt } from "./config";

/**
 * On-device list of the circles this browser created or joined, with their invite
 * codes. It never leaves the device (there is no server-side listing, red line 4).
 */
export interface InviteKeyring {
  get(vault: Address): string | null;
  set(vault: Address, inviteCode: string): void;
  lastUsed(): Address | null;
  setLastUsed(vault: Address): void;
}

interface KeyringState {
  codes: Record<string, string>;
  last: string | null;
}

export class MemoryInviteKeyring implements InviteKeyring {
  protected state: KeyringState = { codes: {}, last: null };

  get(vault: Address): string | null {
    return this.state.codes[normalizeFelt(vault)] ?? null;
  }

  set(vault: Address, inviteCode: string): void {
    this.state.codes[normalizeFelt(vault)] = inviteCode;
    this.persist();
  }

  lastUsed(): Address | null {
    return this.state.last;
  }

  setLastUsed(vault: Address): void {
    this.state.last = normalizeFelt(vault);
    this.persist();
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
        this.state = {
          codes: parsed.codes && typeof parsed.codes === "object" ? parsed.codes : {},
          last: typeof parsed.last === "string" ? parsed.last : null,
        };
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
