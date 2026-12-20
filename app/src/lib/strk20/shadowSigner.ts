/**
 * CircleSigner for a STRK20 shadow account (private mode, beta).
 *
 * The member's privacy wallet (Ready / Xverse, Wallet API 0.10.4) keeps every key,
 * note and proof. This signer only describes actions: the circle calls run as the
 * per-circle shadow account through `shadow_account_invoke`, funded from the shielded
 * balance in the same transaction. The shadow account has no keys, so it cannot sign
 * SNIP-12 messages; the name claim for it is an unsigned "private" claim instead.
 */
import type { STRK20_ACTION } from "starknet";
import { sameFelt } from "../chain/config";
import { CircleTxError } from "../chain/errors";
import type { CircleSigner, PrivateShadowInfo } from "../chain/signer";
import type { ContractCall } from "../contract/callBuilder";
import {
  buildReturnToPrivateActions,
  buildShadowInvokeActions,
  ShadowCallRejectedError,
  type ShadowBinding,
} from "./actions";
import { toPrivateTxError } from "./walletErrors";

/** The subset of starknet.js WalletAccountV6 that private mode uses. */
export interface Strk20WalletAccount {
  readonly address: string;
  strk20InvokeTransaction(actions: STRK20_ACTION[]): Promise<{ transaction_hash: string }>;
  strk20ShadowAccountCommitment(dappName: string, nonce?: string): Promise<string>;
}

/** A shadow account has no keys; it can never produce a signature. */
export class ShadowCannotSignError extends Error {
  constructor() {
    super("A STRK20 shadow account cannot sign messages.");
    this.name = "ShadowCannotSignError";
  }
}

export type ShadowSigner = CircleSigner & { readonly privateShadow: PrivateShadowInfo };

function buildOrReject(build: () => STRK20_ACTION[]): STRK20_ACTION[] {
  try {
    return build();
  } catch (err) {
    if (err instanceof ShadowCallRejectedError) {
      throw new CircleTxError("PRIVATE_CALL_REJECTED", { cause: err, message: err.message });
    }
    throw err;
  }
}

async function send(
  account: Strk20WalletAccount,
  actions: STRK20_ACTION[]
): Promise<{ transactionHash: string }> {
  try {
    const result = await account.strk20InvokeTransaction(actions);
    if (!result || typeof result.transaction_hash !== "string" || !result.transaction_hash) {
      throw new Error("The wallet returned no transaction hash.");
    }
    return { transactionHash: result.transaction_hash };
  } catch (err) {
    throw toPrivateTxError(err);
  }
}

export function createShadowSigner(input: {
  account: Strk20WalletAccount;
  /** Immutable main-wallet address captured at connect time (never reads mutated account.address). */
  recipientAddress?: string;
  binding: ShadowBinding;
  commitment: string;
  /**
   * Runs before every action that moves funds (a withdraw to the shadow account, or the
   * pot collection) and throws to stop it (PR1 review A5/S4): the session re-checks the
   * STRK20 infrastructure and that the anonymizer registry maps this commitment to this
   * deployed shadow address. Actions that move no funds (join, confirm) skip it.
   */
  beforeFundsMove?: (withdrawal: bigint | null) => Promise<void>;
  assertNetwork?: () => Promise<void>;
  assertActive?: () => void;
}): ShadowSigner {
  const { account, binding, commitment } = input;
  const boundRecipient = input.recipientAddress ?? account.address;
  const assertWalletAddress = () => {
    if (!sameFelt(account.address, boundRecipient)) {
      throw new CircleTxError("WRONG_ACCOUNT", { message: "The connected privacy wallet account changed." });
    }
  };
  const guardFunds = async (withdrawal: bigint | null): Promise<void> => {
    assertWalletAddress();
    if (!input.beforeFundsMove) return;
    try {
      await input.beforeFundsMove(withdrawal);
    } catch (err) {
      throw err instanceof CircleTxError
        ? err
        : new CircleTxError("PRIVATE_IDENTITY_MISMATCH", { cause: err });
    }
  };
  const submit = async (actions: STRK20_ACTION[]) => {
    input.assertActive?.();
    assertWalletAddress();
    await input.assertNetwork?.();
    input.assertActive?.();
    assertWalletAddress();
    return send(account, actions);
  };
  const privateShadow: PrivateShadowInfo = {
    vault: binding.vault,
    commitment,
    async collectToPrivate(releaseRounds) {
      const actions = buildOrReject(() =>
        buildReturnToPrivateActions({ binding, recipient: boundRecipient, releaseRounds })
      );
      await guardFunds(null);
      return submit(actions);
    },
  };
  return {
    address: binding.shadowAddress,
    privateShadow,
    async execute(calls: ContractCall[]) {
      const actions = buildOrReject(() => buildShadowInvokeActions(calls, binding));
      const withdrawal = actions.find((action) => action.type === "withdraw");
      if (withdrawal) await guardFunds(BigInt(withdrawal.amount));
      return submit(actions);
    },
    // A shadow account has no keys: every signature request fails, whatever the message.
    async signTypedData(): Promise<string[]> {
      throw new ShadowCannotSignError();
    },
  };
}

export function isShadowSigner(signer: CircleSigner | null | undefined): signer is ShadowSigner {
  return Boolean(signer?.privateShadow);
}
