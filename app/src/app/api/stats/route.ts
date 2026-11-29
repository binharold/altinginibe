import { handleStatsGet } from "@/lib/stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public aggregate on-chain stats endpoint (R7 8c).
 * Returns ONLY aggregate totals — never circle lists, names, or addresses (Red Line 4).
 */
export async function GET(request: Request) {
  return handleStatsGet(request);
}
