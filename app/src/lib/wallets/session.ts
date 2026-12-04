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
import { normalizeFelt, readChainConfig, publicEnv, type ChainConfig } from "../chain/config";
import { readKnownVaultsForConfig } from "../chain/keyring";
import type { CircleSigner } from "../chain/signer";
import { getCurrentUser, getWalletConfig, type WalletMode } from "../wallet";
import type { DevnetPersona, DevnetWallet } from "./devnetWallet";
import {
  MAX_SESSION_VAULTS,
  normalizeSessionVaults,
  type StarkzapConnection,
} from "./starkzapWallet";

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

/** "private": a STRK20 shadow account of one circle (private mode, beta; lib/strk20). */
export type WalletKind = "mock" | "devnet" | "cartridge" | "private";

export interface WalletSnapshot {
  mode: WalletMode;
  status: "idle" | "connecting" | "connected" | "readOnly";
  kind: WalletKind | null;
  /** kind "private": the per-circle shadow account, never the member's main wallet. */
  address: string | null;
  personas: DevnetPersona[];
  personaIndex: number | null;
  /** i18n key under `wallet` explaining a read-only or failed state. */
  messageKey: string | null;
  gasless: boolean;
  /** kind "private": the only circle the active shadow signer may act on. */
  privateVault?: string | null;
}

const PERSONA_KEY = "savings-circle-devnet-persona";

let snapshot: WalletSnapshot = initialSnapshot();
let devnet: DevnetWallet | null = null;
let signer: CircleSigner | null = null;
let cartridgeConn: StarkzapConnection | null = null;
const listeners = new Set<() => void>();
let autoConnectStarted = false;

/**
 * Codex review, finding 2: identity generation. Every choice of the active identity (passkey,
 * local test wallet, private identity) and every sign-out starts a new generation. An async
 * connect or session refresh that started under an older generation never writes its result:
 * it closes what it opened (unless the newer choice is another passkey sign-in, which must not
 * be logged out) and leaves the newer choice in place.
 */
type IdentityIntent = "cartridge" | "devnet" | "private" | "signout";
let identityGeneration = 0;
let identityIntent: IdentityIntent | null = null;

function beginIdentityChange(intent: IdentityIntent): number {
  identityGeneration += 1;
  identityIntent = intent;
  return identityGeneration;
}

function isCurrentGeneration(generation: number): boolean {
  return generation === identityGeneration;
}

/** Closes a connection whose result arrived too late, unless a newer passkey sign-in owns Cartridge. */
async function discardLateConnection(conn: StarkzapConnection): Promise<void> {
  if (identityIntent === "cartridge") return;
  await conn.disconnect().catch(() => undefined);
}

class WalletChangedError extends Error {
  constructor() {
    super("The wallet changed while the session was being updated.");
    this.name = "WalletChangedError";
  }
}
/**
 * Registered by lib/strk20/privateSession when private mode connects a wallet, so the
 * other sign-in paths can end it first (one identity at a time). Avoids an import cycle.
 */
let privateTeardown: (() => Promise<void>) | null = null;

export function registerPrivateTeardown(teardown: (() => Promise<void>) | null): void {
  privateTeardown = teardown;
}

async function endPrivateMode(): Promise<void> {
  const teardown = privateTeardown;
  if (!teardown) return;
  privateTeardown = null;
  await teardown().catch(() => undefined);
}

/**
 * Private mode (beta): makes the shadow account of `vault` the active signer. The
 * snapshot address becomes the shadow address, so every existing circle screen treats
 * the member exactly as on-chain (the vault only knows the shadow account).
 */
export function setPrivateIdentity(shadowSigner: CircleSigner, vault: string): void {
  beginIdentityChange("private");
  signer = shadowSigner;
  set({
    status: "connected",
    kind: "private",
    address: shadowSigner.address,
    personas: [],
    personaIndex: null,
    messageKey: null,
    gasless: false,
    privateVault: normalizeFelt(vault),
  });
}

/**
 * 2026-12-01 audit, G2: the user picked a privacy wallet. The choice starts a new identity
 * generation at the first click, before any wallet prompt, so a passkey or local-wallet connect
 * or a session refresh still in flight never becomes active afterwards (its late result is
 * closed). The passkey or local wallet is signed out at once; a private identity that is already
 * active is left to private mode, which replaces or ends it.
 */
