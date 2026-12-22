/**
 * Member records (docs/PARTNER_SDK.md): one member's own activity in one circle. Checks the
 * vault's real rules, that nothing about anyone else can reach the file, the private-mode
 * confirmation, strict parsing of hostile files, and the partner's field-by-field check.
 */
import fs from "node:fs";
import path from "node:path";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import enMessages from "../../../messages/en.json";
import { canOfferMemberRecord, MemberRecordCard } from "../../components/disclosure/MemberRecordCard";
import { MemberRecordPreview } from "../../components/disclosure/MemberRecordPreview";
import { normalizeFelt } from "../chain/config";
import type { ChainBlock, ChainEvent, ChainRpc, EventScan, ReadCall } from "../chain/rpc";
import { recordAddress, type OwnRecordRequest } from "../disclosure/ownRecord";
import { MAX_MEMBER_RECORD_CHARS, MemberRecordFormatError, parseMemberRecord } from "../disclosure/parse";
import { readMemberFacts } from "../disclosure/readFacts";
import { buildMemberRecord, memberRecordFilename, serializeMemberRecord, type MemberFacts, type MemberRecord } from "../disclosure/record";
import { createPartnerClient, type PartnerConfig } from "../partner";
import type { CircleDetails } from "../types";
import type { WalletSnapshot } from "../wallets/session";
import { FACTORY, FakeChain, felt, installVault, roundInfoFelts, selector, TEST_CONFIG, TOKEN, VAULT } from "./fakeChain";

const ORG = "0xa11ce0001";
const BOB = "0xb0b0002";
const CAROL = "0xca4010003";
const DAVE = "0xda7e0004";
const C = BigInt(25_000_000);
const START = 1_900_000_000;
const WEEK = 604_800;
const DAY = 86_400;
const deadline = (r: number) => START + r * WEEK;
const SAVINGS_FACTORY = "0x5afac7";
const SAVINGS_CLASS = "0x5a51c1a55";
const SAVINGS_VAULT = "0x5a7a017";
const CREATED = 1_902_000_000;
const CONFIG = { ...TEST_CONFIG, savingsFactoryAddress: SAVINGS_FACTORY, savingsVaultClassHash: SAVINGS_CLASS };

/** FakeChain with blocks and a node's own event filter (positional keys, inclusive toBlock). */
class RecordChain extends FakeChain {
  block: ChainBlock = { number: 500, hash: "0xb10c", timestamp: START };
  readonly filters: Array<Parameters<ChainRpc["getEvents"]>[0]> = [];
  eventsFail = false;

  async getBlock(id: "latest" | number): Promise<ChainBlock | null> {
    return id === "latest" || id === this.block.number ? this.block : null;
  }

  async getEvents(filter?: Parameters<ChainRpc["getEvents"]>[0]): Promise<EventScan> {
    if (this.eventsFail) throw new Error("no events");
    this.filters.push(filter!);
    const events = this.events.filter((e) =>
      filter!.keys.every((allowed, i) => allowed.length === 0 || allowed.some((k) => BigInt(k) === BigInt(e.keys[i] ?? "0")))
    );
    return { events, truncated: this.eventsTruncated };
  }
}

const event = (name: string, keys: Array<string | number>, data: string[], vault = VAULT): ChainEvent => ({
  fromAddress: vault,
  keys: [selector(name), ...keys.map((k) => (typeof k === "number" ? felt(k) : k))],
  data,
  blockNumber: 100,
});
const contributed = (r: number, m: string, late: boolean, vault = VAULT) =>
  event("Contributed", [r, m], [felt(C), late ? "0x1" : "0x0"], vault);
const arrears = (r: number, m: string, to: string) => event("ArrearsPaid", [r, m], [to, felt(C)]);
const settled = (r: number, to: string, amount: bigint) => event("RoundSettled", [r], [to, felt(amount), "0x0"]);
const released = (r: number, to: string, amount: bigint) => event("PayoutReleased", [r], [to, felt(amount), "0x0"]);

/**
 * Four members, order ORG, BOB, CAROL, DAVE, one week per round, block time in round 4.
 * Round 1 (ORG): BOB on time, CAROL late, DAVE only after the close (straight to ORG).
 * Round 2 (BOB): ORG and CAROL paid; DAVE never did.
 * Round 3 (CAROL): everybody paid.
 */
