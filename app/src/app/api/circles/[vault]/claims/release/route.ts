import { handleReleaseClaim } from "@/lib/metadata/handlers";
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
 * Drops the name of an address the chain shows as neither a member nor pending (after a
 * rejection, a removal or a leave while Forming). Unsigned; the server checks the chain itself.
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
  return respond(() => handleReleaseClaim(decoded, body, deps));
}
