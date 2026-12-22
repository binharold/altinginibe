import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { NextResponse } from "next/server";
import type { TypedData } from "starknet";
import { readChainConfig, type ChainConfig } from "./chain/config";
import { createGuardedChainRpc, type ChainRpc } from "./chain/rpc";
import {
  readVaultContribution,
  readVaultContributionCached,
  verifyVaultPin,
  verifyVaultPinCached,
} from "./chain/vaultPin";
import { verifyAccountSignature, type SignatureVerdict } from "./metadata/verify";
import {
  resolveFactoryAddress,
  resolveTestnetUsdcAddress,
  SN_SEPOLIA_CHAIN_ID,
} from "./contract/network";
import {
  isCloudflareRuntime,
  isHostedRuntime,
  isNetlifyRuntime,
  NETLIFY_EDGE_META_HEADER,
  readCloudflareVisitor,
  readNetlifyEdgeMeta,
  runtimeEnv,
} from "./hostingPlatform";
import {
  InMemoryRateLimiter,
  PAYMASTER_MAX_BODY_BYTES,
  PAYMASTER_RATE_LIMIT_WINDOW_MS,
  redactSecrets,
  validatePaymasterRequest,
  type PaymasterPolicyDeps,
} from "./paymasterPolicy";
import {
  clientBucketId,
  getRateLimiter,
  isReleasableRateLimiter,
  isSharedRateLimiter,
  OVERALL_ID,
  PAYMASTER_CREATE_CIRCLE_PER_ACCOUNT,
  PAYMASTER_EXECUTE_PER_ACCOUNT,
  PAYMASTER_EXECUTE_PER_NONCE,
  PAYMASTER_OVERALL,
  setRateLimiterForTests,
  windowEndsInSeconds,
  type RateLimiter,
  type RateLimitHit,
  type RateLimitResult,
  type RateLimitRule,
} from "./rateLimit";
import { readBoundedBody } from "./requestBody";

/**
 * Mock-mode policy reads use the simulated store. It is loaded only when a mock-mode
 * check actually runs, so the production handler never imports the test module at the
 * top level (R7 D-8). The module cache makes this the same singleton as before.
 */
async function mockCircleService() {
  return (await import("./mock")).circleService;
}

export const PAYMASTER_OVERALL_RATE_LIMIT_MAX_REQUESTS = 120;
const TOO_MANY_PAYMASTER_REQUESTS = "Too many paymaster requests. Please try again shortly.";
export const OVERALL_RATE_LIMIT_KEY = "__overall__";

const defaultRateLimiter = new InMemoryRateLimiter();
const defaultOverallRateLimiter = new InMemoryRateLimiter(
  PAYMASTER_OVERALL_RATE_LIMIT_MAX_REQUESTS,
  PAYMASTER_RATE_LIMIT_WINDOW_MS
);

type Env = Record<string, string | undefined>;

