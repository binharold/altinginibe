import { handleView } from "@/lib/metadata/handlers";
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

/** Invite holders read circle metadata. The code goes in the body, never in the URL. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ vault: string }> }
) {
  const deps = await getMetadataDeps();
  if (!deps) return notConfigured();
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  const { vault } = await params;
  return toResponse(await handleView(decodeURIComponent(vault), body, deps));
}
