// Strict reader for a member record that somebody hands to a partner. The text is untrusted input:
// it is bounded before parsing, every key must be known, every value is checked, and the result is
// a new object built from the checked values only.
import { STARKNET_CONTRACT_ADDRESS_BOUND } from "../chain/vaultPin";
import { CONTRACT_CONSTANTS } from "../contract/names";
import { MAX_SAVINGS_ROUNDS } from "../savings/schedule";
import {
  buildMemberRecord,
  HISTORY_STATES,
  MEMBER_RECORD_NOTICE,
  MEMBER_RECORD_TYPE,
  MEMBER_RECORD_VERSION,
  PAYOUT_STATUSES,
  ROUND_STATUSES,
  UNKNOWN,
  type MemberFacts,
  type MemberRecord,
  type RoundStatus,
} from "./record";

/** Far above the largest honest file (60 rounds, about 6 KB). */
export const MAX_MEMBER_RECORD_CHARS = 32_768;

/** `path` names the first part that failed; it never repeats text from the file. */
export class MemberRecordFormatError extends Error {
  constructor(readonly path: string, reason: string) {
    super(`Invalid member record at ${path}: ${reason}`);
    this.name = "MemberRecordFormatError";
  }
}

function fail(path: string, reason: string): never {
  throw new MemberRecordFormatError(path, reason);
}

/** Own, known keys only, all of them present. "__proto__" and "constructor" are unknown keys. */
function object<K extends string>(value: unknown, path: string, keys: readonly K[]): Record<K, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(path, "expected an object");
  const found = Object.keys(value);
  if (found.length !== keys.length || !keys.every((k) => Object.hasOwn(value, k))) {
    fail(path, "missing or unknown fields");
  }
  return value as Record<K, unknown>;
}

function oneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  const hit = allowed.find((a) => a === value);
  return hit ?? fail(path, "unexpected value");
}

function int(value: unknown, path: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    fail(path, "expected a whole number in range");
  }
  return value;
}

/** Latest second a JS Date can hold, so a claimed time can always be shown. */
const MAX_UNIX_SECONDS = 8_640_000_000_000;
const time = (value: unknown, path: string) => int(value, path, 1, MAX_UNIX_SECONDS);

const FELT_PRIME = (BigInt(1) << BigInt(251)) + BigInt(17) * (BigInt(1) << BigInt(192)) + BigInt(1);

/** Lowercase 0x-hex without leading zeros, above zero and below `bound`: one spelling per value. */
function felt(value: unknown, path: string, bound = FELT_PRIME): string {
  if (typeof value !== "string" || !/^0x[1-9a-f][0-9a-f]{0,63}$/.test(value) || BigInt(value) >= bound) {
    fail(path, "expected a Starknet value in lowercase hex");
  }
  return value;
}
const address = (value: unknown, path: string) => felt(value, path, STARKNET_CONTRACT_ADDRESS_BOUND);

/** Decimal base units; 41 digits hold the largest total a vault can reach (u128 x 60 rounds). */
function amount(value: unknown, path: string): string {
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,40})$/.test(value)) fail(path, "expected whole base units");
  return value;
}
const amountOrUnknown = (value: unknown, path: string) => (value === UNKNOWN ? UNKNOWN : amount(value, path));

/** Drops whitespace outside strings. */
function minify(json: string): string {
  return json.replace(/("(?:[^"\\]|\\.)*")|\s+/g, (_, text?: string) => text ?? "");
}

const SAVINGS_NEVER: readonly RoundStatus[] = ["paidAfterClose", "payoutRound"];