function rotatingChain(): RecordChain {
  const chain = new RecordChain();
  chain.block = { number: 500, hash: "0xb10c", timestamp: deadline(3) + 100 };
  const order = [ORG, BOB, CAROL, DAVE];
  installVault(chain, { organizer: ORG, phase: 1, contribution: C, capacity: 4, roster: order, size: 4, currentRound: 4 });
  const totals = [C * BigInt(2), C * BigInt(2), C * BigInt(3), BigInt(0)];
  chain.setView(VAULT, "round_info", (cd) => {
    const r = Number(cd[0]);
    return roundInfoFelts({
      opensAt: r === 1 ? START : deadline(r - 1),
      deadline: deadline(r),
      closesAt: deadline(r) + DAY,
      recipient: order[r - 1],
      requiredPayers: 3,
      payers: Number(totals[r - 1] / C),
      total: totals[r - 1],
      settled: r < 4,
    });
  });
  const paid = new Set([`1:${BOB}`, `1:${CAROL}`, `1:${DAVE}`, `2:${ORG}`, `2:${CAROL}`, `3:${ORG}`, `3:${BOB}`, `3:${DAVE}`]);
  chain.setView(VAULT, "has_paid", (cd) => [paid.has(`${Number(cd[0])}:${normalizeFelt(cd[1])}`) ? "0x1" : "0x0"]);
  chain.events = [
    contributed(1, BOB, false),
    contributed(1, CAROL, true),
    settled(1, ORG, C * BigInt(2)),
    released(1, ORG, C * BigInt(2)),
    arrears(1, DAVE, ORG),
    contributed(2, ORG, false),
    contributed(2, CAROL, false),
    settled(2, BOB, C * BigInt(2)),
    released(2, BOB, C * BigInt(2)),
    contributed(3, ORG, false),
    contributed(3, BOB, true),
    contributed(3, DAVE, false),
    settled(3, CAROL, C * BigInt(3)),
  ];
  return chain;
}

function savingsChain(now = deadline(2) + 100): RecordChain {
  const chain = new RecordChain();
  chain.block = { number: 500, hash: "0xb10c", timestamp: now };
  const deadlines = [deadline(1), deadline(2), deadline(3)];
  const unlockAt = deadline(3) + DAY;
  chain.classHashes.set(normalizeFelt(SAVINGS_VAULT), SAVINGS_CLASS);
  chain.setView(SAVINGS_FACTORY, "is_circle", (cd) => (BigInt(cd[0]) === BigInt(SAVINGS_VAULT) ? ["0x1"] : ["0x0"]));
  chain.setView(SAVINGS_VAULT, "factory", [SAVINGS_FACTORY]);
  chain.setView(SAVINGS_VAULT, "token", [TOKEN]);
  chain.setView(SAVINGS_VAULT, "config", [ORG, TOKEN, felt(5), felt(C), "0x0"]);
  chain.setView(SAVINGS_VAULT, "phase", [now >= unlockAt ? "0x2" : "0x1"]);
  chain.setView(SAVINGS_VAULT, "started_at", [felt(START)]);
  chain.setView(SAVINGS_VAULT, "proposed_schedule", [felt(3), ...deadlines.map(felt), felt(unlockAt)]);
  chain.setView(SAVINGS_VAULT, "is_member", (cd) => [[ORG, BOB].includes(normalizeFelt(cd[0])) ? "0x1" : "0x0"]);
  chain.setView(SAVINGS_VAULT, "exit_round", ["0x0"]);
  chain.setView(SAVINGS_VAULT, "has_paid", (cd) => [Number(cd[0]) === 1 ? "0x1" : "0x0"]);
  chain.setView(SAVINGS_VAULT, "saved_of", [felt(C), "0x0"]);
  chain.events = [contributed(1, BOB, true, SAVINGS_VAULT), contributed(1, ORG, false, SAVINGS_VAULT)];
  return chain;
}

const read = (chain: RecordChain, member: string, vault = VAULT, config = CONFIG) =>
  readMemberFacts({ rpc: chain, config, vault, member });
const statuses = (facts: MemberFacts) => facts.rounds.map((r) => r.status);
const fileOf = async (chain: RecordChain, member: string, vault = VAULT) =>
  serializeMemberRecord(buildMemberRecord(await read(chain, member, vault), CREATED));

