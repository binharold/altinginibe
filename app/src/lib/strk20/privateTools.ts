"use client";

/**
 * Private mode (beta) testnet tools: public actions of the member's own privacy-wallet
 * account (mint test USDC, shield it) and the explicit private-balance read. Split out of
 * privateSession.ts (PR1 review O3); every circle action goes through the shadow signer
 * there, never through these helpers.
 */
import { sameFelt } from "../chain/config";
import { CircleTxError } from "../chain/errors";
import type { ChainRpc } from "../chain/rpc";
import { txStatusBus } from "../chain/signer";
import { buildMockMintCall, TEST_USDC_MINT_AMOUNT } from "../contract/callBuilder";
import { canMintTestUsdc } from "../wallets/starkzapWallet";
import { buildShieldActions } from "./actions";
import {
  checkBalanceReadNetwork,
  currentPrivateAccount,
  currentPrivateAddress,
  getPrivateSessionSnapshot,
  privateChainContext,
  submitPrivateWalletTool,
  subscribePrivateSession,
} from "./privateSession";
import type { PrivateWalletAccount } from "./privateWallet";
import { Strk20InfrastructureError } from "./shadowIdentity";
import { toPrivateTxError } from "./walletErrors";

/** Shielded balances; null when the wallet did not report a readable value (review S5). */
export interface PrivateBalances {
  token: bigint | null;
  strk: bigint | null;
}

const EXACT_DECIMAL_OR_HEX_RE = /^(?:\d+|0[xX][0-9a-fA-F]+)$/;
const TOKEN_FELT_RE = /^(?:\d+|0[xX][0-9a-fA-F]{1,64})$/;

// Module-private session epoch tracker so UI components observe session transitions
// without ever reading or storing currentPrivateAddress.
let sessionEpoch = 0;
let trackedConnected = false;
let trackedAccount: PrivateWalletAccount | null = null;
let trackedAddress: string | null = null;
let latestBalanceReadSeq = 0;
const sessionListeners = new Set<() => void>();
let sessionRefCount = 0;
let unsubscribePrivateSessionRef: (() => void) | null = null;

function syncSessionTracker(): void {
  const snap = getPrivateSessionSnapshot();
  const account = currentPrivateAccount();
  const address = currentPrivateAddress();
  const connected =
    snap.connection === "connected" &&
    account !== null &&
    address !== null &&
    typeof account.address === "string" &&
    sameFelt(account.address, address);

  const changed =
    connected !== trackedConnected ||
    (connected && (account !== trackedAccount || !sameFelt(address, trackedAddress)));

  if (!changed) return;
  sessionEpoch += 1;
  trackedConnected = connected;
  trackedAccount = connected ? account : null;
  trackedAddress = connected ? address : null;
  for (const listener of [...sessionListeners]) {
    listener();
  }
}

function retainSessionTracking(): void {
  sessionRefCount += 1;
  if (sessionRefCount === 1) {
    syncSessionTracker();
    unsubscribePrivateSessionRef = subscribePrivateSession(() => {
      syncSessionTracker();
    });
  }
}

function releaseSessionTracking(): void {
  if (sessionRefCount === 0) return;
  sessionRefCount -= 1;
  if (sessionRefCount === 0) {
    unsubscribePrivateSessionRef?.();
    unsubscribePrivateSessionRef = null;
  }
}

/** Opaque monotonically increasing token for the active wallet session, or null when disconnected. */
export function getPrivateBalanceSessionToken(): number | null {
  syncSessionTracker();
  return trackedConnected ? sessionEpoch : null;
}

/** Subscribes to private wallet session transitions without exposing addresses or accounts. */
export function subscribePrivateBalanceSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  retainSessionTracking();
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    sessionListeners.delete(listener);
    releaseSessionTracking();
  };
}

/** Testnet helper: mints 1,000 test mUSDC to the member's own wallet account (public). */
export async function mintTestTokenToPrivateWallet(): Promise<void> {
  const account = currentPrivateAccount();
  const recipient = currentPrivateAddress();
  if (!account || !recipient) return;
  const { config, rpc } = privateChainContext();
  if (!canMintTestUsdc({ ...config, chainId: await rpc.getChainId() })) {
    throw new Error("Test minting is only available on Sepolia with the configured mock token.");
  }
  await trackWalletTx("privateMint", rpc, async () => {
    const calls = [buildMockMintCall(config.tokenAddress, recipient, TEST_USDC_MINT_AMOUNT)];
    const tx = await submitPrivateWalletTool(account, () => account.execute(calls));
    return tx.transaction_hash;
  });
}

