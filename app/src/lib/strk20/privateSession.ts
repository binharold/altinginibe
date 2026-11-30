"use client";

/**
 * Client-side private mode (beta) session: privacy wallet connection, per-circle shadow
 * identity and the device's acknowledgement of the private-mode warning.
 *
 * Privacy rules kept here:
 * - Only the FULL commitment of one circle is ever requested from the wallet; the
 *   partial commitment (which would link all of a member's circles) never is.
 * - This module keeps commitments and shadow addresses in memory only; after a reload
 *   the wallet is asked again. The one device copy elsewhere is a pending private name
 *   claim (lib/strk20/pendingClaims.ts), deleted once the server stored the name; the
 *   server itself receives the shadow address and commitment only with that claim.
 * - The member's main wallet address is never sent to our server.
 *
 * Safety rules (PR1 review A5/S4): the STRK20 infrastructure check is repeated at most
 * every INFRA_CHECK_TTL_MS, and before any action that moves funds the anonymizer registry
 * must map this circle's commitment to the derived, deployed shadow address.
 */
import { normalizeFelt, publicEnv, readChainConfig, sameFelt, type ChainConfig } from "../chain/config";
import { createGuardedChainRpc, type ChainRpc } from "../chain/rpc";
import { CircleTxError } from "../chain/errors";
import {
  clearPrivateIdentity,
  disconnectWallet,
  getWalletSnapshot,
  registerPrivateTeardown,
  setPrivateIdentity,
} from "../wallets/session";
import {
  privateModeAvailability,
  SHADOW_DAPP_NAME,
  strk20InfrastructureFor,
  type PrivateModeAvailability,
  type Strk20Infrastructure,
} from "./config";
import { startWalletDiscovery, type StarknetStandardWallet, type WalletDiscovery } from "./discovery";
import {
  connectPrivateWallet,
  PrivateWalletError,
  type PrivateWalletAccount,
  type PrivateWalletConnection,
} from "./privateWallet";
import {
  readDeployedShadowAccount,
  shadowAddressFromCommitment,
  shadowNonceForVault,
  Strk20InfrastructureError,
  verifyStrk20Infrastructure,
} from "./shadowIdentity";
import { createShadowSigner } from "./shadowSigner";
import { toPrivateTxError } from "./walletErrors";
import { findWalletById, walletOptions, type PrivateWalletOption } from "./walletOptions";

export type { PrivateWalletOption };

/**
 * Versioned so a materially changed warning is shown again (v2: the display name is
 * visible next to the private identity; use a nickname, PR1 review A2).
 */
export const PRIVATE_WARNING_ACK_KEY = "altinginibe:private-mode-ack:v2";

/** How long an infrastructure check stays valid before it is repeated (review A5). */
export const INFRA_CHECK_TTL_MS = 10 * 60 * 1000;




export interface PrivateSessionSnapshot {
  availability: PrivateModeAvailability;
  acknowledged: boolean;
  wallets: PrivateWalletOption[];
  connection: "none" | "connecting" | "connected";
  walletName: string | null;
  boundVault: string | null;
  shadowAddress: string | null;
  /** True when the anonymizer already deployed the bound shadow account (after a join). */
  shadowDeployed: boolean | null;
  binding: boolean;
  /** txErrors key (or PRIVATE_WRONG_NETWORK / PRIVATE_NO_ACCOUNT) of the last failure. */
  errorKey: string | null;
}

let discovery: WalletDiscovery | null = null;
let discovered: StarknetStandardWallet[] = [];
let connection: PrivateWalletConnection | null = null;
let unsubscribeChange: (() => void) | null = null;
/** Date.now() of the last successful infrastructure check, or null. */
let infraVerifiedAt: number | null = null;
/** Latest circle asked for while another bind was running (review S2: the latest wins). */
let queuedBindVault: string | null = null;
let rpcCache: { config: ChainConfig; rpc: ChainRpc } | null = null;
/** Test-only replacement for the RPC (unit tests never touch the network). */
let rpcOverride: ChainRpc | null = null;
const commitments = new Map<string, string>();
const listeners = new Set<() => void>();

