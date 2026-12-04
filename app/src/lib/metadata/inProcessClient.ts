import {
  handleAddInviteCode,
  handleClaim,
  handlePrivateClaim,
  handleRegister,
  handleReleaseClaim,
  handleView,
  type HandlerResult,
  type MetadataDeps,
} from "./handlers";
import {
  MetadataError,
  type AddInviteCodeBody,
  type CircleMetadataClient,
  type CircleMetadataView,
  type ClaimBody,
  type PrivateClaimBody,
  type RegisterCircleBody,
  type ReleaseClaimBody,
  type RotateInviteCodeBody,
} from "./types";
import { metadataErrorCode, metadataRetryAfter } from "./client";

function unwrap<T>(result: HandlerResult<T>): T {
  if (result.status !== 200) {
    const err = result.body as { error?: string };
    throw new MetadataError(
      result.status, err.error ?? "Request failed", metadataErrorCode(result.body),
      metadataRetryAfter(result.headers?.["retry-after"])
    );
  }
  return result.body as T;
}

/**
 * Calls the same route handlers in-process (tests and the devnet integration run),
 * so the server-side checks are exercised without an HTTP server.
 */
export class InProcessMetadataClient implements CircleMetadataClient {
  constructor(private readonly deps: MetadataDeps) {}

  async register(body: RegisterCircleBody): Promise<void> {
    unwrap(await handleRegister(JSON.parse(JSON.stringify(body)), this.deps));
  }

  async view(vault: string, inviteCode: string): Promise<CircleMetadataView | null> {
    const result = await handleView(vault, { inviteCode }, this.deps);
    return result.status === 404 ? null : unwrap(result);
  }

  async claim(vault: string, body: ClaimBody): Promise<{ verified: boolean }> {
    return unwrap(await handleClaim(vault, JSON.parse(JSON.stringify(body)), this.deps));
  }

  async addInviteCode(vault: string, body: AddInviteCodeBody): Promise<void> {
    unwrap(await handleAddInviteCode(vault, JSON.parse(JSON.stringify(body)), this.deps));
  }

  async rotateInviteCode(vault: string, body: RotateInviteCodeBody): Promise<void> {
    unwrap(await handleAddInviteCode(vault, JSON.parse(JSON.stringify(body)), this.deps, "rotate_code"));
  }

  async privateClaim(vault: string, body: PrivateClaimBody): Promise<void> {
    unwrap(await handlePrivateClaim(vault, JSON.parse(JSON.stringify(body)), this.deps));
  }

  async releaseClaim(vault: string, body: ReleaseClaimBody): Promise<{ released: boolean }> {
    return unwrap(await handleReleaseClaim(vault, JSON.parse(JSON.stringify(body)), this.deps));
  }
}
