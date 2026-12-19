// V2 invite tickets (docs/CONTRACT_INTERFACE.md, "Proposed V2"; merged, not deployed).
// The organizer's wallet signs this SNIP-12 typed data; an applicant sends the ticket and the
// signature with request_join. The ticket is bound to the applicant. The vault recomputes the same hash (invite_hash) and asks the
// organizer's account to check the signature. These names are identifiers: never change them.
import { CallData, typedData, type TypedData } from "starknet";
import type { Address } from "../types";

export const INVITE_DOMAIN_NAME = "Circle Invite";
/** "v1", not "1": some SNIP-12 libraries read a numeric-looking shortstring as a number. */
export const INVITE_DOMAIN_VERSION = "v1";
/** The vault's MAX_INVITE_SIGNATURE_LEN. */
export const MAX_INVITE_SIGNATURE_LEN = 128;

export interface InviteTicket {
  vault: Address;
  applicant: Address;
  /** The vault's invite_epoch() when the organizer signed. */
  epoch: number;
  /** Unix seconds; the ticket stops working after this. */
  expiresAt: number;
}

/** The typed data the organizer signs; `chainId` is the network's short string, e.g. "SN_SEPOLIA". */
export function inviteTicketTypedData(ticket: InviteTicket, chainId: string): TypedData {
  if (!Number.isInteger(ticket.epoch) || ticket.epoch < 0 || ticket.epoch > 0xffffffff) {
    throw new RangeError("epoch must be a u32");
  }
  if (!Number.isSafeInteger(ticket.expiresAt) || ticket.expiresAt <= 0) {
    throw new RangeError("expiresAt must be a positive Unix time");
  }
  return {
    types: {
      StarknetDomain: [
        { name: "name", type: "shortstring" },
        { name: "version", type: "shortstring" },
        { name: "chainId", type: "shortstring" },
        { name: "revision", type: "shortstring" },
      ],
      InviteTicket: [
        { name: "vault", type: "ContractAddress" },
        { name: "applicant", type: "ContractAddress" },
        { name: "epoch", type: "u128" },
        { name: "expires_at", type: "timestamp" },
      ],
    },
    primaryType: "InviteTicket",
    domain: { name: INVITE_DOMAIN_NAME, version: INVITE_DOMAIN_VERSION, chainId, revision: "1" },
    message: { vault: ticket.vault, applicant: ticket.applicant, epoch: ticket.epoch, expires_at: ticket.expiresAt },
  };
}

/** The SNIP-12 message hash the vault's invite_hash returns for the organizer's account. */
export function inviteTicketMessageHash(ticket: InviteTicket, organizer: Address, chainId: string): string {
  return typedData.getMessageHash(inviteTicketTypedData(ticket, chainId), organizer);
}

/** request_join_with_ticket(ticket, signature) calldata for a V2 vault (IInvites). */
export function buildRequestJoinWithTicketCall(ticket: InviteTicket, signature: readonly string[]) {
  if (signature.length < 1 || signature.length > MAX_INVITE_SIGNATURE_LEN) {
    throw new RangeError(`signature must have 1 to ${MAX_INVITE_SIGNATURE_LEN} felts`);
  }
  return {
    contractAddress: ticket.vault,
    entrypoint: "request_join_with_ticket",
    calldata: CallData.compile([ticket.vault, ticket.applicant, ticket.epoch, ticket.expiresAt, signature.length, ...signature]),
  };
}

/** A signed ticket in an invite URL. The URL path identifies the vault. */
export interface SignedInviteTicket {
  applicant: Address;
  epoch: number;
  expiresAt: number;
  signature: string[];
}

const FELT_HEX = /^0x[0-9a-f]{1,64}$/;
const ADDRESS_BOUND = BigInt(1) << BigInt(251);
const FELT_PRIME = (BigInt(1) << BigInt(251)) + BigInt(17) * (BigInt(1) << BigInt(192)) + BigInt(1);

function canonicalFelt(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!/^(0x[0-9a-f]{1,64}|\d{1,78})$/.test(trimmed)) return null;
  const value = BigInt(trimmed);
  return value < FELT_PRIME ? `0x${value.toString(16)}` : null;
}

/**
 * Signed ticket fragment, independent of the metadata invite code.
 * `v2:<applicant>:<epoch>:<expiresAt>:<felt>,<felt>,...` in canonical lowercase hex.
 */
export function encodeSignedInviteTicket(ticket: SignedInviteTicket): string {
  const parsed = parseSignedInviteTicket(
    `v2:${canonicalFelt(ticket.applicant) ?? "x"}:${ticket.epoch}:${ticket.expiresAt}:${ticket.signature.map((f) => canonicalFelt(String(f)) ?? "x").join(",")}`
  );
  if (!parsed) throw new RangeError("Invalid signed invite ticket.");
  return `v2:${parsed.applicant}:${parsed.epoch}:${parsed.expiresAt}:${parsed.signature.join(",")}`;
}

/** Parses the ticket fragment; rejects legacy unbound and malformed tickets. */
export function parseSignedInviteTicket(raw: unknown): SignedInviteTicket | null {
  if (typeof raw !== "string" || raw.length > 12_000) return null;
  const match = /^v2:(0x[0-9a-f]{1,64}):(\d{1,10}):(\d{1,15}):([0-9a-fx,]+)$/.exec(raw);
  if (!match) return null;
  const applicant = match[1];
  if (canonicalFelt(applicant) !== applicant || applicant === "0x0" || BigInt(applicant) >= ADDRESS_BOUND) return null;
  const epoch = Number(match[2]);
  const expiresAt = Number(match[3]);
  if (epoch > 0xffffffff || !Number.isSafeInteger(expiresAt) || expiresAt <= 0) return null;
  if (String(epoch) !== match[2] || String(expiresAt) !== match[3]) return null;
  const parts = match[4].split(",");
  if (parts.length < 1 || parts.length > MAX_INVITE_SIGNATURE_LEN) return null;
  const signature: string[] = [];
  for (const part of parts) {
    if (!FELT_HEX.test(part) || canonicalFelt(part) !== part) return null;
    signature.push(part);
  }
  return { applicant, epoch, expiresAt, signature };
}

/** A ticket is valid as long as the invite link (30 days); the organizer signs a new one after. */
export const INVITE_TICKET_TTL_SECONDS = 30 * 24 * 60 * 60;

export function inviteTicketFromHash(hash: string): SignedInviteTicket | null {
  return parseSignedInviteTicket(new URLSearchParams(hash.replace(/^#/, "")).get("ticket"));
}