function readAcknowledged(): boolean {
  try {
    return globalThis.localStorage?.getItem(PRIVATE_WARNING_ACK_KEY) === "1";
  } catch {
    return false;
  }
}

function availabilityNow(): PrivateModeAvailability {
  try {
    return privateModeAvailability(publicEnv());
  } catch {
    return "off";
  }
}

function initialSnapshot(): PrivateSessionSnapshot {
  return {
    availability: availabilityNow(),
    acknowledged: false,
    wallets: [],
    connection: "none",
    walletName: null,
    boundVault: null,
    shadowAddress: null,
    shadowDeployed: null,
    binding: false,
    errorKey: null,
  };
}

let snapshot: PrivateSessionSnapshot = initialSnapshot();
const SERVER_SNAPSHOT: PrivateSessionSnapshot = initialSnapshot();

function set(next: Partial<PrivateSessionSnapshot>): void {
  snapshot = { ...snapshot, ...next };
  for (const l of listeners) l();
}

export function subscribePrivateSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPrivateSessionSnapshot(): PrivateSessionSnapshot {
  return snapshot;
}

export function getServerPrivateSessionSnapshot(): PrivateSessionSnapshot {
  return SERVER_SNAPSHOT;
}

/** Starts wallet discovery and reads the device acknowledgement (browser only, idempotent). */
export function initPrivateSession(): void {
  if (snapshot.availability !== "on" || typeof window === "undefined") return;
  if (!snapshot.acknowledged && readAcknowledged()) set({ acknowledged: true });
  if (discovery) return;
  discovery = startWalletDiscovery(window);
  const publish = (wallets: StarknetStandardWallet[]) => {
    discovered = wallets;
    set({ wallets: walletOptions(wallets) });
  };
  publish(discovery.getWallets());
  discovery.subscribe(publish);
}

export function acknowledgePrivateWarning(): void {
  try {
    globalThis.localStorage?.setItem(PRIVATE_WARNING_ACK_KEY, "1");
  } catch {
    // Storage blocked: the acknowledgement lasts for this page only.
  }
  set({ acknowledged: true });
}

function chainContext(): { config: ChainConfig; rpc: ChainRpc; infra: Strk20Infrastructure } {
  const config = readChainConfig(publicEnv());
  const infra = config ? strk20InfrastructureFor(config.network) : null;
  if (!config || !infra) {
    throw new Strk20InfrastructureError("Private mode needs a configured Sepolia network.");
  }
  if (rpcOverride) return { config, rpc: rpcOverride, infra };
  if (!rpcCache || rpcCache.config.rpcUrl !== config.rpcUrl) {
    rpcCache = { config, rpc: createGuardedChainRpc(config) };
  }
  return { config, rpc: rpcCache.rpc, infra };
}

/** Test-only: routes private-mode reads to `rpc` instead of the configured node. */
export function setPrivateSessionRpcForTests(rpc: ChainRpc | null): void {
  rpcOverride = rpc;
}

function errorKeyOf(err: unknown): string {
  if (err instanceof PrivateWalletError) return err.key;
  if (err instanceof Strk20InfrastructureError) return "PRIVATE_INFRA_CHANGED";
  return toPrivateTxError(err).key;
}

/** Re-checks the STRK20 infrastructure when the last check is older than the TTL. */
async function ensureInfra(rpc: ChainRpc, infra: Strk20Infrastructure): Promise<void> {
  if (infraVerifiedAt !== null && Date.now() - infraVerifiedAt < INFRA_CHECK_TTL_MS) return;
  infraVerifiedAt = null;
  await verifyStrk20Infrastructure(rpc, infra);
  infraVerifiedAt = Date.now();
}

