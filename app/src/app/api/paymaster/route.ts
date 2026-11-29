import {
  getPaymasterClientKey,
  handlePaymasterGet,
  handlePaymasterPost,
} from "@/lib/paymasterHandler";
import {
  clientBucketId,
  enforceRateLimit,
  OVERALL_ID,
  PAYMASTER_OVERALL,
  PAYMASTER_PER_IP,
} from "@/lib/rateLimit";

/**
 * Server-only paymaster status endpoint.
 * Returns only `{ sponsored: boolean }` without leaking env var names or secrets (A-16).
 */
export async function GET() {
  return handlePaymasterGet();
}

/**
 * Server-only paymaster proxy route (A-03).
 * First the shared (Redis-backed, cross-instance) limit per trusted client IP plus an
 * overall cap (R7 D-1); then handlePaymasterPost, which keeps its own per-instance limits
 * and enforces body size, JSON-RPC method allowlist, factory/is_circle/selector allowlist,
 * and secret redaction.
 */
export async function POST(request: Request) {
  const limited = await enforceRateLimit(
    [
      { rule: PAYMASTER_PER_IP, id: clientBucketId(getPaymasterClientKey(request)) },
      { rule: PAYMASTER_OVERALL, id: OVERALL_ID },
    ],
    { error: "Too many paymaster requests. Please try again shortly." }
  );
  if (limited) return limited;
  return handlePaymasterPost(request);
}
