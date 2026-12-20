import {
  MetadataError,
  MetadataTransportError,
  type MetadataErrorCode,
  type AddInviteCodeBody,
  type CircleMetadataClient,
  type CircleMetadataView,
  type ClaimBody,
  type PrivateClaimBody,
  type RegisterCircleBody,
  type ReleaseClaimBody,
  type RotateInviteCodeBody,
} from "./types";

/**
 * Messages used when an error response has no JSON `error` field. Some hosts replace the
 * route's JSON error body: the Netlify Next.js adapter was seen serving the HTML not-found
 * page for a JSON 404 (docs/archive/notes/netlify-local-smoke-2026-11-29.md, F1). The status code still
 * arrives, so the client keeps the server's meaning instead of a generic failure.
 */
const STATUS_MESSAGES: Readonly<Record<number, string>> = {
  404: "Not found.",
  413: "Body too large.",
  429: "Too many requests. Try again later.",
  // Same text as BLOCKED_API_ERROR (countryBlock.ts, server-side; a test keeps them equal).
  451: "Service unavailable in your region.",
  503: "Circle metadata is temporarily unavailable.",
};

/** Server message if the body carries one, else a status-based message, else the fallback. */
export function metadataErrorMessage(status: number, json: unknown, fallback: string): string {
  const error = json && typeof json === "object" ? (json as { error?: unknown }).error : undefined;
  if (typeof error === "string" && error.trim()) return error;
  return STATUS_MESSAGES[status] ?? fallback;
}

const KNOWN_CODES: ReadonlySet<string> = new Set<MetadataErrorCode>(["NAME_TAKEN", "UNVERIFIED_CAP"]);

/** The server's machine-readable `code`, only if it is one the app knows. */
export function metadataErrorCode(json: unknown): MetadataErrorCode | undefined {
  const code = json && typeof json === "object" ? (json as { code?: unknown }).code : undefined;
  return typeof code === "string" && KNOWN_CODES.has(code) ? (code as MetadataErrorCode) : undefined;
}

/** This app's rate limit responses send Retry-After as integer seconds. */
export function metadataRetryAfter(value: string | null | undefined): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) ? seconds : undefined;
}

/** Upper bound on one metadata request, so a stalled server cannot hang a join (R12 F-07). */
export const METADATA_HTTP_TIMEOUT_MS = 15_000;

/** Fixed message when POST /private-claims returns HTTP 200 without an explicit { ok: true } ack. */
const PRIVATE_CLAIM_UNCONFIRMED = "Private claim was not confirmed by the server.";

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Every error keeps the server's Retry-After, so callers can wait it out (R12 F-07). */
function toError(status: number, json: unknown, fallback: string, retryAfterSeconds?: number): MetadataError {
  return new MetadataError(
    status,
    metadataErrorMessage(status, json, fallback),
    metadataErrorCode(json),
    retryAfterSeconds
  );
}

/** Response header with the metadata server's clock in UNIX seconds (R8 round 3 F4). */
export const SERVER_TIME_HEADER = "x-server-time";

/** Largest accepted |server clock - device clock|; larger offsets are clamped (one day). */
export const MAX_SERVER_OFFSET_SECONDS = 86_400;

/**
 * Server clock minus device clock in whole seconds from an X-Server-Time value, or null
 * when the header is missing or not a positive integer. The result is clamped to
 * +/- MAX_SERVER_OFFSET_SECONDS.
 */
export function serverOffsetFromHeader(value: string | null | undefined, deviceNowSeconds: number): number | null {
  if (typeof value !== "string" || !/^\s*\d{1,12}\s*$/.test(value)) return null;
  const serverNow = Number(value.trim());
  if (!Number.isSafeInteger(serverNow) || serverNow <= 0 || !Number.isFinite(deviceNowSeconds)) return null;
  const offset = serverNow - Math.floor(deviceNowSeconds);
  return Math.max(-MAX_SERVER_OFFSET_SECONDS, Math.min(MAX_SERVER_OFFSET_SECONDS, offset));
}

/** Browser client for the /api/circles routes (same origin by default). */
export class HttpMetadataClient implements CircleMetadataClient {
  /** Last valid server clock offset (R8 round 3 F4); null until a response carried one. */
  private offsetSeconds: number | null = null;

  constructor(
    private readonly baseUrl = "",
    private readonly deviceNow: () => number = () => Date.now() / 1000
  ) {}

