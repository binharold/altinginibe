// V2 invite tickets (docs/CONTRACT_INTERFACE.md, "Proposed V2"; not deployed, under review).
// The organizer's wallet signs this SNIP-12 typed data; an applicant sends the ticket and the
// signature with request_join. The vault recomputes the same hash (invite_hash) and asks the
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
        { name: "epoch", type: "u128" },
        { name: "expires_at", type: "timestamp" },
      ],
    },
    primaryType: "InviteTicket",
    domain: { name: INVITE_DOMAIN_NAME, version: INVITE_DOMAIN_VERSION, chainId, revision: "1" },
    message: { vault: ticket.vault, epoch: ticket.epoch, expires_at: ticket.expiresAt },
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
    calldata: CallData.compile([ticket.vault, ticket.epoch, ticket.expiresAt, signature.length, ...signature]),
  };
}
