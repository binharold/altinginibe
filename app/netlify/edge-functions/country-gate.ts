// Netlify Edge Function (Deno). Declared in the repo-root netlify.toml for "/*".
// Enforces the regional gate with Netlify's platform geo (`context.geo`) and passes the
// request-bound country + client IP to the server functions. Logic: src/lib/netlifyEdgeGate.ts.
import {
  handleNetlifyEdgeRequest,
  type NetlifyEdgeContext,
} from "../../src/lib/netlifyEdgeGate.ts";

// Netlify's global in the edge runtime (docs.netlify.com/build/edge-functions/api/).
declare const Netlify: { env: { get(name: string): string | undefined } };

export default function countryGate(request: Request, context: NetlifyEdgeContext) {
  return handleNetlifyEdgeRequest(request, context, (name) => Netlify.env.get(name));
}