  /** Server clock minus device clock in seconds, or null while unknown (R8 round 3 F4). */
  serverOffsetSeconds(): number | null {
    return this.offsetSeconds;
  }

  private async post<T>(path: string, body: unknown, method: "POST" | "PATCH" = "POST"): Promise<{ status: number; json: T; retryAfterSeconds?: number }> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(METADATA_HTTP_TIMEOUT_MS),
      });
    } catch (err) {
      // XCF-5: tag transport failures here so only these count as retryable network errors.
      throw new MetadataTransportError(undefined, { cause: err });
    }
    // F4: every response (success, 4xx, 5xx) may carry the server clock; garbage is ignored.
    const offset = serverOffsetFromHeader(res.headers?.get?.(SERVER_TIME_HEADER), this.deviceNow());
    if (offset !== null) this.offsetSeconds = offset;
    // A non-JSON body (for example an HTML error page from the host) parses to {}.
    const json = (await res.json().catch(() => ({}))) as T;
    const retryAfterSeconds = metadataRetryAfter(res.headers?.get?.("retry-after"));
    return { status: res.status, json, retryAfterSeconds };
  }

  async register(body: RegisterCircleBody): Promise<void> {
    const { status, json, retryAfterSeconds } = await this.post<{ error?: string }>("/api/circles", body);
    if (status !== 200) {
      throw toError(status, json, "Register failed", retryAfterSeconds);
    }
  }

  async view(vault: string, inviteCode: string): Promise<CircleMetadataView | null> {
    const { status, json, retryAfterSeconds } = await this.post<CircleMetadataView & { error?: string }>(
      `/api/circles/${encodeURIComponent(vault)}/view`,
      { inviteCode }
    );
    if (status === 404) return null;
    if (status !== 200) {
      throw toError(status, json, "View failed", retryAfterSeconds);
    }
    return json;
  }

  async claim(vault: string, body: ClaimBody): Promise<{ verified: boolean }> {
    const { status, json, retryAfterSeconds } = await this.post<unknown>(
      `/api/circles/${encodeURIComponent(vault)}/claims`,
      body
    );
    if (status !== 200) {
      throw toError(status, json, "Claim failed", retryAfterSeconds);
    }
    return { verified: isJsonObject(json) && json.verified === true };
  }

  async addInviteCode(vault: string, body: AddInviteCodeBody): Promise<void> {
    const { status, json, retryAfterSeconds } = await this.post<{ error?: string }>(
      `/api/circles/${encodeURIComponent(vault)}/codes`,
      body
    );
    if (status !== 200) {
      throw toError(status, json, "Adding the invite code failed", retryAfterSeconds);
    }
  }

  async rotateInviteCode(vault: string, body: RotateInviteCodeBody): Promise<void> {
    const { status, json, retryAfterSeconds } = await this.post<{ error?: string }>(
      `/api/circles/${encodeURIComponent(vault)}/codes`,
      body,
      "PATCH"
    );
    if (status !== 200) {
      throw toError(status, json, "Replacing the invite code failed", retryAfterSeconds);
    }
  }

  /** Drops a name the chain shows as stale (G1). The server checks the chain itself. */
  async releaseClaim(vault: string, body: ReleaseClaimBody): Promise<{ released: boolean }> {
    const { status, json, retryAfterSeconds } = await this.post<unknown>(
      `/api/circles/${encodeURIComponent(vault)}/claims/release`,
      body
    );
    if (status !== 200) {
      throw toError(status, json, "Releasing the name failed", retryAfterSeconds);
    }
    return { released: isJsonObject(json) && json.released === true };
  }

  /** Private mode (beta): unsigned name claim for a STRK20 shadow account. */
  async privateClaim(vault: string, body: PrivateClaimBody): Promise<void> {
    const payload: PrivateClaimBody = {
      address: body.address,
      commitment: body.commitment,
      inviteCode: body.inviteCode,
      displayName: body.displayName,
      joinTx: body.joinTx,
      claimSecret: body.claimSecret,
    };
    const { status, json, retryAfterSeconds } = await this.post<unknown>(
      `/api/circles/${encodeURIComponent(vault)}/private-claims`,
      payload
    );
    if (status !== 200) {
      throw toError(status, json, "Private claim failed", retryAfterSeconds);
    }
    if (!isJsonObject(json) || json.ok !== true) {
      throw new MetadataError(status, PRIVATE_CLAIM_UNCONFIRMED);
    }
  }
}
