/**
 * Starkzap adapter: Cartridge Controller passkey sign-in (the key stays on the
 * user's device) with Cartridge's policy-based sponsorship for gasless calls.
 *
 * The SDK is loaded with a dynamic import so it only ever runs in the browser and
 * never during SSR or the Next.js build.
 */
import { stark, type TypedData } from "starknet";
import type { ChainConfig } from "../chain/config";
import type { CircleSigner } from "../chain/signer";
import { ERC20_ENTRYPOINTS, FACTORY_ENTRYPOINTS, VAULT_WRITE_ENTRYPOINTS } from "../contract/names";

export interface SessionPolicy {
  target: string;
  method: string;
}

/**
 * Session policies requested at connect time: factory.create_circle, exact
 * token approve, and every vault write entrypoint for the vaults this device
 * already knows. A brand-new vault's address is unknown until create_circle
 * confirms, so the app reconnects with that one vault added (user re-approves)
 * instead of asking for a wildcard policy. See docs/DECISIONS.md (F2-A).
 */
export function buildSessionPolicies(
  config: Pick<ChainConfig, "factoryAddress" | "tokenAddress">,
  vaults: readonly string[]
): SessionPolicy[] {
  const policies: SessionPolicy[] = [
    { target: config.factoryAddress, method: FACTORY_ENTRYPOINTS.createCircle },
    { target: config.tokenAddress, method: ERC20_ENTRYPOINTS.approve },
  ];
  const unique = Array.from(new Set(vaults.map((v) => v.toLowerCase())));
  for (const vault of unique) {
    for (const method of Object.values(VAULT_WRITE_ENTRYPOINTS)) {
      policies.push({ target: vault, method });
    }
  }
  return policies;
}

export interface StarkzapConnection {
  signer: CircleSigner;
  vaults: string[];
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
  const { StarkZap } = await import("starkzap");
  const sdk = new StarkZap({
    network: "sepolia",
    rpcUrl: config.rpcUrl,
    // AVNU sponsorship only via our server proxy (key stays server-side). The
    // Cartridge strategy below uses Cartridge's own policy sponsorship instead.
    paymaster: { nodeUrl: `${window.location.origin}/api/paymaster` },
  });
  const policies = buildSessionPolicies(config, vaults);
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
  return {
    signer,
    vaults: Array.from(new Set(vaults.map((v) => v.toLowerCase()))),
    disconnect: () => wallet.disconnect(),
  };
}
