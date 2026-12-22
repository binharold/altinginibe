// Reads one member's own activity in one pinned circle, at one block. Used by the member's app to
// make a record and by the partner client to check one, so both apply the same rules.
// It never asks for the member list, the payout order, names or metadata. round_info does return
// the round's recipient; that address is compared with the member's and then dropped.
import { decodeConfig, decodePhase, decodeRoundInfo, FeltReader, type RoundInfo } from "../chain/codec";
import { normalizeFelt, sameFelt, type ChainConfig } from "../chain/config";
import { selectorOf, type ChainBlock, type ChainEvent, type ChainRpc } from "../chain/rpc";
import { isHexAddress, verifyVaultPin } from "../chain/vaultPin";
import { CONTRACT_EVENTS, SAVINGS_VAULT_VIEW_ENTRYPOINTS, VAULT_VIEW_ENTRYPOINTS } from "../contract/names";
import { decodeSavingsSchedule } from "../savings/calls";
import { savingsEligible, savingsOpensAt } from "../savings/schedule";
import type { Address, Phase } from "../types";
import { UNKNOWN, type HistoryState, type MemberFacts, type RecordPayout, type RecordRound, type RoundStatus } from "./record";

const SEL = {
  contributed: selectorOf(CONTRACT_EVENTS.contributed),
  arrearsPaid: selectorOf(CONTRACT_EVENTS.arrearsPaid),
  roundSettled: selectorOf(CONTRACT_EVENTS.roundSettled),
  payoutReleased: selectorOf(CONTRACT_EVENTS.payoutReleased),
};
const READ_CHUNK = 20;
const ZERO = BigInt(0);

export type MemberFactsErrorCode = "NOT_PINNED" | "NOT_STARTED" | "NOT_A_MEMBER" | "NO_BLOCK";

export class MemberFactsError extends Error {
  constructor(readonly code: MemberFactsErrorCode) {
    super(code);
    this.name = "MemberFactsError";
  }
}

/** How the member paid, from the vault's own events; absent when no event says. */
export type PaidHow = "paidOnTime" | "paidLate" | "paidAfterClose";

/** Rotating circle, docs/CONTRACT_INTERFACE.md predicates 2-4. `now` is the block's timestamp. */
export function rotatingRoundStatus(input: {
  round: number;
  slot: number;
  exitRound: number;
  now: number;
  info: Pick<RoundInfo, "opensAt" | "deadline" | "closesAt" | "settled" | "forfeited">;
  paid: boolean;
  how?: PaidHow;
}): RoundStatus {
  const { round, slot, exitRound, now, info, paid, how } = input;
  if (round === slot) return "payoutRound";
  if (info.forfeited || (exitRound !== 0 && round >= exitRound)) return "notRequired";
  if (paid) return how ?? "paidTimingUnknown";
  if (info.settled || now >= info.closesAt) return "missed";
  if (info.opensAt > now) return "upcoming";
  return now <= info.deadline ? "due" : "overdue";
}

/** Savings circle: late payment is accepted until the unlock date (derived phase Completed). */
export function savingsRoundStatus(input: {
  round: number;
  exitRound: number;
  now: number;
  opensAt: number;
  deadline: number;
  unlockAt: number;
  paid: boolean;
  how?: PaidHow;
}): RoundStatus {
  const { round, exitRound, now, opensAt, deadline, unlockAt, paid, how } = input;
  if (!savingsEligible(round, exitRound)) return "notRequired";
  if (paid) return how ?? "paidTimingUnknown";
  if (now >= unlockAt) return "missed";
  if (opensAt > now) return "upcoming";
  return now <= deadline ? "due" : "overdue";
}

/** Sums over the events of the member's own payout round; null when that history is not complete. */
export interface OwnRoundEvents {
  /** RoundSettled.amount: what the vault owed right after the round closed. */
  settledNet: bigint;
  /** Sum of PayoutReleased.amount. */
  released: bigint;
  /** Sum of ArrearsPaid.amount for this round: direct payments and netted ones together. */
  arrears: bigint;
}

/**
 * Money that reached the member for their own round. ArrearsPaid covers two cases: pay_arrears,
 * which sends the money straight to the member, and C-01 netting, which raises payout_owed and is
 * released later. The netted part is what payout_owed gained after the close, so the direct part is
 * the rest; nothing is counted twice.
 */
export function rotatingPayout(
  slot: number,
  info: Pick<RoundInfo, "settled" | "forfeited" | "payoutOwed">,
  events: OwnRoundEvents | null
): RecordPayout {
  const base = { round: slot, waitingBaseUnits: info.payoutOwed.toString() };
  if (info.forfeited || !info.settled) {
    const status = info.forfeited ? ("forfeited" as const) : ("upcoming" as const);
    return { ...base, status, releasedBaseUnits: "0", receivedDirectlyBaseUnits: "0" };
  }
  const netted = events ? info.payoutOwed + events.released - events.settledNet : ZERO;
  const consistent = events !== null && netted >= ZERO && events.arrears >= netted;
  return {
    ...base,
    status: "closed",
    releasedBaseUnits: consistent ? events.released.toString() : UNKNOWN,
    receivedDirectlyBaseUnits: consistent ? (events.arrears - netted).toString() : UNKNOWN,
  };
}