/** Throws MemberRecordFormatError; never any other error. */
export function parseMemberRecord(input: unknown): MemberRecord {
  if (typeof input !== "string") fail("file", "expected the text of the file");
  if (input.length > MAX_MEMBER_RECORD_CHARS) fail("file", "too large");
  let raw: unknown;
  let canonical: string;
  try {
    raw = JSON.parse(input);
    canonical = JSON.stringify(raw);
  } catch {
    fail("file", "not valid JSON");
  }
  // JSON.parse keeps the last of two equal keys, so a reader could see another value than this
  // check does. Repeated keys, escapes and unusual number spellings are all refused.
  if (minify(input) !== canonical) fail("file", "repeated fields or unusual spelling");

  const r = object(raw, "file", [
    "type", "version", "notice", "createdAt", "network", "block", "circle", "member", "history", "rounds", "payout", "savings",
  ]);
  oneOf(r.type, "type", [MEMBER_RECORD_TYPE]);
  if (r.version !== MEMBER_RECORD_VERSION) fail("version", "this version is not supported");
  oneOf(r.notice, "notice", [MEMBER_RECORD_NOTICE]);
  const createdAt = time(r.createdAt, "createdAt");

  const n = object(r.network, "network", ["name", "chainId"]);
  const b = object(r.block, "block", ["number", "hash", "timestamp"]);
  const c = object(r.circle, "circle", ["mode", "vault", "factory", "token", "contributionBaseUnits", "phase"]);
  const m = object(r.member, "member", ["address", "leftFromRound"]);
  const mode = oneOf(c.mode, "circle.mode", ["rotating", "savings"]);
  const savingsMode = mode === "savings";

  if (!Array.isArray(r.rounds)) fail("rounds", "expected a list");
  const minRounds = savingsMode ? 1 : CONTRACT_CONSTANTS.MIN_MEMBERS;
  const maxRounds = savingsMode ? MAX_SAVINGS_ROUNDS : CONTRACT_CONSTANTS.MAX_MEMBERS;
  const count = r.rounds.length;
  if (count < minRounds || count > maxRounds) fail("rounds", "unexpected number of rounds");
  const rounds = r.rounds.map((item: unknown, i) => {
    const path = `rounds.${i + 1}`;
    const row = object(item, path, ["round", "deadline", "status"]);
    const status = oneOf(row.status, `${path}.status`, ROUND_STATUSES);
    if (savingsMode && SAVINGS_NEVER.includes(status)) fail(`${path}.status`, "not possible in a savings circle");
    return {
      round: int(row.round, `${path}.round`, i + 1, i + 1),
      deadline: time(row.deadline, `${path}.deadline`),
      status,
    };
  });

  let payout: MemberFacts["payout"] = null;
  let savings: MemberFacts["savings"] = null;
  if (savingsMode) {
    if (r.payout !== null) fail("payout", "a savings circle has none");
    const s = object(r.savings, "savings", ["unlockAt", "heldBaseUnits", "releasedBaseUnits"]);
    savings = {
      unlockAt: time(s.unlockAt, "savings.unlockAt"),
      heldBaseUnits: amount(s.heldBaseUnits, "savings.heldBaseUnits"),
      releasedBaseUnits: amount(s.releasedBaseUnits, "savings.releasedBaseUnits"),
    };
  } else {
    if (r.savings !== null) fail("savings", "a rotating circle has none");
    const p = object(r.payout, "payout", [
      "round", "status", "waitingBaseUnits", "releasedBaseUnits", "receivedDirectlyBaseUnits",
    ]);
    payout = {
      round: int(p.round, "payout.round", 1, count),
      status: oneOf(p.status, "payout.status", PAYOUT_STATUSES),
      waitingBaseUnits: amount(p.waitingBaseUnits, "payout.waitingBaseUnits"),
      releasedBaseUnits: amountOrUnknown(p.releasedBaseUnits, "payout.releasedBaseUnits"),
      receivedDirectlyBaseUnits: amountOrUnknown(p.receivedDirectlyBaseUnits, "payout.receivedDirectlyBaseUnits"),
    };
    const slot = payout.round;
    if (rounds.some((x) => (x.status === "payoutRound") !== (x.round === slot))) {
      fail("payout.round", "does not agree with the list of rounds");
    }
  }

  return buildMemberRecord(
    {
      network: { name: oneOf(n.name, "network.name", ["devnet", "sepolia"]), chainId: felt(n.chainId, "network.chainId") },
      block: {
        number: int(b.number, "block.number", 0),
        hash: felt(b.hash, "block.hash"),
        timestamp: time(b.timestamp, "block.timestamp"),
      },
      circle: {
        mode,
        vault: address(c.vault, "circle.vault"),
        factory: address(c.factory, "circle.factory"),
        token: address(c.token, "circle.token"),
        contributionBaseUnits: amount(c.contributionBaseUnits, "circle.contributionBaseUnits"),
        phase: oneOf(c.phase, "circle.phase", ["Active", "Completed"]),
      },
      member: {
        address: address(m.address, "member.address"),
        leftFromRound: m.leftFromRound === null ? null : int(m.leftFromRound, "member.leftFromRound", 1, count),
      },
      history: oneOf(r.history, "history", HISTORY_STATES),
      rounds,
      payout,
      savings,
    },
    createdAt
  );
}
