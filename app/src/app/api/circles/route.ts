import { handleRegister } from "@/lib/metadata/handlers";
import {
  getMetadataDeps,
  limitMetadataRequest,
  limitVaultWrite,
  methodNotAllowed,
  notConfigured,
  readJsonBody,
  respond,
} from "@/lib/metadata/server";

export const dynamic = "force-dynamic";

/** No listing: GET on the collection is refused (red line 4, invite-only). */
export async function GET() {
  return methodNotAllowed();
}

/** Organizer registers name, timezone and invite-code hash (SNIP-12 signed). */
export async function POST(request: Request) {
  // Per-IP limit before reading anything; the per-vault limit needs the body's vault.
  const byIp = await limitMetadataRequest(request, "write");
  if (byIp) return byIp;
  const deps = await getMetadataDeps();
  if (!deps) return notConfigured();
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  const vault = body && typeof body === "object" ? (body as { vault?: unknown }).vault : undefined;
  const byVault = await limitVaultWrite(vault);
  if (byVault) return byVault;
  return respond(() => handleRegister(body, deps));
}
