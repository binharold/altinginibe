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

async function submit(
  account: Strk20WalletAccount,
  build: () => STRK20_ACTION[]
): Promise<{ transactionHash: string }> {
  let actions: STRK20_ACTION[];
  try {
    actions = build();
  } catch (err) {
    if (err instanceof ShadowCallRejectedError) {
      throw new CircleTxError("PRIVATE_CALL_REJECTED", { cause: err, message: err.message });
    }
    throw err;
  }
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
  binding: ShadowBinding;
  commitment: string;
}): ShadowSigner {
  const { account, binding, commitment } = input;
  const privateShadow: PrivateShadowInfo = {
    vault: binding.vault,
    commitment,
    collectToPrivate: (releaseRounds) =>
      submit(account, () =>
        buildReturnToPrivateActions({ binding, recipient: account.address, releaseRounds })
      ),
  };
  return {
    address: binding.shadowAddress,
    privateShadow,
    execute: (calls: ContractCall[]) => submit(account, () => buildShadowInvokeActions(calls, binding)),
    // A shadow account has no keys: every signature request fails, whatever the message.
    async signTypedData(): Promise<string[]> {
      throw new ShadowCannotSignError();
    },
  };
}

export function isShadowSigner(signer: CircleSigner | null | undefined): signer is ShadowSigner {
  return Boolean(signer?.privateShadow);
}