/**
 * Guard before every withdraw to the shadow account and every pot collection (review
 * A5/S4): same wallet and circle as when bound, infrastructure still as pinned, and the
 * anonymizer registry maps this commitment to exactly this deployed shadow address.
 * Fails closed; nothing is sent when it throws.
 */
async function assertFundsSafe(
  conn: PrivateWalletConnection,
  vault: string,
  commitment: string,
  shadowAddress: string
): Promise<void> {
  if (connection !== conn || !snapshot.boundVault || !sameFelt(snapshot.boundVault, vault)) {
    throw new CircleTxError("WRONG_ACCOUNT", { message: "The private identity changed." });
  }
  let deployed: string | null;
  try {
    const { rpc, infra } = chainContext();
    await ensureInfra(rpc, infra);
    deployed = await readDeployedShadowAccount(rpc, infra, commitment);
  } catch (err) {
    if (err instanceof Strk20InfrastructureError) {
      throw new CircleTxError("PRIVATE_INFRA_CHANGED", { cause: err });
    }
    throw new CircleTxError("NETWORK", { cause: err });
  }
  if (!deployed || !sameFelt(deployed, shadowAddress)) {
    throw new CircleTxError("PRIVATE_IDENTITY_MISMATCH");
  }
  if (snapshot.shadowDeployed !== true) set({ shadowDeployed: true });
}

async function teardown(messageKey: string | null): Promise<void> {
  unsubscribeChange?.();
  unsubscribeChange = null;
  const conn = connection;
  connection = null;
  commitments.clear();
  registerPrivateTeardown(null);
  clearPrivateIdentity(messageKey);
  set({
    connection: "none",
    walletName: null,
    boundVault: null,
    shadowAddress: null,
    shadowDeployed: null,
    binding: false,
  });
  if (conn) await conn.disconnect();
}

/**
 * Connects the privacy wallet with this id (PrivateWalletOption.id). Ends any passkey or
 * devnet session first. A second call while one is connecting is ignored (review S3).
 */
export async function connectPrivateWalletById(id: string): Promise<void> {
  if (snapshot.availability !== "on" || !snapshot.acknowledged) return;
  if (snapshot.connection === "connecting") return;
  const wallet = findWalletById(discovered, id);
  if (!wallet) {
    set({ errorKey: "PRIVATE_WALLET_UNSUPPORTED" });
    return;
  }
  set({ connection: "connecting", errorKey: null });
  try {
    if (getWalletSnapshot().kind !== null && getWalletSnapshot().kind !== "private") {
      await disconnectWallet();
    }
    if (connection) await teardown(null);
    const { config, infra } = chainContext();
    const conn = await connectPrivateWallet(wallet, { rpcUrl: config.rpcUrl, infra });
    connection = conn;
    registerPrivateTeardown(() => teardown(null));
    // An account or network switch invalidates every cached identity: start over.
    unsubscribeChange = conn.onChange(() => {
      void teardown(null).then(() => set({ errorKey: "PRIVATE_WALLET_CHANGED" }));
    });
    set({ connection: "connected", walletName: conn.walletName, errorKey: null });
  } catch (err) {
    connection = null;
    set({ connection: "none", walletName: null, errorKey: errorKeyOf(err) });
  }
}

/**
 * Resolves this circle's shadow identity and makes it the active signer:
 * nonce = shadowNonceForVault(vault); commitment from the wallet (one circle only);
 * address derived offline and, when already deployed, checked against the anonymizer's
 * own registry. Any mismatch stops private mode before anything is sent.
 */
export async function bindPrivateCircle(vaultAddress: string): Promise<void> {
  const conn = connection;
  if (!conn) return;
  const vault = normalizeFelt(vaultAddress);
  if (snapshot.binding) {
    // Review S2: never drop a request silently; the latest circle is bound next.
    queuedBindVault = vault;
    return;
  }
  queuedBindVault = null;
  set({ binding: true, errorKey: null });
  await bindNow(conn, vault);
  const next = queuedBindVault;
  queuedBindVault = null;
  if (next && connection === conn && (!snapshot.boundVault || !sameFelt(next, snapshot.boundVault))) {
    await bindPrivateCircle(next);
  }
}

