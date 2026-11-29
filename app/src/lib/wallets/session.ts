"use client";

/**
 * Client-side wallet session store (framework-agnostic; React reads it through
 * useSyncExternalStore in useWallet.ts).
 *
 * Mode selection (NEXT_PUBLIC_WALLET_MODE):
 * - mock:     simulated session from lib/wallet.ts ("Simulated" labels stay).
 * - devnet:   local test wallet over the devnet's predeployed accounts.
 * - starkzap: Cartridge Controller passkey via Starkzap. On devnet it falls back
 *             to the local test wallet; on Sepolia, if Cartridge is unavailable,
 *             the app stays read-only with a clear message.
 */
import { readChainConfig, publicEnv, type ChainConfig } from "../chain/config";
import type { CircleSigner } from "../chain/signer";
import { getCurrentUser, getWalletConfig, type WalletMode } from "../wallet";
import type { DevnetPersona, DevnetWallet } from "./devnetWallet";

/**
 * The local test wallet module is loaded only in builds whose literal
 * NEXT_PUBLIC_STARKNET_NETWORK is "devnet". Next.js inlines the value, so in a
 * Sepolia build this branch is dead code and the key-handling module is not
 * reachable at runtime (and is not emitted when the bundler drops the branch).
 */
async function loadDevnetModule(): Promise<typeof import("./devnetWallet") | null> {
  if (process.env.NEXT_PUBLIC_STARKNET_NETWORK !== "devnet") return null;
  return import("./devnetWallet");
}

export type WalletKind = "mock" | "devnet" | "cartridge";

export interface WalletSnapshot {
  mode: WalletMode;
  status: "idle" | "connecting" | "connected" | "readOnly";
  kind: WalletKind | null;
  address: string | null;
  personas: DevnetPersona[];
  personaIndex: number | null;
  /** i18n key under `wallet` explaining a read-only or failed state. */
  messageKey: string | null;
  gasless: boolean;
}

const PERSONA_KEY = "savings-circle-devnet-persona";

let snapshot: WalletSnapshot = initialSnapshot();
let devnet: DevnetWallet | null = null;
let signer: CircleSigner | null = null;
let cartridgeDisconnect: (() => Promise<void>) | null = null;
const listeners = new Set<() => void>();
let autoConnectStarted = false;

function initialSnapshot(): WalletSnapshot {
  let mode: WalletMode = "mock";
  try {
    mode = getWalletConfig().mode;
  } catch {
    mode = "mock";
  }
  if (mode === "mock") {
    const user = getCurrentUser();
    return {
      mode,
      status: "connected",
      kind: "mock",
      address: user.address,
      personas: [],
      personaIndex: null,
      messageKey: null,
      gasless: true,
    };
  }
  return {
    mode,
    status: "idle",
    kind: null,
    address: null,
    personas: [],
    personaIndex: null,
    messageKey: null,
    gasless: false,
  };
}

function set(next: Partial<WalletSnapshot>): void {
  snapshot = { ...snapshot, ...next };
  for (const l of listeners) l();
}

export function subscribeWallet(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getWalletSnapshot(): WalletSnapshot {
  return snapshot;
}

const SERVER_SNAPSHOT = initialSnapshot();
export function getServerWalletSnapshot(): WalletSnapshot {
  return SERVER_SNAPSHOT;
}

/** The account that signs writes, or null when read-only / disconnected. */
export function getActiveSigner(): CircleSigner | null {
  return signer;
}

export function getChainConfigOrNull(): ChainConfig | null {
  try {
    return readChainConfig(publicEnv());
  } catch {
    return null;
  }
}

function storedPersona(): number {
  try {
    const raw = window.localStorage.getItem(PERSONA_KEY);
    const n = raw === null ? 0 : Number.parseInt(raw, 10);
    return Number.isInteger(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

export async function connectDevnet(index?: number): Promise<void> {
  const config = getChainConfigOrNull();
  if (!config) {
    set({ status: "readOnly", messageKey: "notConfigured" });
    return;
  }
  set({ status: "connecting", messageKey: null });
  try {
    if (!devnet) {
      const mod = await loadDevnetModule();
      if (!mod) throw new Error("Local test wallet is devnet-only.");
      devnet = await mod.connectDevnetWallet(config);
    }
    const wanted = index ?? storedPersona();
    const personaIndex = wanted < devnet.personas.length ? wanted : 0;
    signer = devnet.signerFor(personaIndex);
    try {
      window.localStorage.setItem(PERSONA_KEY, String(personaIndex));
    } catch {
      // ignore storage failures
    }
    set({
      status: "connected",
      kind: "devnet",
      address: signer.address,
      personas: devnet.personas,
      personaIndex,
      gasless: true,
      messageKey: snapshot.mode === "starkzap" ? "fallbackDevnet" : null,
    });
  } catch {
    signer = null;
    set({ status: "readOnly", kind: null, address: null, messageKey: "devnetUnavailable" });
  }
}

export async function switchPersona(index: number): Promise<void> {
  if (snapshot.kind !== "devnet") return;
  await connectDevnet(index);
}

/** Passkey sign-in through Starkzap + Cartridge Controller (user gesture required). */
export async function connectCartridge(vaults: readonly string[] = []): Promise<void> {
  const config = getChainConfigOrNull();
  if (!config) {
    set({ status: "readOnly", messageKey: "notConfigured" });
    return;
  }
  if (config.network === "devnet") {
    await connectDevnet();
    return;
  }
  set({ status: "connecting", messageKey: null });
  try {
    const { connectStarkzapCartridge } = await import("./starkzapWallet");
    const conn = await connectStarkzapCartridge(config, vaults);
    signer = conn.signer;
    cartridgeDisconnect = conn.disconnect;
    set({
      status: "connected",
      kind: "cartridge",
      address: conn.signer.address,
      personas: [],
      personaIndex: null,
      gasless: true,
      messageKey: null,
    });
  } catch {
    signer = null;
    set({ status: "readOnly", kind: null, address: null, messageKey: "cartridgeUnavailable" });
  }
}

export async function disconnectWallet(): Promise<void> {
  if (cartridgeDisconnect) await cartridgeDisconnect().catch(() => undefined);
  cartridgeDisconnect = null;
  signer = null;
  set({ status: "idle", kind: null, address: null, personaIndex: null, messageKey: null });
}

/**
 * Runs once per page load. devnet mode connects the local test wallet right away;
 * starkzap mode on a devnet network falls back to it too. Cartridge needs a user
 * gesture (popup), so Sepolia waits for the sign-in button.
 */
export async function autoConnectWallet(): Promise<void> {
  if (autoConnectStarted || snapshot.mode === "mock") return;
  autoConnectStarted = true;
  const config = getChainConfigOrNull();
  if (!config) {
    set({ status: "readOnly", messageKey: "notConfigured" });
    return;
  }
  if (config.network === "devnet") {
    const mod = await loadDevnetModule();
    if (mod && (await mod.isDevnetAvailable(config))) {
      await connectDevnet();
    } else {
      set({ status: "readOnly", messageKey: "devnetUnavailable" });
    }
  }
}
