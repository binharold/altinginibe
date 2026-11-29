import { handleView } from "@/lib/metadata/handlers";
import {
  decodeVaultParam,
  getMetadataDeps,
  methodNotAllowed,
  notConfigured,
  readJsonBody,
  respond,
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
  return respond(() => handleView(decodeVaultParam(vault), body, deps));
}
