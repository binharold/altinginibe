// Server-only module: imported exclusively by route handlers under app/api/circles.
import { promises as fs } from "node:fs";
import { NextResponse } from "next/server";
import { readChainConfig } from "../chain/config";
import { createGuardedChainRpc } from "../chain/rpc";
import { seedFromManifest, type DemoManifest, type HandlerResult, type MetadataDeps } from "./handlers";
import { MetadataStoreError } from "./redisStore";
import { createMetadataStore } from "./storeConfig";
import { runtimeEnv } from "../hostingPlatform";
import { normalizeFelt } from "../chain/config";
import { getPaymasterClientKey } from "../paymasterHandler";
import {
  clientBucketId,
  enforceRateLimit,
  getRateLimiter,
  METADATA_ORGANIZER_PER_VAULT,
  METADATA_PRIVATE_CLAIM_PER_VAULT,
  METADATA_RELEASE_PER_ACCOUNT,
  METADATA_VIEW_PER_IP,
  METADATA_VIEW_PER_VAULT,
  METADATA_WRITE_PER_ACCOUNT,
  METADATA_WRITE_PER_IP,
  METADATA_WRITE_PER_VAULT,
  type RateLimiter,
} from "../rateLimit";
import type { VaultLimitKind } from "./handlers";
import { readBoundedBody } from "../requestBody";
import { isPrivateModeEnabled, strk20InfrastructureFor } from "../strk20/config";
import { MAX_INVITE_TICKET_BYTES } from "../contract/inviteTicket";
import { MAX_SIGNATURE_JSON_BYTES } from "../signatureLimits";

/**
 * 4 KB for the fields plus room for a maximal signature (MAX_ACCOUNT_SIGNATURE_FELTS full felts),
 * so a long passkey or session signature is checked, not cut off as 413 (Bulgu 2).
 */
export const METADATA_MAX_BODY_BYTES = 4_096 + MAX_SIGNATURE_JSON_BYTES;

/**
 * V2 invite-ticket register carries both the organizer's request signature and the signed
 * invite ticket (up to MAX_INVITE_TICKET_BYTES), so /api/circles allows room for both when
 * NEXT_PUBLIC_INVITE_TICKETS=1 while other metadata routes keep the tighter single-signature cap.
 */
export const METADATA_REGISTER_TICKET_MAX_BODY_BYTES =
  METADATA_MAX_BODY_BYTES + MAX_INVITE_TICKET_BYTES;

let cached: { deps: MetadataDeps; seeded: Promise<void> } | null = null;

async function seed(deps: MetadataDeps): Promise<void> {
  const file = process.env.OFFCHAIN_SEED_FILE?.trim();
  if (!file || deps.config.network !== "devnet") return;
  try {
    const manifest = JSON.parse(await fs.readFile(file, "utf8")) as DemoManifest;
    await seedFromManifest(manifest, deps.store, deps.config.network);
  } catch (err) {
    console.error("OFFCHAIN_SEED_FILE could not be loaded:", (err as Error).message);
  }
}

/** Server-side dependencies, or null when the chain is not configured (mock mode). */
export async function getMetadataDeps(): Promise<MetadataDeps | null> {
  if (!cached) {
    let config;
    try {
      config = readChainConfig(process.env);
    } catch {
      return null;
    }
    if (!config) return null;
    const deps: MetadataDeps = {
      config,
      rpc: createGuardedChainRpc(config),
      store: createMetadataStore(runtimeEnv()),
      // STRK20 private mode (beta): the private-claim route stays 404 unless it is on.
      strk20: isPrivateModeEnabled(process.env) ? strk20InfrastructureFor(config.network) : null,
      limitVault: (kind, vault, subject) => limitVault(kind, vault, { subject }),
    };
    cached = { deps, seeded: seed(deps) };
  }
  await cached.seeded;
  return cached.deps;
}

/**
 * X-Server-Time header (R8 round 3 F4): this server's clock in UNIX seconds, so the
 * client can sign issued_at within SIGNATURE_MAX_FUTURE_SKEW_SECONDS even when the
 * device clock runs fast. Public information; carries nothing about the request.
 */
export function serverTimeHeader(nowMs: number = Date.now()): Record<string, string> {
  return { "x-server-time": String(Math.floor(nowMs / 1000)) };
}

