import { NextResponse } from "next/server";

function getPaymasterApiKey(): string | null {
  const key = process.env.PAYMASTER_API_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

/**
 * Server-only paymaster status endpoint.
 * Reads PAYMASTER_API_KEY exclusively on the server and never exposes it to clients.
 */
export async function GET() {
  const apiKey = getPaymasterApiKey();
  if (!apiKey) {
    return NextResponse.json(
      {
        configured: false,
        error: "PAYMASTER_API_KEY is not configured; use local mock wallet.",
      },
      { status: 501 }
    );
  }

  return NextResponse.json(
    {
      configured: true,
      mode: "placeholder",
    },
    { status: 200 }
  );
}

/**
 * Server-only paymaster proxy placeholder for Phase 0.
 * Returns 501 when PAYMASTER_API_KEY is unset (or while Phase 0 uses mock wallet).
 * In later phases, this route will attach PAYMASTER_API_KEY as a server header
 * (e.g. `x-paymaster-api-key`) and forward requests to PAYMASTER_URL.
 */
export async function POST() {
  const apiKey = getPaymasterApiKey();
  if (!apiKey) {
    return NextResponse.json(
      {
        error: "PAYMASTER_API_KEY is not configured; falling back to local mock wallet.",
      },
      { status: 501 }
    );
  }

  return NextResponse.json(
    {
      error: "Paymaster proxy forwarding is not implemented in Phase 0.",
    },
    { status: 501 }
  );
}
