/**
 * Minimal Wallet Standard discovery for Starknet wallets (private mode, beta).
 *
 * Same protocol as @starknet-io/get-starknet-discovery 6.0.6's standard-wallet route
 * (the discovery used by the STRK20 starters), without its MetaMask/virtual-wallet
 * adapters and their dependency tree: the app announces itself with
 * "wallet-standard:app-ready" and wallets register through
 * "wallet-standard:register-wallet". Only wallets whose four Starknet Wallet Standard
 * features expose the methods starknet.js calls are kept, and a wallet that lists its chains
 * without the private-mode network is left out. Legacy `window.starknet_*` injection is not
 * scanned: STRK20 shadow accounts need Wallet API 0.10.4, which only recent wallet-standard
 * wallets expose.
 *
 * These checks only read what the wallet published when it registered: no request is sent to
 * the wallet and nothing about the member is read.
 */
import type { WalletAccountV6 } from "starknet";
import { sameFelt } from "../chain/config";

/** A Wallet Standard wallet with Starknet features, as WalletAccountV6.connect expects. */
export type StarknetStandardWallet = Parameters<typeof WalletAccountV6.connect>[1];

/** Same list as get-starknet-wallet-standard 6.x RequiredStarknetFeatures. */
export const REQUIRED_STARKNET_FEATURES = [
  "starknet:walletApi",
  "standard:connect",
  "standard:disconnect",
  "standard:events",
] as const;

/**
 * The method each required feature must expose. starknet.js 10 (walletV6 / WalletAccountV6)
 * calls the first three without a guard; disconnect ends the session.
 */
const REQUIRED_FEATURE_METHODS: Record<(typeof REQUIRED_STARKNET_FEATURES)[number], string> = {
  "starknet:walletApi": "request",
  "standard:connect": "connect",
  "standard:disconnect": "disconnect",
  "standard:events": "on",
};

/**
 * True when every required Starknet feature is an object with its method as a function. A
 * feature that is only named (or whose method is missing) would fail with a raw error after
 * the member chose the wallet, so such a wallet is not offered.
 */
export function isStarknetStandardWallet(wallet: unknown): wallet is StarknetStandardWallet {
  if (!wallet || typeof wallet !== "object") return false;
  try {
    const w = wallet as { name?: unknown; features?: unknown };
    if (typeof w.name !== "string" || !w.features || typeof w.features !== "object") return false;
    const features = w.features as Record<string, unknown>;
    return REQUIRED_STARKNET_FEATURES.every((name) => {
      const feature = features[name];
      if (!feature || typeof feature !== "object") return false;
      return typeof (feature as Record<string, unknown>)[REQUIRED_FEATURE_METHODS[name]] === "function";
    });
  } catch {
    // A getter that throws is a wallet the app cannot use.
    return false;
  }
}

/** Accepts the hex chain ID or its short-string name ("SN_SEPOLIA"). */
export function isExpectedChain(chainId: string, expectedHex: string): boolean {
  const trimmed = String(chainId ?? "").trim();
  if (sameFelt(trimmed, expectedHex)) return true;
  const hex = `0x${Array.from(trimmed, (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("")}`;
  return /^SN_[A-Z]+$/.test(trimmed) && sameFelt(hex, expectedHex);
}

/**
 * False only when the wallet lists the chains it supports and none of them is the Starknet
 * chain `expectedChainHex` ("starknet:SN_SEPOLIA" or "starknet:0x534e…"). A wallet with no
 * chain list is kept: the network is checked again with wallet_requestChainId on connect.
 */
export function declaresStarknetChain(wallet: StarknetStandardWallet, expectedChainHex: string): boolean {
  try {
    const chains = (wallet as unknown as { chains?: unknown }).chains;
    if (!Array.isArray(chains) || chains.length === 0) return true;
    return chains.some(
      (chain) =>
        typeof chain === "string" &&
        chain.startsWith("starknet:") &&
        isExpectedChain(chain.slice("starknet:".length), expectedChainHex)
    );
  } catch {
    return false;
  }
}

/** A wallet the private-mode chooser may offer: callable Starknet features, right network. */
export function isUsablePrivacyWallet(
  wallet: unknown,
  expectedChainHex: string | null
): wallet is StarknetStandardWallet {
  if (!isStarknetStandardWallet(wallet)) return false;
  return expectedChainHex === null || declaresStarknetChain(wallet, expectedChainHex);
}

/** Wallet API identity the wallet reports in its `starknet:walletApi` feature, for display. */
export function walletApiIdentity(wallet: StarknetStandardWallet): { id: string | null; version: string | null } {
  const feature = (wallet.features as unknown as Record<string, { id?: unknown; walletVersion?: unknown }>)[
    "starknet:walletApi"
  ];
  const clean = (v: unknown) =>
    typeof v === "string" && /^[\w .:@/+-]{1,40}$/.test(v.trim()) ? v.trim() : null;
  return { id: clean(feature?.id), version: clean(feature?.walletVersion) };
}

export interface WalletDiscovery {
  getWallets(): StarknetStandardWallet[];
  subscribe(listener: (wallets: StarknetStandardWallet[]) => void): () => void;
  stop(): void;
}

interface RegisterApi {
  register(...wallets: unknown[]): () => void;
}

/**
 * Starts listening for Starknet wallets on `target` (the browser window). Safe to call
 * once per page; wallets that register later are added as they arrive.
 */
/** Upper bound on wallets kept per page, so a hostile page or extension cannot flood the list (R12 F-06). */
export const MAX_DISCOVERED_WALLETS = 32;

export function startWalletDiscovery(
  target: Window | undefined = globalThis.window,
  options: { chainId?: string | null } = {}
): WalletDiscovery {
  const chainId = options.chainId ?? null;
  let wallets: StarknetStandardWallet[] = [];
  const listeners = new Set<(w: StarknetStandardWallet[]) => void>();
  const emit = () => {
    const copy = wallets.slice();
    for (const l of listeners) l(copy);
  };

  const api: RegisterApi = Object.freeze({
    register(...candidates: unknown[]) {
      const added: StarknetStandardWallet[] = [];
      for (const candidate of candidates) {
        if (!isUsablePrivacyWallet(candidate, chainId)) continue;
        // Only the same wallet object registering twice is ignored. A second wallet with the
        // SAME NAME is kept (PR1 review A3): an extension that registers first as "Ready"
        // must not hide the real one; the UI shows both and warns.
        if (wallets.includes(candidate)) continue;
        if (wallets.length >= MAX_DISCOVERED_WALLETS) break;
        wallets = [...wallets, candidate];
        added.push(candidate);
      }
      if (added.length > 0) emit();
      return () => {
        const before = wallets.length;
        wallets = wallets.filter((w) => !added.includes(w));
        if (wallets.length !== before) emit();
      };
    },
  });

  if (!target || typeof target.addEventListener !== "function") {
    return { getWallets: () => [], subscribe: () => () => undefined, stop: () => undefined };
  }

  const onRegister = (event: Event) => {
    const callback = (event as CustomEvent<unknown>).detail;
    if (typeof callback === "function") {
      try {
        (callback as (api: RegisterApi) => void)(api);
      } catch {
        // A misbehaving wallet must not break discovery for the others.
      }
    }
  };
  target.addEventListener("wallet-standard:register-wallet", onRegister);
  try {
    target.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
  } catch {
    // Environments without CustomEvent simply see no wallets.
  }

  return {
    getWallets: () => wallets.slice(),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    stop() {
      target.removeEventListener("wallet-standard:register-wallet", onRegister);
      listeners.clear();
    },
  };
}
