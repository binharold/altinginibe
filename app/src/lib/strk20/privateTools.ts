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
  currentPrivateAccount,
  currentPrivateAddress,
  privateChainContext,
  submitPrivateWalletTool,
} from "./privateSession";
import { Strk20InfrastructureError } from "./shadowIdentity";
import { toPrivateTxError } from "./walletErrors";

/** Shielded balances; null when the wallet did not report a readable value (review S5). */
export interface PrivateBalances {
  token: bigint | null;
  strk: bigint | null;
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
  const { config, rpc } = privateChainContext();
  await trackWalletTx("privateShield", rpc, async () => {
    const actions = buildShieldActions(config.tokenAddress, amount);
    const result = await submitPrivateWalletTool(account, () => account.strk20InvokeTransaction(actions), true);
    return result.transaction_hash;
  });
}

/** One balance from a strk20Balances answer; null when missing or unreadable (review S5). */
export function balanceFromEntries(entries: unknown, token: string): bigint | null {
  const list = Array.isArray(entries) ? (entries as Array<Record<string, unknown> | null>) : [];
  const entry = list.find((e) => e !== null && typeof e === "object" && sameFelt(e.token as string, token));
  // Wallet API 0.10.4 names the field `balance`; starknet.js docs show `amount`.
  const raw = entry?.balance ?? entry?.amount;
  if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "bigint") return null;
  try {
    const value = BigInt(raw);
    return value < BigInt(0) ? null : value;
  } catch {
    return null;
  }
}

/**
 * Reads the shielded balances of the circle token and STRK. The wallet asks the user
 * first: this reveals private balances to the app, so it only runs on an explicit tap.
 * A value the wallet does not report readably is null ("could not read"), never 0.
 */
export async function readPrivateBalances(): Promise<PrivateBalances | null> {
  const account = currentPrivateAccount();
  if (!account) return null;
  try {
    const { config, infra } = privateChainContext();
    const entries = await submitPrivateWalletTool(account, () =>
      account.strk20Balances([config.tokenAddress, infra.strkToken])
    );
    return {
      token: balanceFromEntries(entries, config.tokenAddress),
      strk: balanceFromEntries(entries, infra.strkToken),
    };
  } catch (err) {
    if (err instanceof Strk20InfrastructureError) {
      throw new CircleTxError("PRIVATE_INFRA_CHANGED", { cause: err });
    }
    throw toPrivateTxError(err);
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
