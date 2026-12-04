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
  return methodNotAllowed("POST, PATCH");
}

/** Organizer adds another invite code (second device). SNIP-12 signed by vault.organizer(). */
type RouteContext = { params: Promise<{ vault: string }> };

export function POST(request: Request, context: RouteContext) {
  return updateInviteCode(request, context, "add_code");
}

export function PATCH(request: Request, context: RouteContext) {
  return updateInviteCode(request, context, "rotate_code");
}

async function updateInviteCode(
  request: Request,
  { params }: RouteContext,
  action: "add_code" | "rotate_code"
) {
  const { vault } = await params;
  const decoded = decodeVaultParam(vault);
  const limited = await limitMetadataRequest(request, "write");
  if (limited) return limited;
  const deps = await getMetadataDeps();
  if (!deps) return notConfigured();
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  return respond(() => handleAddInviteCode(decoded, body, deps, action));
}
