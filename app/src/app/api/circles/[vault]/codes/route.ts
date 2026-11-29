import { handleAddInviteCode } from "@/lib/metadata/handlers";
import {
  getMetadataDeps,
  methodNotAllowed,
  notConfigured,
  readJsonBody,
  toResponse,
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
  const deps = await getMetadataDeps();
  if (!deps) return notConfigured();
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  const { vault } = await params;
  return toResponse(await handleAddInviteCode(decodeURIComponent(vault), body, deps));
}
