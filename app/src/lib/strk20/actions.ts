/**
 * Pure builders for the STRK20 Wallet API actions used by private mode (beta).
 *
 * A shadow account can only act as a MEMBER of the ONE circle it was derived for
 * (least privilege, PR1 review A4):
 * - the member's vault writes of that vault (request_join, confirm_order, leave,
 *   contribute, pay_arrears and the permissionless release_payout / settle_round),
 * - token.approve(vault, exact bounded amount) of the circle's token, at most once, and
 * - token.transfer(target, 0): the zero-value claim-proof marker of the join (review A1).
 * Everything else is refused before the wallet is asked: no organizer call, no other
 * circle (which would link the member's circles on-chain), no transfer of value, no
 * unbounded approval.
 */
import type { Call, STRK20_ACTION } from "starknet";
import { normalizeFelt, sameFelt } from "../chain/config";
import { combineU256, buildReleasePayoutCall, type ContractCall } from "../contract/callBuilder";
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

/** Vault writes a member's shadow account may make (review A4: no organizer calls). */
export const SHADOW_VAULT_ENTRYPOINTS: ReadonlySet<string> = new Set([
  VAULT_WRITE_ENTRYPOINTS.requestJoin,
  VAULT_WRITE_ENTRYPOINTS.confirmOrder,
  VAULT_WRITE_ENTRYPOINTS.leave,
  VAULT_WRITE_ENTRYPOINTS.contribute,
  VAULT_WRITE_ENTRYPOINTS.payArrears,
  VAULT_WRITE_ENTRYPOINTS.releasePayout,
  VAULT_WRITE_ENTRYPOINTS.settleRound,
]);

function hexAmount(value: bigint): string {
  return `0x${value.toString(16)}`;
}

const UNSIGNED_FELT = /^(?:0x[0-9a-fA-F]{1,64}|\d{1,77})$/;
const FELT_PRIME =
  (BigInt(1) << BigInt(251)) + BigInt(17) * (BigInt(1) << BigInt(192)) + BigInt(1);

function parseUnsignedLimb(raw: string | undefined): bigint | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!UNSIGNED_FELT.test(trimmed)) return null;
  const value = BigInt(trimmed);
  return value >= BigInt(0) && value <= MAX_U128 ? value : null;
}

function parseU256(low: string | undefined, high: string | undefined): bigint | null {
  const lo = parseUnsignedLimb(low);
  const hi = parseUnsignedLimb(high);
  if (lo === null || hi === null) return null;
  try {
    return combineU256(lo.toString(10), hi.toString(10));
  } catch {
    return null;
  }
}

function isNonZeroFelt(value: string | undefined): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!UNSIGNED_FELT.test(trimmed)) return false;
  const big = BigInt(trimmed);
  return big > BigInt(0) && big < FELT_PRIME;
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
  let markers = 0;
  for (const call of calls) {
    if (sameFelt(call.contractAddress, binding.vault)) {
      if (!SHADOW_VAULT_ENTRYPOINTS.has(call.entrypoint)) {
        throw new ShadowCallRejectedError(`Vault entrypoint not allowed: ${call.entrypoint}`);
      }
      continue;
    }
    if (sameFelt(call.contractAddress, binding.token) && call.entrypoint === ERC20_ENTRYPOINTS.approve) {
      const [spender, low, high] = call.calldata;
      if (call.calldata.length !== 3 || !sameFelt(spender, binding.vault)) {
        throw new ShadowCallRejectedError("Approve must name this circle's vault as spender.");
      }
      const amount = parseU256(low, high);
      // u128 bound: STRK20 withdrawals carry 128-bit amounts; also excludes "unlimited".
      if (amount === null || amount <= BigInt(0) || amount > MAX_U128) {
        throw new ShadowCallRejectedError("Approve amount must be exact and bounded.");
      }
      approves += 1;
      fundAmount += amount;
      continue;
    }
    if (sameFelt(call.contractAddress, binding.token) && call.entrypoint === ERC20_ENTRYPOINTS.transfer) {
      const [recipient, low, high] = call.calldata;
      const amount = parseU256(low, high);
      if (call.calldata.length !== 3 || amount !== BigInt(0) || !isNonZeroFelt(recipient)) {
        throw new ShadowCallRejectedError("A shadow account may only send zero-value marker transfers.");
      }
      markers += 1;
      continue;
    }
    throw new ShadowCallRejectedError(
      "A shadow account may only make member calls to its own circle and approve the circle token."
    );
  }
  if (approves > 1) {
    throw new ShadowCallRejectedError("At most one approve per private payment.");
  }
  if (markers > 1) {
    throw new ShadowCallRejectedError("At most one claim-proof marker per transaction.");
  }
  return { fundAmount };
}