function getPaymasterApiKey(env: Env = process.env): string | null {
  const key = env.PAYMASTER_API_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

function getPaymasterUrl(env: Env = process.env): string | null {
  const url = env.PAYMASTER_URL?.trim();
  return url && url.length > 0 ? url : null;
}

export const SHARED_RATE_LIMIT_KEY = "shared";

const HEX_ADDRESS = /^0x[0-9a-fA-F]{1,64}$/;

/**
 * Server-only `PAYMASTER_FORWARDER_ADDRESS`: comma-separated SNIP-9 Caller
 * addresses the paymaster uses (AVNU sets Caller to its forwarder contract).
 * Malformed entries are dropped; with none configured only ANY_CALLER passes.
 */
export function readPaymasterForwarders(env: Env = process.env): string[] {
  return (env.PAYMASTER_FORWARDER_ADDRESS ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter((v) => HEX_ADDRESS.test(v) && BigInt(v) !== BigInt(0));
}

/**
 * Detects Netlify using the same build-time marker as the country gate (`hostingPlatform.ts`).
 * A runtime `NETLIFY` variable or any request header cannot turn it on.
 */
export function isRunningOnNetlify(env: Env = runtimeEnv()): boolean {
  return isNetlifyRuntime(env);
}

export const UNBOUND_NETLIFY_META_WARNING =
  "[paymaster] Netlify edge meta header is not bound to this request; using the shared rate-limit bucket";

let unboundNetlifyMetaWarned = false;

/** Logs once per process. Never logs header values or IPs. */
function warnUnboundNetlifyMetaOnce(): void {
  if (unboundNetlifyMetaWarned) return;
  unboundNetlifyMetaWarned = true;
  console.warn(UNBOUND_NETLIFY_META_WARNING);
}

/** Test-only: re-arms the once-per-process warning. */
export function resetUnboundNetlifyMetaWarning(): void {
  unboundNetlifyMetaWarned = false;
}

/**
 * Validates that a header contains exactly one IPv4 or IPv6 address.
 * Comma-separated multi-value headers and malformed values return null.
 */
function parseSingleIp(raw: string | null): string | null {
  if (!raw || raw.includes(",")) {
    return null;
  }
  const candidate = raw.trim();
  const version = isIP(candidate);
  if (version === 4) return candidate;
  if (version !== 6 || candidate.includes("%")) return null;

  // URL serializes every IPv6 spelling to compressed hex, including dotted tails.
  let canonical: string;
  try {
    canonical = new URL(`http://[${candidate}]/`).hostname.slice(1, -1);
  } catch {
    return null;
  }
  const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(canonical);
  if (!mapped) return canonical;
  const high = Number.parseInt(mapped[1], 16);
  const low = Number.parseInt(mapped[2], 16);
  return [high >>> 8, high & 255, low >>> 8, low & 255].join(".");
}

/**
 * Resolves the rate-limit bucket key for a paymaster request (F2R-09, R5-C-04).
 * - On Netlify (build-time marker): uses only the client IP our Netlify edge function copied
 *   from the platform's `context.ip` into the request-bound meta header. Forged, unbound,
 *   multi-value or invalid values fall back to `SHARED_RATE_LIMIT_KEY`; a present but unbound
 *   meta header also logs one warning per process.
 * - On Cloudflare (build-time marker): uses only the client IP our Worker entry took from
 *   `CF-Connecting-IP`, which Cloudflare sets, and keeps in memory for this request. Anything else
 *   falls back to `SHARED_RATE_LIMIT_KEY`.
 * - Elsewhere: ignores all client-supplied forwarding headers (`x-forwarded-for`, `x-real-ip`
 *   and the like) and fails closed into `SHARED_RATE_LIMIT_KEY`.
 */
export function getPaymasterClientKey(
  request: Request,
  env: Env = runtimeEnv()
): string {
  if (isRunningOnNetlify(env)) {
    const meta = readNetlifyEdgeMeta(request.headers);
    if (!meta && request.headers.get(NETLIFY_EDGE_META_HEADER) !== null) {
      warnUnboundNetlifyMetaOnce();
    }
    return parseSingleIp(meta?.ip ?? null) ?? SHARED_RATE_LIMIT_KEY;
  }
  if (isCloudflareRuntime(env)) {
    return parseSingleIp(readCloudflareVisitor()?.ip ?? null) ?? SHARED_RATE_LIMIT_KEY;
  }
  return SHARED_RATE_LIMIT_KEY;
}

/**
 * Determines whether server-proxied paymaster sponsorship is allowed in this runtime (R5-C-05).
 * - On Netlify and Cloudflare (build-time marker): allowed (per-IP rate limit from the platform IP + overall
 *   sponsor cap).
 * - Elsewhere: disabled by default because all clients share one process-wide bucket.
 *   Requires the server-only opt-in `PAYMASTER_ALLOW_SELF_HOSTED=1` (intended for local
 *   testing; never `NEXT_PUBLIC_`). Sponsored executions there also need Redis for their
 *   budgets, unless it is a local trial outside production (isLocalTrialQuota, G3).
 */
export function isPaymasterSponsorshipAllowed(env: Env = runtimeEnv()): boolean {
  return (
    isHostedRuntime(env) || env.PAYMASTER_ALLOW_SELF_HOSTED === "1"
  );
}

/** On-chain policy reads: rotating vault pin check and exact contribution from vault.config(). */
export function createChainPolicyDeps(
  config: ChainConfig,
  rpc: ChainRpc,
  options: { cacheVerifiedVaults?: boolean } = {}
): PaymasterPolicyDeps {
  const verify = options.cacheVerifiedVaults ? verifyVaultPinCached : verifyVaultPin;
  const readContribution = options.cacheVerifiedVaults ? readVaultContributionCached : readVaultContribution;
  return {
    factoryAddress: config.factoryAddress,
    usdcTokenAddress: config.tokenAddress,
    // Sepolia, and starknet-devnet's default chain id, are both SN_SEPOLIA.
    chainId: SN_SEPOLIA_CHAIN_ID,
    isCircle: async (vault) => {
      const pin = await verify(rpc, config, vault).catch(() => ({ ok: false as const }));
      return pin.ok && pin.mode === "rotating";
    },
    getVaultContribution: (vault) => readContribution(rpc, vault).catch(() => null),
  };
}

const guardedRpcCache = new Map<string, ChainRpc>();
const MAX_CACHED_RPCS = 8;

function getCachedGuardedChainRpc(config: ChainConfig): ChainRpc {
  const key = `${config.network}:${config.rpcUrl}`;
  const existing = guardedRpcCache.get(key);
  if (existing) {
    guardedRpcCache.delete(key);
    guardedRpcCache.set(key, existing);
    return existing;
  }
  const rpc = createGuardedChainRpc(config);
  if (guardedRpcCache.size >= MAX_CACHED_RPCS) {
    const oldest = guardedRpcCache.keys().next().value;
    if (oldest !== undefined) guardedRpcCache.delete(oldest);
  }
  guardedRpcCache.set(key, rpc);
  return rpc;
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
        chainId: SN_SEPOLIA_CHAIN_ID,
        isCircle: async () => false,
        getVaultContribution: async () => null,
      };
    }
    return {
      ...createChainPolicyDeps(config, getCachedGuardedChainRpc(config), { cacheVerifiedVaults: true }),
      outsideExecutionCallers: readPaymasterForwarders(env),
    };
  }
  return {
    factoryAddress: resolveFactoryAddress(),
    usdcTokenAddress: resolveTestnetUsdcAddress(),
    chainId: SN_SEPOLIA_CHAIN_ID,
    outsideExecutionCallers: readPaymasterForwarders(env),
    isCircle: async (vault) => (await mockCircleService()).isCircle(vault),
    getVaultContribution: async (vault) => {
      const details = await (await mockCircleService()).getCircle(vault);
      return details ? BigInt(details.circle.contribution) : null;
    },
  };
}

