/**
 * Minimal Wallet Standard discovery for Starknet wallets (private mode, beta).
 *
 * Same protocol as @starknet-io/get-starknet-discovery 6.0.6's standard-wallet route
 * (the discovery used by the STRK20 starters), without its MetaMask/virtual-wallet
 * adapters and their dependency tree: the app announces itself with
 * "wallet-standard:app-ready" and wallets register through
 * "wallet-standard:register-wallet". Only wallets with all four Starknet Wallet Standard
 * features are kept. Legacy `window.starknet_*` injection is not scanned: STRK20 shadow
 * accounts need Wallet API 0.10.4, which only recent wallet-standard wallets expose.
 */
import type { WalletAccountV6 } from "starknet";

/** A Wallet Standard wallet with Starknet features, as WalletAccountV6.connect expects. */
export type StarknetStandardWallet = Parameters<typeof WalletAccountV6.connect>[1];

/** Same list as get-starknet-wallet-standard 6.x RequiredStarknetFeatures. */
export const REQUIRED_STARKNET_FEATURES = [
  "starknet:walletApi",
  "standard:connect",
  "standard:disconnect",
  "standard:events",
] as const;

export function isStarknetStandardWallet(wallet: unknown): wallet is StarknetStandardWallet {
  if (!wallet || typeof wallet !== "object") return false;
  const w = wallet as { name?: unknown; features?: unknown };
  if (typeof w.name !== "string" || !w.features || typeof w.features !== "object") return false;
  const features = w.features as Record<string, unknown>;
  return REQUIRED_STARKNET_FEATURES.every((f) => f in features);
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

export function startWalletDiscovery(target: Window | undefined = globalThis.window): WalletDiscovery {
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
        if (!isStarknetStandardWallet(candidate)) continue;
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