/** Rounds this member paid, from Contributed and ArrearsPaid events that name the member. */
export function paidHowByRound(events: readonly ChainEvent[], vault: Address, member: Address): Map<number, PaidHow> {
  const how = new Map<number, PaidHow>();
  for (const e of events) {
    try {
      if (!sameFelt(e.fromAddress, vault) || !sameFelt(e.keys[2], member)) continue;
      const round = Number(BigInt(e.keys[1]));
      if (sameFelt(e.keys[0], SEL.contributed)) {
        const r = new FeltReader(e.data);
        r.u128("amount");
        how.set(round, r.bool("late") ? "paidLate" : "paidOnTime");
      } else if (sameFelt(e.keys[0], SEL.arrearsPaid)) {
        how.set(round, "paidAfterClose");
      }
    } catch {
      continue; // An event that cannot be read says nothing: the round stays "unknown".
    }
  }
  return how;
}

/** Null unless the round's RoundSettled event is there and every event can be read. */
export function ownRoundEvents(events: readonly ChainEvent[], vault: Address, slot: number): OwnRoundEvents | null {
  let settledNet: bigint | null = null;
  let released = ZERO;
  let arrears = ZERO;
  try {
    for (const e of events) {
      if (!sameFelt(e.fromAddress, vault) || !sameFelt(e.keys[1], BigInt(slot))) continue;
      const data = new FeltReader(e.data);
      if (sameFelt(e.keys[0], SEL.roundSettled)) {
        data.address("recipient");
        settledNet = data.u256("amount");
      } else if (sameFelt(e.keys[0], SEL.payoutReleased)) {
        data.address("recipient");
        released += data.u256("amount");
      } else if (sameFelt(e.keys[0], SEL.arrearsPaid)) {
        data.address("recipient");
        arrears += data.u128("amount");
      }
    }
  } catch {
    return null;
  }
  return settledNet === null ? null : { settledNet, released, arrears };
}

async function inChunks<T, R>(items: readonly T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += READ_CHUNK) {
    out.push(...(await Promise.all(items.slice(i, i + READ_CHUNK).map(read))));
  }
  return out;
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/**
 * Throws MemberFactsError for a vault that is not pinned, a circle that has not started, or an
 * address that is not one of its members; any other error means the chain could not be read.
 */