/** Reads a calldata felt as an integer in [min, max], or null (decimal or 0x hex only). */
function boundedInteger(raw: string | undefined, min: number, max: number): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!UNSIGNED_FELT.test(trimmed)) return null;
  const value = BigInt(trimmed);
  if (value < BigInt(min) || value > BigInt(max)) return null;
  return Number(value);
}

/** A vault call of this circle with exactly `args` calldata felts. */
function isVaultCall(call: ContractCall, vault: string, entrypoint: string, args: number): boolean {
  return sameFelt(call.contractAddress, vault) && call.entrypoint === entrypoint && call.calldata.length === args;
}

/** Round argument of a one-argument vault call: 1..MAX_MEMBERS (a circle has at most 30 rounds). */
function roundOf(call: ContractCall, vault: string, entrypoint: string): number | null {
  if (!isVaultCall(call, vault, entrypoint, 1)) return null;
  return boundedInteger(call.calldata[0], 1, CONTRACT_CONSTANTS.MAX_MEMBERS);
}

function isApprove(call: ContractCall, token: string): boolean {
  return sameFelt(call.contractAddress, token) && call.entrypoint === ERC20_ENTRYPOINTS.approve;
}

function isMarker(call: ContractCall, token: string): boolean {
  return sameFelt(call.contractAddress, token) && call.entrypoint === ERC20_ENTRYPOINTS.transfer;
}

/**
 * Checks the WHOLE bundle, not only each call (2026-12-19): the calls must be exactly one of
 * the member steps the app builds (docs/STRK20_PRIVATE_MODE.md section 2.4), in this order,
 * for this circle and with valid arguments:
 * - approve(vault, a) -> contribute(r)
 * - approve(vault, a) -> contribute(r) -> release_payout(r)   (last payer, same round)
 * - approve(vault, a) -> pay_arrears(r)
 * - request_join() [-> transfer(target, 0), the claim-proof marker]
 * - confirm_order(version) | leave() | release_payout(r) | settle_round(r)
 * The per-call guard (assertShadowCallsAllowed: spender, bounds, zero transfer, at most one
 * approve and one marker) runs first. This layer cannot know the circle's contribution: the
 * approve amount is only checked to be exact and bounded; the vault reverts a wrong amount.
 */
export function assertShadowBundle(
  calls: readonly ContractCall[],
  binding: Pick<ShadowBinding, "vault" | "token">
): { fundAmount: bigint } {
  const { fundAmount } = assertShadowCallsAllowed(calls, binding);
  const { vault, token } = binding;
  const reject = (why: string): never => {
    throw new ShadowCallRejectedError(`Not a member step of this circle: ${why}`);
  };
  const [first, second, third] = calls;
  if (isApprove(first, token)) {
    // Payments: the approve funds exactly one spend that directly follows it.
    if (calls.length < 2 || calls.length > 3) reject("a payment is approve and one spend");
    const contributeRound = roundOf(second, vault, VAULT_WRITE_ENTRYPOINTS.contribute);
    const arrearsRound = roundOf(second, vault, VAULT_WRITE_ENTRYPOINTS.payArrears);
    if (contributeRound === null && arrearsRound === null) reject("approve must be followed by contribute or pay_arrears");
    if (calls.length === 3) {
      const releaseRound = roundOf(third, vault, VAULT_WRITE_ENTRYPOINTS.releasePayout);
      if (contributeRound === null || releaseRound !== contributeRound) {
        reject("release_payout may only follow contribute of the same round");
      }
    }
    return { fundAmount };
  }
  if (fundAmount !== BigInt(0)) reject("approve must come first");
  if (isVaultCall(first, vault, VAULT_WRITE_ENTRYPOINTS.requestJoin, 0)) {
    if (calls.length === 1) return { fundAmount };
    if (calls.length === 2 && isMarker(second, token)) return { fundAmount };
    return reject("request_join may only be followed by one claim-proof marker");
  }
  if (calls.length !== 1) reject("this step is a single call");
  if (isVaultCall(first, vault, VAULT_WRITE_ENTRYPOINTS.confirmOrder, 1)) {
    if (boundedInteger(first.calldata[0], 1, CONTRACT_CONSTANTS.MAX_U32) === null) reject("invalid order version");
    return { fundAmount };
  }
  if (isVaultCall(first, vault, VAULT_WRITE_ENTRYPOINTS.leave, 0)) return { fundAmount };
  if (
    roundOf(first, vault, VAULT_WRITE_ENTRYPOINTS.releasePayout) !== null ||
    roundOf(first, vault, VAULT_WRITE_ENTRYPOINTS.settleRound) !== null
  ) {
    return { fundAmount };
  }
  return reject("unexpected call or arguments");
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
  // The whole bundle is checked before any withdraw is built.
  const { fundAmount } = assertShadowBundle(calls, binding);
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
