/**
 * Connects a privacy wallet (Ready / Xverse) through starknet.js WalletAccountV6 for
 * private mode (beta). Used only when NEXT_PUBLIC_PRIVATE_MODE=1; the Cartridge passkey
 * flow is untouched.
 *
 * Capability detection uses wallet_supportedWalletApi only. It never probes
 * strk20Balances, which asks the user to reveal private balances.
 */
import { WalletAccountV6, walletV6 } from "starknet";
import { normalizeFelt, sameFelt } from "../chain/config";
import { isHexAddress } from "../chain/vaultPin";
import { REQUIRED_WALLET_API, type Strk20Infrastructure } from "./config";
import { strk20WalletErrorKey } from "./walletErrors";
import { isExpectedChain, isStarknetStandardWallet, type StarknetStandardWallet } from "./discovery";
import type { Strk20WalletAccount } from "./shadowSigner";

export type PrivateWalletErrorKey =
  | "PRIVATE_WALLET_UNSUPPORTED"
  | "PRIVATE_WRONG_NETWORK"
  | "PRIVATE_NO_ACCOUNT";

export class PrivateWalletError extends Error {
  constructor(
    public readonly key: PrivateWalletErrorKey,
    message: string
  ) {
    super(message);
    this.name = "PrivateWalletError";
  }
}

/**
 * Account handle: the STRK20 methods, the consent-gated balance read and a plain execute
 * for the public testnet helpers (mint to the member's own account).
 */
export type PrivateWalletAccount = Strk20WalletAccount &
  Pick<WalletAccountV6, "execute" | "strk20Balances"> & {
    unsubscribeChange?: () => void;
  };

export interface PrivateWalletConnection {
  account: PrivateWalletAccount;
  /** Immutable normalized main-wallet address captured at connect time (never reads mutable account.address). */
  readonly address: string;
  walletName: string;
  walletIcon: string | null;
  /** Wallet API versions the wallet reported. */
  walletApiVersions: string[];
  /**
   * Calls `onChange` when the wallet switches to another account or off Sepolia (see
   * isIdentityChange). Returns an unsubscribe.
   */
  onChange(onChange: () => void): () => void;
  assertNetwork(): Promise<void>;
  disconnect(): Promise<void>;
}

/** Injected for tests; defaults to starknet.js. */
export interface WalletApiPort {
  supportedWalletApi(wallet: StarknetStandardWallet): Promise<string[]>;
  requestChainId(wallet: StarknetStandardWallet): Promise<string>;
  connect(rpcUrl: string, wallet: StarknetStandardWallet): Promise<PrivateWalletAccount>;
  /** Wallet Standard "change" events; the callback receives the change properties. */
  subscribe(wallet: StarknetStandardWallet, callback: (change: unknown) => void): () => void;
}

/**
 * Longest balance-read authorization the app asks for, in seconds (Wallet API 0.10.4
 * `wallet_strk20Balances.valid_until`). Without it the wallet applies its own default window,
 * which may let this site read the private balance again later without a new prompt. The
 * app reads only on an explicit tap, so a short window costs nothing.
 */
export const BALANCE_READ_WINDOW_SECONDS = 10 * 60;

/** The `wallet_strk20Balances` request for `tokens`, valid for BALANCE_READ_WINDOW_SECONDS from `nowMs`. */
export function balanceReadRequest(tokens: readonly string[], nowMs: number) {
  return {
    type: "wallet_strk20Balances" as const,
    params: {
      tokens: [...tokens],
      valid_until: Math.floor(nowMs / 1000) + BALANCE_READ_WINDOW_SECONDS,
    },
  };
}

type BalanceReader = Pick<WalletAccountV6, "strk20Balances">;

/**
 * starknet.js 10.8.0 `WalletAccountV6.strk20Balances(tokens)` sends no `valid_until`. On this
 * account object only, balance reads go to the wallet's own `starknet:walletApi` feature with
 * the short window instead. The object stays the same (identity checks compare it).
 */
export function withShortBalanceReads<A extends BalanceReader>(
  account: A,
  wallet: StarknetStandardWallet,
  now: () => number = Date.now
): A {
  const strk20Balances: BalanceReader["strk20Balances"] = (tokens) => {
    const api = (wallet.features as unknown as Record<string, { request(req: unknown): Promise<unknown> }>)[
      "starknet:walletApi"
    ];
    return api.request(balanceReadRequest(tokens, now())) as ReturnType<BalanceReader["strk20Balances"]>;
  };
  Object.defineProperty(account, "strk20Balances", {
    value: strk20Balances,
    configurable: true,
    writable: true,
    enumerable: false,
  });
  return account;
}

export const STARKNET_JS_WALLET_PORT: WalletApiPort = {
  supportedWalletApi: (wallet) => walletV6.supportedWalletApi(wallet) as Promise<string[]>,
  requestChainId: (wallet) => walletV6.requestChainId(wallet) as Promise<string>,
  connect: async (rpcUrl, wallet) =>
    withShortBalanceReads(await WalletAccountV6.connect({ nodeUrl: rpcUrl }, wallet), wallet),
  subscribe: (wallet, callback) => walletV6.subscribeWalletEvent(wallet, (change) => callback(change)),
};

interface WalletChange {
  accounts?: ReadonlyArray<{ address?: unknown; chains?: readonly unknown[] }>;
  chains?: readonly unknown[];
}

function onExpectedChain(chains: readonly unknown[], expectedHex: string): boolean {
  const active = chains[0];
  return (
    typeof active === "string" &&
    active.startsWith("starknet:") &&
    isExpectedChain(active.slice(9), expectedHex)
  );
}