export async function readMemberFacts(input: {
  rpc: ChainRpc;
  config: ChainConfig;
  vault: Address;
  member: Address;
  /** Read as of this block; default: the latest one. */
  block?: ChainBlock;
}): Promise<MemberFacts> {
  const { rpc, config } = input;
  if (!isHexAddress(input.vault)) throw new MemberFactsError("NOT_PINNED");
  if (!isHexAddress(input.member)) throw new MemberFactsError("NOT_A_MEMBER");
  const vault = normalizeFelt(input.vault);
  const member = normalizeFelt(input.member);
  const pin = await verifyVaultPin(rpc, config, vault);
  if (!pin.ok) throw new MemberFactsError("NOT_PINNED");
  const savingsMode = pin.mode === "savings";

  const block = input.block ?? (await rpc.getBlock?.("latest")) ?? null;
  if (!block) throw new MemberFactsError("NO_BLOCK");
  const now = block.timestamp;
  // Every view is read at this block's state, so the record is one consistent snapshot.
  const view = (entrypoint: string, calldata: string[] = []) =>
    rpc.callContract({ contractAddress: vault, entrypoint, calldata, blockHash: block.hash });
  const V = VAULT_VIEW_ENTRYPOINTS;
  const hasPaid = async (round: number) =>
    new FeltReader(await view(V.hasPaid, [String(round), member])).bool("has_paid");

  const phase: Phase = decodePhase(await view(V.phase));
  if (phase !== "Active" && phase !== "Completed") throw new MemberFactsError("NOT_STARTED");
  if (!new FeltReader(await view(V.isMember, [member])).bool("is_member")) throw new MemberFactsError("NOT_A_MEMBER");
  const [chainId, cfg, exitRound] = await Promise.all([
    rpc.getChainId(),
    view(V.config).then(decodeConfig),
    view(V.exitRound, [member]).then((f) => new FeltReader(f).int("exit_round")),
  ]);

  // Same rule as the circle screen (R5-C-01): never scan a public network without a lower bound.
  const fromBlock = savingsMode ? config.savingsDeployBlock : config.deployBlock;
  const canScan = config.network === "devnet" || (fromBlock !== undefined && fromBlock > 0);
  let history: HistoryState = canScan ? "complete" : "unavailable";
  const scan = async (keys: string[][]): Promise<{ events: ChainEvent[]; complete: boolean }> => {
    if (!canScan) return { events: [], complete: false };
    try {
      const { events, truncated } = await rpc.getEvents({ address: vault, keys, fromBlock, toBlock: block.number });
      // toBlock is a number: drop anything a node returns beyond the snapshot. An event without a
      // block number cannot be placed before or after it, so the history does not count as complete.
      const complete = !truncated && events.every((e) => e.blockNumber !== undefined);
      if (!complete && history === "complete") history = "incomplete";
      return {
        events: events.filter((e) => e.blockNumber !== undefined && e.blockNumber <= block.number),
        complete,
      };
    } catch {
      history = "unavailable";
      return { events: [], complete: false };
    }
  };
  // Only events that name this member: other members' payments are never asked for.
  const ownPayments = await scan([
    savingsMode ? [SEL.contributed] : [SEL.contributed, SEL.arrearsPaid],
    [],
    [member],
  ]);
  const how = paidHowByRound(ownPayments.events, vault, member);

  const facts = (rest: Pick<MemberFacts, "rounds" | "payout" | "savings">): MemberFacts => ({
    network: { name: config.network, chainId: normalizeFelt(chainId) },
    block: { number: block.number, hash: normalizeFelt(block.hash), timestamp: now },
    circle: {
      mode: pin.mode,
      vault,
      factory: normalizeFelt(savingsMode ? config.savingsFactoryAddress! : config.factoryAddress),
      token: normalizeFelt(cfg.token),
      contributionBaseUnits: cfg.contribution.toString(),
      phase,
    },
    member: { address: member, leftFromRound: exitRound === 0 ? null : exitRound },
    history,
    ...rest,
  });

  if (savingsMode) {
    const [schedule, startedAt, held] = await Promise.all([
      view(V.proposedSchedule).then(decodeSavingsSchedule),
      view(V.startedAt).then((f) => new FeltReader(f).int("started_at")),
      view(SAVINGS_VAULT_VIEW_ENTRYPOINTS.savedOf, [member]).then((f) => new FeltReader(f).u256("saved_of")),
    ]);
    const { deadlines, unlockAt } = schedule;
    const opensAt = (r: number) => savingsOpensAt(r, startedAt, deadlines);
    const paid = await inChunks(range(deadlines.length), async (r) =>
      savingsEligible(r, exitRound) && opensAt(r) <= now ? hasPaid(r) : false
    );
    // The vault only ever lowers saved_of by releasing it, so this needs no event history.
    const released = BigInt(paid.filter(Boolean).length) * cfg.contribution - held;
    if (released < ZERO) throw new Error("Inconsistent vault state: more saved than paid.");
    const rounds: RecordRound[] = deadlines.map((deadline, i) => ({
      round: i + 1,
      deadline,
      status: savingsRoundStatus({
        round: i + 1, exitRound, now, opensAt: opensAt(i + 1), deadline, unlockAt, paid: paid[i], how: how.get(i + 1),
      }),
    }));
    return facts({
      rounds,
      payout: null,
      savings: { unlockAt, heldBaseUnits: held.toString(), releasedBaseUnits: released.toString() },
    });
  }

  const size = new FeltReader(await view(V.size)).int("size");
  const infos = await inChunks(range(size), async (r) => decodeRoundInfo(await view(V.roundInfo, [String(r)])));
  const slot = infos.findIndex((info) => sameFelt(info.recipient, member)) + 1;
  if (slot === 0) throw new Error("Inconsistent vault state: a member without a payout round.");
  const paid = await inChunks(infos, async (info) => {
    const r = infos.indexOf(info) + 1;
    const asked = r !== slot && !info.forfeited && (exitRound === 0 || r < exitRound) && info.opensAt <= now;
    return asked ? hasPaid(r) : false;
  });
  const own = infos[slot - 1];
  let ownEvents: OwnRoundEvents | null = null;
  if (own.settled && !own.forfeited) {
    const scanned = await scan([[SEL.roundSettled, SEL.payoutReleased, SEL.arrearsPaid], [`0x${slot.toString(16)}`]]);
    // Sums need the whole history; a cut-short scan would understate them.
    ownEvents = scanned.complete ? ownRoundEvents(scanned.events, vault, slot) : null;
  }
  return facts({
    rounds: infos.map((info, i) => ({
      round: i + 1,
      deadline: info.deadline,
      status: rotatingRoundStatus({ round: i + 1, slot, exitRound, now, info, paid: paid[i], how: how.get(i + 1) }),
    })),
    payout: rotatingPayout(slot, own, ownEvents),
    savings: null,
  });
}
