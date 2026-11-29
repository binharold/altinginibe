import { NextResponse } from "next/server";
import { readChainConfig, type ChainConfig } from "./chain/config";
import { createGuardedChainRpc, type ChainRpc } from "./chain/rpc";
import { readVaultContribution, verifyVaultPin } from "./chain/vaultPin";
import {
  resolveFactoryAddress,
  resolveTestnetUsdcAddress,
} from "./contract/network";
import { circleService } from "./mock";
import {
  InMemoryRateLimiter,
  PAYMASTER_MAX_BODY_BYTES,
  redactSecrets,
  validatePaymasterRequest,
  type PaymasterPolicyDeps,
} from "./paymasterPolicy";

const defaultRateLimiter = new InMemoryRateLimiter();

function getPaymasterApiKey(): string | null {
  const key = process.env.PAYMASTER_API_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

function getPaymasterUrl(): string | null {
  const url = process.env.PAYMASTER_URL?.trim();
  return url && url.length > 0 ? url : null;
}

type Env = Record<string, string | undefined>;

export const SHARED_RATE_LIMIT_KEY = "shared";

/**
 * Detects Vercel deployment the same way as metadata/storeConfig.ts.
 * Forwarding headers are only trusted when running behind Vercel's edge network.
 */
export function isRunningOnVercel(env: Env = process.env): boolean {
  return Boolean(env.VERCEL?.trim() || env.VERCEL_ENV?.trim());
}

/**
 * Resolves the rate-limit bucket key for a paymaster request (F2R-09).
 * - On Vercel: uses platform-overwritten `x-forwarded-for` (first entry) or `x-real-ip`
 *   (https://vercel.com/docs/headers/request-headers), falling back to the shared bucket.
 * - Off Vercel: ignores all client-supplied forwarding headers and fails closed into one
 *   shared bucket so clients cannot mint fresh buckets by spoofing headers.
 */
export function getPaymasterClientKey(
  request: Request,
  env: Env = process.env
): string {
  if (!isRunningOnVercel(env)) {
    return SHARED_RATE_LIMIT_KEY;
  }
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return SHARED_RATE_LIMIT_KEY;
}

/** On-chain policy reads: full vault pin check and exact contribution from vault.config(). */
export function createChainPolicyDeps(config: ChainConfig, rpc: ChainRpc): PaymasterPolicyDeps {
  return {
    factoryAddress: config.factoryAddress,
    usdcTokenAddress: config.tokenAddress,
    isCircle: async (vault) =>
      (await verifyVaultPin(rpc, config, vault).catch(() => ({ ok: false }))).ok,
    getVaultContribution: (vault) => readVaultContribution(rpc, vault).catch(() => null),
  };
}

/**
 * Policy dependencies. Mock mode keeps the simulated store. Chain modes read the
 * chain: a vault qualifies only if it passes the full pin check (pinned class
 * hash, factory.is_circle, factory() and token()), and the approve amount must
 * equal vault.config().contribution. A chain mode without configuration
 * sponsors nothing (fail closed).
 */
export function getDefaultPolicyDeps(
  env: Record<string, string | undefined> = process.env
): PaymasterPolicyDeps {
  const mode = env.NEXT_PUBLIC_WALLET_MODE?.trim().toLowerCase() || "mock";
  if (mode !== "mock") {
    let config = null;
    try {
      config = readChainConfig(env);
    } catch {
      config = null;
    }
    if (!config) {
      return {
        factoryAddress: "0x0",
        usdcTokenAddress: "0x0",
        isCircle: async () => false,
        getVaultContribution: async () => null,
      };
    }
    return createChainPolicyDeps(config, createGuardedChainRpc(config));
  }
  return {
    factoryAddress: resolveFactoryAddress(),
    usdcTokenAddress: resolveTestnetUsdcAddress(),
    isCircle: (vault) => circleService.isCircle(vault),
    getVaultContribution: async (vault) => {
      const details = await circleService.getCircle(vault);
      return details ? BigInt(details.circle.contribution) : null;
    },
  };
}

export function resetPaymasterRateLimiter(): void {
  defaultRateLimiter.reset();
}

export function handlePaymasterGet() {
  const sponsored = Boolean(getPaymasterApiKey() && getPaymasterUrl());
  return NextResponse.json({ sponsored }, { status: 200 });
}

export async function handlePaymasterPost(
  request: Request,
  deps: PaymasterPolicyDeps = getDefaultPolicyDeps(),
  limiter: InMemoryRateLimiter = defaultRateLimiter,
  env: Env = process.env
) {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > PAYMASTER_MAX_BODY_BYTES
    ) {
      return NextResponse.json(
        { error: "Request body exceeds maximum allowed size." },
        { status: 413 }
      );
    }
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json(
      { error: "Unable to read request body." },
      { status: 400 }
    );
  }

  if (Buffer.byteLength(rawBody, "utf8") > PAYMASTER_MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: "Request body exceeds maximum allowed size." },
      { status: 413 }
    );
  }

  const clientKey = getPaymasterClientKey(request, env);
  if (!limiter.check(clientKey)) {
    return NextResponse.json(
      { error: "Too many paymaster requests. Please try again shortly." },
      { status: 429 }
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = rawBody.length > 0 ? JSON.parse(rawBody) : null;
  } catch {
    return NextResponse.json(
      { error: "Malformed JSON request body." },
      { status: 400 }
    );
  }

  const validation = await validatePaymasterRequest(parsedBody, deps);
  if (!validation.allowed) {
    return NextResponse.json(
      { error: validation.reason ?? "Request rejected by paymaster policy." },
      { status: validation.status ?? 403 }
    );
  }

  const apiKey = getPaymasterApiKey();
  const paymasterUrl = getPaymasterUrl();
  if (!apiKey || !paymasterUrl) {
    return NextResponse.json(
      { error: "Paymaster sponsorship is not configured." },
      { status: 501 }
    );
  }

  try {
    const upstreamResponse = await fetch(paymasterUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-paymaster-api-key": apiKey,
      },
      body: JSON.stringify(parsedBody),
    });

    if (!upstreamResponse.ok) {
      const upstreamText = await upstreamResponse.text().catch(() => "");
      console.error(
        "Paymaster upstream error:",
        upstreamResponse.status,
        redactSecrets(upstreamText, [apiKey, paymasterUrl]).slice(0, 200)
      );
      return NextResponse.json(
        { error: "Paymaster sponsorship request failed." },
        { status: 502 }
      );
    }

    const upstreamJson = await upstreamResponse.json();
    return NextResponse.json(upstreamJson, { status: 200 });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      "Paymaster proxy error:",
      redactSecrets(message, [apiKey, paymasterUrl])
    );
    return NextResponse.json(
      { error: "Paymaster service unavailable." },
      { status: 502 }
    );
  }
}
