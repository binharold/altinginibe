// Server-only module: imported exclusively by route handlers under app/api/circles.
import { promises as fs } from "node:fs";
import { NextResponse } from "next/server";
import { readChainConfig } from "../chain/config";
import { createGuardedChainRpc } from "../chain/rpc";
import { seedFromManifest, type DemoManifest, type HandlerResult, type MetadataDeps } from "./handlers";
import { MetadataStoreError } from "./redisStore";
import { createMetadataStore } from "./storeConfig";
import { runtimeEnv } from "../hostingPlatform";

export const METADATA_MAX_BODY_BYTES = 4_096;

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
    const config = readChainConfig(process.env);
    if (!config) return null;
    const deps: MetadataDeps = {
      config,
      rpc: createGuardedChainRpc(config),
      store: createMetadataStore(runtimeEnv()),
    };
    cached = { deps, seeded: seed(deps) };
  }
  await cached.seeded;
  return cached.deps;
}

export async function readJsonBody(request: Request): Promise<unknown | Response> {
  const declared = Number.parseInt(request.headers.get("content-length") ?? "", 10);
  if (Number.isFinite(declared) && declared > METADATA_MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Body too large." }, { status: 413 });
  }
  const text = await request.text().catch(() => null);
  if (text === null) return NextResponse.json({ error: "Unreadable body." }, { status: 400 });
  if (Buffer.byteLength(text, "utf8") > METADATA_MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Body too large." }, { status: 413 });
  }
  try {
    return JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Malformed JSON." }, { status: 400 });
  }
}

export function toResponse(result: HandlerResult): Response {
  return NextResponse.json(result.body, {
    status: result.status,
    headers: { "cache-control": "no-store" },
  });
}

/**
 * Runs a handler and maps store failures to 503. Unconfigured store (Vercel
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
        { status: 503, headers: { "cache-control": "no-store" } }
      );
    }
    throw err;
  }
}

export function notConfigured(): Response {
  return NextResponse.json(
    { error: "Circle metadata is not available in this mode." },
    { status: 503, headers: { "cache-control": "no-store" } }
  );
}

export function decodeVaultParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export function methodNotAllowed(): Response {
  // There is deliberately no listing or search endpoint (red line 4).
  return NextResponse.json(
    { error: "Method not allowed." },
    { status: 405, headers: { allow: "POST", "cache-control": "no-store" } }
  );
}
