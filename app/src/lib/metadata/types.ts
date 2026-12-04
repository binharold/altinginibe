import type { SignedInviteTicket } from "../contract/inviteTicket";
/**
 * Off-chain circle metadata. Only presentation data lives here: circle name, home
 * timezone, local deadline time, a SHA-256 of the invite code and member display
 * names. Never money, balances or keys.
 */

/**
 * "private": a STRK20 shadow account (private mode, beta). It has no keys and cannot sign,
 * so the name is never verified; the server only checked that the address is the
 * canonical anonymizer's shadow account for the given commitment and that it is pending
 * or a member of the vault on-chain.
 */
export type ClaimSource = "signature" | "unverifiable" | "seed" | "private";

export interface MemberClaim {
  address: string;
  displayName: string;
  /** True only when the account's is_valid_signature accepted the SNIP-12 signature. */
  verified: boolean;
  source: ClaimSource;
  claimedAt: number;
  /** issued_at of the accepted signature; later claims must be strictly newer (replay guard). */
  issuedAt?: number;
  /** True when the account's on-chain is_valid_signature accepted this claim's signature. */
  signatureConfirmed?: boolean;
  /**
   * Private claims only: the join transaction that carried the claim proof (PR1 review A1).
   * Public on-chain anyway; never part of the view. Lets a re-sent identical claim answer 200.
   */
  proofTx?: string;
}

export interface CircleMetadataRecord {
  vault: string;
  name: string;
  homeTimezone: string;
  /** HH:MM wall-clock time in homeTimezone used for proposed deadlines. */
  localTime: string;
  /** Lowercase hex SHA-256 of the invite code. The code itself is never stored. */
  inviteCodeHash: string;
  /**
   * Extra invite-code hashes the organizer added from another device (F2-REV,
   * device-bound invites). Every listed code is as valid as the primary one.
   */
  extraInviteCodeHashes?: string[];
  /** Server-clock expiration in UNIX seconds per hash. Legacy links may have no expiration. */
  inviteCodeExpiresAt?: Record<string, number>;
  organizer: string;
  createdAt: number;
  /** issued_at of the last accepted organizer signature (register / add-code); replay guard. */
  organizerIssuedAt?: number;
  /** Lowest block worth scanning for this vault's events (optional optimisation). */
  fromBlock?: number;
  claims: Record<string, MemberClaim>;
  /**
   * Pruned per-member issued_at watermark retained briefly when a claim is released, so an
   * old signature still inside the 10-minute freshness window cannot be replayed right after release.
   */
  lastClaimIssuedAt?: Record<string, number>;
  /**
   * Join transaction hashes whose private claim was released; blocks replaying a spent
   * join proof while allowing a fresh re-join transaction to claim again.
   */
  spentPrivateProofTxs?: Record<string, number>;
  /**
   * V2 vaults (NEXT_PUBLIC_INVITE_TICKETS): the organizer's signed invite ticket for this vault,
   * shown with the invite code. The vault checks the signature itself; the server only stores it.
   */
  inviteTicket?: SignedInviteTicket;
}

/** What a holder of the invite code may read. */
export interface CircleMetadataView {
  vault: string;
  name: string;
  homeTimezone: string;
  localTime: string;
  organizer: string;
  fromBlock?: number;
  claims: Array<Pick<MemberClaim, "address" | "displayName" | "verified" | "source">>;
  /** V2 vaults only: the organizer's signed ticket, omitted once it expired. */
  inviteTicket?: SignedInviteTicket;
}

export interface SignedEnvelope {
  /** Signing account address. */
  address: string;
  /** UNIX seconds; must be within the server's freshness window. */
  issuedAt: number;
  signature: string[];
}

export interface RegisterCircleBody extends SignedEnvelope {
  vault: string;
  name: string;
  homeTimezone: string;
  localTime: string;
  inviteCodeHash: string;
  organizerName: string;
  /** Optional V2 invite ticket in encodeSignedInviteTicket form; part of the signed fields. */
  inviteTicket?: string;
}

