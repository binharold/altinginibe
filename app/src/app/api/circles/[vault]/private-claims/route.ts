import { handlePrivateClaim } from "@/lib/metadata/handlers";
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

/**
 * Private mode (beta): unsigned display-name claim for a STRK20 shadow account. Answers
 * 404 unless NEXT_PUBLIC_PRIVATE_MODE=1 on this deployment (handlePrivateClaim).
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ vault: string }> }
) {
  const { vault } = await params;
  const decoded = decodeVaultParam(vault);
  const limited = await limitMetadataRequest(request, "write");
  if (limited) return limited;
  const deps = await getMetadataDeps();
  if (!deps) return notConfigured();
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  return respond(() => handlePrivateClaim(decoded, body, deps));
}
