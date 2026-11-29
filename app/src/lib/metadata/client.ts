import {
  MetadataError,
  MetadataTransportError,
  type MetadataErrorCode,
  type AddInviteCodeBody,
  type CircleMetadataClient,
  type CircleMetadataView,
  type ClaimBody,
  type RegisterCircleBody,
} from "./types";

/**
 * Messages used when an error response has no JSON `error` field. Some hosts replace the
 * route's JSON error body: the Netlify Next.js adapter was seen serving the HTML not-found
 * page for a JSON 404 (docs/notes/netlify-local-smoke.md, F1). The status code still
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

const KNOWN_CODES: ReadonlySet<string> = new Set<MetadataErrorCode>(["NAME_TAKEN"]);

/** The server's machine-readable `code`, only if it is one the app knows. */
export function metadataErrorCode(json: unknown): MetadataErrorCode | undefined {
  const code = json && typeof json === "object" ? (json as { code?: unknown }).code : undefined;
  return typeof code === "string" && KNOWN_CODES.has(code) ? (code as MetadataErrorCode) : undefined;
}

function toError(status: number, json: unknown, fallback: string): MetadataError {
  return new MetadataError(status, metadataErrorMessage(status, json, fallback), metadataErrorCode(json));
}

/** Browser client for the /api/circles routes (same origin by default). */
export class HttpMetadataClient implements CircleMetadataClient {
  constructor(private readonly baseUrl = "") {}

  private async post<T>(path: string, body: unknown): Promise<{ status: number; json: T }> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
      });
    } catch (err) {
      // XCF-5: tag transport failures here so only these count as retryable network errors.
      throw new MetadataTransportError(undefined, { cause: err });
    }
    // A non-JSON body (for example an HTML error page from the host) parses to {}.
    const json = (await res.json().catch(() => ({}))) as T;
    return { status: res.status, json };
  }

  async register(body: RegisterCircleBody): Promise<void> {
    const { status, json } = await this.post<{ error?: string }>("/api/circles", body);
    if (status !== 200) {
      throw toError(status, json, "Register failed");
    }
  }

  async view(vault: string, inviteCode: string): Promise<CircleMetadataView | null> {
    const { status, json } = await this.post<CircleMetadataView & { error?: string }>(
      `/api/circles/${encodeURIComponent(vault)}/view`,
      { inviteCode }
    );
    if (status === 404) return null;
    if (status !== 200) {
      throw toError(status, json, "View failed");
    }
    return json;
  }

  async claim(vault: string, body: ClaimBody): Promise<{ verified: boolean }> {
    const { status, json } = await this.post<{ verified?: boolean; error?: string }>(
      `/api/circles/${encodeURIComponent(vault)}/claims`,
      body
    );
    if (status !== 200) {
      throw toError(status, json, "Claim failed");
    }
    return { verified: Boolean(json.verified) };
  }

  async addInviteCode(vault: string, body: AddInviteCodeBody): Promise<void> {
    const { status, json } = await this.post<{ error?: string }>(
      `/api/circles/${encodeURIComponent(vault)}/codes`,
      body
    );
    if (status !== 200) {
      throw toError(status, json, "Adding the invite code failed");
    }
  }
}