export async function readJsonBody(
  request: Request,
  maxBytes: number = METADATA_MAX_BODY_BYTES
): Promise<unknown | Response> {
  const headers = { ...serverTimeHeader(), "cache-control": "no-store" };
  const body = await readBoundedBody(request, maxBytes);
  if (body.kind === "tooLarge") {
    return NextResponse.json({ error: "Body too large." }, { status: 413, headers });
  }
  if (body.kind === "timedOut") {
    return NextResponse.json({ error: "Request body timed out." }, { status: 408, headers });
  }
  if (body.kind === "unreadable") {
    return NextResponse.json({ error: "Unreadable body." }, { status: 400, headers });
  }
  try {
    return JSON.parse(body.text);
  } catch {
    return NextResponse.json({ error: "Malformed JSON." }, { status: 400, headers });
  }
}

export function toResponse(result: HandlerResult): Response {
  return NextResponse.json(result.body, {
    status: result.status,
    headers: { ...result.headers, ...serverTimeHeader(), "cache-control": "no-store" },
  });
}

/**
 * Runs a handler and maps store failures to 503. Unconfigured store (Netlify
 * without Redis) -> "metadata store not configured"; Redis errors -> generic
 * "metadata store unavailable". Store error messages never hold the token.
 */
export async function respond(run: () => Promise<HandlerResult>): Promise<Response> {
  try {
    return toResponse(await run());
  } catch (err) {
    if (err instanceof MetadataStoreError) {
      console.error(err.message);
      return NextResponse.json(
        { error: err.publicMessage },
        { status: 503, headers: { ...serverTimeHeader(), "cache-control": "no-store" } }
      );
    }
    throw err;
  }
}

export function notConfigured(): Response {
  return NextResponse.json(
    { error: "Circle metadata is not available in this mode." },
    { status: 503, headers: { ...serverTimeHeader(), "cache-control": "no-store" } }
  );
}

/**
 * Per-IP part of the shared rate limit for every POST under /api/circles/** (R7 O-1).
 * Runs before any body, RPC or store work. The IP is the platform's trusted value
 * (getPaymasterClientKey: Netlify edge-bound IP, else the shared bucket);
 * IPv6 clients are bucketed per /64. Returns a 429 response or null.
 */
export async function limitMetadataRequest(
  request: Request,
  kind: "write" | "view",
  options: { limiter?: RateLimiter; env?: Record<string, string | undefined>; nowMs?: number } = {}
): Promise<Response | null> {
  const ip = metadataClientId(request, options.env);
  const rule = kind === "write" ? METADATA_WRITE_PER_IP : METADATA_VIEW_PER_IP;
  const limited = await enforceRateLimit([{ rule, id: ip }], { limiter: options.limiter, nowMs: options.nowMs });
  if (limited) {
    try {
      for (const [k, v] of Object.entries(serverTimeHeader())) limited.headers.set(k, v);
    } catch {
      // Immutable headers: the client simply keeps its previous offset.
    }
  }
  return limited;
}

/** The client's rate-limit id: the trusted platform IP (IPv6 per /64), else the shared bucket. */
export function metadataClientId(request: Request, env?: Record<string, string | undefined>): string {
  return clientBucketId(getPaymasterClientKey(request, env ?? runtimeEnv()));
}

const VAULT_RULES = {
  organizer: METADATA_ORGANIZER_PER_VAULT,
  claim: METADATA_WRITE_PER_VAULT,
  claimAccount: METADATA_WRITE_PER_ACCOUNT,
  releaseAccount: METADATA_RELEASE_PER_ACCOUNT,
  privateClaim: METADATA_PRIVATE_CLAIM_PER_VAULT,
  view: METADATA_VIEW_PER_VAULT,
} as const;

/**
 * Per-vault part of the shared rate limit, called by the handlers (MetadataDeps.limitVault)
 * only after the checks that tie the request to the circle passed: organizer writes after the
 * organizer signature, claims after the signature check (2026-12-04 audit, finding 4), views
 * after the invite code matched. `subject` narrows the bucket to (vault, subject): an account
 * for claimAccount and releaseAccount, a client id for views. Returns Retry-After seconds or null.
 */
export async function limitVault(
  kind: VaultLimitKind,
  vault: string,
  options: { limiter?: RateLimiter; nowMs?: number; subject?: string } = {}
): Promise<number | null> {
  const base = normalizeFelt(vault);
  const id = options.subject ? `${base}:${options.subject}` : base;
  const result = await (options.limiter ?? getRateLimiter()).consume(
    [{ rule: VAULT_RULES[kind], id }],
    options.nowMs
  );
  return result.allowed ? null : result.retryAfterSeconds;
}

export function decodeVaultParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export function methodNotAllowed(allow = "POST"): Response {
  // There is deliberately no listing or search endpoint (red line 4).
  return NextResponse.json(
    { error: "Method not allowed." },
    { status: 405, headers: { allow, ...serverTimeHeader(), "cache-control": "no-store" } }
  );
}