/**
 * True only when a Wallet Standard "change" event moves the member to another account or
 * off Sepolia. A change that repeats the same account (some wallets emit one right after
 * connecting) or only touches features keeps the private session.
 */
export function isIdentityChange(change: unknown, connectedAddress: string, expectedChainHex: string): boolean {
  if (!change || typeof change !== "object") return false;
  const c = change as WalletChange;
  if (c.accounts !== undefined) {
    const first = Array.isArray(c.accounts) ? c.accounts[0] : undefined;
    if (!first || typeof first.address !== "string" || !sameFelt(first.address, connectedAddress)) return true;
    if (Array.isArray(first.chains) && first.chains.length > 0 && !onExpectedChain(first.chains, expectedChainHex)) {
      return true;
    }
  }
  if (Array.isArray(c.chains) && c.chains.length > 0 && !onExpectedChain(c.chains, expectedChainHex)) return true;
  return false;
}

const MAX_WALLET_ICON_CHARS = 65_536;

/** Wallet Standard icons are data URIs; anything else (or oversized payloads) is not rendered. */
export function safeWalletIcon(icon: unknown): string | null {
  return typeof icon === "string" &&
    icon.length <= MAX_WALLET_ICON_CHARS &&
    /^data:image\/(svg\+xml|png|webp|gif|jpeg)[;,]/i.test(icon)
    ? icon
    : null;
}

function parseVersion(value: string): [number, number, number] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(value.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** True when any reported version is >= `required` (semver, numeric parts only). */
export function supportsWalletApi(versions: readonly string[], required = REQUIRED_WALLET_API): boolean {
  const want = parseVersion(required);
  if (!want) return false;
  return versions.some((v) => {
    const have = parseVersion(String(v));
    if (!have) return false;
    for (let i = 0; i < 3; i += 1) {
      if (have[i] !== want[i]) return have[i] > want[i];
    }
    return true;
  });
}

export { isExpectedChain };

/**
 * The Wallet API versions the wallet reports. A wallet that cannot answer this capability
 * query (no list of strings, or a failure that is not a Wallet API error such as a refusal)
 * is treated as unsupported: it must never look like a working STRK20 wallet.
 */
async function reportedWalletApiVersions(port: WalletApiPort, wallet: StarknetStandardWallet): Promise<string[]> {
  let reported: unknown;
  try {
    reported = await port.supportedWalletApi(wallet);
  } catch (err) {
    if (strk20WalletErrorKey(err)) throw err;
    throw new PrivateWalletError(
      "PRIVATE_WALLET_UNSUPPORTED",
      `This wallet could not report its Starknet Wallet API version (${REQUIRED_WALLET_API} needed).`
    );
  }
  if (!Array.isArray(reported) || !reported.every((v) => typeof v === "string")) {
    throw new PrivateWalletError(
      "PRIVATE_WALLET_UNSUPPORTED",
      `This wallet reported its Starknet Wallet API versions in an unreadable form (${REQUIRED_WALLET_API} needed).`
    );
  }
  return reported.slice();
}

export async function connectPrivateWallet(
  wallet: StarknetStandardWallet,
  options: { rpcUrl: string; infra: Strk20Infrastructure; port?: WalletApiPort }
): Promise<PrivateWalletConnection> {
  const port = options.port ?? STARKNET_JS_WALLET_PORT;
  if (!isStarknetStandardWallet(wallet)) {
    throw new PrivateWalletError("PRIVATE_WALLET_UNSUPPORTED", "This wallet lacks a required Starknet feature.");
  }
  const versions = await reportedWalletApiVersions(port, wallet);
  if (!supportsWalletApi(versions)) {
    throw new PrivateWalletError(
      "PRIVATE_WALLET_UNSUPPORTED",
      `This wallet does not report Starknet Wallet API ${REQUIRED_WALLET_API}.`
    );
  }
  const assertNetwork = async () => {
    const chainId = await port.requestChainId(wallet);
    if (!isExpectedChain(chainId, options.infra.chainId)) {
      throw new PrivateWalletError("PRIVATE_WRONG_NETWORK", "Switch the wallet to Starknet Sepolia.");
    }
  };
  await assertNetwork();
  const account = await port.connect(options.rpcUrl, wallet);
  const rawAddress = typeof account?.address === "string" ? account.address.trim() : "";
  if (!isHexAddress(rawAddress)) {
    try {
      account?.unsubscribeChange?.();
    } catch {
      // ignore
    }
    throw new PrivateWalletError("PRIVATE_NO_ACCOUNT", "The wallet connected without an account.");
  }
  // Capture the connected address immutably: WalletAccountV6 registers its own "change"
  // listener before ours and mutates `account.address` in place when the user switches accounts.
  const connectedAddress = normalizeFelt(rawAddress);
  const features = wallet.features as unknown as Record<string, { disconnect?: () => Promise<void> }>;
  return {
    account,
    address: connectedAddress,
    walletName: wallet.name,
    walletIcon: safeWalletIcon(wallet.icon),
    walletApiVersions: versions,
    onChange: (onChange) =>
      port.subscribe(wallet, (change) => {
        if (isIdentityChange(change, connectedAddress, options.infra.chainId)) onChange();
      }),
    assertNetwork,
    async disconnect() {
      try {
        account.unsubscribeChange?.();
      } catch {
        // ignore
      }
      try {
        await features["standard:disconnect"]?.disconnect?.();
      } catch {
        // Disconnecting is best effort; local state is cleared by the caller anyway.
      }
    },
  };
}