/** Testnet helper: shields `amount` base units of the circle token from the main account. */
export async function shieldTestToken(amount: bigint): Promise<void> {
  const account = currentPrivateAccount();
  if (!account) return;
  // Invalidate any in-flight private balance read started before shielding without cancelling the shield tx.
  latestBalanceReadSeq += 1;
  const { config, rpc } = privateChainContext();
  await trackWalletTx("privateShield", rpc, async () => {
    const actions = buildShieldActions(config.tokenAddress, amount);
    const result = await submitPrivateWalletTool(account, () => account.strk20InvokeTransaction(actions), true);
    return result.transaction_hash;
  });
}

function parseExactNonNegativeBigInt(raw: unknown): bigint | null {
  if (typeof raw === "bigint") {
    return raw >= BigInt(0) ? raw : null;
  }
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw >= 0 && !Object.is(raw, -0) ? BigInt(raw) : null;
  }
  if (typeof raw === "string") {
    if (!EXACT_DECIMAL_OR_HEX_RE.test(raw)) return null;
    try {
      return BigInt(raw);
    } catch {
      return null;
    }
  }
  return null;
}

function isTokenMatch(candidate: unknown, token: string): boolean {
  return (
    typeof candidate === "string" &&
    TOKEN_FELT_RE.test(candidate.trim()) &&
    sameFelt(candidate, token)
  );
}

/** One balance from a strk20Balances answer; null when missing, ambiguous, or unreadable (review S5). */
export function balanceFromEntries(entries: unknown, token: string): bigint | null {
  if (!Array.isArray(entries)) return null;
  const matches: Array<Record<string, unknown>> = [];
  for (const item of entries) {
    try {
      if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
      const record = item as Record<string, unknown>;
      if (isTokenMatch(record.token, token)) {
        matches.push(record);
      }
    } catch {
      // A corrupt row for another token must never break reading the requested token.
      continue;
    }
  }
  if (matches.length !== 1) return null;
  const entry = matches[0];
  try {
    // Wallet API 0.10.4 names the field `balance`; starknet.js docs show `amount`.
    const hasBalance = Object.hasOwn(entry, "balance") && entry.balance !== undefined && entry.balance !== null;
    const hasAmount = Object.hasOwn(entry, "amount") && entry.amount !== undefined && entry.amount !== null;
    if (!hasBalance && !hasAmount) return null;
    if (hasBalance && hasAmount) {
      const bal = parseExactNonNegativeBigInt(entry.balance);
      const amt = parseExactNonNegativeBigInt(entry.amount);
      return bal !== null && amt !== null && bal === amt ? bal : null;
    }
    return parseExactNonNegativeBigInt(hasBalance ? entry.balance : entry.amount);
  } catch {
    return null;
  }
}

/**
 * Reads the shielded balances of the circle token and STRK. The wallet asks the user
 * first: this reveals private balances to the app, so it only runs on an explicit tap.
 * A value the wallet does not report readably is null ("could not read"), never 0.
 * Stale results after disconnect, reconnect (even with the same address), account switch,
 * shield start, or a newer overlapping read are discarded as null.
 */
export async function readPrivateBalances(): Promise<PrivateBalances | null> {
  retainSessionTracking();
  try {
    syncSessionTracker();
    const account = currentPrivateAccount();
    const address = currentPrivateAddress();
    const startEpoch = sessionEpoch;
    if (
      !trackedConnected ||
      !account ||
      !address ||
      trackedAccount !== account ||
      !sameFelt(trackedAddress, address) ||
      !sameFelt(account.address, address)
    ) {
      return null;
    }

    const readSeq = ++latestBalanceReadSeq;
    const isStillValidRead = () => {
      syncSessionTracker();
      return (
        trackedConnected &&
        sessionEpoch === startEpoch &&
        trackedAccount === account &&
        trackedAddress !== null &&
        sameFelt(trackedAddress, address) &&
        sameFelt(account.address, address) &&
        readSeq === latestBalanceReadSeq
      );
    };

    try {
      const { config, infra } = privateChainContext();
      const entries = await submitPrivateWalletTool(account, () =>
        account.strk20Balances([config.tokenAddress, infra.strkToken])
      );
      if (!isStillValidRead()) return null;
      await checkBalanceReadNetwork(account);
      if (!isStillValidRead()) return null;
      return {
        token: balanceFromEntries(entries, config.tokenAddress),
        strk: balanceFromEntries(entries, infra.strkToken),
      };
    } catch (err) {
      if (!isStillValidRead()) return null;
      if (err instanceof Strk20InfrastructureError) {
        throw new CircleTxError("PRIVATE_INFRA_CHANGED", { cause: err });
      }
      throw toPrivateTxError(err);
    }
  } finally {
    releaseSessionTracking();
  }
}

async function trackWalletTx(label: string, rpc: ChainRpc, submit: () => Promise<string>): Promise<void> {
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
