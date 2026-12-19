import type { WalletSnapshot } from "./wallets/session";

export type PaymentFeeHintKey =
  | "gaslessHelperSimulated"
  | "privateFeeHelper"
  | "gaslessHelper"
  | "walletFeeHelper";

/**
 * Selects the contribution fee-hint message key for the active wallet.
 *
 * STRK20 private transactions are handled by the privacy wallet and may charge
 * a fee from shielded STRK even if public transactions are sponsored, so
 * `private` always wins. This helper performs no RPC, balance, or payment calls
 * and never estimates a real-time fee.
 */
export function paymentFeeHint(
  wallet: Pick<WalletSnapshot, "mode" | "kind" | "gasless">
): PaymentFeeHintKey {
  if (wallet.kind === "private") return "privateFeeHelper";
  if (wallet.mode === "mock") return "gaslessHelperSimulated";
  return wallet.gasless ? "gaslessHelper" : "walletFeeHelper";
}
