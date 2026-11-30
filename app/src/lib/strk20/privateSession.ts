"use client";

/**
 * Client-side private mode (beta) session: privacy wallet connection, per-circle shadow
 * identity and the device's acknowledgement of the private-mode warning.
 *
 * Privacy rules kept here:
 * - Only the FULL commitment of one circle is ever requested from the wallet; the
 *   partial commitment (which would link all of a member's circles) never is.
 * - Commitments and shadow addresses live in memory only, never in storage or on our
 *   server; after a reload the wallet is asked again.
 * - The member's main wallet address is never sent to our server.
 */
import { normalizeFelt, publicEnv, readChainConfig, sameFelt, type ChainConfig } from "../chain/config";
import { createGuardedChainRpc, type ChainRpc } from "../chain/rpc";
import { txStatusBus } from "../chain/signer";
import { buildMockMintCall, TEST_USDC_MINT_AMOUNT } from "../contract/callBuilder";
import {
  clearPrivateIdentity,
  disconnectWallet,
  getWalletSnapshot,
  registerPrivateTeardown,
  setPrivateIdentity,
} from "../wallets/session";
import { canMintTestUsdc } from "../wallets/starkzapWallet";
import { buildShieldActions } from "./actions";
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
  safeWalletIcon,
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

/** Versioned so a materially changed warning is shown again. */
export const PRIVATE_WARNING_ACK_KEY = "altinginibe:private-mode-ack:v1";

export interface PrivateWalletOption {
  name: string;
  icon: string | null;
}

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
let infraVerified = false;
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
    set({
      wallets: wallets.map((w) => ({ name: w.name, icon: safeWalletIcon(w.icon) })),
    });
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

/** Connects the named privacy wallet. Ends any passkey or devnet session first. */
export async function connectPrivateWalletByName(name: string): Promise<void> {
  if (snapshot.availability !== "on" || !snapshot.acknowledged) return;
  const wallet = discovered.find((w) => w.name === name);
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
  if (!conn || snapshot.binding) return;
  const vault = normalizeFelt(vaultAddress);
  set({ binding: true, errorKey: null });
  try {
    const { config, rpc, infra } = chainContext();
    if (!infraVerified) {
      await verifyStrk20Infrastructure(rpc, infra);
      infraVerified = true;
    }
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

/** Testnet helper: mints 1,000 test mUSDC to the member's own wallet account (public). */
export async function mintTestTokenToPrivateWallet(): Promise<void> {
  const conn = connection;
  if (!conn) return;
  const { config, rpc } = chainContext();
  if (!canMintTestUsdc({ ...config, chainId: await rpc.getChainId() })) {
    throw new Error("Test minting is only available on Sepolia with the configured mock token.");
  }
  await trackWalletTx("privateMint", rpc, async () => {
    const tx = await conn.account.execute([
      buildMockMintCall(config.tokenAddress, conn.account.address, TEST_USDC_MINT_AMOUNT),
    ]);
    return tx.transaction_hash;
  });
}

/** Testnet helper: shields `amount` base units of the circle token from the main account. */
export async function shieldTestToken(amount: bigint): Promise<void> {
  const conn = connection;
  if (!conn) return;
  const { config, rpc } = chainContext();
  await trackWalletTx("privateShield", rpc, async () => {
    const result = await conn.account.strk20InvokeTransaction(buildShieldActions(config.tokenAddress, amount));
    return result.transaction_hash;
  });
}

/**
 * Reads the shielded balances of the circle token and STRK. The wallet asks the user
 * first: this reveals private balances to the app, so it only runs on an explicit tap.
 */
export async function readPrivateBalances(): Promise<{ token: bigint; strk: bigint } | null> {
  const conn = connection;
  if (!conn) return null;
  const { config, infra } = chainContext();
  try {
    const entries = await conn.account.strk20Balances([config.tokenAddress, infra.strkToken]);
    const find = (token: string) => {
      const entry = entries.find((e) => sameFelt(e.token, token)) as
        | { balance?: string; amount?: string }
        | undefined;
      try {
        // Wallet API 0.10.4 names the field `balance`; starknet.js docs show `amount`.
        return BigInt(entry?.balance ?? entry?.amount ?? "0");
      } catch {
        return BigInt(0);
      }
    };
    return { token: find(config.tokenAddress), strk: find(infra.strkToken) };
  } catch (err) {
    throw toPrivateTxError(err);
  }
}

async function trackWalletTx(
  label: string,
  rpc: ChainRpc,
  submit: () => Promise<string>
): Promise<void> {
  const id = txStatusBus.newId();
  txStatusBus.emit({ id, label, status: "pending" });
  let transactionHash: string | undefined;
  try {
    transactionHash = await submit();
    txStatusBus.emit({ id, label, status: "pending", transactionHash });
    const receipt = await rpc.waitForTransaction(transactionHash);
    if (receipt.executionStatus !== "SUCCEEDED") {
      throw new Error(receipt.revertReason ?? "Transaction reverted");
    }
    txStatusBus.emit({ id, label, status: "confirmed", transactionHash });
  } catch (err) {
    const mapped = toPrivateTxError(err);
    txStatusBus.emit({ id, label, status: "failed", transactionHash, errorKey: mapped.key });
    throw mapped;
  }
}

/** Test-only reset of the module state. */
export function resetPrivateSessionForTests(): void {
  discovery?.stop();
  discovery = null;
  discovered = [];
  connection = null;
  unsubscribeChange = null;
  infraVerified = false;
  rpcCache = null;
  rpcOverride = null;
  commitments.clear();
  registerPrivateTeardown(null);
  snapshot = initialSnapshot();
  for (const l of listeners) l();
}