export async function beginPrivateWalletSelection(): Promise<void> {
  const generation = beginIdentityChange("private");
  if (snapshot.kind === "private") return;
  const conn = cartridgeConn;
  cartridgeConn = null;
  signer = null;
  const idle = {
    status: "idle" as const,
    kind: null,
    address: null,
    personaIndex: null,
    messageKey: null,
    privateVault: null,
  };
  set(idle);
  if (conn) await conn.disconnect().catch(() => undefined);
  if (isCurrentGeneration(generation) && snapshot.kind === null) set(idle);
}

/** Drops the shadow signer (wallet disconnected, account/network changed, unbinding). */
export function clearPrivateIdentity(messageKey: string | null = null): void {
  if (snapshot.kind !== "private") return;
  beginIdentityChange("signout");
  signer = null;
  set({
    status: messageKey ? "readOnly" : "idle",
    kind: null,
    address: null,
    personaIndex: null,
    messageKey,
    gasless: false,
    privateVault: null,
  });
}

/**
 * Thrown when refreshing the Cartridge Controller session to include a newly
 * created or joined vault fails or is cancelled by the user. UI flows catch
 * this to show an explicit retry button (fresh user gesture).
 */
export class SessionRefreshError extends Error {
  constructor(
    public readonly vault: string,
    message = "Passkey session approval is required for this circle."
  ) {
    super(message);
    this.name = "SessionRefreshError";
  }
}

/**
 * Merges `extra` vault addresses (highest priority) with every vault known on
 * this device for the current network + factory, normalized and capped at
 * MAX_SESSION_VAULTS so the Cartridge Keychain iframe URL stays bounded.
 */
export function mergeSessionVaults(
  config: Pick<ChainConfig, "network" | "factoryAddress">,
  extra: readonly string[] = []
): string[] {
  const known = readKnownVaultsForConfig(config);
  return normalizeSessionVaults([...extra, ...known], MAX_SESSION_VAULTS);
}

/** True when the active Cartridge session already covers `vault`. */
export function isVaultCoveredBySession(vault: string): boolean {
  if (!cartridgeConn) return false;
  return cartridgeConn.covers(vault);
}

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

/** The account that signs writes, or null while a wallet transition is in progress. */
export function getActiveSigner(): CircleSigner | null {
  return snapshot.status === "connected" ? signer : null;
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
  // Record the new intent before waiting for private-mode cleanup (PR #13), and drop the old
  // signer and connection at once so nothing stale can sign meanwhile (PR #15).
  const teardown = endPrivateMode();
  const generation = beginIdentityChange("devnet");
  const prevConn = cartridgeConn;
  cartridgeConn = null;
  signer = null;
  set({
    status: "connecting",
    kind: null,
    address: null,
    personaIndex: null,
    messageKey: null,
    gasless: false,
    privateVault: null,
  });
  await teardown;
  if (prevConn) await prevConn.disconnect().catch(() => undefined);
  if (!isCurrentGeneration(generation)) return;
  try {
    if (!devnet) {
      const mod = await loadDevnetModule();
      if (!isCurrentGeneration(generation)) return;
      if (!mod) throw new Error("Local test wallet is devnet-only.");
      const wallet = await mod.connectDevnetWallet(config);
      devnet ??= wallet;
    }
    if (!isCurrentGeneration(generation)) return;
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
    if (!isCurrentGeneration(generation)) return;
    signer = null;
    set({ status: "readOnly", kind: null, address: null, messageKey: "devnetUnavailable" });
  }
}

export async function switchPersona(index: number): Promise<void> {
  if (snapshot.kind !== "devnet") return;
  await connectDevnet(index);
}

