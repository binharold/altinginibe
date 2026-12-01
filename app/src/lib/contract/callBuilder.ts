import type { Address, PeriodKind } from "../types";
import {
  CONTRACT_CONSTANTS,
  ERC20_ENTRYPOINTS,
  FACTORY_ENTRYPOINTS,
  MOCK_TOKEN_ENTRYPOINTS,
  PERIOD_KIND_ENUM,
  VAULT_ENTRYPOINTS,
} from "./names";

export interface ContractCall {
  contractAddress: Address;
  entrypoint: string;
  calldata: string[];
}

const U128_MASK = (BigInt(1) << BigInt(128)) - BigInt(1);
export const MAX_U128 = U128_MASK;
export const MAX_U256 = (BigInt(1) << BigInt(256)) - BigInt(1);
const FELT_PRIME =
  (BigInt(1) << BigInt(251)) + BigInt(17) * (BigInt(1) << BigInt(192)) + BigInt(1);

function assertNonEmptyAddress(address: Address, label: string): void {
  const trimmed = address?.trim();
  if (!trimmed || !/^0x[0-9a-fA-F]{1,64}$/.test(trimmed)) {
    throw new Error(`Invalid Starknet address for ${label}`);
  }
  const value = BigInt(trimmed);
  if (value === BigInt(0) || value >= FELT_PRIME) {
    throw new Error(`Invalid Starknet address for ${label}`);
  }
}

function assertRoundU16(round: number): void {
  if (
    !Number.isInteger(round) ||
    round < 1 ||
    round > CONTRACT_CONSTANTS.MAX_U16
  ) {
    throw new RangeError(
      `Round must be a positive u16 integer (1..${CONTRACT_CONSTANTS.MAX_U16}), got ${round}`
    );
  }
}

function assertOrderVersionU32(orderVersion: number): void {
  if (
    !Number.isInteger(orderVersion) ||
    orderVersion < 1 ||
    orderVersion > CONTRACT_CONSTANTS.MAX_U32
  ) {
    throw new RangeError(
      `orderVersion must be a positive u32 integer (1..${CONTRACT_CONSTANTS.MAX_U32}), got ${orderVersion}`
    );
  }
}

function parsePositiveU128(amount: bigint | string, label: string): bigint {
  const value = typeof amount === "bigint" ? amount : BigInt(amount.trim());
  if (value <= BigInt(0)) {
    throw new RangeError(`${label} must be strictly greater than zero`);
  }
  if (value > MAX_U128) {
    throw new RangeError(`${label} exceeds u128 maximum`);
  }
  return value;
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
  const lo = BigInt(low.trim());
  const hi = BigInt(high.trim());
  if (lo < BigInt(0) || lo > MAX_U128 || hi < BigInt(0) || hi > MAX_U128) {
    throw new RangeError("u256 limbs must be unsigned u128 values");
  }
  return (hi << BigInt(128)) + lo;
}

/** Fixed test faucet mint amount: 1,000 mUSDC (6 decimals). */
export const TEST_USDC_MINT_AMOUNT = BigInt("1000000000");

/**
 * Builds MockUSDC mint(recipient: ContractAddress, amount: u256) for testnets
 * (devnet and Sepolia). Uses MOCK_TOKEN_ENTRYPOINTS.mint so ERC20_ENTRYPOINTS
 * and paymaster selector maps stay unchanged.
 */
export function buildMockMintCall(
  tokenAddress: Address,
  recipient: Address,
  amountBaseUnits: bigint | string = TEST_USDC_MINT_AMOUNT
): ContractCall {
  assertNonEmptyAddress(tokenAddress, "tokenAddress");
  assertNonEmptyAddress(recipient, "recipient");
  const exactAmount = parsePositiveU256(amountBaseUnits, "mint amount");
  const [low, high] = splitU256(exactAmount);

  return {
    contractAddress: tokenAddress,
    entrypoint: MOCK_TOKEN_ENTRYPOINTS.mint,
    calldata: [recipient, low, high],
  };
}

/**
 * Builds an ERC-20 approve(spender: ContractAddress, amount: u256) call
 * for an exact single-round contribution. Never permits zero or MAX_U256.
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

/**
 * Builds factory.create_circle(member_capacity: u16, contribution: u128, period_kind: PeriodKind).
 */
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
  const exactContribution = parsePositiveU128(
    contributionBaseUnits,
    "contribution"
  );
  const periodEnum = PERIOD_KIND_ENUM[periodKind].toString(10);

  return {
    contractAddress: factoryAddress,
    entrypoint: FACTORY_ENTRYPOINTS.createCircle,
    calldata: [
      memberCapacity.toString(10),
      exactContribution.toString(10),
      periodEnum,
    ],
  };
}

