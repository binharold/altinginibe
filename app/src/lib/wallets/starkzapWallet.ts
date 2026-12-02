/**
 * Starkzap adapter: Cartridge Controller passkey sign-in (the key stays on the
 * user's device) with Cartridge's policy-based sponsorship for gasless calls.
 *
 * The SDK is loaded with a dynamic import so it only ever runs in the browser and
 * never during SSR or the Next.js build.
 */
import { stark, type TypedData } from "starknet";
import { normalizeFelt, sameFelt, type ChainConfig } from "../chain/config";
import { createGuardedChainRpc, type ChainRpc } from "../chain/rpc";
import type { CircleSigner } from "../chain/signer";
import { readVaultContribution, verifyVaultPin } from "../chain/vaultPin";
import {
  ERC20_ENTRYPOINTS,
  FACTORY_ENTRYPOINTS,
  MOCK_TOKEN_ENTRYPOINTS,
  SAVINGS_VAULT_WRITE_ENTRYPOINTS,
  VAULT_WRITE_ENTRYPOINTS,
} from "../contract/names";
import {
  FIXTURE_MOCK_USDC_ADDRESS,
  isForbiddenMainnetToken,
  isMainnetIdentifier,
  SN_SEPOLIA_CHAIN_ID,
} from "../contract/network";

export interface SessionPolicy {
  target: string;
  method: string;
}

/**
 * Maximum number of circle vaults included in a single Cartridge Controller
 * session policy set. @cartridge/controller 0.13.x serializes initial policies
 * into the KeychainIFrame URL query string (`?policies=...`, double-encoded).
 * With 12 session write methods per vault, one bounded approval per vault and 2 base
 * policies, 4 vaults with full-length addresses yield a ~7.4 KB URL (under common 8 KB
 * proxy/browser URL limits); 5 vaults would exceed it. Callers pass the active/target vault
 * first so it is always covered.
 */
export const MAX_SESSION_VAULTS = 4;

const HEX_FELT = /^0x[0-9a-fA-F]{1,64}$/;

function isSepoliaChainId(chainId: string): boolean {
  const trimmed = chainId.trim();
  if (trimmed.toUpperCase() === "SN_SEPOLIA") return true;
  try {
    return BigInt(trimmed) === BigInt(SN_SEPOLIA_CHAIN_ID);
  } catch {
    return false;
  }
}

/**
 * Returns true ONLY when the active chain config targets devnet or Sepolia,
 * the chain ID (when supplied) is not SN_MAIN (and matches SN_SEPOLIA on Sepolia),
 * the configured token is a valid non-zero, non-fixture, non-mainnet token,
 * and (when `targetTokenAddress` is supplied) it matches the configured testnet MockUSDC.
 */
export function canMintTestUsdc(
  config: {
    network?: string | null;
    tokenAddress?: string | null;
    chainId?: string | null;
  } | null,
  targetTokenAddress?: string | null
): boolean {
  if (!config || !config.network || !config.tokenAddress) return false;
  if (isMainnetIdentifier(config.network)) return false;
  if (config.network !== "sepolia" && config.network !== "devnet") return false;
  if (config.chainId) {
    if (isMainnetIdentifier(config.chainId)) return false;
    if (config.network === "sepolia" && !isSepoliaChainId(config.chainId)) return false;
  }
  const token = config.tokenAddress.trim();
  if (!HEX_FELT.test(token)) return false;
  try {
    if (BigInt(token) === BigInt(0)) return false;
  } catch {
    return false;
  }
  if (isForbiddenMainnetToken(token)) return false;
  if (sameFelt(token, FIXTURE_MOCK_USDC_ADDRESS)) return false;
  if (targetTokenAddress !== undefined && targetTokenAddress !== null) {
    if (!sameFelt(targetTokenAddress, token)) return false;
  }
  return true;
}