/** Test-only: clears the per-instance limits, cached RPCs, and the shared limiter (per-account quota). */
export function resetPaymasterRateLimiter(): void {
  defaultRateLimiter.reset();
  defaultOverallRateLimiter.reset();
  guardedRpcCache.clear();
  setRateLimiterForTests(null);
}

/** Asks the account contract whether it signed this typed data (SRC-6 is_valid_signature). */
export type AccountSignatureCheck = (
  address: string,
  typedData: TypedData,
  signature: readonly string[]
) => Promise<SignatureVerdict>;

/**
 * Signature check for sponsored executions. Chain modes ask the account on-chain. Simulated
 * (mock) mode has no chain and accepts outside production only. A chain mode without
 * configuration, or mock mode in production, verifies nothing (fail closed).
 */
export function getDefaultSignatureCheck(
  env: Record<string, string | undefined> = process.env
): AccountSignatureCheck {
  const mode = env.NEXT_PUBLIC_WALLET_MODE?.trim().toLowerCase() || "mock";
  if (mode === "mock") {
    const simulated: SignatureVerdict = env.NODE_ENV === "production" ? "unverifiable" : "valid";
    return async () => simulated;
  }
  let config = null;
  try {
    config = readChainConfig(env);
  } catch {
    config = null;
  }
  if (!config) return async () => "unverifiable";
  const rpc = getCachedGuardedChainRpc(config);
  return (address, typedData, signature) =>
    verifyAccountSignature(rpc, address, typedData, signature, { cacheDeployedAccounts: true });
}

export interface PaymasterQuotaOptions {
  /** Limiter for the per-account quota. Defaults to the shared (Redis-backed) limiter. */
  accountLimiter?: RateLimiter;
  /**
   * Limiter for the shared per-minute cap on validated non-execution requests (quotes),
   * PAYMASTER_OVERALL (2026-12-04 audit F-A). Defaults to the shared (Redis-backed) limiter.
   */
  overallLimiter?: RateLimiter;
  /** Signature check for executions. Defaults to getDefaultSignatureCheck(). */
  verifySignature?: AccountSignatureCheck;
  checkNonceUnused?: (address: string, nonce: string) => Promise<boolean | null>;
}

type ExecuteInvoke = { user_address: string; typed_data: unknown; signature: string[] };

export const QUOTA_STORE_UNAVAILABLE =
  "Sponsored transactions are paused: the shared quota store is unavailable. Try again later.";

export const DAILY_BUDGET_REACHED =
  "Today's budget for sponsored transactions is used up. Try again tomorrow.";

