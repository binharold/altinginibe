// Partner side: re-reads the chain at the pinned factory, at the block the record names, and says
// field by field whether the record agrees. The record is a CLAIM. A match means "this address did
// this in this circle"; it does not say who controls the address or who handed the file over. The
// partner has to establish account ownership and identity itself (docs/PARTNER_SDK.md).
import { normalizeFelt, type ChainConfig } from "../chain/config";
import type { ChainRpc } from "../chain/rpc";
import { verifyVaultPin } from "../chain/vaultPin";
import { MemberRecordFormatError, parseMemberRecord } from "./parse";
import { MemberFactsError, readMemberFacts } from "./readFacts";
import { UNKNOWN, type MemberFacts, type MemberRecord } from "./record";

export type FieldOutcome = "match" | "mismatch" | "couldNotCheck";

export interface MemberRecordField {
  /** Path in the record, e.g. "circle.vault" or "rounds.3.status". */
  field: string;
  outcome: FieldOutcome;
  /** What the record says. */
  claimed: string;
  /** What the chain says, or null when it could not be read. Trust this one, not `claimed`. */
  onChain: string | null;
}

export type MemberRecordCheck =
  /** Not a member record: nothing was read from the chain. `path` names the part that failed. */
  | { status: "invalid"; path: string; reason: string }
  | {
      status: "checked";
      /** mismatch if any field is; else couldNotCheck if any field is; else match. */
      outcome: FieldOutcome;
      fields: MemberRecordField[];
      /** The validated copy. Its createdAt and history are the member's word and are not compared. */
      record: MemberRecord;
    };

const PAID_TIMED = ["paidOnTime", "paidLate", "paidAfterClose"];

function outcomeOf(claimed: string, onChain: string | null): FieldOutcome {
  if (onChain === null) return "couldNotCheck";
  if (claimed === onChain && claimed !== UNKNOWN && claimed !== "paidTimingUnknown") return "match";
  // "unknown" on either side is no claim or no answer. A record that says "unknown" where the
  // chain knows better is never a match, so a late payment cannot be hidden behind it.
  if (claimed === UNKNOWN || onChain === UNKNOWN) return "couldNotCheck";
  const timed = (s: string) => PAID_TIMED.includes(s) || s === "paidTimingUnknown";
  const oneUnknown = claimed === "paidTimingUnknown" || onChain === "paidTimingUnknown";
  if (oneUnknown && timed(claimed) && timed(onChain)) return "couldNotCheck";
  return "mismatch";
}

/** The fields that come from the vault's state at the block. */
function vaultFields(f: MemberFacts): Array<[string, string]> {
  return [
    ["circle.contributionBaseUnits", f.circle.contributionBaseUnits],
    ["circle.phase", f.circle.phase],
    ["member.address", f.member.address],
    ["member.leftFromRound", String(f.member.leftFromRound ?? "none")],
    ["rounds", String(f.rounds.length)],
    ...f.rounds.flatMap((r): Array<[string, string]> => [
      [`rounds.${r.round}.deadline`, String(r.deadline)],
      [`rounds.${r.round}.status`, r.status],
    ]),
    ...(["payout", "savings"] as const).flatMap((part): Array<[string, string]> =>
      Object.entries(f[part] ?? {}).map(([key, value]) => [`${part}.${key}`, String(value)])
    ),
  ];
}

