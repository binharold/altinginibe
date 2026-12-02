// Netlify is the only hosting platform: the build-time marker plus the request-bound meta header
// our own edge function (netlify/edge-functions/country-gate.ts) hands to the server functions.
import {
  HOSTING_PLATFORM_ENV,
  NETLIFY_EDGE_META_HEADER,
  NETLIFY_REQUEST_ID_HEADER,
} from "../../hostingPlatform";

export const NETLIFY_ENV = { [HOSTING_PLATFORM_ENV]: "netlify" } as const;
export const NETLIFY_PROD_ENV = { NODE_ENV: "production", [HOSTING_PLATFORM_ENV]: "netlify" } as const;

const REQUEST_ID = "01JTESTNETLIFYREQUEST";

/** Headers of a request that passed our Netlify edge function with this client IP and country. */
export function netlifyEdgeHeaders(
  fields: { ip?: string; country?: string },
  requestID = REQUEST_ID
): Record<string, string> {
  return {
    [NETLIFY_REQUEST_ID_HEADER]: requestID,
    [NETLIFY_EDGE_META_HEADER]: JSON.stringify({ requestID, country: fields.country ?? "", ip: fields.ip ?? "" }),
  };
}
