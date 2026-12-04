/**
 * Minimal, dependency-free decoders for the Cairo return values listed in
 * docs/CONTRACT_INTERFACE.md. Every amount stays a bigint (never a float).
 */
import { PHASE_ENUM, PERIOD_KIND_ENUM } from "../contract/names";
import type { Address, PeriodKind, Phase } from "../types";
import { normalizeFelt } from "./config";

const U128_BOUND = BigInt(1) << BigInt(128);
const ADDRESS_BOUND = BigInt(1) << BigInt(251);
const FELT_PRIME =
  (BigInt(1) << BigInt(251)) + BigInt(17) * (BigInt(1) << BigInt(192)) + BigInt(1);
const FELT_LITERAL = /^(?:0x[0-9a-fA-F]{1,64}|[0-9]{1,78})$/;

export class FeltReader {
  private index = 0;

  constructor(private readonly felts: readonly string[]) {}

  private next(label: string): bigint {
    if (this.index >= this.felts.length) {
      throw new Error(`Malformed contract response: missing ${label}`);
    }
    const raw = this.felts[this.index];
    this.index += 1;
    if (typeof raw !== "string") {
      throw new Error(`Malformed contract response: ${label} is not a string`);
    }
    const trimmed = raw.trim();
    if (trimmed.startsWith("-")) {
      throw new Error(`Malformed contract response: ${label} is negative`);
    }
    if (!FELT_LITERAL.test(trimmed)) {
      throw new Error(`Malformed contract response: ${label} is not a felt`);
    }
    const value = BigInt(trimmed);
    if (value >= FELT_PRIME) {
      throw new Error(`Malformed contract response: ${label} is out of felt range`);
    }
    return value;
  }

  felt(label = "felt"): bigint {
    return this.next(label);
  }

  address(label = "address"): Address {
    const value = this.next(label);
    if (value >= ADDRESS_BOUND) {
      throw new Error(`Malformed contract response: ${label} exceeds contract address range`);
    }
    return normalizeFelt(value);
  }

  bool(label = "bool"): boolean {
    const v = this.next(label);
    if (v !== BigInt(0) && v !== BigInt(1)) {
      throw new Error(`Malformed contract response: ${label} is not a bool`);
    }
    return v === BigInt(1);
  }

  /** Small unsigned integers (u8..u64) returned as JS numbers; u64 timestamps fit in 2^53. */
  int(label = "int"): number {
    const v = this.next(label);
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error(`Malformed contract response: ${label} exceeds safe integer`);
    }
    return Number(v);
  }

  u128(label = "u128"): bigint {
    const v = this.next(label);
    if (v >= U128_BOUND) {
      throw new Error(`Malformed contract response: ${label} exceeds u128`);
    }
    return v;
  }

  u256(label = "u256"): bigint {
    const low = this.u128(`${label}.low`);
    const high = this.u128(`${label}.high`);
    return (high << BigInt(128)) + low;
  }

  addressArray(label = "array"): Address[] {
    const len = this.int(`${label}.len`);
    const out: Address[] = [];
    for (let i = 0; i < len; i += 1) out.push(this.address(`${label}[${i}]`));
    return out;
  }

  intArray(label = "array"): number[] {
    const len = this.int(`${label}.len`);
    const out: number[] = [];
    for (let i = 0; i < len; i += 1) out.push(this.int(`${label}[${i}]`));
    return out;
  }

  done(): boolean {
    return this.index === this.felts.length;
  }
}

const PHASE_BY_TAG: Phase[] = (Object.keys(PHASE_ENUM) as Phase[]).sort(
  (a, b) => PHASE_ENUM[a] - PHASE_ENUM[b]
);
const PERIOD_BY_TAG: PeriodKind[] = (
  Object.keys(PERIOD_KIND_ENUM) as PeriodKind[]
).sort((a, b) => PERIOD_KIND_ENUM[a] - PERIOD_KIND_ENUM[b]);

export function decodePhase(felts: readonly string[]): Phase {
  const tag = new FeltReader(felts).int("phase");
  const phase = PHASE_BY_TAG[tag];
  if (!phase) throw new Error(`Unknown phase tag ${tag}`);
  return phase;
}

export interface VaultConfig {
  organizer: Address;
  token: Address;
  memberCapacity: number;
  contribution: bigint;
  periodKind: PeriodKind;
}

export function decodeConfig(felts: readonly string[]): VaultConfig {
  const r = new FeltReader(felts);
  const organizer = r.address("organizer");
  const token = r.address("token");
  const memberCapacity = r.int("member_capacity");
  const contribution = r.u128("contribution");
  const tag = r.int("period_kind");
  const periodKind = PERIOD_BY_TAG[tag];
  if (!periodKind) throw new Error(`Unknown period kind tag ${tag}`);
  return { organizer, token, memberCapacity, contribution, periodKind };
}

export interface RoundInfo {
  opensAt: number;
  deadline: number;
  closesAt: number;
  recipient: Address;
  requiredPayers: number;
  payers: number;
  total: bigint;
  settled: boolean;
  forfeited: boolean;
  payoutOwed: bigint;
}

export function decodeRoundInfo(felts: readonly string[]): RoundInfo {
  const r = new FeltReader(felts);
  return {
    opensAt: r.int("opens_at"),
    deadline: r.int("deadline"),
    closesAt: r.int("closes_at"),
    recipient: r.address("recipient"),
    requiredPayers: r.int("required_payers"),
    payers: r.int("payers"),
    total: r.u256("total"),
    settled: r.bool("settled"),
    forfeited: r.bool("forfeited"),
    payoutOwed: r.u256("payout_owed"),
  };
}

export function decodeSchedule(felts: readonly string[]): {
  order: Address[];
  deadlines: number[];
} {
  const r = new FeltReader(felts);
  const order = r.addressArray("order");
  const deadlines = r.intArray("deadlines");
  return { order, deadlines };
}