/** Deduplicates, normalizes, and caps vault addresses while preserving priority order. */
export function normalizeSessionVaults(
  vaults: readonly string[],
  limit: number = MAX_SESSION_VAULTS
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of vaults) {
    if (!raw) continue;
    let norm: string;
    try {
      norm = normalizeFelt(raw);
    } catch {
      continue;
    }
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/**
 * Vault writes the passkey session may sign without a prompt. `leave` is left out on purpose
 * (security review R9-2): in an active circle it forfeits the member's payout slot and keeps what
 * they paid, so Cartridge must always ask for the passkey. Everything else either moves no money
 * or moves exactly what the vault's rules allow.
 */
export const SESSION_VAULT_METHODS: readonly string[] = [
  ...Object.values(VAULT_WRITE_ENTRYPOINTS),
  // Date-locked savings vaults (SavingsVault): a method a vault does not have can never be
  // called on it, so one list serves both modes. release_savings pays only the member's own total.
  ...Object.values(SAVINGS_VAULT_WRITE_ENTRYPOINTS),
].filter((method) => method !== VAULT_WRITE_ENTRYPOINTS.leave);

/**
 * Method-level session policies: factory.create_circle, MockUSDC mint on Sepolia only, and the
 * SESSION_VAULT_METHODS of up to MAX_SESSION_VAULTS known vaults. There is no method-level token
 * `approve` (security review R9-1): approvals are added per vault with a spender and an amount
 * limit by toControllerSessionPolicies. A brand-new vault's address is unknown until create_circle
 * confirms, so the app updates the session with that vault added instead of asking for a
 * wildcard policy. See docs/DECISIONS.md (F2-A, R9) and docs/reviews/R9-security-review.md.
 */
export function buildSessionPolicies(
  config: Pick<ChainConfig, "factoryAddress" | "tokenAddress"> & {
    network?: ChainConfig["network"];
  },
  vaults: readonly string[]
): SessionPolicy[] {
  const policies: SessionPolicy[] = [
    { target: config.factoryAddress, method: FACTORY_ENTRYPOINTS.createCircle },
  ];
  if (config.network === "sepolia" && canMintTestUsdc(config)) {
    policies.push({ target: config.tokenAddress, method: MOCK_TOKEN_ENTRYPOINTS.mint });
  }
  const unique = normalizeSessionVaults(vaults, MAX_SESSION_VAULTS);
  for (const vault of unique) {
    for (const method of SESSION_VAULT_METHODS) {
      policies.push({ target: vault, method });
    }
  }
  return policies;
}

/** A bounded token approval the session may sign: only to `spender`, at most `amount`. */
export interface SessionApproval {
  spender: string;
  amount: bigint;
}

/** Reads the approvals a session may hold for `vaults` (injectable for tests). */
export type SessionApprovalReader = (
  config: ChainConfig,
  vaults: readonly string[]
) => Promise<SessionApproval[]>;

/** Upper bound on the on-chain reads before the Cartridge window opens. */
export const SESSION_APPROVAL_READ_TIMEOUT_MS = 4_000;

/**
 * One approval per vault that passes the full pin check (pinned class hash, factory registry,
 * factory() and token()): spender = the vault, amount = its on-chain contribution (never from
 * metadata). A vault that fails the check or cannot be read gets no approval, so paying into it
 * asks for the passkey instead. Never throws.
 */
export async function readSessionApprovals(
  config: ChainConfig,
  vaults: readonly string[],
  rpc: ChainRpc = createGuardedChainRpc(config)
): Promise<SessionApproval[]> {
  const results = await Promise.all(
    normalizeSessionVaults(vaults, MAX_SESSION_VAULTS).map(async (vault) => {
      try {
        const pin = await verifyVaultPin(rpc, config, vault);
        if (!pin.ok) return null;
        const amount = await readVaultContribution(rpc, vault);
        return amount > BigInt(0) ? { spender: vault, amount } : null;
      } catch {
        return null;
      }
    })
  );
  return results.filter((a): a is SessionApproval => a !== null);
}

let approvalReader: SessionApprovalReader = readSessionApprovals;

/** Test-only: replaces (or resets with null) the approval reader. */
export function setSessionApprovalReaderForTests(reader: SessionApprovalReader | null): void {
  approvalReader = reader ?? readSessionApprovals;
}

async function readApprovalsWithTimeout(
  config: ChainConfig,
  vaults: readonly string[]
): Promise<SessionApproval[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<SessionApproval[]>((resolve) => {
    timer = setTimeout(() => resolve([]), SESSION_APPROVAL_READ_TIMEOUT_MS);
  });
  try {
    return await Promise.race([approvalReader(config, vaults).catch(() => []), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

interface ControllerMethod {
  name: string;
  entrypoint: string;
  spender?: string;
  amount?: string;
}

/** Cartridge's object form of session policies (`SessionPolicies`), with approval limits. */
export interface ControllerSessionPolicies {
  contracts: Record<string, { methods: ControllerMethod[] }>;
  messages: never[];
  /** Non-enumerable; see toControllerSessionPolicies. */
  readonly length: number;
}

function methodLabel(entrypoint: string): string {
  return entrypoint
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * Builds Cartridge's object form of the session policies. Each approval becomes
 * `{ entrypoint: "approve", spender, amount }` on the token, which Cartridge turns into an
 * ApprovalPolicy limited to that spender and amount (the deprecated method-only `approve`
 * allowed any spender and any amount without a prompt).
 *
 * Starkzap 4.0.1 types `policies` as an array: it forwards them only when `policies.length > 0`
 * and passes them to Cartridge's toSessionPolicies, which converts an array (dropping spender and
 * amount) but returns any other value unchanged. The object therefore carries a non-enumerable
 * `length`, so it passes Starkzap's check, reaches the Controller as is, and is never serialized.
 * Pinned by r9SecurityReview.test.ts against the installed Starkzap and Cartridge code.
 */
export function toControllerSessionPolicies(
  methods: readonly SessionPolicy[],
  tokenAddress: string,
  approvals: readonly SessionApproval[]
): ControllerSessionPolicies {
  const contracts: Record<string, { methods: ControllerMethod[] }> = {};
  let count = 0;
  const add = (target: string, method: ControllerMethod) => {
    const key = normalizeFelt(target);
    (contracts[key] ??= { methods: [] }).methods.push(method);
    count += 1;
  };
  for (const policy of methods) {
    add(policy.target, { name: methodLabel(policy.method), entrypoint: policy.method });
  }
  const seen = new Set<string>();
  for (const approval of approvals) {
    const spender = normalizeFelt(approval.spender);
    if (seen.has(spender) || approval.amount <= BigInt(0)) continue;
    seen.add(spender);
    add(tokenAddress, {
      name: "Approve one contribution",
      entrypoint: ERC20_ENTRYPOINTS.approve,
      spender,
      amount: `0x${approval.amount.toString(16)}`,
    });
  }
  const policies = { contracts, messages: [] as never[] };
  Object.defineProperty(policies, "length", { value: count, enumerable: false });
  return policies as ControllerSessionPolicies;
}

/** Grant method and approval policies only to vaults verified by the approval reader. */
export async function buildControllerSessionPolicies(
  config: ChainConfig,
  vaults: readonly string[]
): Promise<{ policies: ControllerSessionPolicies; coveredVaults: string[] }> {
  const requested = normalizeSessionVaults(vaults, MAX_SESSION_VAULTS);
  const approvals = await readApprovalsWithTimeout(config, requested);
  const verified = new Set(approvals.map((approval) => approval.spender));
  const coveredVaults = requested.filter((vault) => verified.has(vault));
  return {
    policies: toControllerSessionPolicies(
      buildSessionPolicies(config, coveredVaults),
      config.tokenAddress,
      approvals
    ),
    coveredVaults,
  };
}

/**
 * Cartridge's hosted Sepolia RPC (`api.cartridge.gg/x/starknet/sepolia...`) answers
 * HTTP 410 "starknet sepolia is discontinued". @cartridge/controller 0.13.x still lists
 * it as the built-in Sepolia chain, but a `chains: [{ rpcUrl }]` entry for the same
 * chain ID replaces it. Starkzap forwards its `rpcUrl` there, so the Controller must
 * get the app's own NEXT_PUBLIC_STARKNET_RPC_URL and never the dead default.
 */
export function controllerRpcUrl(config: Pick<ChainConfig, "network" | "rpcUrl">): string {
  let url: URL;
  try {
    url = new URL(config.rpcUrl);
  } catch {
    throw new Error("NEXT_PUBLIC_STARKNET_RPC_URL is not a valid URL.");
  }
  if (url.protocol !== "https:" && config.network === "sepolia") {
    throw new Error("The Sepolia RPC URL for the passkey wallet must use https.");
  }
  const segments = url.pathname.toLowerCase().split("/");
  if (url.hostname.toLowerCase() === "api.cartridge.gg" && segments.includes("sepolia")) {
    throw new Error(
      "Cartridge's Sepolia RPC is discontinued; set NEXT_PUBLIC_STARKNET_RPC_URL to another public Sepolia RPC."
    );
  }
  return config.rpcUrl;
}

interface CartridgeControllerLike {
  updateSession?: (options?: {
    policies?: unknown;
    preset?: string;
  }) => Promise<{ code?: string } | undefined>;
}

export interface StarkzapConnection {
  signer: CircleSigner;
  vaults: string[];
  covers(vault: string): boolean;
  /**
   * Updates the active Cartridge session policies in-place via Controller.updateSession
   * (opens the Cartridge approval iframe without disconnecting). Returns "unsupported"
   * if the underlying controller does not expose updateSession; throws if the user
   * cancels or the update fails.
   */
  updatePolicies(vaults: readonly string[]): Promise<"updated" | "unsupported">;
  disconnect(): Promise<void>;
}

/**
 * Connects through Starkzap's Cartridge strategy. Throws when the SDK or the
 * Controller popup is unavailable; callers then fall back (devnet: local test
 * wallet; Sepolia: read-only).
 */
export async function connectStarkzapCartridge(
  config: ChainConfig,
  vaults: readonly string[]
): Promise<StarkzapConnection> {
  if (typeof window === "undefined") {
    throw new Error("Starkzap runs in the browser only.");
  }
  if (config.network !== "sepolia") {
    // Cartridge documents mainnet/sepolia only; a local devnet uses the test wallet.
    throw new Error("Cartridge Controller is not available on this network.");
  }
  const rpcUrl = controllerRpcUrl(config);
  // Load the SDK and verify the requested vaults in parallel.
  const policiesReady = buildControllerSessionPolicies(config, vaults);
  const { StarkZap } = await import("starkzap");
  const sdk = new StarkZap({
    network: "sepolia",
    // Explicit rpcUrl beats the preset (Cartridge's discontinued Sepolia RPC). Starkzap
    // forwards it to the Cartridge Controller as `chains: [{ rpcUrl }]`.
    rpcUrl,
    // AVNU sponsorship only via our server proxy (key stays server-side). The
    // Cartridge strategy below uses Cartridge's own policy sponsorship instead.
    paymaster: { nodeUrl: `${window.location.origin}/api/paymaster` },
  });
  const { policies, coveredVaults } = await policiesReady;
  const wallet = await sdk.connectCartridge({
    // Object form with approval limits (security review R9-1); see toControllerSessionPolicies.
    policies: policies as unknown as Array<{ target: string; method: string }>,
    feeMode: { type: "paymaster" },
  });

  const signer: CircleSigner = {
    address: wallet.address,
    async execute(calls) {
      const tx = await wallet.execute(calls, { feeMode: { type: "paymaster" } });
      return { transactionHash: tx.hash };
    },
    async signTypedData(typedData: TypedData) {
      return stark.formatSignature(await wallet.signMessage(typedData));
    },
  };

  let activeVaults = coveredVaults;
  const connection: StarkzapConnection = {
    signer,
    vaults: [...activeVaults],
    covers(vault: string) {
      try {
        return activeVaults.includes(normalizeFelt(vault));
      } catch {
        return false;
      }
    },
    async updatePolicies(nextVaults: readonly string[]) {
      const controller = (
        wallet as unknown as { getController?: () => CartridgeControllerLike | undefined }
      ).getController?.();
      if (!controller || typeof controller.updateSession !== "function") {
        return "unsupported";
      }
      const next = await buildControllerSessionPolicies(config, nextVaults);
      const reply = await controller.updateSession({ policies: next.policies });
      // @cartridge/controller 0.13.x catches errors inside updateSession and returns undefined.
      if (!reply || reply.code !== "SUCCESS") {
        throw new Error("Cartridge session update was cancelled or failed.");
      }
      activeVaults = next.coveredVaults;
      connection.vaults = [...activeVaults];
      return "updated";
    },
    disconnect: () => wallet.disconnect(),
  };
  return connection;
}
