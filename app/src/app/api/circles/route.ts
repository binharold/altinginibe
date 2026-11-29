import { handleRegister } from "@/lib/metadata/handlers";
import {
  getMetadataDeps,
  methodNotAllowed,
  notConfigured,
  readJsonBody,
  toResponse,
} from "@/lib/metadata/server";

export const dynamic = "force-dynamic";

/** No listing: GET on the collection is refused (red line 4, invite-only). */
export async function GET() {
  return methodNotAllowed();
}

/** Organizer registers name, timezone and invite-code hash (SNIP-12 signed). */
export async function POST(request: Request) {
  const deps = await getMetadataDeps();
  if (!deps) return notConfigured();
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  return toResponse(await handleRegister(body, deps));
}
