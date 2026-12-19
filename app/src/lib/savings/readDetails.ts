import { FeltReader, type VaultConfig } from "../chain/codec";
import { pendingCheckCandidates, shortAddress } from "../chain/circleReadHelpers";
import { normalizeFelt, sameFelt } from "../chain/config";
import { selectorOf, type ChainRpc } from "../chain/rpc";
import { CONTRACT_EVENTS, SAVINGS_CONTRACT_EVENTS, SAVINGS_VAULT_VIEW_ENTRYPOINTS, VAULT_VIEW_ENTRYPOINTS } from "../contract/names";
import type { CircleMetadataView } from "../metadata/types";
import type { Address, Circle, CircleDetails, Contribution, Member, Phase, SavingsRoundSummary } from "../types";
import { decodeSavingsRoundInfo, decodeSavingsSchedule } from "./calls";
import { savingsEligible } from "./schedule";

const SEL = {
  joinRequested: selectorOf(CONTRACT_EVENTS.joinRequested),
  contributed: selectorOf(CONTRACT_EVENTS.contributed),
  savingsReleased: selectorOf(SAVINGS_CONTRACT_EVENTS.savingsReleased),
};

interface SavingsReader {
  rpc: Pick<ChainRpc, "getBlockTimestamp" | "getEvents">;
  loadMetadata(): Promise<CircleMetadataView | null> | CircleMetadataView | null;
  readVaultConfig(): Promise<VaultConfig>;
  readPhase(): Promise<Phase>;
  view(entrypoint: string, calldata?: string[]): Promise<string[]>;
  viewInt(entrypoint: string, calldata?: string[]): Promise<number>;
  viewBool(entrypoint: string, calldata?: string[]): Promise<boolean>;
  eventBounds(fromBlock?: number): { canScan: boolean; fromBlock?: number };
  readPending(candidates: readonly Address[]): Promise<boolean[]>;
  readProposal(): Promise<{ version: number; schedule: string[] }>;
  viewerAddress(): Address | undefined;
  inviteCode(): string;
  hasPaid(round: number, member: Address): Promise<boolean>;
}