export const EXECUTION_ALREADY_SUBMITTED =
  "This signed transaction may already be in flight. Check its status before signing again.";

interface ExecutionReservation {
  limiter: RateLimiter;
  hit: RateLimitHit;
  fingerprint: string;
  /** Quota counted for this execution (never the nonce), refunded on a definite refusal. */
  charged: ChargedQuota;
}

function submittedHash(body: unknown): string | null {
  if (!body || typeof body !== "object" || !("result" in body)) return null;
  const { result } = body;
  if (!result || typeof result !== "object" || !("transaction_hash" in result)) return null;
  const value = result.transaction_hash;
  return typeof value === "string" && /^0x[0-9a-fA-F]{1,64}$/.test(value) && BigInt(value) !== BigInt(0)
    ? value
    : null;
}

async function readNonceUnused(env: Env, address: string, nonce: string): Promise<boolean | null> {
  const config = readChainConfig(env);
  if (!config) return null;
  const result = await getCachedGuardedChainRpc(config).callContract({
    contractAddress: address,
    entrypoint: "is_valid_outside_execution_nonce",
    calldata: [nonce],
  });
  if (result.length !== 1) return null;
  const valid = BigInt(result[0]);
  return valid === BigInt(1) ? true : valid === BigInt(0) ? false : null;
}

async function recoverExecution(
  reservation: ExecutionReservation,
  invoke: ExecuteInvoke,
  nonce: string,
  requestId: unknown,
  options: PaymasterQuotaOptions,
  env: Env
): Promise<Response> {
  try {
    const saved = await reservation.limiter.readOnceValue?.(reservation.hit);
    if (saved) {
      const result = JSON.parse(saved) as { fingerprint?: unknown; transaction_hash?: unknown };
      if (result.fingerprint === reservation.fingerprint && submittedHash({ result })) {
        return paymasterJson({ jsonrpc: "2.0", id: requestId, result: { transaction_hash: result.transaction_hash } }, 200);
      }
    }
  } catch {
    // An unavailable result store cannot authorize another submission.
  }
  try {
    const unused = await (options.checkNonceUnused
      ? options.checkNonceUnused(invoke.user_address, nonce)
      : readNonceUnused(env, invoke.user_address, nonce));
    if (unused === false) {
      return paymasterJson({ error: "The account has already used this nonce. Refresh the circle before signing again." }, 409);
    }
  } catch {
    // A missing or lagging RPC response does not establish that the first call failed.
  }
  return paymasterJson({ error: EXECUTION_ALREADY_SUBMITTED }, 409);
}

/**
 * The SNIP-9 nonce of a validated outside execution: canonical hex, rebuilt by the policy from
 * `Nonce` (typed data revision 1) or `nonce` (revision 0). Null when there is none.
 */
export function outsideExecutionNonce(typedData: unknown): string | null {
  const message =
    typedData && typeof typedData === "object" ? (typedData as { message?: unknown }).message : null;
  if (!message || typeof message !== "object") return null;
  const { Nonce, nonce } = message as { Nonce?: unknown; nonce?: unknown };
  const value = Nonce ?? nonce;
  return typeof value === "string" && /^0x[0-9a-f]+$/.test(value) ? value : null;
}

/**
 * The signed `Execute Before` (typed data revision 1) or `execute_before` (revision 0) of a
 * validated outside execution, in Unix seconds. The policy already bounded it to at most
 * PAYMASTER_MAX_EXECUTE_BEFORE_WINDOW_SECONDS from now. Null when there is none.
 */
export function outsideExecutionExecuteBefore(typedData: unknown): number | null {
  const message =
    typedData && typeof typedData === "object" ? (typedData as { message?: unknown }).message : null;
  if (!message || typeof message !== "object") return null;
  const record = message as Record<string, unknown>;
  const value = record["Execute Before"] ?? record.execute_before;
  if (typeof value !== "string" || !/^0x[0-9a-f]{1,16}$/.test(value)) return null;
  const seconds = Number(BigInt(value));
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
}

/** Sponsored executions per UTC day for the whole deployment when nothing is configured (G3). */
export const DEFAULT_PAYMASTER_DAILY_EXECUTIONS = 500;
/** Highest accepted PAYMASTER_DAILY_EXECUTION_BUDGET. */
export const MAX_PAYMASTER_DAILY_EXECUTIONS = 100_000;

