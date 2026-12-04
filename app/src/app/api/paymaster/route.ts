import {
  getPaymasterClientKey,
  handlePaymasterGet,
  handlePaymasterPost,
} from "@/lib/paymasterHandler";
import { clientBucketId, enforceRateLimit, PAYMASTER_PER_IP } from "@/lib/rateLimit";

/**
 * Server-only paymaster status endpoint.
 * Returns only `{ sponsored: boolean }` without leaking env var names or secrets (A-16).
 */
export async function GET() {
  return handlePaymasterGet();
}

/**
 * Server-only paymaster proxy route (A-03).
 * First the shared (Redis-backed, cross-instance) limit per trusted client IP (R7 D-1); then
 * handlePaymasterPost, which keeps its own per-instance limits and enforces body size, JSON-RPC
 * method allowlist, factory/is_circle/selector allowlist, and secret redaction. The overall cap
 * (PAYMASTER_OVERALL) is counted inside the handler, only for requests that passed the policy
 * (2026-12-04 audit F-A), so junk requests from many IPs cannot lock everyone out.
 */
export async function POST(request: Request) {
  const limited = await enforceRateLimit(
    [{ rule: PAYMASTER_PER_IP, id: clientBucketId(getPaymasterClientKey(request)) }],
    { error: "Too many paymaster requests. Please try again shortly." }
  );
  if (limited) return limited;
  return handlePaymasterPost(request);
}