/** Organizer adds one more invite code (e.g. on a second device). The code itself never leaves the device. */
export interface AddInviteCodeBody extends SignedEnvelope {
  inviteCodeHash: string;
}

export interface RotateInviteCodeBody extends AddInviteCodeBody {
  previousInviteCodeHash: string;
}

export interface ClaimBody extends SignedEnvelope {
  inviteCode: string;
  displayName: string;
}

/**
 * Private mode (beta): unsigned name claim for a STRK20 shadow account. The commitment is
 * the one the anonymizer stores for the address (public once deployed); it lets the
 * server check the address without any signature. `joinTx` and `claimSecret` are the
 * join-bound claim proof (PR1 review A1, lib/strk20/claimProof.ts): the join transaction
 * carried a zero-value transfer to claimProofTarget(claimSecret). No main-wallet data is
 * sent.
 */
export interface PrivateClaimBody {
  address: string;
  commitment: string;
  inviteCode: string;
  displayName: string;
  joinTx: string;
  claimSecret: string;
}

/**
 * Asks the server to drop the name of an address the chain shows as no longer linked
 * (rejected, removed, or left while Forming). Unsigned: the server checks the chain itself.
 */
export interface ReleaseClaimBody {
  inviteCode: string;
  address: string;
}

export interface CircleMetadataClient {
  register(body: RegisterCircleBody): Promise<void>;
  /** Returns null when the vault is unknown or the code is wrong (indistinguishable). */
  view(vault: string, inviteCode: string): Promise<CircleMetadataView | null>;
  claim(vault: string, body: ClaimBody): Promise<{ verified: boolean }>;
  addInviteCode(vault: string, body: AddInviteCodeBody): Promise<void>;
  rotateInviteCode?(vault: string, body: RotateInviteCodeBody): Promise<void>;
  /** Private mode (beta) only; absent on clients that do not support it. */
  privateClaim?(vault: string, body: PrivateClaimBody): Promise<void>;
  /**
   * Drops a stale chain-linked name (G1). Optional: clients without it simply keep the stale
   * name until a blocked write releases it.
   */
  releaseClaim?(vault: string, body: ReleaseClaimBody): Promise<{ released: boolean }>;
  /**
   * Optional clock hint (R8 round 3 F4): server clock minus device clock in whole
   * seconds, learned from the X-Server-Time response header, or null while unknown.
   * Clients without it (fakes, the in-process client) keep the device clock.
   */
  serverOffsetSeconds?(): number | null;
}

/** Machine-readable error codes the server may attach to an error response. */
/**
 * Machine-readable error codes the metadata routes send with `error`:
 * - NAME_TAKEN: another address holds this display name in the circle;
 * - UNVERIFIED_CAP: the circle already holds MAX_UNVERIFIED_CLAIMS_PER_CIRCLE live unverified
 *   claims. Only undeployed accounts write unverified claims, and the verified re-claim after
 *   request_join does not count against this cap, so a joining client may continue on it.
 */
export type MetadataErrorCode = "NAME_TAKEN" | "UNVERIFIED_CAP";

/** 409 body when a display name is already used in the circle (O-2). */
export const NAME_TAKEN_ERROR = "Name already taken in this circle.";

export class MetadataError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** Set when the server's JSON carried a known `code` (e.g. "NAME_TAKEN"). */
    public readonly code?: MetadataErrorCode,
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "MetadataError";
  }
}

/**
 * XCF-5: the metadata request never reached the server or its response could not be read
 * (fetch rejected). Tagged at the client boundary so callers can tell a transport failure
 * from an unrelated TypeError (for example one thrown by a signer).
 */
export class MetadataTransportError extends Error {
  constructor(message = "Metadata request failed to reach the server.", options?: { cause?: unknown }) {
    super(message, options);
    this.name = "MetadataTransportError";
  }
}