describe("a rotating circle record", () => {
  it("tells on time, late, after the close, never and not due apart", async () => {
    const chain = rotatingChain();
    expect(statuses(await read(chain, BOB))).toEqual(["paidOnTime", "payoutRound", "paidLate", "due"]);
    expect(statuses(await read(chain, CAROL))).toEqual(["paidLate", "paidOnTime", "payoutRound", "due"]);
    expect(statuses(await read(chain, DAVE))).toEqual(["paidAfterClose", "missed", "paidOnTime", "payoutRound"]);
  });

  it("follows the round's own clock: upcoming, due, overdue, missed", async () => {
    const chain = rotatingChain();
    chain.setView(VAULT, "has_paid", ["0x0"]);
    const at = async (now: number) => {
      chain.block = { ...chain.block, timestamp: now };
      return statuses(await read(chain, BOB))[3];
    };
    expect(await at(deadline(3) - 1)).toBe("upcoming");
    expect(await at(deadline(3))).toBe("due");
    expect(await at(deadline(4))).toBe("due");
    expect(await at(deadline(4) + 1)).toBe("overdue");
    // From closes_at no contribution is possible, whether or not anyone has settled the round.
    expect(await at(deadline(4) + DAY)).toBe("missed");
  });

  it("counts the pot, what is waiting and direct late payments without counting money twice", async () => {
    const chain = rotatingChain();
    // ORG: 2 contributions released by the vault, plus DAVE's late one paid straight to ORG.
    expect((await read(chain, ORG)).payout).toEqual({
      round: 1, status: "closed", waitingBaseUnits: "0",
      releasedBaseUnits: "50000000", receivedDirectlyBaseUnits: "25000000",
    });
    expect((await read(chain, DAVE)).payout).toEqual({
      round: 4, status: "upcoming", waitingBaseUnits: "0", releasedBaseUnits: "0", receivedDirectlyBaseUnits: "0",
    });
    // C-01 netting: the same ArrearsPaid event, but the money went through payout_owed(1) and was
    // released to ORG by the vault, so nothing was paid directly.
    chain.events = chain.events.map((e) =>
      BigInt(e.keys[0]) === BigInt(selector("PayoutReleased")) && Number(e.keys[1]) === 1 ? released(1, ORG, C * BigInt(3)) : e
    );
    expect((await read(chain, ORG)).payout).toMatchObject({ releasedBaseUnits: "75000000", receivedDirectlyBaseUnits: "0" });
  });

  it("marks an exited member's later rounds and forfeited payout, and skips others' forfeited rounds", async () => {
    const chain = rotatingChain();
    chain.setView(VAULT, "exit_round", (cd) => [BigInt(cd[0]) === BigInt(DAVE) ? felt(3) : "0x0"]);
    const info = chain.views.get(`${normalizeFelt(VAULT)}:round_info`)!;
    chain.setView(VAULT, "round_info", (cd) => {
      const f = info(cd);
      if (Number(cd[0]) === 4) f[9] = "0x1";
      return f;
    });
    const dave = await read(chain, DAVE);
    expect(statuses(dave)).toEqual(["paidAfterClose", "missed", "notRequired", "payoutRound"]);
    expect(dave.member.leftFromRound).toBe(3);
    expect(dave.payout).toMatchObject({ status: "forfeited", releasedBaseUnits: "0" });
    expect(statuses(await read(chain, BOB))[3]).toBe("notRequired");
  });

  it("says unknown instead of guessing when the history is missing, cut short or has a gap", async () => {
    const sepolia = { ...CONFIG, network: "sepolia" as const };
    const noBound = await read(rotatingChain(), ORG, VAULT, sepolia);
    expect(noBound.history).toBe("unavailable");
    expect(noBound.payout).toMatchObject({ releasedBaseUnits: "unknown", receivedDirectlyBaseUnits: "unknown" });
    expect(statuses(noBound)).toEqual(["payoutRound", "paidTimingUnknown", "paidTimingUnknown", "due"]);

    const failing = rotatingChain();
    failing.eventsFail = true;
    expect((await read(failing, ORG)).history).toBe("unavailable");

    const cut = rotatingChain();
    cut.eventsTruncated = true;
    const partial = await read(cut, ORG);
    expect(partial.history).toBe("incomplete");
    expect(partial.payout).toMatchObject({ releasedBaseUnits: "unknown" });

    // An event without a block number may lie after the snapshot: it is not used, and the history
    // no longer counts as complete.
    const pending = rotatingChain();
    pending.events = [...pending.events, { ...arrears(1, BOB, ORG), blockNumber: undefined }];
    const unplaced = await read(pending, ORG);
    expect(unplaced.history).toBe("incomplete");
    expect(unplaced.payout).toMatchObject({ receivedDirectlyBaseUnits: "unknown" });

    // The scan claims to be complete, yet the vault says paid and no event says when.
    const gap = rotatingChain();
    gap.events = gap.events.filter((e) => BigInt(e.keys[0]) !== BigInt(selector("Contributed")));
    expect(statuses(await read(gap, CAROL))).toEqual(["paidTimingUnknown", "paidTimingUnknown", "payoutRound", "due"]);
    // Events of another contract are not the vault's word.
    const foreign = rotatingChain();
    foreign.events = foreign.events.map((e) => ({ ...e, fromAddress: "0xbad" }));
    expect(statuses(await read(foreign, BOB))[0]).toBe("paidTimingUnknown");
  });

  it("reads one block and asks the node only about this member", async () => {
    const chain = rotatingChain();
    await read(chain, BOB);
    const vaultReads = chain.reads.filter((r) => r.blockHash !== undefined);
    expect(new Set(vaultReads.map((r) => r.blockHash))).toEqual(new Set(["0xb10c"]));
    const outside = (r: ReadCall) => r.blockHash === undefined;
    // Only the immutable pin check reads outside that block.
    expect(chain.reads.filter(outside).map((r) => r.entrypoint).sort()).toEqual(["factory", "is_circle", "token"]);
    expect(chain.reads.map((r) => r.entrypoint)).not.toEqual(expect.arrayContaining(["members"]));
    expect(chain.reads.map((r) => r.entrypoint)).not.toEqual(expect.arrayContaining(["proposed_schedule"]));
    for (const f of chain.filters) {
      expect(f.toBlock).toBe(500);
      const own = f.keys[2]?.[0] === normalizeFelt(BOB) || f.keys[1]?.[0] === "0x2";
      expect(own).toBe(true);
    }
  });

  it("refuses other vaults, strangers and circles that have not started", async () => {
    await expect(read(rotatingChain(), BOB, "0xdead")).rejects.toMatchObject({ code: "NOT_PINNED" });
    await expect(read(rotatingChain(), "0x5742a9e4")).rejects.toMatchObject({ code: "NOT_A_MEMBER" });
    for (const phase of ["0x0", "0x3"]) {
      const chain = rotatingChain();
      chain.setView(VAULT, "phase", [phase]);
      await expect(read(chain, BOB)).rejects.toMatchObject({ code: "NOT_STARTED" });
    }
  });
});