/**
 * Server-only `PAYMASTER_DAILY_EXECUTION_BUDGET`: sponsored executions per UTC day across every
 * account and every server instance (2026-12-01 audit, G3). A whole number from 0 (sponsored
 * executions paused) to MAX_PAYMASTER_DAILY_EXECUTIONS; anything else, or unset, gives
 * DEFAULT_PAYMASTER_DAILY_EXECUTIONS. The provider's own spend cap stays the outer limit.
 */
export function readPaymasterDailyBudget(env: Env = runtimeEnv()): number {
  const raw = env.PAYMASTER_DAILY_EXECUTION_BUDGET?.trim() ?? "";
  if (!/^\d{1,6}$/.test(raw)) return DEFAULT_PAYMASTER_DAILY_EXECUTIONS;
  const value = Number.parseInt(raw, 10);
  return value <= MAX_PAYMASTER_DAILY_EXECUTIONS ? value : DEFAULT_PAYMASTER_DAILY_EXECUTIONS;
}

/** The deployment-wide daily budget as a rate-limit rule (one bucket, OVERALL_ID). */
export function paymasterDailyBudgetRule(env: Env = runtimeEnv()): RateLimitRule {
  return { scope: "paymaster:execute:overall", limit: readPaymasterDailyBudget(env), windowSeconds: 86_400 };
}

/**
 * Per-instance memory counts are a local trial only (2026-12-01 audit, G3): the explicit
 * PAYMASTER_ALLOW_SELF_HOSTED=1 opt-in, outside production builds, and never on a hosting platform. A
 * production server cannot prove it runs as a single process, so it needs Redis.
 */
export function isLocalTrialQuota(env: Env = runtimeEnv()): boolean {
  return (
    env.PAYMASTER_ALLOW_SELF_HOSTED === "1" &&
    env.NODE_ENV !== "production" &&
    !isHostedRuntime(env)
  );
}

/**
 * Counts one sponsored execution against a budget (Codex review, finding 3; G3). A budget only
 * holds if every server instance shares the counter, so it is counted in Redis without the
 * per-instance memory fallback the other limits use: no Redis, or a Redis error, means
 * "unavailable" and the execution is refused. Per-instance memory counts are accepted only for a
 * local trial (isLocalTrialQuota). Any limiter error also means "unavailable" (fail closed).
 */
async function consumeExecutionBudget(
  limiter: RateLimiter,
  hit: RateLimitHit,
  env: Env,
  nowMs = Date.now()
): Promise<RateLimitResult | "unavailable"> {
  try {
    if (isSharedRateLimiter(limiter)) return await limiter.consumeShared([hit], nowMs);
    if (!isLocalTrialQuota(env)) return "unavailable";
    return await limiter.consume([hit], nowMs);
  } catch {
    return "unavailable";
  }
}

function budgetRefused(error: string, retryAfterSeconds: number): Response {
  return NextResponse.json(
    { error },
    { status: 429, headers: { "retry-after": String(retryAfterSeconds), "cache-control": "no-store" } }
  );
}

/** Execution quota hits that were counted for one request, so they can be handed back. */
interface ChargedQuota {
  limiter: RateLimiter;
  hits: RateLimitHit[];
  /** The clock the hits were counted at, so a refund finds the same window's buckets. */
  nowMs: number;
}

/**
 * Hands counted execution quota back (2026-12-04 audit): when a later quota refuses the request,
 * or the upstream definitely refused the execution, the user did not get a sponsored transaction,
 * so the account's daily executions, its circle creations and the shared budget are released (never
 * the exact-once nonce). Best effort.
 */
async function refundQuota(charged: ChargedQuota): Promise<void> {
  if (charged.hits.length === 0 || !isReleasableRateLimiter(charged.limiter)) return;
  try {
    await charged.limiter.release([...charged.hits].reverse(), charged.nowMs);
  } catch {
    // A failed refund only keeps the stricter count.
  }
}

/**
 * Authenticated per-account quota for sponsored executions (R8 A-8), then the deployment-wide
 * daily budget (G3). The account must confirm the signature first; then each signed execution
 * (account + nonce) is counted once (R13-1), and only a first submission counts against that
 * account's daily budget, its daily circle creations (when it deploys a vault) and the shared
 * one. Quotes (buildTransaction) cost the sponsor nothing and stay under the per-IP and overall
 * request limits only. Returns the counted hits, so the caller can refund them if the upstream
 * definitely refuses the execution; a refusal here already refunds what it counted.
 */