/** Projects the date-locked vault state into the shared circle details read model. */
export async function readSavingsDetails(vault: Address, reader: SavingsReader): Promise<CircleDetails> {
  const SV = SAVINGS_VAULT_VIEW_ENTRYPOINTS;
  const u256Of = (entrypoint: string, calldata: string[] = []) =>
    reader.view(entrypoint, calldata).then((f) => new FeltReader(f).u256(entrypoint));
  const [metadata, cfg, phase, approvedCount, currentRound, startedAt, roster, proposal, totalSaved, now] =
    await Promise.all([
      reader.loadMetadata(),
      reader.readVaultConfig(),
      reader.readPhase(),
      reader.viewInt(VAULT_VIEW_ENTRYPOINTS.approvedCount),
      reader.viewInt(VAULT_VIEW_ENTRYPOINTS.currentRound),
      reader.viewInt(VAULT_VIEW_ENTRYPOINTS.startedAt),
      reader.view(VAULT_VIEW_ENTRYPOINTS.members).then((f) => new FeltReader(f).addressArray("members")),
      reader.readProposal(),
      u256Of(SV.totalSaved),
      reader.rpc.getBlockTimestamp(),
    ]);
  const { version } = proposal;
  const schedule = decodeSavingsSchedule(proposal.schedule);
  const roundCount = schedule.deadlines.length;
  const forming = phase === "Forming";
  const started = phase === "Active" || phase === "Completed";
  const [confirmed, exitRounds, saved] = await Promise.all([
    forming && version > 0
      ? Promise.all(roster.map((m) => reader.viewBool(VAULT_VIEW_ENTRYPOINTS.isConfirmed, [m])))
      : roster.map(() => false),
    started
      ? Promise.all(roster.map((m) => reader.viewInt(VAULT_VIEW_ENTRYPOINTS.exitRound, [m])))
      : roster.map(() => 0),
    started
      ? Promise.all(roster.map((m) => u256Of(SV.savedOf, [m])))
      : roster.map(() => BigInt(0)),
  ]);

  const { canScan, fromBlock } = reader.eventBounds(metadata?.fromBlock);
  const selectors = forming ? [SEL.joinRequested] : started ? [SEL.contributed, SEL.savingsReleased] : [];
  const scan =
    canScan && selectors.length > 0
      ? await reader.rpc.getEvents({ address: vault, keys: [selectors], fromBlock })
      : { events: [], truncated: false };
  const historyTruncated = canScan && scan.truncated;

  const claims = new Map((metadata?.claims ?? []).map((c) => [normalizeFelt(c.address), c]));
  const nameOf = (addr: Address) => claims.get(normalizeFelt(addr))?.displayName ?? shortAddress(addr);
  const members: Member[] = roster.map((address, i) => {
    const claim = claims.get(address);
    return {
      address,
      displayName: nameOf(address),
      status: exitRounds[i] > 0 ? "left" : "approved",
      confirmedOrderVersion: confirmed[i] ? version : 0,
      exitEffectiveRound: exitRounds[i],
      nameVerified: claim?.verified ?? false,
      nameSource: claim?.source,
      claimMatched: Boolean(claim),
    };
  });

  let pendingTruncated = false;
  if (forming) {
    const requested = pendingCheckCandidates(scan.events, roster, claims, vault);
    pendingTruncated = requested.dropped > 0 || requested.droppedClaimed > 0;
    const stillPending = await reader.readPending(requested.candidates);
    requested.candidates.forEach((address, i) => {
      if (!stillPending[i]) return;
      const claim = claims.get(address);
      members.push({
        address,
        displayName: nameOf(address),
        status: "pending",
        confirmedOrderVersion: 0,
        exitEffectiveRound: 0,
        nameVerified: claim?.verified ?? false,
        nameSource: claim?.source,
        claimMatched: Boolean(claim),
      });
    });
  }

  const lateFlags = new Map<string, boolean>();
  const releasedOf: Record<string, string> = {};
  for (const e of scan.events) {
    if (!sameFelt(e.fromAddress, vault)) continue;
    try {
      if (sameFelt(e.keys[0], SEL.contributed) && e.keys.length >= 3 && e.data.length >= 2) {
        lateFlags.set(`${Number(BigInt(e.keys[1]))}:${normalizeFelt(e.keys[2])}`, BigInt(e.data[1]) === BigInt(1));
      } else if (sameFelt(e.keys[0], SEL.savingsReleased) && e.keys.length >= 2 && e.data.length >= 2) {
        const member = normalizeFelt(e.keys[1]);
        const amount = new FeltReader(e.data).u256("amount");
        releasedOf[member] = (BigInt(releasedOf[member] ?? "0") + amount).toString();
      }
    } catch {
      continue;
    }
  }

  // Opened rounds: up to current_round while Active, every round once unlocked (Completed).
  const lastOpened = phase === "Completed" ? roundCount : phase === "Active" ? currentRound : 0;
  const roundSummaries: SavingsRoundSummary[] = [];
  for (let r = 1; r <= lastOpened; r += 20) {
    const batch = Array.from({ length: Math.min(20, lastOpened - r + 1) }, (_, i) => r + i);
    const infos = await Promise.all(
      batch.map((round) =>
        reader.view(VAULT_VIEW_ENTRYPOINTS.roundInfo, [String(round)]).then(decodeSavingsRoundInfo)
      )
    );
    infos.forEach((info, i) =>
      roundSummaries.push({
        round: batch[i],
        opensAt: info.opensAt,
        deadline: info.deadline,
        payers: info.payers,
        totalBaseUnits: info.total.toString(),
      })
    );
  }

  // has_paid stays bounded: every member for the current round, and every opened round for
  // the connected account (its own unpaid rounds). Others' totals come from saved_of.
  // SavingsVault has no arrears and leave() only takes effect on future rounds, so payers === 0
  // proves nobody paid and payers === eligibleCount proves every eligible member paid.
  const contributions: Contribution[] = [];
  const viewer = reader.viewerAddress();
  const viewerIndex = viewer ? roster.findIndex((m) => sameFelt(m, viewer)) : -1;
  const summaryByRound = new Map(roundSummaries.map((s) => [s.round, s]));
  const eligibleCountFor = (round: number): number => {
    let count = 0;
    for (let i = 0; i < roster.length; i += 1) {
      if (savingsEligible(round, exitRounds[i])) count += 1;
    }
    return count;
  };
  const pairs: Array<{ round: number; member: Address }> = [];
  if (phase === "Active" && currentRound > 0) {
    roster.forEach((m, i) => {
      if (savingsEligible(currentRound, exitRounds[i])) pairs.push({ round: currentRound, member: m });
    });
  }
  if (viewerIndex >= 0) {
    for (let r = 1; r <= lastOpened; r += 1) {
      if (r === currentRound && phase === "Active") continue;
      if (savingsEligible(r, exitRounds[viewerIndex])) pairs.push({ round: r, member: roster[viewerIndex] });
    }
  }
  const paid: boolean[] = [];
  const unresolved: Array<{ index: number; round: number; member: Address }> = [];
  const roundResolution = new Map<number, boolean | null>();
  for (const p of pairs) {
    let resolved = roundResolution.get(p.round);
    if (resolved === undefined) {
      const summary = summaryByRound.get(p.round);
      const eligibleCount = eligibleCountFor(p.round);
      resolved = !summary
        ? null
        : summary.payers === 0
          ? false
          : eligibleCount > 0 && summary.payers === eligibleCount
            ? true
            : null;
      roundResolution.set(p.round, resolved);
    }
    if (resolved === null) {
      unresolved.push({ index: paid.length, round: p.round, member: p.member });
      paid.push(false);
    } else {
      paid.push(resolved);
    }
  }
  for (let i = 0; i < unresolved.length; i += 20) {
    const batch = unresolved.slice(i, i + 20);
    const values = await Promise.all(batch.map((p) => reader.hasPaid(p.round, p.member)));
    batch.forEach(({ index }, j) => {
      paid[index] = values[j];
    });
  }
  pairs.forEach((p, i) => {
    contributions.push({
      round: p.round,
      member: p.member,
      paid: paid[i],
      late: !paid[i] ? false : canScan ? (lateFlags.get(`${p.round}:${normalizeFelt(p.member)}`) ?? (historyTruncated ? null : false)) : null,
    });
  });

  const savedOf: Record<string, string> = {};
  roster.forEach((m, i) => {
    savedOf[normalizeFelt(m)] = saved[i].toString();
  });

  const circle: Circle = {
    id: vault,
    mode: "savings",
    vaultAddress: vault,
    inviteCode: reader.inviteCode(),
    name: metadata?.name ?? `Savings ${shortAddress(vault)}`,
    organizer: cfg.organizer,
    token: cfg.token,
    tokenSymbol: "USDC",
    memberCapacity: cfg.memberCapacity,
    size: forming ? approvedCount : roster.length,
    contribution: cfg.contribution.toString(),
    periodKind: cfg.periodKind,
    homeTimezone: metadata?.homeTimezone ?? "UTC",
    localTime: metadata?.localTime ?? "12:00",
    startedAt,
    graceSeconds: 0,
    phase,
    currentRound,
    orderVersion: version,
    payoutOrder: [],
    deadlines: schedule.deadlines,
    chainTime: now,
    metadataAvailable: Boolean(metadata),
    eventHistoryAvailable: canScan,
    eventHistoryTruncated: historyTruncated || pendingTruncated,
  };
  return {
    circle,
    members,
    contributions,
    rounds: [],
    savings: {
      unlockAt: schedule.unlockAt,
      roundCount,
      scheduleVersion: version,
      totalSavedBaseUnits: totalSaved.toString(),
      savedOf,
      releasedOf,
      rounds: roundSummaries,
    },
  };
}
