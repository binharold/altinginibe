import { handleAddInviteCode } from "@/lib/metadata/handlers";
import {
  decodeVaultParam,
  getMetadataDeps,
  limitMetadataRequest,
  methodNotAllowed,
  notConfigured,
  readJsonBody,
  respond,
} from "@/lib/metadata/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return methodNotAllowed();
}

/** Organizer adds another invite code (second device). SNIP-12 signed by vault.organizer(). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ vault: string }> }
) {
  const { vault } = await params;
  const decoded = decodeVaultParam(vault);
  const limited = await limitMetadataRequest(request, "write", decoded);
  if (limited) return limited;
  const deps = await getMetadataDeps();
  if (!deps) return notConfigured();
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  return respond(() => handleAddInviteCode(decoded, body, deps));
}
