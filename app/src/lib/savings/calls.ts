// Calls and view decoding for SavingsVault (date-locked mode). The calls that SavingsVault shares
// with CircleVault (request_join, approve_member, reject_request, remove_member, start, leave,
// cancel, contribute) are built by contract/callBuilder.ts.
import { FeltReader } from "../chain/codec";
import { normalizeFelt } from "../chain/config";
import { buildContributeMulticall, type ContractCall } from "../contract/callBuilder";
import { CONTRACT_CONSTANTS, SAVINGS_VAULT_WRITE_ENTRYPOINTS } from "../contract/names";
import type { Address } from "../types";
import { MAX_SAVINGS_ROUNDS, MIN_SAVINGS_ROUNDS } from "./schedule";

function vaultOf(address: Address): Address {
  return normalizeFelt(address);
}

function u64(value: number, label: string): string {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${label} must be a positive integer`);
  return value.toString(10);
}

/** set_schedule(deadlines: Span<u64>, unlock_at: u64). */
export function buildSetScheduleCall(vault: Address, deadlines: readonly number[], unlockAt: number): ContractCall {
  if (deadlines.length < MIN_SAVINGS_ROUNDS || deadlines.length > MAX_SAVINGS_ROUNDS) {
    throw new RangeError(`A savings schedule has ${MIN_SAVINGS_ROUNDS} to ${MAX_SAVINGS_ROUNDS} deadlines`);
  }
  return {
    contractAddress: vaultOf(vault),
    entrypoint: SAVINGS_VAULT_WRITE_ENTRYPOINTS.setSchedule,
    calldata: [
      deadlines.length.toString(10),
      ...deadlines.map((d, i) => u64(d, `deadlines[${i}]`)),
      u64(unlockAt, "unlock_at"),
    ],
  };
}

/** confirm_schedule(schedule_version: u32). */
export function buildConfirmScheduleCall(vault: Address, scheduleVersion: number): ContractCall {
  if (!Number.isInteger(scheduleVersion) || scheduleVersion < 1 || scheduleVersion > CONTRACT_CONSTANTS.MAX_U32) {
    throw new RangeError("schedule_version must be a u32 above 0");
  }
  return {
    contractAddress: vaultOf(vault),
    entrypoint: SAVINGS_VAULT_WRITE_ENTRYPOINTS.confirmSchedule,
    calldata: [scheduleVersion.toString(10)],
  };
}

/** release_savings(member): pays the member's own saved total to that member, never elsewhere. */
export function buildReleaseSavingsCall(vault: Address, member: Address): ContractCall {
  return {
    contractAddress: vaultOf(vault),
    entrypoint: SAVINGS_VAULT_WRITE_ENTRYPOINTS.releaseSavings,
    calldata: [normalizeFelt(member)],
  };
}

/** [approve(vault, exactly one contribution), contribute(round)]; never a payout call. */
export function buildSavingsContributeCalls(input: {
  tokenAddress: Address;
  vaultAddress: Address;
  round: number;
  contributionBaseUnits: bigint;
}): ContractCall[] {
  if (!Number.isInteger(input.round) || input.round < 1 || input.round > MAX_SAVINGS_ROUNDS) {
    throw new RangeError(`A savings round is 1 to ${MAX_SAVINGS_ROUNDS}`);
  }
  return buildContributeMulticall({
    tokenAddress: input.tokenAddress,
    vaultAddress: vaultOf(input.vaultAddress),
    round: input.round,
    contributionBaseUnits: input.contributionBaseUnits,
    includeReleasePayout: false,
  });
}

/** proposed_schedule() -> (Array<u64>, u64). */
export function decodeSavingsSchedule(felts: readonly string[]): { deadlines: number[]; unlockAt: number } {
  const r = new FeltReader(felts);
  const deadlines = r.intArray("deadlines");
  const unlockAt = r.int("unlock_at");
  return { deadlines, unlockAt };
}

export interface SavingsRoundInfo {
  opensAt: number;
  deadline: number;
  payers: number;
  total: bigint;
}

/** round_info(r) -> SavingsRoundInfo { opens_at: u64, deadline: u64, payers: u16, total: u256 }. */
export function decodeSavingsRoundInfo(felts: readonly string[]): SavingsRoundInfo {
  const r = new FeltReader(felts);
  return {
    opensAt: r.int("opens_at"),
    deadline: r.int("deadline"),
    payers: r.int("payers"),
    total: r.u256("total"),
  };
}