async function enforceAccountQuota(
  invoke: ExecuteInvoke,
  options: PaymasterQuotaOptions,
  env: Env,
  requestId: unknown,
  requestSignal: AbortSignal,
  createsCircle = false
): Promise<Response | ExecutionReservation> {
  const dailyRule = paymasterDailyBudgetRule(env);
  // Short-circuit when sponsored executions are paused (budget = 0) so we do not spend
  // signature verification RPC calls or consume individual accounts' daily quotas.
  if (dailyRule.limit === 0) {
    return budgetRefused(DAILY_BUDGET_REACHED, windowEndsInSeconds(dailyRule, Date.now()));
  }
  const check = options.verifySignature ?? getDefaultSignatureCheck(env);
  let verdict: SignatureVerdict;
  try {
    verdict = await check(invoke.user_address, invoke.typed_data as TypedData, invoke.signature);
  } catch {
    return paymasterJson({ error: "Account signature check is temporarily unavailable." }, 503);
  }
  if (verdict !== "valid") {
    return paymasterJson({ error: "The account did not confirm this signature." }, 401);
  }
  const limiter = options.accountLimiter ?? getRateLimiter();
  // R13-1: a replayed signed execution (public on-chain once it ran) stops here, before it can
  // use up the account's quota or the shared budget. Exact once: the bucket lives until the
  // signed execute_before (plus clock skew), whatever window boundaries fall inside.
  const nonce = outsideExecutionNonce(invoke.typed_data);
  const executeBefore = outsideExecutionExecuteBefore(invoke.typed_data);
  if (!nonce || executeBefore === null) return paymasterJson({ error: "Malformed outside execution." }, 400);
  if (requestSignal.aborted) return paymasterJson({ error: "Request was cancelled before submission." }, 408);
  const account = invoke.user_address.toLowerCase();
  const nowMs = Date.now();
  const nonceHit: RateLimitHit = {
    rule: PAYMASTER_EXECUTE_PER_NONCE,
    id: `${account}:${nonce}`,
    untilSeconds: executeBefore,
  };
  const reservation: ExecutionReservation = {
    limiter,
    hit: nonceHit,
    fingerprint: createHash("sha256").update(JSON.stringify(invoke.typed_data)).digest("hex"),
    charged: { limiter, hits: [], nowMs },
  };
  // R13-1: a replayed signed execution stops here, before it can use up the account's quota or
  // the shared budget; a known submission is answered from its stored result instead.
  const firstSubmission = await consumeExecutionBudget(limiter, nonceHit, env, nowMs);
  if (firstSubmission === "unavailable") return paymasterJson({ error: QUOTA_STORE_UNAVAILABLE }, 503);
  if (!firstSubmission.allowed) return recoverExecution(reservation, invoke, nonce, requestId, options, env);
  const steps: Array<{ hit: RateLimitHit; refusal: (result: RateLimitResult) => Response }> = [
    {
      hit: { rule: PAYMASTER_EXECUTE_PER_ACCOUNT, id: account },
      refusal: (r) =>
        budgetRefused(
          "This account has reached today's limit of sponsored transactions. Try again tomorrow.",
          r.retryAfterSeconds
        ),
    },
  ];
  if (createsCircle) {
    // 2026-12-04 audit: one account cannot fill the keeper's window or most of the daily
    // budget with empty sponsored circles.
    steps.push({
      hit: { rule: PAYMASTER_CREATE_CIRCLE_PER_ACCOUNT, id: account },
      refusal: (r) =>
        budgetRefused(
          "This account has reached today's limit of sponsored new circles. Try again tomorrow.",
          r.retryAfterSeconds
        ),
    });
  }
  // G3: one shared counter for the whole deployment, counted last, after the account's own
  // quotas passed. A single account can use at most its own daily quota of that budget.
  steps.push({
    hit: { rule: dailyRule, id: OVERALL_ID },
    refusal: (r) => budgetRefused(DAILY_BUDGET_REACHED, r.retryAfterSeconds),
  });
  for (const step of steps) {
    const result = await consumeExecutionBudget(limiter, step.hit, env, nowMs);
    if (result === "unavailable" || !result.allowed) {
      // The refused request gets no sponsored transaction: the quotas it already counted go
      // back. The nonce stays used: the app signs a fresh outside execution for every attempt.
      await refundQuota(reservation.charged);
      return result === "unavailable"
        ? paymasterJson({ error: QUOTA_STORE_UNAVAILABLE }, 503)
        : step.refusal(result);
    }
    reservation.charged.hits.push(step.hit);
  }
  return reservation;
}

