/**
 * Pure builders for the STRK20 Wallet API actions used by private mode (beta).
 *
 * A shadow account can only act on the ONE circle it was derived for:
 * - any vault write entrypoint of that vault, and
 * - token.approve(vault, exact amount) of the circle's token.
 * Everything else is refused before the wallet is asked, so a shadow identity can never
 * touch another circle (which would link the member's circles on-chain) and never
 * approves an unbounded amount.
 */
import type { Call, STRK20_ACTION } from "starknet";
import { normalizeFelt, sameFelt } from "../chain/config";
import {
  combineU256,
  MAX_U256,
  buildReleasePayoutCall,
  type ContractCall,
} from "../contract/callBuilder";
import { CONTRACT_CONSTANTS, ERC20_ENTRYPOINTS, VAULT_WRITE_ENTRYPOINTS } from "../contract/names";

/** u128: STRK20 notes and withdrawals carry 128-bit amounts. */
const MAX_U128 = (BigInt(1) << BigInt(128)) - BigInt(1);

/** One member's private identity in one circle. */
export interface ShadowBinding {
  vault: string;
  /** The circle's ERC-20 (MockUSDC on Sepolia). */
  token: string;
  shadowAddress: string;
  /** Per-circle nonce (shadowNonceForVault). */
  nonce: string;
  dappName: string;
}

/** A call the shadow account must never make; nothing was sent to the wallet. */
export class ShadowCallRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShadowCallRejectedError";
  }
}

const VAULT_WRITES: ReadonlySet<string> = new Set(Object.values(VAULT_WRITE_ENTRYPOINTS));

function hexAmount(value: bigint): string {
  return `0x${value.toString(16)}`;
}

function toStarknetCall(call: ContractCall): Call {
  return {
    contractAddress: normalizeFelt(call.contractAddress),
    entrypoint: call.entrypoint,
    calldata: [...call.calldata],
  };
}

/**
 * Checks every call against the binding and returns the exact amount of the circle's
 * token the calls approve (the amount the shadow account must be funded with).
 */
export function assertShadowCallsAllowed(
  calls: readonly ContractCall[],
  binding: Pick<ShadowBinding, "vault" | "token">
): { fundAmount: bigint } {
  if (calls.length === 0) {
    throw new ShadowCallRejectedError("A shadow account invoke needs at least one call.");
  }
  let fundAmount = BigInt(0);
  let approves = 0;
  for (const call of calls) {
    if (sameFelt(call.contractAddress, binding.vault)) {
      if (!VAULT_WRITES.has(call.entrypoint)) {
        throw new ShadowCallRejectedError(`Vault entrypoint not allowed: ${call.entrypoint}`);
      }
      continue;
    }
    if (sameFelt(call.contractAddress, binding.token) && call.entrypoint === ERC20_ENTRYPOINTS.approve) {
      const [spender, low, high] = call.calldata;
      if (call.calldata.length !== 3 || !sameFelt(spender, binding.vault)) {
        throw new ShadowCallRejectedError("Approve must name this circle's vault as spender.");
      }
      const amount = combineU256(low, high);
      if (amount <= BigInt(0) || amount >= MAX_U256 || amount > MAX_U128) {
        throw new ShadowCallRejectedError("Approve amount must be exact and bounded.");
      }
      approves += 1;
      fundAmount += amount;
      continue;
    }
    throw new ShadowCallRejectedError(
      "A shadow account may only call its own circle and approve the circle token."
    );
  }
  if (approves > 1) {
    throw new ShadowCallRejectedError("At most one approve per private payment.");
  }
  return { fundAmount };
}

/**
 * Wraps circle calls for the shadow account:
 * 1. withdraw(token, exact approved amount, shadow) from the shielded balance, if the
 *    calls spend tokens (contribute / pay_arrears);
 * 2. shadow_account_invoke(calls) with no open note to settle.
 * The wallet adds its own fee withdrawal (shielded STRK) on top.
 */
export function buildShadowInvokeActions(
  calls: readonly ContractCall[],
  binding: ShadowBinding
): STRK20_ACTION[] {
  const { fundAmount } = assertShadowCallsAllowed(calls, binding);
  const actions: STRK20_ACTION[] = [];
  if (fundAmount > BigInt(0)) {
    actions.push({
      type: "withdraw",
      token: normalizeFelt(binding.token),
      amount: hexAmount(fundAmount),
      recipient: normalizeFelt(binding.shadowAddress),
    });
  }
  actions.push({
    type: "shadow_account_invoke",
    dapp_name: binding.dappName,
    nonce: normalizeFelt(binding.nonce),
    calls: calls.map(toStarknetCall),
    // No open note is created by these actions, so nothing is collected back.
    collect_policy: { type: "exact", amount: "0x0" },
  });
  return actions;
}

/** Zero-amount self-transfer: a no-op call when nothing has to be released first. */
function zeroSelfTransfer(token: string, shadowAddress: string): Call {
  return {
    contractAddress: normalizeFelt(token),
    entrypoint: ERC20_ENTRYPOINTS.transfer,
    calldata: [normalizeFelt(shadowAddress), "0x0", "0x0"],
  };
}

function assertRound(round: number): void {
  if (!Number.isInteger(round) || round < 1 || round > CONTRACT_CONSTANTS.MAX_MEMBERS) {
    throw new ShadowCallRejectedError(`Invalid round ${round}.`);
  }
}

/**
 * "Return to private balance": moves the shadow account's whole token balance (its pot)
 * back into the member's shielded balance through one open note.
 * - releaseRounds: rounds whose recipient is this shadow account and whose payout is
 *   still owed; release_payout runs first so the pot lands in the same transaction.
 * - recipient: the member's own wallet account (the wallet encrypts the note owner; the
 *   open note's amount and token are public by design).
 */
export function buildReturnToPrivateActions(input: {
  binding: ShadowBinding;
  recipient: string;
  releaseRounds?: readonly number[];
}): STRK20_ACTION[] {
  const { binding } = input;
  const rounds = [...new Set(input.releaseRounds ?? [])].sort((a, b) => a - b);
  rounds.forEach(assertRound);
  const calls: Call[] =
    rounds.length > 0
      ? rounds.map((r) => toStarknetCall(buildReleasePayoutCall(binding.vault, r)))
      : [zeroSelfTransfer(binding.token, binding.shadowAddress)];
  return [
    {
      type: "transfer",
      token: normalizeFelt(binding.token),
      amount: "OPEN",
      recipient: normalizeFelt(input.recipient),
    },
    {
      type: "shadow_account_invoke",
      dapp_name: binding.dappName,
      nonce: normalizeFelt(binding.nonce),
      calls,
      // One open note, one token: collect the shadow account's entire token balance.
      collect_policy: { type: "all" },
    },
  ];
}

/** Testnet helper: shield `amount` of `token` from the member's own wallet account. */
export function buildShieldActions(token: string, amount: bigint): STRK20_ACTION[] {
  if (amount <= BigInt(0) || amount > MAX_U128) {
    throw new ShadowCallRejectedError("Shield amount must be positive and fit in 128 bits.");
  }
  return [{ type: "deposit", token: normalizeFelt(token), amount: hexAmount(amount) }];
}
