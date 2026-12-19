/**
 * STRK20 private mode (beta): feature flag and pinned Sepolia infrastructure.
 *
 * Every value here is public. The addresses and class hashes were checked on
 * 2026-11-30 against https://strk20.starknet.io/docs/contract-addresses and with
 * live Sepolia reads (docs/STRK20_PRIVATE_MODE.md, "Evidence"). They are pinned on
 * purpose: if StarkWare replaces the anonymizer, private mode stops (fail closed)
 * instead of sending funds to an address derived with an outdated formula.
 */
import { resolveSupportedNetwork, type SupportedNetwork } from "../contract/network";

/** Exact value that turns private mode on. Anything else (unset, "true", "0") keeps it off. */
export const PRIVATE_MODE_ON_VALUE = "1";

/**
 * Stable Cairo short string that scopes every shadow account of this app. Changing it
 * would move every member to a different shadow address, so it must never change.
 */
export const SHADOW_DAPP_NAME = "altinginibe";

/** Wallet API version that introduced shadow accounts (@starknet-io/types-js 0.10.4). */
export const REQUIRED_WALLET_API = "0.10.4";

export interface Strk20Infrastructure {
  /** Hex chain ID the connected wallet must report. */
  chainId: string;
  /** STRK20 privacy pool. */
  pool: string;
  /** Deployed privacy pool class pinned on Sepolia. */
  poolClassHash: string;
  /** Canonical ShadowAccountAnonymizer bound to `pool`. */
  anonymizer: string;
  /** Class of the anonymizer implementation whose address formula this app uses. */
  anonymizerClassHash: string;
  /** Class every shadow account must have before private funds may move. */
  shadowAccountClassHash: string;
  /** Cemented Primer class: the deployment class used for shadow address derivation. */
  primerClassHash: string;
  /** STRK token: the wallet pays the private-transaction fee from shielded STRK. */
  strkToken: string;
}

/** Starknet Sepolia, verified 2026-11-30 (pool get_version "2.1"). */
export const STRK20_SEPOLIA: Strk20Infrastructure = {
  chainId: "0x534e5f5345504f4c4941",
  pool: "0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91",
  poolClassHash: "0x6d163f2b27df0f53c5b0d019366261ba8034af1bef949dee920a60fe58bcf83",
  anonymizer: "0x010a2285310c107c731d997afc147afb7495daff6397c2d242133d9fe8d9b147",
  anonymizerClassHash: "0x0b61dee4f9f6b243f5310fbfab4224128db5c4815077b6329c232f8fc9af409",
  shadowAccountClassHash: "0x070e76435b6ddb74b11665d3bc3264aaf354f59329976f3ffcb03b2ab992b78f",
  primerClassHash: "0x00123e6bc1c14ae9934e933d3f64916a6116dd6b036a922b2b1f0815e0d1d300",
  strkToken: "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d",
};

/** STRK20 infrastructure for a network, or null where private mode is not available. */
export function strk20InfrastructureFor(network: SupportedNetwork): Strk20Infrastructure | null {
  // Mainnet is never a SupportedNetwork during the MVP; devnet has no STRK20 pool.
  return network === "sepolia" ? STRK20_SEPOLIA : null;
}

export type PrivateModeAvailability =
  | "off"
  | "on"
  | "unsupportedNetwork"
  | "unsupportedWalletMode"
  | "unsupportedInviteMode";

/**
 * Private mode is on only when NEXT_PUBLIC_PRIVATE_MODE is exactly "1", the app runs
 * the browser wallet mode ("starkzap"), the network is Sepolia, and V2 invite-ticket
 * mode (NEXT_PUBLIC_INVITE_TICKETS=1) is not enabled. The Cartridge passkey flow stays
 * the default either way.
 */
export function privateModeAvailability(
  env: Record<string, string | undefined>
): PrivateModeAvailability {
  if (env.NEXT_PUBLIC_PRIVATE_MODE?.trim() !== PRIVATE_MODE_ON_VALUE) return "off";
  if (env.NEXT_PUBLIC_WALLET_MODE?.trim().toLowerCase() !== "starkzap") {
    return "unsupportedWalletMode";
  }
  let network: SupportedNetwork;
  try {
    network = resolveSupportedNetwork(env);
  } catch {
    return "unsupportedNetwork";
  }
  if (!strk20InfrastructureFor(network)) return "unsupportedNetwork";
  if (env.NEXT_PUBLIC_INVITE_TICKETS?.trim() === PRIVATE_MODE_ON_VALUE) {
    return "unsupportedInviteMode";
  }
  return "on";
}

export function isPrivateModeEnabled(env: Record<string, string | undefined>): boolean {
  return privateModeAvailability(env) === "on";
}
