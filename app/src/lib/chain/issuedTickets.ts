// V2 invite tickets the organizer signed on this device, so the invite page can show which
// invitees still have a usable ticket and let the organizer copy or re-sign one. The vault keeps
// no list of tickets (only invite_epoch), so this list exists only on the organizer's device and
// never leaves it (red line 4: no server-side listing). A ticket is bound to one applicant
// account; the same ticket is public on-chain once used.
import { BrowserEntries } from "../browserEntries";
import { encodeSignedInviteTicket, parseSignedInviteTicket, type SignedInviteTicket } from "../contract/inviteTicket";
import type { Address } from "../types";
import { normalizeFelt } from "./config";

/** Bound on stored tickets across all circles on this device (oldest expiry goes first). */
export const MAX_STORED_ISSUED_TICKETS = 200;

export interface IssuedTicketStore {
  /** The newest ticket per applicant for `vault`, newest expiry first. */
  list(vault: Address): SignedInviteTicket[];
  /** Saves `ticket`, replacing an earlier ticket for the same applicant in `vault`. */
  save(vault: Address, ticket: SignedInviteTicket): void;
}

function entryKey(vault: Address, applicant: Address): string {
  return `${normalizeFelt(vault)}|${normalizeFelt(applicant)}`;
}

export class MemoryIssuedTicketStore implements IssuedTicketStore {
  protected readEntries(): Map<string, string> {
    return this.entries;
  }

  protected writeEntry(key: string, value: string | null): void {
    if (value === null) this.entries.delete(key);
    else this.entries.set(key, value);
  }

  private readonly entries = new Map<string, string>();

  list(vault: Address): SignedInviteTicket[] {
    const prefix = `${normalizeFelt(vault)}|`;
    const out: SignedInviteTicket[] = [];
    for (const [key, raw] of this.readEntries()) {
      if (!key.startsWith(prefix)) continue;
      const ticket = parseSignedInviteTicket(raw);
      if (ticket && key === entryKey(vault, ticket.applicant)) out.push(ticket);
    }
    return out.sort((a, b) => b.expiresAt - a.expiresAt);
  }

  save(vault: Address, ticket: SignedInviteTicket): void {
    this.writeEntry(entryKey(vault, ticket.applicant), encodeSignedInviteTicket(ticket));
    const all = [...this.readEntries()].map(([key, raw]) => ({
      key,
      expiresAt: parseSignedInviteTicket(raw)?.expiresAt ?? 0,
    }));
    if (all.length <= MAX_STORED_ISSUED_TICKETS) return;
    all.sort((a, b) => a.expiresAt - b.expiresAt);
    for (const { key } of all.slice(0, all.length - MAX_STORED_ISSUED_TICKETS)) this.writeEntry(key, null);
  }
}

const ISSUED_TICKETS_STORAGE_KEY = "savings-circle-invite-tickets-v1";

/** One localStorage item per ticket, so two open tabs never overwrite each other's tickets. */
export class LocalStorageIssuedTicketStore extends MemoryIssuedTicketStore {
  private readonly browser: BrowserEntries;

  constructor(namespace: string) {
    super();
    this.browser = new BrowserEntries(`${ISSUED_TICKETS_STORAGE_KEY}:${namespace}:entry:`);
  }

  protected readEntries(): Map<string, string> {
    return this.browser.read();
  }

  protected writeEntry(key: string, value: string | null): void {
    this.browser.write(key, value);
  }
}