/** Never throws: bad input is "invalid", and a chain that cannot be read is "couldNotCheck". */
export async function checkMemberRecord(rpc: ChainRpc, config: ChainConfig, input: unknown): Promise<MemberRecordCheck> {
  let record: MemberRecord;
  try {
    record = parseMemberRecord(input);
  } catch (err) {
    if (err instanceof MemberRecordFormatError) return { status: "invalid", path: err.path, reason: err.message };
    return { status: "invalid", path: "file", reason: "Invalid member record." };
  }

  const fields: MemberRecordField[] = [];
  const add = (field: string, claimed: string, onChain: string | null, outcome = outcomeOf(claimed, onChain)) => {
    fields.push({ field, outcome, claimed, onChain });
    return outcome === "match";
  };
  const finish = (): MemberRecordCheck => ({
    status: "checked",
    outcome: fields.some((f) => f.outcome === "mismatch")
      ? "mismatch"
      : fields.some((f) => f.outcome === "couldNotCheck")
        ? "couldNotCheck"
        : "match",
    fields,
    record,
  });
  /** Each step needs the one before it: once one fails, the rest is listed as not checked. */
  const { circle, block, network } = record;
  const unread = (from: "vault" | "block" | "facts"): MemberRecordCheck => {
    if (from === "vault") add("circle.vault", circle.vault, null);
    if (from !== "facts") {
      add("block.number", String(block.number), null);
      add("block.hash", block.hash, null);
      add("block.timestamp", String(block.timestamp), null);
    }
    for (const [field, claimed] of vaultFields(record)) add(field, claimed, null);
    return finish();
  };

  // 1. The partner's own pinned network, factory and token, not the ones the file names.
  const chainId = await rpc.getChainId().then(normalizeFelt).catch(() => null);
  const savingsMode = circle.mode === "savings";
  const factory = savingsMode ? config.savingsFactoryAddress : config.factoryAddress;
  const pinned = [
    add("network.name", network.name, config.network),
    add("network.chainId", network.chainId, chainId),
    add("circle.factory", circle.factory, factory ?? null),
    add("circle.token", circle.token, config.tokenAddress),
  ].every(Boolean);
  if (!pinned) {
    add("circle.mode", circle.mode, null);
    return unread("vault");
  }

  // 2. That factory registered this vault, with the pinned class for this kind of circle.
  let pin;
  try {
    pin = await verifyVaultPin(rpc, config, circle.vault);
  } catch {
    add("circle.mode", circle.mode, null);
    return unread("vault");
  }
  if (!pin.ok) {
    add("circle.mode", circle.mode, null);
    add("circle.vault", circle.vault, pin.reason, "mismatch");
    return unread("block");
  }
  const sameMode = add("circle.mode", circle.mode, pin.mode);
  if (!sameMode) {
    // Registered by our other factory, not by the one the record names.
    add("circle.vault", circle.vault, "FACTORY_MISMATCH", "mismatch");
    return unread("block");
  }
  add("circle.vault", circle.vault, circle.vault);

  // 3. The same block exists on this chain. A block the node does not have proves nothing.
  const onChainBlock = (await rpc.getBlock?.(block.number).catch(() => null)) ?? null;
  if (!onChainBlock) return unread("block");
  const sameBlock = [
    add("block.number", String(block.number), String(onChainBlock.number)),
    add("block.hash", block.hash, normalizeFelt(onChainBlock.hash)),
    add("block.timestamp", String(block.timestamp), String(onChainBlock.timestamp)),
  ].every(Boolean);
  if (!sameBlock) return unread("facts");

  // 4. The member's activity as of that block, by the same rules the app uses.
  let facts: MemberFacts;
  try {
    facts = await readMemberFacts({ rpc, config, vault: circle.vault, member: record.member.address, block: onChainBlock });
  } catch (err) {
    const wrong =
      err instanceof MemberFactsError
        ? ({ NOT_A_MEMBER: "member.address", NOT_STARTED: "circle.phase" } as Record<string, string>)[err.code]
        : undefined;
    for (const [field, claimed] of vaultFields(record)) {
      if (field === wrong) add(field, claimed, (err as MemberFactsError).code, "mismatch");
      else add(field, claimed, null);
    }
    return finish();
  }
  const truth = new Map(vaultFields(facts));
  for (const [field, claimed] of vaultFields(record)) {
    // A field the chain has no counterpart for (a round too many) is wrong, not unreadable.
    const onChain = truth.get(field);
    if (onChain === undefined) add(field, claimed, "none", "mismatch");
    else add(field, claimed, onChain);
  }
  return finish();
}
