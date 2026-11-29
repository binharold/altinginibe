import {
  MetadataError,
  type AddInviteCodeBody,
  type CircleMetadataClient,
  type CircleMetadataView,
  type ClaimBody,
  type RegisterCircleBody,
} from "./types";

/** Browser client for the /api/circles routes (same origin by default). */
export class HttpMetadataClient implements CircleMetadataClient {
  constructor(private readonly baseUrl = "") {}

  private async post<T>(path: string, body: unknown): Promise<{ status: number; json: T }> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const json = (await res.json().catch(() => ({}))) as T;
    return { status: res.status, json };
  }

  async register(body: RegisterCircleBody): Promise<void> {
    const { status, json } = await this.post<{ error?: string }>("/api/circles", body);
    if (status !== 200) throw new MetadataError(status, json.error ?? "Register failed");
  }

  async view(vault: string, inviteCode: string): Promise<CircleMetadataView | null> {
    const { status, json } = await this.post<CircleMetadataView & { error?: string }>(
      `/api/circles/${encodeURIComponent(vault)}/view`,
      { inviteCode }
    );
    if (status === 404) return null;
    if (status !== 200) throw new MetadataError(status, json.error ?? "View failed");
    return json;
  }

  async claim(vault: string, body: ClaimBody): Promise<{ verified: boolean }> {
    const { status, json } = await this.post<{ verified?: boolean; error?: string }>(
      `/api/circles/${encodeURIComponent(vault)}/claims`,
      body
    );
    if (status !== 200) throw new MetadataError(status, json.error ?? "Claim failed");
    return { verified: Boolean(json.verified) };
  }

  async addInviteCode(vault: string, body: AddInviteCodeBody): Promise<void> {
    const { status, json } = await this.post<{ error?: string }>(
      `/api/circles/${encodeURIComponent(vault)}/codes`,
      body
    );
    if (status !== 200) throw new MetadataError(status, json.error ?? "Adding the invite code failed");
  }
}