describe("a savings circle record", () => {
  it("shows payments, what is still held and what came back", async () => {
    const running = await read(savingsChain(), BOB, SAVINGS_VAULT);
    expect(running.circle).toMatchObject({ mode: "savings", factory: SAVINGS_FACTORY, phase: "Active" });
    // Round 2 can still be paid late until the unlock date.
    expect(statuses(running)).toEqual(["paidLate", "overdue", "due"]);
    expect(running.payout).toBeNull();
    expect(running.savings).toEqual({ unlockAt: deadline(3) + DAY, heldBaseUnits: "25000000", releasedBaseUnits: "0" });

    const done = savingsChain(deadline(3) + DAY);
    done.setView(SAVINGS_VAULT, "saved_of", ["0x0", "0x0"]);
    done.eventsFail = true;
    const after = await read(done, BOB, SAVINGS_VAULT);
    expect(statuses(after)).toEqual(["paidTimingUnknown", "missed", "missed"]);
    // Released amounts come from the vault's own totals, so they stay exact without events.
    expect(after.savings).toMatchObject({ heldBaseUnits: "0", releasedBaseUnits: "25000000" });
  });
});

describe("what can never be in the file", () => {
  const others = [ORG, CAROL, DAVE];

  it("contains no other member's address, in either kind of circle", async () => {
    const rotating = await fileOf(rotatingChain(), BOB);
    const savings = await fileOf(savingsChain(), BOB, SAVINGS_VAULT);
    for (const text of [rotating, savings]) {
      expect(text).toContain(BOB);
      for (const other of others) expect(text.toLowerCase()).not.toContain(other.slice(2).toLowerCase());
    }
    // Every address-like value in the file is one of the documented ones.
    const allowed = [BOB, VAULT, FACTORY, TOKEN, "0xb10c", "0x534e5f5345504f4c4941"].map(normalizeFelt);
    expect([...rotating.matchAll(/0x[0-9a-f]+/gi)].map((m) => m[0]).filter((h) => !allowed.includes(h))).toEqual([]);
  });

  it("drops anything extra on its input: names, invite codes, keys, the main wallet", async () => {
    const facts = await read(rotatingChain(), BOB);
    const secrets = {
      inviteCode: "SECRET-INVITE", displayName: "SECRET-NAME", viewingKey: "SECRET-VIEW", commitment: "SECRET-COMMIT",
      claimSecret: "SECRET-CLAIM", mainWallet: "0x3a19", recipient: CAROL,
    };
    const polluted = {
      ...facts, ...secrets,
      network: { ...facts.network, ...secrets },
      block: { ...facts.block, ...secrets },
      circle: { ...facts.circle, ...secrets },
      member: { ...facts.member, ...secrets },
      rounds: facts.rounds.map((r) => ({ ...r, ...secrets })),
      payout: { ...facts.payout!, ...secrets },
    };
    expect(serializeMemberRecord(buildMemberRecord(polluted, CREATED))).toBe(
      serializeMemberRecord(buildMemberRecord(facts, CREATED))
    );
    expect(memberRecordFilename({ createdAt: CREATED })).toMatch(/^my-circle-record-\d{4}-\d\d-\d\d\.json$/);
  });

  it("is made without this app's server, metadata, invite codes or private-wallet code", () => {
    const dir = path.resolve(__dirname, "../disclosure");
    const files = fs.readdirSync(dir);
    expect(files.length).toBeGreaterThan(3);
    for (const file of files) {
      const text = fs.readFileSync(path.join(dir, file), "utf8");
      expect(text, file).not.toMatch(/fetch\(|sendBeacon|\/api\/|localStorage|console\./);
      expect(text, file).not.toMatch(/from "[^"]*(metadata|keyring|strk20|services|circleService)[^"]*"/i);
    }
    // No route handler could receive one either.
    const api = path.resolve(__dirname, "../../app/api");
    const routes = fs.readdirSync(api, { recursive: true }).map(String).filter((f) => f.endsWith(".ts"));
    for (const route of routes) {
      expect(fs.readFileSync(path.join(api, route), "utf8"), route).not.toMatch(/disclosure|MemberRecord/);
    }
  });
});

const wallet = (over: Partial<WalletSnapshot> = {}): WalletSnapshot => ({
  mode: "starkzap", status: "connected", kind: "cartridge", address: BOB, personas: [], personaIndex: null,
  messageKey: null, gasless: true, ...over,
});

describe("private mode", () => {
  const request = (over: Partial<OwnRecordRequest> = {}): OwnRecordRequest => ({
    vault: VAULT,
    wallet: wallet({ kind: "private", address: "0x5ad0", privateVault: normalizeFelt(VAULT) }),
    privateLinkConfirmed: true,
    ...over,
  });

  it("needs the separate confirmation and only uses this circle's private address", () => {
    expect(recordAddress(request())).toBe("0x5ad0");
    expect(() => recordAddress(request({ privateLinkConfirmed: false }))).toThrow(/confirmation/);
    expect(() =>
      recordAddress(request({ wallet: wallet({ kind: "private", address: "0x5ad0", privateVault: "0x999" }) }))
    ).toThrow(/another circle/);
    expect(() => recordAddress(request({ wallet: wallet({ kind: "private", address: "0x5ad0" }) }))).toThrow();
    expect(() => recordAddress(request({ wallet: wallet({ status: "idle", address: null }) }))).toThrow(/Sign in/);
    expect(recordAddress(request({ wallet: wallet(), privateLinkConfirmed: false }))).toBe(BOB);
  });

  it("asks for it in plain words, and downloads only from the save button", () => {
    const m = enMessages.memberRecord;
    expect(m.privateBody).toMatch(/link you to that address/);
    expect(m.privateBody).toMatch(/main wallet address is not in the file/);
    const card = fs.readFileSync(path.resolve(__dirname, "../../components/disclosure/MemberRecordCard.tsx"), "utf8");
    expect(card).toContain('disabled={state === "reading" || (isPrivate && !confirmed)}');
    expect(card.match(/downloadMemberRecord\(/g)).toHaveLength(1);
    expect(card.match(/save\(\)/g)).toHaveLength(2); // its definition and the button's onClick
    const effects = [...card.matchAll(/useEffect\(.*$/gm)].map((e) => e[0]);
    expect(effects).toEqual(["useEffect(() => () => void (request.current += 1), []);"]);
  });
});

describe("the screens", () => {
  const render = (element: ReturnType<typeof createElement>) =>
    renderToStaticMarkup(
      createElement(
        NextIntlClientProvider,
        { locale: "en", messages: enMessages, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>,
        element
      )
    );
  const details = (phase: string, status = "approved") =>
    ({ circle: { phase, vaultAddress: VAULT }, members: [{ address: BOB, status }] }) as unknown as CircleDetails;

  it("offers the record only to a member of a started on-chain circle", () => {
    expect(canOfferMemberRecord(details("Active"), wallet())).toBe(true);
    expect(canOfferMemberRecord(details("Completed", "left"), wallet())).toBe(true);
    expect(canOfferMemberRecord(details("Forming"), wallet())).toBe(false);
    expect(canOfferMemberRecord(details("Active"), wallet({ address: CAROL }))).toBe(false);
    expect(canOfferMemberRecord(details("Active"), wallet({ status: "idle", address: null }))).toBe(false);
    // Demo circles are not on a chain: a "record" of one would be made up.
    expect(canOfferMemberRecord(details("Active"), wallet({ mode: "mock" }))).toBe(false);
    const html = render(createElement(MemberRecordCard, { details: details("Active"), wallet: wallet() }));
    expect(html).toContain("Download my record");
    expect(html).not.toContain("member-record-preview");
  });

  it("previews every value of the file, and the file itself", async () => {
    const record = buildMemberRecord(await read(rotatingChain(), DAVE), CREATED);
    const html = render(createElement(MemberRecordPreview, { record }));
    for (const text of [
      DAVE, normalizeFelt(VAULT), FACTORY, TOKEN, "$25", "Paid after the round closed", "Not paid", "Paid on time",
      "Your payout round", "block 500", "does not prove who you are", record.block.hash, "Show the exact file",
    ]) expect(html).toContain(text);
    expect(html).not.toContain("Part of the history");
    const savings = buildMemberRecord(await read(savingsChain(), BOB, SAVINGS_VAULT), CREATED);
    expect(render(createElement(MemberRecordPreview, { record: savings }))).toContain("Your savings still in the circle");
  });
});

describe("parsing a file somebody sent", () => {
  const good = () => fileOf(rotatingChain(), BOB);
  const invalid = (input: unknown) => {
    try {
      parseMemberRecord(input);
    } catch (err) {
      expect(err).toBeInstanceOf(MemberRecordFormatError);
      return (err as MemberRecordFormatError).path;
    }
    throw new Error("accepted");
  };
  const changed = async (edit: (r: Record<string, never>) => void, vaultKind: "rotating" | "savings" = "rotating") => {
    const text = vaultKind === "rotating" ? await good() : await fileOf(savingsChain(), BOB, SAVINGS_VAULT);
    const copy = JSON.parse(text);
    edit(copy);
    return JSON.stringify(copy);
  };

  it("round-trips an honest file, pretty-printed or compact", async () => {
    const text = await good();
    const record = parseMemberRecord(text);
    expect(serializeMemberRecord(record)).toBe(text);
    expect(parseMemberRecord(JSON.stringify(JSON.parse(text)))).toEqual(record);
    const savings = await fileOf(savingsChain(), BOB, SAVINGS_VAULT);
    expect(serializeMemberRecord(parseMemberRecord(savings))).toBe(savings);
  });

  it("refuses anything that is not bounded JSON text", () => {
    for (const input of [undefined, null, 42, {}, [], Buffer.from("{}"), new Proxy({}, {}), "", "{", "null", "[]", "1", '"x"']) {
      expect(invalid(input)).toBe("file");
    }
    expect(invalid(" ".repeat(MAX_MEMBER_RECORD_CHARS + 1))).toBe("file");
    expect(invalid("[".repeat(MAX_MEMBER_RECORD_CHARS))).toBe("file");
  });

  it("refuses prototype tricks, unknown keys, repeated keys and escaped spellings", async () => {
    const text = await good();
    expect(invalid(text.replace('"version"', '"__proto__": {"polluted": true}, "version"'))).toBe("file");
    expect(invalid(text.replace('"address"', '"__proto__": {"polluted": 1}, "address"'))).toBe("member");
    expect(invalid(text.replace('"address"', '"constructor": {}, "address"'))).toBe("member");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(invalid(await changed((r) => Object.assign(r, { inviteCode: "x" })))).toBe("file");
    // A missing field replaced by an inherited-looking one is still missing.
    expect(invalid(await changed((r) => {
      delete (r as Record<string, unknown>).payout;
      Object.assign(r, { toString: null });
    }))).toBe("file");
    // Two "address" keys: a reader may see the first, JSON.parse keeps the last.
    expect(invalid(text.replace(`"address": "${BOB}"`, `"address": "${CAROL}", "address": "${BOB}"`))).toBe("file");
    expect(invalid(text.replace('"rotating"', '"\\u0072otating"'))).toBe("file");
    expect(invalid(text.replace(`"createdAt": ${CREATED}`, `"createdAt": ${CREATED}.0`))).toBe("file");
  });

  it("checks versions, types, ranges, addresses and internal agreement", async () => {
    type Edit = [string, (r: Record<string, Record<string, unknown>>) => void];
    const edits: Edit[] = [
      ["type", (r) => Object.assign(r, { type: "other" })],
      ["version", (r) => Object.assign(r, { version: 2 })],
      ["version", (r) => Object.assign(r, { version: "1" })],
      ["notice", (r) => Object.assign(r, { notice: "Certified by the government" })],
      ["createdAt", (r) => Object.assign(r, { createdAt: -1 })],
      ["createdAt", (r) => Object.assign(r, { createdAt: Number.MAX_SAFE_INTEGER })],
      ["network", (r) => Object.assign(r, { network: ["sepolia"] })],
      ["network.name", (r) => (r.network.name = "mainnet")],
      ["block.number", (r) => (r.block.number = 1.5)],
      ["block.hash", (r) => (r.block.hash = "0x0")],
      ["circle.mode", (r) => (r.circle.mode = "lottery")],
      ["circle.phase", (r) => (r.circle.phase = "Forming")],
      ["circle.vault", (r) => (r.circle.vault = "0x07a017")],
      ["circle.vault", (r) => (r.circle.vault = "0x7A017")],
      ["circle.vault", (r) => (r.circle.vault = `0x8${"0".repeat(62)}`)],
      ["circle.token", (r) => (r.circle.token = "javascript:alert(1)")],
      ["circle.contributionBaseUnits", (r) => (r.circle.contributionBaseUnits = 25_000_000)],
      ["circle.contributionBaseUnits", (r) => (r.circle.contributionBaseUnits = "-1")],
      ["circle.contributionBaseUnits", (r) => (r.circle.contributionBaseUnits = "9".repeat(42))],
      ["member.address", (r) => (r.member.address = null)],
      ["member.leftFromRound", (r) => (r.member.leftFromRound = 5)],
      ["history", (r) => Object.assign(r, { history: "perfect" })],
      ["rounds", (r) => Object.assign(r, { rounds: { length: 3 } })],
      ["rounds", (r) => Object.assign(r, { rounds: [] })],
      ["rounds", (r) => Object.assign(r, { rounds: Array(31).fill((r.rounds as unknown as unknown[])[0]) })],
      ["rounds.1.status", (r) => ((r.rounds as never as Array<Record<string, unknown>>)[0].status = "toString")],
      ["rounds.2.round", (r) => ((r.rounds as never as Array<Record<string, unknown>>)[1].round = 1)],
      ["payout.round", (r) => (r.payout.round = 1)],
      ["payout.releasedBaseUnits", (r) => (r.payout.releasedBaseUnits = "1e9")],
      ["payout", (r) => Object.assign(r, { payout: null })],
      ["savings", (r) => Object.assign(r, { savings: {} })],
    ];
    for (const [where, edit] of edits) {
      expect(invalid(await changed(edit as never)), `${where} ${edit}`).toBe(where);
    }
    const text = await changed((r) => ((r as never as { rounds: Array<Record<string, unknown>> }).rounds[0].status = "paidAfterClose"), "savings");
    expect(invalid(text)).toBe("rounds.1.status");
  });

  it("does not repeat text from the file in its error", () => {
    expect(() => parseMemberRecord('{"<script>": 1}')).toThrow(/^Invalid member record at file: missing or unknown fields$/);
  });
});

describe("the partner's check", () => {
  const PARTNER: PartnerConfig = {
    network: "devnet", rpcUrl: "http://127.0.0.1:1/rpc", factoryAddress: FACTORY, usdcAddress: TOKEN,
    vaultClassHash: TEST_CONFIG.vaultClassHash, savingsFactoryAddress: SAVINGS_FACTORY, savingsVaultClassHash: SAVINGS_CLASS,
  };
  const check = async (chain: RecordChain, text: unknown, config = PARTNER) => {
    const result = await createPartnerClient(config, { rpc: chain }).checkMemberRecord(text);
    if (result.status !== "checked") throw new Error(`invalid: ${result.path}`);
    return result;
  };
  const edited = async (edit: (r: MemberRecord) => void, member = DAVE) => {
    const record = buildMemberRecord(await read(rotatingChain(), member), CREATED);
    edit(record);
    return serializeMemberRecord(record);
  };
  const wrong = (r: Awaited<ReturnType<typeof check>>) => r.fields.filter((f) => f.outcome === "mismatch");

  it("matches an honest record in both kinds of circle, field by field", async () => {
    const rotating = await check(rotatingChain(), await fileOf(rotatingChain(), DAVE));
    expect(rotating.outcome).toBe("match");
    expect(rotating.fields.map((f) => f.field)).toEqual(expect.arrayContaining([
      "network.chainId", "circle.factory", "circle.vault", "circle.token", "block.hash", "member.address",
      "rounds.2.status", "payout.releasedBaseUnits",
    ]));
    expect(rotating.record.member.address).toBe(DAVE);
    expect((await check(savingsChain(), await fileOf(savingsChain(), BOB, SAVINGS_VAULT))).outcome).toBe("match");
  });

  it("still matches after the circle moved on, because it re-reads the record's own block", async () => {
    const text = await fileOf(rotatingChain(), BOB);
    const chain = rotatingChain();
    const then = chain.block;
    chain.getBlock = async (id) => (id === "latest" ? { number: 900, hash: "0xb999", timestamp: deadline(9) } : id === then.number ? then : null);
    expect((await check(chain, text)).outcome).toBe("match");
    expect(chain.reads.filter((r) => r.blockHash && r.blockHash !== then.hash)).toEqual([]);
  });

  it("names each edited field and shows the chain's value", async () => {
    const better = await check(rotatingChain(), await edited((r) => (r.rounds[1].status = "paidOnTime")));
    expect(better.outcome).toBe("mismatch");
    expect(wrong(better)).toEqual([{ field: "rounds.2.status", outcome: "mismatch", claimed: "paidOnTime", onChain: "missed" }]);
    const richer = await check(rotatingChain(), await edited((r) => (r.payout!.releasedBaseUnits = "999000000"), ORG));
    expect(wrong(richer).map((f) => [f.field, f.onChain])).toEqual([["payout.releasedBaseUnits", "50000000"]]);
    const bigger = await check(rotatingChain(), await edited((r) => (r.circle.contributionBaseUnits = "1")));
    expect(wrong(bigger).map((f) => f.field)).toEqual(["circle.contributionBaseUnits"]);
  });

  it("does not let a late payment hide behind 'unknown'", async () => {
    const masked = await check(rotatingChain(), await edited((r) => (r.rounds[0].status = "paidTimingUnknown")));
    expect(masked.outcome).toBe("couldNotCheck");
    expect(masked.fields.find((f) => f.field === "rounds.1.status")).toMatchObject({ outcome: "couldNotCheck", onChain: "paidAfterClose" });
    const amount = await check(rotatingChain(), await edited((r) => (r.payout!.releasedBaseUnits = "unknown"), ORG));
    expect(amount.outcome).toBe("couldNotCheck");
    expect(amount.fields.find((f) => f.field === "payout.releasedBaseUnits")).toMatchObject({ outcome: "couldNotCheck", onChain: "50000000" });
    // "Paid" is still a claim: it is wrong for a round the vault says was not paid.
    const lie = await check(rotatingChain(), await edited((r) => (r.rounds[1].status = "paidTimingUnknown")));
    expect(wrong(lie).map((f) => f.field)).toEqual(["rounds.2.status"]);
  });

  it("refuses another network, factory, vault, block or a stranger's address", async () => {
    const first = async (edit: (r: MemberRecord) => void, chain = rotatingChain()) => {
      const result = await check(chain, await edited(edit));
      expect(result.outcome).toBe("mismatch");
      return { fields: wrong(result).map((f) => f.field), chain };
    };
    expect((await first((r) => (r.network.name = "sepolia"))).fields).toEqual(["network.name"]);
    expect((await first((r) => (r.network.chainId = "0x1"))).fields).toEqual(["network.chainId"]);
    const factory = await first((r) => (r.circle.factory = "0xbadfac"));
    expect(factory.fields).toEqual(["circle.factory"]);
    // The file's own addresses are never called before the pinned factory vouched for them.
    expect(factory.chain.reads).toEqual([]);
    const vault = await first((r) => (r.circle.vault = "0xbad7a017"));
    expect(vault.fields).toEqual(["circle.vault"]);
    expect(vault.chain.reads).toEqual([]);
    // A real vault of our other factory is not a vault of the factory the file names.
    const savings = buildMemberRecord(await read(savingsChain(), BOB, SAVINGS_VAULT), CREATED);
    savings.circle.vault = normalizeFelt(VAULT);
    const crossMode = await check(rotatingChain(), serializeMemberRecord(savings));
    expect(wrong(crossMode).map((x) => x.field)).toEqual(["circle.mode", "circle.vault"]);
    expect((await first((r) => (r.block.hash = "0xbad"))).fields).toEqual(["block.hash"]);
    expect((await first((r) => (r.block.timestamp += 1))).fields).toEqual(["block.timestamp"]);
    expect((await first((r) => (r.member.address = "0x5742a9e4"))).fields).toEqual(["member.address"]);
    // Another real member's address: the activity does not fit it.
    expect((await first((r) => (r.member.address = CAROL))).fields).toContain("rounds.3.status");
    const early = rotatingChain();
    early.setView(VAULT, "phase", ["0x0"]);
    expect((await first(() => undefined, early)).fields).toEqual(["circle.phase"]);
  });

  it("says it could not check, and never throws, when the chain cannot answer", async () => {
    const text = await fileOf(rotatingChain(), DAVE);
    const outcome = async (prepare: (c: RecordChain) => void) => {
      const chain = rotatingChain();
      prepare(chain);
      const result = await check(chain, text);
      expect(wrong(result)).toEqual([]);
      return result.outcome;
    };
    const down = async () => {
      throw new Error("offline");
    };
    expect(await outcome((c) => (c.getChainId = down))).toBe("couldNotCheck");
    expect(await outcome((c) => (c.getClassHashAt = down))).toBe("couldNotCheck");
    expect(await outcome((c) => (c.getBlock = down))).toBe("couldNotCheck");
    expect(await outcome((c) => (c.getBlock = async () => null))).toBe("couldNotCheck");
    expect(await outcome((c) => c.views.delete(`${normalizeFelt(VAULT)}:round_info`))).toBe("couldNotCheck");
    expect(await outcome((c) => (c.eventsFail = true))).toBe("couldNotCheck");
    // A partner whose node has no events cannot confirm an honest amount, but does not call it wrong.
    const noEvents = rotatingChain();
    noEvents.eventsFail = true;
    const paidOut = await check(noEvents, await fileOf(rotatingChain(), ORG));
    expect(paidOut.outcome).toBe("couldNotCheck");
    expect(wrong(paidOut)).toEqual([]);
    // Savings records need the savings factory; without it nothing about them is confirmed.
    const { savingsFactoryAddress: _f, savingsVaultClassHash: _c, ...rotatingOnly } = PARTNER;
    void _f; void _c;
    expect((await check(savingsChain(), await fileOf(savingsChain(), BOB, SAVINGS_VAULT), rotatingOnly)).outcome).toBe("couldNotCheck");
  });

  it("reports a broken file as invalid without any chain read, and checks its own config", async () => {
    const chain = rotatingChain();
    const client = createPartnerClient(PARTNER, { rpc: chain });
    expect(await client.checkMemberRecord('{"a":1}')).toMatchObject({ status: "invalid", path: "file" });
    expect(await client.checkMemberRecord({ version: 1 })).toMatchObject({ status: "invalid" });
    expect(chain.reads).toEqual([]);
    expect(() => createPartnerClient({ ...PARTNER, savingsVaultClassHash: undefined })).toThrow(/together/);
    expect(() => createPartnerClient({ ...PARTNER, savingsFactoryAddress: "zz" })).toThrow(/savingsFactoryAddress/);
    // The savings settings do not open the rotating-only reads to savings vaults.
    expect(await createPartnerClient(PARTNER, { rpc: savingsChain() }).verifyCircle(SAVINGS_VAULT)).toBe(false);
  });
});
