/**
 * Starkzap adapter: Cartridge Controller passkey sign-in (the key stays on the
 * user's device) with Cartridge's policy-based sponsorship for gasless calls.
 *
 * The SDK is loaded with a dynamic import so it only ever runs in the browser and
 * never during SSR or the Next.js build.
 */
import { stark, type TypedData } from "starknet";
import { normalizeFelt, sameFelt, type ChainConfig } from "../chain/config";
import type { CircleSigner } from "../chain/signer";
import {
  ERC20_ENTRYPOINTS,
  FACTORY_ENTRYPOINTS,
  MOCK_TOKEN_ENTRYPOINTS,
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
 * At 13 write methods per vault, 4 vaults + 3 base policies (55 policies) yield
 * a ~7.1 KB URL (safely under common 8 KB proxy/browser URL limits), whereas 5
 * vaults exceed 8 KB (~8.4 KB). Callers pass the active/target vault first so
 * it is always covered.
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
 * Session policies requested at connect time: factory.create_circle, exact
 * token approve, MockUSDC mint on Sepolia only, and every vault write
 * entrypoint for up to MAX_SESSION_VAULTS known vaults. A brand-new vault's
 * address is unknown until create_circle confirms, so the app updates the
 * session with that vault added instead of asking for a wildcard policy.
 * See docs/DECISIONS.md (F2-A) and docs/notes/r7-passkey-session.md.
 */
export function buildSessionPolicies(
  config: Pick<ChainConfig, "factoryAddress" | "tokenAddress"> & {
    network?: ChainConfig["network"];
  },
  vaults: readonly string[]
): SessionPolicy[] {
  const policies: SessionPolicy[] = [
    { target: config.factoryAddress, method: FACTORY_ENTRYPOINTS.createCircle },
    { target: config.tokenAddress, method: ERC20_ENTRYPOINTS.approve },
  ];
  if (config.network === "sepolia" && canMintTestUsdc(config)) {
    policies.push({ target: config.tokenAddress, method: MOCK_TOKEN_ENTRYPOINTS.mint });
  }
  const unique = normalizeSessionVaults(vaults, MAX_SESSION_VAULTS);
  for (const vault of unique) {
    for (const method of Object.values(VAULT_WRITE_ENTRYPOINTS)) {
      policies.push({ target: vault, method });
    }
  }
  return policies;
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
  let coveredVaults = normalizeSessionVaults(vaults, MAX_SESSION_VAULTS);
  const policies = buildSessionPolicies(config, coveredVaults);
  const wallet = await sdk.connectCartridge({
    policies,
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

  const connection: StarkzapConnection = {
    signer,
    vaults: [...coveredVaults],
    covers(vault: string) {
      try {
        return coveredVaults.includes(normalizeFelt(vault));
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
      const normalized = normalizeSessionVaults(nextVaults, MAX_SESSION_VAULTS);
      const nextPolicies = buildSessionPolicies(config, normalized);
      const { toSessionPolicies } = await import("@cartridge/controller");
      const reply = await controller.updateSession({
        policies: toSessionPolicies(nextPolicies),
      });
      // @cartridge/controller 0.13.x catches errors inside updateSession and returns undefined.
      if (!reply || reply.code !== "SUCCESS") {
        throw new Error("Cartridge session update was cancelled or failed.");
      }
      coveredVaults = normalized;
      connection.vaults = [...coveredVaults];
      return "updated";
    },
    disconnect: () => wallet.disconnect(),
  };
  return connection;
}
