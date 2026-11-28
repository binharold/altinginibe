import type { Address, PeriodKind } from "../types";
import {
  CONTRACT_CONSTANTS,
  ERC20_ENTRYPOINTS,
  FACTORY_ENTRYPOINTS,
  VAULT_ENTRYPOINTS,
} from "./names";

export interface ContractCall {
  contractAddress: Address;
  entrypoint: string;
  calldata: string[];
}

const U128_MASK = (BigInt(1) << BigInt(128)) - BigInt(1);
export const MAX_U256 = (BigInt(1) << BigInt(256)) - BigInt(1);

function assertNonEmptyAddress(address: Address, label: string): void {
  if (!address || !/^0x[0-9a-fA-F]+$/.test(address.trim())) {
    throw new Error(`Invalid Starknet address for ${label}`);
  }
}

function parsePositiveU256(amount: bigint | string, label: string): bigint {
  const value = typeof amount === "bigint" ? amount : BigInt(amount.trim());
  if (value <= BigInt(0)) {
    throw new RangeError(`${label} must be strictly greater than zero`);
  }
  if (value >= MAX_U256) {
    throw new RangeError(
      `${label} must be an exact bounded amount, never unlimited`
    );
  }
  return value;
}

export function splitU256(value: bigint): [string, string] {
  if (value < BigInt(0) || value > MAX_U256) {
    throw new RangeError("Value out of u256 range");
  }
  const low = value & U128_MASK;
  const high = value >> BigInt(128);
  return [low.toString(10), high.toString(10)];
}

export function combineU256(low: string, high: string): bigint {
  return (BigInt(high) << BigInt(128)) + BigInt(low);
}

/**
 * Builds an ERC-20 approve call for an exact single-round contribution.
 * Never permits zero or unlimited (MAX_U256) allowances.
 */
export function buildApproveCall(
  tokenAddress: Address,
  vaultAddress: Address,
  contributionBaseUnits: bigint | string
): ContractCall {
  assertNonEmptyAddress(tokenAddress, "tokenAddress");
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  const exactAmount = parsePositiveU256(contributionBaseUnits, "approve amount");
  const [low, high] = splitU256(exactAmount);

  return {
    contractAddress: tokenAddress,
    entrypoint: ERC20_ENTRYPOINTS.approve,
    calldata: [vaultAddress, low, high],
  };
}

export function buildContributeCall(
  vaultAddress: Address,
  round: number
): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  if (!Number.isInteger(round) || round < 1) {
    throw new RangeError(`Round must be a positive integer, got ${round}`);
  }

  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.contribute,
    calldata: [round.toString(10)],
  };
}

export function buildReleasePayoutCall(
  vaultAddress: Address,
  round: number
): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  if (!Number.isInteger(round) || round < 1) {
    throw new RangeError(`Round must be a positive integer, got ${round}`);
  }

  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.releasePayout,
    calldata: [round.toString(10)],
  };
}

/**
 * Verifies that the multicall approves the exact expected contribution to the vault
 * (never unlimited and never more or less than one contribution).
 */
export function assertExactApproveCall(
  calls: readonly ContractCall[],
  vaultAddress: Address,
  expectedContribution: bigint | string
): void {
  const expected = parsePositiveU256(
    expectedContribution,
    "expectedContribution"
  );
  const approveCalls = calls.filter(
    (c) => c.entrypoint === ERC20_ENTRYPOINTS.approve
  );

  if (approveCalls.length !== 1) {
    throw new Error(
      `Expected exactly 1 approve call in multicall, found ${approveCalls.length}`
    );
  }

  const [approveCall] = approveCalls;
  if (approveCall.calldata.length !== 3) {
    throw new Error("Malformed approve calldata");
  }

  const [spender, low, high] = approveCall.calldata;
  if (spender.toLowerCase() !== vaultAddress.toLowerCase()) {
    throw new Error("Approve spender does not match circle vault address");
  }

  const approvedAmount = combineU256(low, high);
  if (approvedAmount !== expected) {
    throw new Error(
      `Approve amount (${approvedAmount.toString()}) must equal exact contribution (${expected.toString()})`
    );
  }
}

export interface BuildContributeMulticallInput {
  tokenAddress: Address;
  vaultAddress: Address;
  round: number;
  contributionBaseUnits: bigint | string;
  /**
   * True when the caller is the final remaining payer for `round`.
   * Bundles [approve(vault, contribution), contribute(r), release_payout(r)].
   */
  includeReleasePayout: boolean;
}

/**
 * Builds the contribution multicall:
 * - Normal payer: [approve(vault, exactly one contribution), contribute(r)]
 * - Last payer:   [approve(vault, exactly one contribution), contribute(r), release_payout(r)]
 *
 * Always asserts that approve == contribution before returning.
 */
export function buildContributeMulticall(
  input: BuildContributeMulticallInput
): ContractCall[] {
  const calls: ContractCall[] = [
    buildApproveCall(
      input.tokenAddress,
      input.vaultAddress,
      input.contributionBaseUnits
    ),
    buildContributeCall(input.vaultAddress, input.round),
  ];

  if (input.includeReleasePayout) {
    calls.push(buildReleasePayoutCall(input.vaultAddress, input.round));
  }

  assertExactApproveCall(calls, input.vaultAddress, input.contributionBaseUnits);
  return calls;
}

export function buildCreateCircleCall(
  factoryAddress: Address,
  memberCapacity: number,
  contributionBaseUnits: bigint | string,
  periodKind: PeriodKind
): ContractCall {
  assertNonEmptyAddress(factoryAddress, "factoryAddress");
  if (
    !Number.isInteger(memberCapacity) ||
    memberCapacity < CONTRACT_CONSTANTS.MIN_MEMBERS ||
    memberCapacity > CONTRACT_CONSTANTS.MAX_MEMBERS
  ) {
    throw new RangeError(
      `memberCapacity must be between ${CONTRACT_CONSTANTS.MIN_MEMBERS} and ${CONTRACT_CONSTANTS.MAX_MEMBERS}`
    );
  }
  const exactContribution = parsePositiveU256(
    contributionBaseUnits,
    "contribution"
  );
  const [low, high] = splitU256(exactContribution);
  const periodEnum = periodKind === "Weekly" ? "0" : "1";

  return {
    contractAddress: factoryAddress,
    entrypoint: FACTORY_ENTRYPOINTS.createCircle,
    calldata: [memberCapacity.toString(10), low, high, periodEnum],
  };
}

export function buildConfirmOrderCall(
  vaultAddress: Address,
  orderVersion: number
): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  if (!Number.isInteger(orderVersion) || orderVersion < 1) {
    throw new RangeError(
      `orderVersion must be a positive integer, got ${orderVersion}`
    );
  }

  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.confirmOrder,
    calldata: [orderVersion.toString(10)],
  };
}
