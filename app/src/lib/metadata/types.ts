/**
 * Off-chain circle metadata. Only presentation data lives here: circle name, home
 * timezone, local deadline time, a SHA-256 of the invite code and member display
 * names. Never money, balances or keys.
 */

export type ClaimSource = "signature" | "unverifiable" | "seed";

export interface MemberClaim {
  address: string;
  displayName: string;
  /** True only when the account's is_valid_signature accepted the SNIP-12 signature. */
  verified: boolean;
  source: ClaimSource;
  claimedAt: number;
}

export interface CircleMetadataRecord {
  vault: string;
  name: string;
  homeTimezone: string;
  /** HH:MM wall-clock time in homeTimezone used for proposed deadlines. */
  localTime: string;
  /** Lowercase hex SHA-256 of the invite code. The code itself is never stored. */
  inviteCodeHash: string;
  organizer: string;
  createdAt: number;
  /** Lowest block worth scanning for this vault's events (optional optimisation). */
  fromBlock?: number;
  claims: Record<string, MemberClaim>;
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
}

export interface ClaimBody extends SignedEnvelope {
  inviteCode: string;
  displayName: string;
}

export interface CircleMetadataClient {
  register(body: RegisterCircleBody): Promise<void>;
  /** Returns null when the vault is unknown or the code is wrong (indistinguishable). */
  view(vault: string, inviteCode: string): Promise<CircleMetadataView | null>;
  claim(vault: string, body: ClaimBody): Promise<{ verified: boolean }>;
}

export class MetadataError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "MetadataError";
  }
}