async function bindNow(conn: PrivateWalletConnection, vault: string): Promise<void> {
  try {
    const { config, rpc, infra } = chainContext();
    await ensureInfra(rpc, infra);
    const nonce = shadowNonceForVault(vault);
    let commitment = commitments.get(vault);
    if (!commitment) {
      commitment = normalizeFelt(await conn.account.strk20ShadowAccountCommitment(SHADOW_DAPP_NAME, nonce));
      commitments.set(vault, commitment);
    }
    const shadowAddress = shadowAddressFromCommitment(commitment, infra);
    const deployed = await readDeployedShadowAccount(rpc, infra, commitment);
    if (deployed && !sameFelt(deployed, shadowAddress)) {
      commitments.delete(vault);
      throw new Strk20InfrastructureError("Shadow address mismatch.");
    }
    if (connection !== conn) {
      // Disconnected or switched wallet meanwhile: never bind this identity.
      set({ binding: false });
      return;
    }
    const boundCommitment = commitment;
    const shadowSigner = createShadowSigner({
      account: conn.account,
      binding: {
        vault,
        token: config.tokenAddress,
        shadowAddress,
        nonce,
        dappName: SHADOW_DAPP_NAME,
      },
      commitment,
      beforeFundsMove: () => assertFundsSafe(conn, vault, boundCommitment, shadowAddress),
    });
    setPrivateIdentity(shadowSigner, vault);
    set({
      binding: false,
      boundVault: vault,
      shadowAddress,
      shadowDeployed: deployed !== null,
      errorKey: null,
    });
  } catch (err) {
    const key =
      err instanceof Strk20InfrastructureError && err.message === "Shadow address mismatch."
        ? "PRIVATE_IDENTITY_MISMATCH"
        : errorKeyOf(err);
    set({ binding: false, errorKey: key });
  }
}

/** Re-reads whether the bound shadow account is deployed (after the join transaction). */
export async function refreshShadowDeployment(): Promise<void> {
  const vault = snapshot.boundVault;
  const commitment = vault ? commitments.get(vault) : undefined;
  if (!vault || !commitment) return;
  try {
    const { rpc, infra } = chainContext();
    const deployed = await readDeployedShadowAccount(rpc, infra, commitment);
    if (deployed && snapshot.shadowAddress && !sameFelt(deployed, snapshot.shadowAddress)) {
      await teardown(null);
      set({ errorKey: "PRIVATE_IDENTITY_MISMATCH" });
      return;
    }
    set({ shadowDeployed: deployed !== null });
  } catch {
    // Read failures keep the previous value.
  }
}

export async function disconnectPrivateWallet(): Promise<void> {
  await teardown(null);
  set({ errorKey: null });
}

export function clearPrivateError(): void {
  set({ errorKey: null });
}

/**
 * The connected privacy wallet account, or null. For the testnet tools
 * (lib/strk20/privateTools.ts); every circle action goes through the shadow signer.
 */
export function currentPrivateAccount(): PrivateWalletAccount | null {
  return connection?.account ?? null;
}

/** Chain config, RPC and pinned STRK20 infrastructure. Throws Strk20InfrastructureError. */
export function privateChainContext(): { config: ChainConfig; rpc: ChainRpc; infra: Strk20Infrastructure } {
  return chainContext();
}

/** Test-only reset of the module state. */
export function resetPrivateSessionForTests(): void {
  discovery?.stop();
  discovery = null;
  discovered = [];
  connection = null;
  unsubscribeChange = null;
  infraVerifiedAt = null;
  queuedBindVault = null;
  rpcCache = null;
  rpcOverride = null;
  commitments.clear();
  registerPrivateTeardown(null);
  snapshot = initialSnapshot();
  for (const l of listeners) l();
}