/**
 * The upstream definitely did not execute: a JSON-RPC error object without a result. Timeouts
 * and unreadable replies are not definite (the transaction may have gone out), so their quota
 * stays counted.
 */
function isDefiniteUpstreamRefusal(json: unknown): boolean {
  return Boolean(json && typeof json === "object" && "error" in json && !("result" in json));
}

const PAYMASTER_UPSTREAM_TIMEOUT_MS = 10_000;
/** Cap on upstream JSON-RPC replies so a malfunctioning paymaster cannot exhaust memory. */
const PAYMASTER_MAX_RESPONSE_BYTES = 128 * 1024;

/** Removes the API key and upstream URL from every string in an upstream JSON reply (iterative). */
function redactJsonStrings(
  value: unknown,
  secrets: readonly (string | null | undefined)[]
): unknown {
  if (typeof value === "string") return redactSecrets(value, secrets);
  if (!value || typeof value !== "object") return value;
  const root: Record<string, unknown> | unknown[] = Array.isArray(value)
    ? new Array(value.length)
    : {};
  const stack: Array<{ src: unknown; dst: Record<string, unknown> | unknown[] }> = [
    { src: value, dst: root },
  ];
  while (stack.length > 0) {
    const { src, dst } = stack.pop()!;
    if (Array.isArray(src)) {
      const target = dst as unknown[];
      for (let i = 0; i < src.length; i += 1) {
        const item = src[i];
        if (typeof item === "string") {
          target[i] = redactSecrets(item, secrets);
        } else if (item && typeof item === "object") {
          const child: Record<string, unknown> | unknown[] = Array.isArray(item)
            ? new Array(item.length)
            : {};
          target[i] = child;
          stack.push({ src: item, dst: child });
        } else {
          target[i] = item;
        }
      }
    } else {
      const target = dst as Record<string, unknown>;
      for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
        let nextVal: unknown;
        if (typeof v === "string") {
          nextVal = redactSecrets(v, secrets);
        } else if (v && typeof v === "object") {
          const child: Record<string, unknown> | unknown[] = Array.isArray(v)
            ? new Array(v.length)
            : {};
          nextVal = child;
          stack.push({ src: v, dst: child });
        } else {
          nextVal = v;
        }
        Object.defineProperty(target, k, {
          value: nextVal,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    }
  }
  return root;
}

function paymasterJson(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

export function handlePaymasterGet(env: Env = runtimeEnv()) {
  const sponsored = Boolean(
    isPaymasterSponsorshipAllowed(env) &&
      getPaymasterApiKey(env) &&
      getPaymasterUrl(env)
  );
  return paymasterJson({ sponsored }, 200);
}

export async function handlePaymasterPost(
  request: Request,
  deps?: PaymasterPolicyDeps,
  limiter: InMemoryRateLimiter = defaultRateLimiter,
  env: Env = runtimeEnv(),
  overallLimiter: InMemoryRateLimiter = defaultOverallRateLimiter,
  quota: PaymasterQuotaOptions = {}
) {
  const body = await readBoundedBody(request, PAYMASTER_MAX_BODY_BYTES);
  if (body.kind === "tooLarge") {
    return paymasterJson({ error: "Request body exceeds maximum allowed size." }, 413);
  }
  if (body.kind === "timedOut") {
    return paymasterJson({ error: "Request body timed out." }, 408);
  }
  if (body.kind === "unreadable") {
    return paymasterJson({ error: "Unable to read request body." }, 400);
  }

  // R7 X-3: same bucket id as the shared limiter (IPv6 per /64, ::ffff:a.b.c.d as IPv4).
  const clientKey = clientBucketId(getPaymasterClientKey(request, env));
  if (!limiter.check(clientKey)) {
    return paymasterJson({ error: TOO_MANY_PAYMASTER_REQUESTS }, 429);
  }

  let parsedBody: unknown;
  try {
    parsedBody = body.text.length > 0 ? JSON.parse(body.text) : null;
  } catch {
    return paymasterJson({ error: "Malformed JSON request body." }, 400);
  }

  // Bulgu 8 (2026-12-01 audit): a passive or disabled proxy answers before the policy check,
  // whose vault pin and contribution reads would cost RPC calls for a request that cannot run.
  if (!isPaymasterSponsorshipAllowed(env)) {
    return paymasterJson({ error: "Paymaster sponsorship is disabled in self-hosted environments." }, 503);
  }
  const apiKey = getPaymasterApiKey(env);
  const paymasterUrl = getPaymasterUrl(env);
  if (!apiKey || !paymasterUrl) {
    return paymasterJson({ error: "Paymaster sponsorship is not configured." }, 501);
  }

  const policyDeps = deps ?? getDefaultPolicyDeps(env);
  const validation = await validatePaymasterRequest(parsedBody, policyDeps);
  if (!validation.allowed || !validation.upstreamBody) {
    return paymasterJson({ error: validation.reason ?? "Request rejected by paymaster policy." }, validation.status ?? 403);
  }

  // 2026-12-04 audit F-A: the overall caps count only requests that passed the policy, so
  // malformed or refused requests from many IPs cannot lock everyone out of sponsorship.
  // Executions skip them: they are bounded by the signed, per-account quotas and the daily budget,
  // so a flood of (free, unsigned) quote requests cannot block signed executions either.
  let reservation: ExecutionReservation | undefined;
  if (validation.upstreamBody.method === "paymaster_executeTransaction") {
    const result = await enforceAccountQuota(
      validation.upstreamBody.params.transaction.invoke,
      quota,
      env,
      validation.upstreamBody.id,
      request.signal,
      validation.createsCircle === true
    );
    if (result instanceof Response) return result;
    reservation = result;
  } else {
    if (!overallLimiter.check(OVERALL_RATE_LIMIT_KEY)) {
      return paymasterJson({ error: TOO_MANY_PAYMASTER_REQUESTS }, 429);
    }
    const overall = await (quota.overallLimiter ?? getRateLimiter()).consume([
      { rule: PAYMASTER_OVERALL, id: OVERALL_ID },
    ]);
    if (!overall.allowed) {
      return NextResponse.json(
        { error: TOO_MANY_PAYMASTER_REQUESTS },
        {
          status: 429,
          headers: { "retry-after": String(overall.retryAfterSeconds), "cache-control": "no-store" },
        }
      );
    }
  }

  const deadline = AbortSignal.timeout(PAYMASTER_UPSTREAM_TIMEOUT_MS);
  try {
    const upstreamResponse = await fetch(paymasterUrl, {
      cache: "no-store",
      redirect: "error",
      signal: reservation ? deadline : AbortSignal.any([request.signal, deadline]),
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-paymaster-api-key": apiKey,
      },
      // R7 Y-1: only the body rebuilt from validated fields goes upstream, never
      // the client's parsed JSON (which may carry unvalidated decoy fields).
      body: JSON.stringify(validation.upstreamBody),
    });

    if (!upstreamResponse.ok) {
      void upstreamResponse.body?.cancel().catch(() => undefined);
      console.error("Paymaster upstream error:", upstreamResponse.status);
      // A 4xx means the upstream refused the request itself. A 5xx (a gateway timeout, say)
      // may come after the transaction went out, so that charge stays.
      if (reservation && upstreamResponse.status < 500) await refundQuota(reservation.charged);
      return paymasterJson({ error: "Paymaster sponsorship request failed." }, 502);
    }

    const result = await readBoundedBody(upstreamResponse, PAYMASTER_MAX_RESPONSE_BYTES);
    if (deadline.aborted || result.kind === "timedOut") {
      return paymasterJson({ error: "Paymaster service timed out." }, 504);
    }
    if (result.kind !== "ok") {
      return paymasterJson({ error: "Invalid paymaster response." }, 502);
    }
    let upstreamJson: unknown;
    try {
      upstreamJson = JSON.parse(result.text);
    } catch {
      return paymasterJson({ error: "Paymaster service returned malformed JSON." }, 502);
    }
    if (reservation && isDefiniteUpstreamRefusal(upstreamJson)) await refundQuota(reservation.charged);
    // Never hand the client a credential the upstream echoed back.
    const safeJson = redactJsonStrings(upstreamJson, [apiKey, paymasterUrl]);
    const txHash = submittedHash(safeJson);
    if (reservation && txHash) {
      try {
        await reservation.limiter.saveOnceValue?.(reservation.hit, JSON.stringify({
          fingerprint: reservation.fingerprint,
          transaction_hash: txHash,
        }));
      } catch {
        // Even if storing recovery data failed, return the upstream submission to this caller.
      }
    }
    return paymasterJson(safeJson, 200);
  } catch {
    if (deadline.aborted) {
      return paymasterJson({ error: "Paymaster service timed out." }, 504);
    }
    console.error("Paymaster proxy received no usable upstream response");
    return paymasterJson({ error: "Paymaster service unavailable." }, 502);
  }
}