/** Passkey sign-in through Starkzap + Cartridge Controller (user gesture required). */
export async function connectCartridge(extra: readonly string[] = []): Promise<void> {
  const config = getChainConfigOrNull();
  if (!config) {
    set({ status: "readOnly", messageKey: "notConfigured" });
    return;
  }
  if (config.network === "devnet") {
    await connectDevnet();
    return;
  }
  // Record the new intent before waiting for private-mode cleanup (PR #13), and drop the old
  // signer and connection at once so nothing stale can sign meanwhile (PR #15).
  const teardown = endPrivateMode();
  const generation = beginIdentityChange("cartridge");
  cartridgeConn = null;
  signer = null;
  set({
    status: "connecting",
    kind: null,
    address: null,
    personas: [],
    personaIndex: null,
    messageKey: null,
    gasless: false,
    privateVault: null,
  });
  await teardown;
  if (!isCurrentGeneration(generation)) return;
  try {
    const mergedVaults = mergeSessionVaults(config, extra);
    const { connectStarkzapCartridge } = await import("./starkzapWallet");
    if (!isCurrentGeneration(generation)) return;
    const conn = await connectStarkzapCartridge(config, mergedVaults);
    if (!isCurrentGeneration(generation)) {
      // A newer choice (another sign-in, private identity, sign-out) won while this one waited.
      await discardLateConnection(conn);
      return;
    }
    signer = conn.signer;
    cartridgeConn = conn;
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
    if (!isCurrentGeneration(generation)) return;
    signer = null;
    cartridgeConn = null;
    set({ status: "readOnly", kind: null, address: null, messageKey: "cartridgeUnavailable" });
  }
}

/**
 * Ensures the active Cartridge session policies cover `vault`.
 * No-op in mock mode, on devnet, when no Cartridge session is active, or when
 * `vault` is already covered. When a refresh is needed, updates policies in
 * place via Controller.updateSession (falling back to disconnect + reconnect if
 * updateSession is unavailable). Throws SessionRefreshError if cancelled/blocked.
 */
export async function ensureSessionCovers(vault: string): Promise<void> {
  if (snapshot.mode === "mock" || snapshot.status !== "connected" ||
      snapshot.kind !== "cartridge" || !cartridgeConn) {
    return;
  }
  const config = getChainConfigOrNull();
  if (!config || config.network === "devnet") {
    return;
  }
  const normVault = normalizeFelt(vault);
  if (cartridgeConn.covers(normVault)) {
    return;
  }
  const mergedVaults = mergeSessionVaults(config, [normVault]);
  // Codex review, finding 2: the refresh belongs to this connection and this generation only.
  const generation = identityGeneration;
  const conn = cartridgeConn;
  const stillCurrent = () => isCurrentGeneration(generation) && cartridgeConn === conn;
  try {
    const status = await conn.updatePolicies(mergedVaults);
    if (!stillCurrent()) throw new WalletChangedError();
    if (status === "updated") {
      if (!conn.covers(normVault)) {
        throw new Error("Session policy update did not cover this circle.");
      }
      return;
    }
    // Fallback for controllers without updateSession: drop active signer immediately, then
    // disconnect and reconnect so no stale signer remains reachable during the await.
    cartridgeConn = null;
    signer = null;
    set({ status: "idle", kind: null, address: null, personaIndex: null, messageKey: null });
    await conn.disconnect().catch(() => undefined);
    if (!isCurrentGeneration(generation)) throw new WalletChangedError();
    const { connectStarkzapCartridge } = await import("./starkzapWallet");
    if (!isCurrentGeneration(generation)) throw new WalletChangedError();
    const nextConn = await connectStarkzapCartridge(config, mergedVaults);
    if (!isCurrentGeneration(generation)) {
      await discardLateConnection(nextConn);
      throw new WalletChangedError();
    }
    signer = nextConn.signer;
    cartridgeConn = nextConn;
    set({
      status: "connected",
      kind: "cartridge",
      address: nextConn.signer.address,
      gasless: true,
      messageKey: null,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Session policy update failed.";
    throw new SessionRefreshError(normVault, detail);
  }
}

export async function disconnectWallet(): Promise<void> {
  // Codex review, finding 2: sign-out wins over every connect or refresh still in flight, and
  // the old signer is dropped at once rather than after the awaits below.
  const generation = beginIdentityChange("signout");
  const conn = cartridgeConn;
  cartridgeConn = null;
  signer = null;
  const idle = {
    status: "idle" as const,
    kind: null,
    address: null,
    personaIndex: null,
    messageKey: null,
    privateVault: null,
  };
  set(idle);
  await endPrivateMode();
  if (conn) await conn.disconnect().catch(() => undefined);
  if (isCurrentGeneration(generation)) set(idle);
}

/** Test-only helper to reset the module-level wallet session store. */
export function resetWalletSessionForTests(): void {
  identityGeneration += 1;
  identityIntent = null;
  cartridgeConn = null;
  devnet = null;
  signer = null;
  privateTeardown = null;
  autoConnectStarted = false;
  snapshot = initialSnapshot();
  for (const l of listeners) l();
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
