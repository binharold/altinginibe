import {
  handlePaymasterGet,
  handlePaymasterPost,
} from "@/lib/paymasterHandler";

/**
 * Server-only paymaster status endpoint.
 * Returns only `{ sponsored: boolean }` without leaking env var names or secrets (A-16).
 */
export async function GET() {
  return handlePaymasterGet();
}

/**
 * Server-only paymaster proxy route (A-03).
 * Delegates to handlePaymasterPost which enforces body size, rate limits,
 * JSON-RPC method allowlist, factory/is_circle/selector allowlist, and secret redaction.
 */
export async function POST(request: Request) {
  return handlePaymasterPost(request);
}
