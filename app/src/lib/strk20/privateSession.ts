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
import { readVaultContribution, verifyVaultPinCached } from "../chain/vaultPin";
import { CircleTxError } from "../chain/errors";
import {
  beginPrivateWalletSelection,
  clearPrivateIdentity,
  getActiveSigner,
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
import {
  isUsablePrivacyWallet,
  startWalletDiscovery,
  type StarknetStandardWallet,
  type WalletDiscovery,
} from "./discovery";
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
let connectionAttempt: symbol | null = null;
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
  discovery = startWalletDiscovery(window, { chainId: privateChainId() });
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

/** Chain ID private mode runs on (Sepolia), or null when the chain config cannot be read. */
function privateChainId(): string | null {
  try {
    const config = readChainConfig(publicEnv());
    return (config && strk20InfrastructureFor(config.network)?.chainId) ?? null;
  } catch {
    return null;
  }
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
  const now = Date.now();
  if (infraVerifiedAt !== null && now >= infraVerifiedAt && now - infraVerifiedAt < INFRA_CHECK_TTL_MS) {
    return;
  }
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
  assertActive: () => void,
  commitment: string,
  shadowAddress: string,
  vault: string,
  withdrawal: bigint | null
): Promise<void> {
  assertActive();
  try {
    const { rpc, infra } = chainContext();
    await ensureInfra(rpc, infra);
    const deployed = await readDeployedShadowAccount(rpc, infra, commitment);
    if (!deployed || !sameFelt(deployed, shadowAddress)) {
      throw new CircleTxError("PRIVATE_IDENTITY_MISMATCH");
    }
    // A vault pulls its configured amount, even if a larger allowance was set.
    // Keep the separate pot collection path independent of the contribution.
    if (withdrawal !== null && withdrawal !== (await readVaultContribution(rpc, vault))) {
      throw new CircleTxError("PRIVATE_CALL_REJECTED");
    }
    const classHash = await rpc.getClassHashAt(deployed);
    if (!sameFelt(classHash, infra.shadowAccountClassHash)) {
      throw new CircleTxError("PRIVATE_IDENTITY_MISMATCH");
    }
  } catch (err) {
    if (err instanceof CircleTxError) throw err;
    if (err instanceof Strk20InfrastructureError) {
      throw new CircleTxError("PRIVATE_INFRA_CHANGED", { cause: err });
    }
    throw new CircleTxError("NETWORK", { cause: err });
  }
  assertActive();
  if (snapshot.shadowDeployed !== true) set({ shadowDeployed: true });
}

async function assertPrivateWalletNetwork(conn: PrivateWalletConnection): Promise<void> {
  try {
    await conn.assertNetwork();
  } catch (err) {
    if (err instanceof PrivateWalletError) {
      throw new CircleTxError("PRIVATE_WRONG_NETWORK", { cause: err });
    }
    throw toPrivateTxError(err);
  }
}

async function teardown(errorKey: string | null, nextStatus: "none" | "connecting" = "none"): Promise<void> {
  connectionAttempt = null;
  queuedBindVault = null;
  unsubscribeChange?.();
  unsubscribeChange = null;
  const conn = connection;
  connection = null;
  commitments.clear();
  registerPrivateTeardown(null);
  clearPrivateIdentity();
  set({
    connection: nextStatus,
    walletName: null,
    boundVault: null,
    shadowAddress: null,
    shadowDeployed: null,
    binding: false,
    errorKey,
  });
  // Local state is already cleared above; a wallet that fails to disconnect changes nothing.
  if (conn) await conn.disconnect().catch(() => undefined);
}

/**
 * True when another circle in this connection already uses this identity: the same full
 * commitment (compared as felts) or the same derived shadow address. One shadow account must
 * never serve two circles, or a chain observer could link them (STRK20_PRIVATE_MODE.md 2.3).
 * Only the in-memory map of the current connection is consulted; nothing is stored.
 */
function identityUsedByAnotherVault(
  vault: string,
  commitment: string,
  shadowAddress: string | null,
  infra: Strk20Infrastructure
): boolean {
  for (const [otherVault, otherCommitment] of commitments) {
    if (sameFelt(otherVault, vault)) continue;
    if (sameFelt(otherCommitment, commitment)) return true;
    if (shadowAddress && sameFelt(shadowAddressFromCommitment(otherCommitment, infra), shadowAddress)) return true;
  }
  return false;
}

/** Ends this connection, its signers and any queued bind; the error stays visible. */
async function rejectRepeatedIdentity(conn: PrivateWalletConnection): Promise<void> {
  if (connection !== conn) return;
  await teardown("PRIVATE_IDENTITY_MISMATCH");
}

/**
 * Connects the privacy wallet with this id (PrivateWalletOption.id). Ends any passkey or
 * devnet session first, including one still connecting (G2). A second call while one is
 * connecting is ignored (review S3).
 */
export async function connectPrivateWalletById(id: string): Promise<void> {
  if (snapshot.availability !== "on" || !snapshot.acknowledged) return;
  if (snapshot.connection === "connecting") return;
  const wallet = findWalletById(discovered, id);
  // Checked again at the click, before the passkey or local wallet is signed out: a wallet
  // that lost a required feature or network after it registered is refused here and the
  // current sign-in stays as it is.
  if (!wallet || !isUsablePrivacyWallet(wallet, privateChainId())) {
    set({ errorKey: "PRIVATE_WALLET_UNSUPPORTED" });
    return;
  }
  // 2026-12-01 audit, G2: the choice counts from this click. A passkey or local-wallet sign-in
  // still in flight (wallet kind not set yet) can no longer become active while the privacy
  // wallet connects; the current passkey or local wallet is signed out at once.
  const previous = Promise.all([
    connection ? teardown(null, "connecting") : undefined,
    beginPrivateWalletSelection(),
  ]);
  const attempt = Symbol("private wallet connection");
  connectionAttempt = attempt;
  registerPrivateTeardown(() => teardown(null));
  set({ connection: "connecting", errorKey: null });
  try {
    await previous;
    if (connectionAttempt !== attempt) return;
    const { config, infra } = chainContext();
    const conn = await connectPrivateWallet(wallet, { rpcUrl: config.rpcUrl, infra });
    if (connectionAttempt !== attempt) {
      await conn.disconnect().catch(() => undefined);
      return;
    }
    connection = conn;
    unsubscribeChange = conn.onChange(() => {
      if (connection === conn) void teardown("PRIVATE_WALLET_CHANGED");
    });
    set({ connection: "connected", walletName: conn.walletName, errorKey: null });
  } catch (err) {
    if (connectionAttempt === attempt) await teardown(errorKeyOf(err));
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
  if (connection !== conn) return;
  const next = queuedBindVault;
  queuedBindVault = null;
  if (next && connection === conn && (!snapshot.boundVault || !sameFelt(next, snapshot.boundVault))) {
    await bindPrivateCircle(next);
  }
}

async function bindNow(conn: PrivateWalletConnection, vault: string): Promise<void> {
  try {
    const { config, rpc, infra } = chainContext();
    if (!sameFelt(conn.account.address, conn.address)) {
      await teardown("PRIVATE_WALLET_CHANGED");
      return;
    }
    await assertPrivateWalletNetwork(conn);
    if (connection !== conn) return;
    if (config.inviteTickets) {
      throw new CircleTxError("PRIVATE_CALL_REJECTED", {
        message: "Private mode does not support invite-ticket circles yet.",
      });
    }
    // Every bind checks the full vault pin (class hash, factory registry, factory(), token()),
    // not only when a savings factory is configured (2026-12-04 review): a shadow account is
    // never bound to, or funded for, a contract that is not one of our rotating circles.
    const pin = await verifyVaultPinCached(rpc, config, vault);
    if (connection !== conn) return;
    if (!pin.ok || pin.mode !== "rotating") {
      throw new CircleTxError("PRIVATE_CALL_REJECTED", {
        message: "Private mode is only available for verified rotating circles.",
      });
    }
    await ensureInfra(rpc, infra);
    if (connection !== conn) return;
    const nonce = shadowNonceForVault(vault);
    let commitment = commitments.get(vault);
    if (!commitment) {
      const response = await conn.account.strk20ShadowAccountCommitment(SHADOW_DAPP_NAME, nonce);
      if (connection !== conn) return;
      // A network switch during the wallet prompt need not have emitted an event.
      await assertPrivateWalletNetwork(conn);
      if (connection !== conn) return;
      if (!sameFelt(conn.account.address, conn.address)) {
        await teardown("PRIVATE_WALLET_CHANGED");
        return;
      }
      commitment = normalizeFelt(response);
      // A repeated identity is never recorded, queried in the registry or made a signer.
      if (identityUsedByAnotherVault(vault, commitment, null, infra)) {
        await rejectRepeatedIdentity(conn);
        return;
      }
      commitments.set(vault, commitment);
    }
    const shadowAddress = shadowAddressFromCommitment(commitment, infra);
    if (identityUsedByAnotherVault(vault, commitment, shadowAddress, infra)) {
      await rejectRepeatedIdentity(conn);
      return;
    }
    const deployed = await readDeployedShadowAccount(rpc, infra, commitment);
    if (connection !== conn) return;
    if (deployed && !sameFelt(deployed, shadowAddress)) {
      commitments.delete(vault);
      throw new Strk20InfrastructureError("Shadow address mismatch.");
    }
    const assertActive = () => {
      if (!sameFelt(conn.account.address, conn.address)) {
        if (connection === conn) void teardown("PRIVATE_WALLET_CHANGED");
        throw new CircleTxError("WRONG_ACCOUNT", { message: "The private identity changed." });
      }
      if (connection !== conn || getActiveSigner() !== shadowSigner || snapshot.binding) {
        throw new CircleTxError("WRONG_ACCOUNT", { message: "The private identity changed." });
      }
    };
    const boundCommitment = commitment;
    const shadowSigner = createShadowSigner({
      account: conn.account,
      recipientAddress: conn.address,
      binding: {
        vault,
        token: config.tokenAddress,
        shadowAddress,
        nonce,
        dappName: SHADOW_DAPP_NAME,
      },
      commitment,
      beforeFundsMove: (amount) => assertFundsSafe(assertActive, boundCommitment, shadowAddress, vault, amount),
      assertActive,
      assertNetwork: () => assertPrivateWalletNetwork(conn),
    });
    // The network may have changed while the registry lookup was in flight.
    await assertPrivateWalletNetwork(conn);
    if (connection !== conn) return;
    if (!sameFelt(conn.account.address, conn.address)) {
      await teardown("PRIVATE_WALLET_CHANGED");
      return;
    }
    if (identityUsedByAnotherVault(vault, commitment, shadowAddress, infra)) {
      await rejectRepeatedIdentity(conn);
      return;
    }
    setPrivateIdentity(shadowSigner, vault);
    set({
      binding: false,
      boundVault: vault,
      shadowAddress,
      shadowDeployed: deployed !== null,
      errorKey: null,
    });
  } catch (err) {
    if (connection !== conn) return;
    const key =
      err instanceof Strk20InfrastructureError && err.message === "Shadow address mismatch."
        ? "PRIVATE_IDENTITY_MISMATCH"
        : errorKeyOf(err);
    set({ binding: false, errorKey: key });
  }
}

/** Re-reads whether the bound shadow account is deployed (after the join transaction). */
export async function refreshShadowDeployment(): Promise<void> {
  const activeSigner = getActiveSigner();
  const vault = snapshot.boundVault;
  const commitment = vault ? commitments.get(vault) : undefined;
  if (!vault || !commitment) return;
  try {
    const { rpc, infra } = chainContext();
    const deployed = await readDeployedShadowAccount(rpc, infra, commitment);
    if (getActiveSigner() !== activeSigner) return;
    if (deployed && snapshot.shadowAddress && !sameFelt(deployed, snapshot.shadowAddress)) {
      await teardown("PRIVATE_IDENTITY_MISMATCH");
      return;
    }
    set({ shadowDeployed: deployed !== null });
  } catch {
    // Read failures keep the previous value.
  }
}

export async function disconnectPrivateWallet(): Promise<void> {
  await teardown(null);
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

/** The immutable normalized main-wallet address captured at connect time, or null. */
export function currentPrivateAddress(): string | null {
  return connection?.address ?? null;
}

/** Submits a testnet tool action against the wallet identity captured by its UI action. */
export async function submitPrivateWalletTool<T>(
  account: PrivateWalletAccount,
  submit: () => Promise<T>,
  verifyPool = false
): Promise<T> {
  const conn = connection;
  if (!conn || conn.account !== account) throw new CircleTxError("WRONG_ACCOUNT");
  if (!sameFelt(conn.account.address, conn.address)) {
    void teardown("PRIVATE_WALLET_CHANGED");
    throw new CircleTxError("WRONG_ACCOUNT");
  }
  if (verifyPool) {
    const { rpc, infra } = chainContext();
    try {
      await ensureInfra(rpc, infra);
    } catch (err) {
      if (err instanceof Strk20InfrastructureError) {
        throw new CircleTxError("PRIVATE_INFRA_CHANGED", { cause: err });
      }
      throw toPrivateTxError(err);
    }
  }
  if (connection !== conn || !sameFelt(conn.account.address, conn.address)) {
    throw new CircleTxError("WRONG_ACCOUNT");
  }
  await assertPrivateWalletNetwork(conn);
  if (connection !== conn || !sameFelt(conn.account.address, conn.address)) {
    throw new CircleTxError("WRONG_ACCOUNT");
  }
  return submit();
}

/** Recheck the network after a read-only prompt. Never retry a submitted transaction here. */
export async function checkBalanceReadNetwork(account: PrivateWalletAccount): Promise<void> {
  const conn = connection;
  if (!conn || conn.account !== account) throw new CircleTxError("WRONG_ACCOUNT");
  await assertPrivateWalletNetwork(conn);
  if (connection !== conn || !sameFelt(account.address, conn.address)) throw new CircleTxError("WRONG_ACCOUNT");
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
  connectionAttempt = null;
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