export function buildRequestJoinCall(vaultAddress: Address): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.requestJoin,
    calldata: [],
  };
}

export function buildApproveMemberCall(
  vaultAddress: Address,
  memberAddress: Address
): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  assertNonEmptyAddress(memberAddress, "memberAddress");
  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.approveMember,
    calldata: [memberAddress],
  };
}

export function buildRejectRequestCall(
  vaultAddress: Address,
  memberAddress: Address
): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  assertNonEmptyAddress(memberAddress, "memberAddress");
  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.rejectRequest,
    calldata: [memberAddress],
  };
}

export function buildRemoveMemberCall(
  vaultAddress: Address,
  memberAddress: Address
): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  assertNonEmptyAddress(memberAddress, "memberAddress");
  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.removeMember,
    calldata: [memberAddress],
  };
}

/**
 * Builds vault.set_payout_order(order: Span<ContractAddress>, deadlines: Span<u64>).
 */
export function buildSetPayoutOrderCall(
  vaultAddress: Address,
  order: readonly Address[],
  deadlines: readonly number[]
): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  if (
    order.length < CONTRACT_CONSTANTS.MIN_MEMBERS ||
    order.length > CONTRACT_CONSTANTS.MAX_MEMBERS
  ) {
    throw new RangeError(
      `order length must be between ${CONTRACT_CONSTANTS.MIN_MEMBERS} and ${CONTRACT_CONSTANTS.MAX_MEMBERS}`
    );
  }
  if (deadlines.length !== order.length) {
    throw new RangeError("deadlines length must match order length");
  }
  for (const addr of order) {
    assertNonEmptyAddress(addr, "order member");
  }
  for (const d of deadlines) {
    if (!Number.isInteger(d) || d <= 0) {
      throw new RangeError(`Deadline must be a positive integer timestamp, got ${d}`);
    }
  }

  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.setPayoutOrder,
    calldata: [
      order.length.toString(10),
      ...order,
      deadlines.length.toString(10),
      ...deadlines.map((d) => d.toString(10)),
    ],
  };
}

export function buildConfirmOrderCall(
  vaultAddress: Address,
  orderVersion: number
): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  assertOrderVersionU32(orderVersion);

  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.confirmOrder,
    calldata: [orderVersion.toString(10)],
  };
}

export function buildStartCall(vaultAddress: Address): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.start,
    calldata: [],
  };
}

export function buildLeaveCall(vaultAddress: Address): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.leave,
    calldata: [],
  };
}

export function buildCancelCall(vaultAddress: Address): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.cancel,
    calldata: [],
  };
}

export function buildContributeCall(
  vaultAddress: Address,
  round: number
): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  assertRoundU16(round);

  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.contribute,
    calldata: [round.toString(10)],
  };
}

export function buildSettleRoundCall(
  vaultAddress: Address,
  round: number
): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  assertRoundU16(round);

  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.settleRound,
    calldata: [round.toString(10)],
  };
}

export function buildReleasePayoutCall(
  vaultAddress: Address,
  round: number
): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  assertRoundU16(round);

  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.releasePayout,
    calldata: [round.toString(10)],
  };
}

export function buildPayArrearsCall(
  vaultAddress: Address,
  round: number
): ContractCall {
  assertNonEmptyAddress(vaultAddress, "vaultAddress");
  assertRoundU16(round);

  return {
    contractAddress: vaultAddress,
    entrypoint: VAULT_ENTRYPOINTS.payArrears,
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
  let sameSpender = false;
  try {
    sameSpender = BigInt(spender) === BigInt(vaultAddress);
  } catch {
    sameSpender = false;
  }
  if (!sameSpender) {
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
   * Optional: release_payout is normally submitted in an independent transaction
   * (per CONTRACT_INTERFACE.md) so a reverting recipient cannot undo contribution.
   */
  includeReleasePayout?: boolean;
}

/**
 * Builds the contribution multicall:
 * - [approve(vault, exactly one contribution), contribute(r)]
 * - Optional release_payout(r) when explicitly requested.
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

/**
 * Builds the arrears payment multicall:
 * [approve(vault, exactly one contribution), pay_arrears(r)].
 */
export function buildPayArrearsMulticall(input: {
  tokenAddress: Address;
  vaultAddress: Address;
  round: number;
  contributionBaseUnits: bigint | string;
}): ContractCall[] {
  const calls: ContractCall[] = [
    buildApproveCall(
      input.tokenAddress,
      input.vaultAddress,
      input.contributionBaseUnits
    ),
    buildPayArrearsCall(input.vaultAddress, input.round),
  ];

  assertExactApproveCall(calls, input.vaultAddress, input.contributionBaseUnits);
  return calls;
}
