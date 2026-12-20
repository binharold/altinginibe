// V2 invite tickets: the join-side ticket state, the organizer's device-local list of signed
// tickets and revoke_invites (docs/CONTRACT_INTERFACE.md, "Proposed V2"). Synthetic addresses only.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LocalStorageIssuedTicketStore,
  MemoryIssuedTicketStore,
  MAX_STORED_ISSUED_TICKETS,
} from "../chain/issuedTickets";
import { MemoryInviteKeyring } from "../chain/keyring";
import { StarknetCircleService } from "../chain/starknetCircleService";
import {
  inviteTicketMessageHash,
  inviteTicketState,
  issuedTicketStatus,
  parseSignedInviteTicket,
  type SignedInviteTicket,
} from "../contract/inviteTicket";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { shortString } from "starknet";
import { CHAIN_ID, FakeChain, FakeSigner, installVault, TEST_CONFIG, VAULT, felt } from "./fakeChain";

const ORG = "0xa11ce";
const ANA = "0xa4a";
const BEN = "0xbe4";
const NOW = 1_900_000_000;

const ticketFor = (applicant: string, over: Partial<SignedInviteTicket> = {}): SignedInviteTicket => ({
  applicant,
  epoch: 0,
  expiresAt: NOW + 100,
  signature: ["0x1", "0x2"],
  ...over,
});

describe("inviteTicketState", () => {
  const base = { epoch: 0, now: NOW, organizer: ORG, accountRejected: false };

  it("needs no ticket for the organizer, whatever the link holds", () => {
    expect(inviteTicketState({ ...base, ticket: null, account: ORG })).toBe("notNeeded");
    expect(inviteTicketState({ ...base, ticket: ticketFor(ANA), account: "0x0a11ce" })).toBe("notNeeded");
  });

  it("reports a declined account before anything about the ticket", () => {
    expect(inviteTicketState({ ...base, ticket: ticketFor(ANA), account: ANA, accountRejected: true })).toBe("rejected");
  });

  it("reports a missing ticket with and without a signed-in account", () => {
    expect(inviteTicketState({ ...base, ticket: null, account: null })).toBe("missing");
    expect(inviteTicketState({ ...base, ticket: null, account: ANA })).toBe("missing");
  });

  it("reports a ticket for another account only once the account is known", () => {
    expect(inviteTicketState({ ...base, ticket: ticketFor(ANA), account: BEN })).toBe("otherAccount");
    expect(inviteTicketState({ ...base, ticket: ticketFor(ANA), account: null })).toBe("valid");
  });

  it("reports a cancelled (old or forged future epoch) ticket and an expired one", () => {
    expect(inviteTicketState({ ...base, epoch: 1, ticket: ticketFor(ANA), account: ANA })).toBe("revoked");
    expect(inviteTicketState({ ...base, ticket: ticketFor(ANA, { epoch: 2 }), account: ANA })).toBe("revoked");
    expect(inviteTicketState({ ...base, ticket: ticketFor(ANA, { expiresAt: NOW - 1 }), account: ANA })).toBe("expired");
  });

  it("accepts a ticket up to and including its expiry second, like the vault (now <= expires_at)", () => {
    expect(inviteTicketState({ ...base, ticket: ticketFor(ANA, { expiresAt: NOW }), account: ANA })).toBe("valid");
    expect(inviteTicketState({ ...base, ticket: ticketFor("0x0a4a"), account: ANA })).toBe("valid");
  });
});

describe("issuedTicketStatus", () => {
  const base = { epoch: 0, now: NOW, memberStatus: null, rejected: false } as const;

  it("puts membership first, then a decline, then the ticket's own state", () => {
    const old = ticketFor(ANA, { expiresAt: NOW - 1 });
    expect(issuedTicketStatus({ ...base, ticket: old, memberStatus: "approved" })).toBe("joined");
    expect(issuedTicketStatus({ ...base, ticket: old, memberStatus: "pending" })).toBe("requested");
    expect(issuedTicketStatus({ ...base, ticket: old, rejected: true })).toBe("declined");
    expect(issuedTicketStatus({ ...base, epoch: 1, ticket: old })).toBe("revoked");
    expect(issuedTicketStatus({ ...base, ticket: old })).toBe("expired");
    expect(issuedTicketStatus({ ...base, ticket: ticketFor(ANA) })).toBe("waiting");
  });
});

describe("MemoryIssuedTicketStore", () => {
  it("keeps the newest ticket per applicant and circle, newest expiry first", () => {
    const store = new MemoryIssuedTicketStore();
    store.save(VAULT, ticketFor(ANA, { expiresAt: NOW + 1 }));
    store.save(VAULT, ticketFor(BEN, { expiresAt: NOW + 5 }));
    store.save(VAULT, ticketFor("0x0a4a", { expiresAt: NOW + 9, epoch: 1 }));
    store.save("0x7a018", ticketFor(ANA));
    expect(store.list(VAULT).map((t) => [t.applicant, t.epoch])).toEqual([
      [ANA, 1],
      [BEN, 0],
    ]);
    expect(store.list("0x07a017")).toHaveLength(2);
    expect(store.list("0x7a019")).toEqual([]);
  });

  it("is bounded: the tickets with the oldest expiry go first", () => {
    const store = new MemoryIssuedTicketStore();
    for (let i = 1; i <= MAX_STORED_ISSUED_TICKETS + 3; i += 1) {
      store.save(VAULT, ticketFor(felt(0x1000 + i), { expiresAt: NOW + i }));
    }
    const kept = store.list(VAULT);
    expect(kept).toHaveLength(MAX_STORED_ISSUED_TICKETS);
    expect(Math.min(...kept.map((t) => t.expiresAt))).toBe(NOW + 4);
  });
});

describe("LocalStorageIssuedTicketStore", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps one storage item per ticket, shared by tabs, and skips damaged items", () => {
    const items = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        get length() {
          return items.size;
        },
        key: (i: number) => [...items.keys()][i] ?? null,
        getItem: (k: string) => items.get(k) ?? null,
        setItem: (k: string, v: string) => void items.set(k, v),
        removeItem: (k: string) => void items.delete(k),
      },
    });
    const tabA = new LocalStorageIssuedTicketStore("devnet:0xfac7");
    const tabB = new LocalStorageIssuedTicketStore("devnet:0xfac7");
    tabA.save(VAULT, ticketFor(ANA));
    tabB.save(VAULT, ticketFor(BEN, { expiresAt: NOW + 7 }));
    expect([...items.keys()].sort()).toEqual([
      `savings-circle-invite-tickets-v1:devnet:0xfac7:entry:${VAULT}|${ANA}`,
      `savings-circle-invite-tickets-v1:devnet:0xfac7:entry:${VAULT}|${BEN}`,
    ]);
    items.set(`savings-circle-invite-tickets-v1:devnet:0xfac7:entry:${VAULT}|0xbad`, "not a ticket");
    // A ticket stored under another applicant's key is ignored, not shown under the wrong row.
    items.set(`savings-circle-invite-tickets-v1:devnet:0xfac7:entry:${VAULT}|0xc0de`, items.get(
      `savings-circle-invite-tickets-v1:devnet:0xfac7:entry:${VAULT}|${ANA}`
    )!);
    expect(tabA.list(VAULT).map((t) => t.applicant)).toEqual([ANA, BEN]);
    expect(new LocalStorageIssuedTicketStore("sepolia:0xfac7").list(VAULT)).toEqual([]);
  });
});

describe("StarknetCircleService V2 invite gaps", () => {
  function setup(opts: { inviteTickets?: boolean; signerAddress?: string } = {}) {
    const chain = new FakeChain();
    chain.timestamp = NOW;
    const orgKey = "0x5eed";
    chain.addAccount(ORG, orgKey);
    installVault(chain, { vault: VAULT, organizer: ORG, roster: [ORG] });
    const state = { epoch: 0, rejected: new Set<string>(), pending: new Set<string>(), members: new Set<string>([ORG]) };
    const norm = (a: string) => felt(BigInt(a));
    chain.setView(VAULT, "invite_epoch", () => [felt(state.epoch)]);
    chain.setView(VAULT, "is_rejected", (cd) => [state.rejected.has(norm(cd[0])) ? "0x1" : "0x0"]);
    chain.setView(VAULT, "is_pending", (cd) => [state.pending.has(norm(cd[0])) ? "0x1" : "0x0"]);
    chain.setView(VAULT, "is_member", (cd) => [state.members.has(norm(cd[0])) ? "0x1" : "0x0"]);
    const chainId = shortString.decodeShortString(CHAIN_ID);
    chain.setView(VAULT, "invite_hash", ([vault, applicant, epoch, expiresAt]) => [
      inviteTicketMessageHash({ vault, applicant, epoch: Number(epoch), expiresAt: Number(expiresAt) }, ORG, chainId),
    ]);
    const signerAddress = opts.signerAddress ?? ORG;
    const signer = new FakeSigner(signerAddress, chain, signerAddress === ORG ? orgKey : "0x77", (calls) => {
      if (calls[0].entrypoint === "revoke_invites") state.epoch += 1;
    });
    const config = { ...TEST_CONFIG, inviteTickets: opts.inviteTickets ?? true };
    const issuedTickets = new MemoryIssuedTicketStore();
    const service = new StarknetCircleService({
      config,
      rpc: chain,
      getSigner: () => signer,
      metadata: new InProcessMetadataClient({ config, rpc: chain, store: new MemoryMetadataStore(), now: () => chain.timestamp }),
      keyring: new MemoryInviteKeyring(),
      now: () => chain.timestamp,
      issuedTickets,
    });
    return { chain, state, signer, service, issuedTickets };
  }

  it("revokeInviteTickets sends revoke_invites from the organizer and cancels the earlier tickets", async () => {
    const { service, signer, state, chain } = setup();
    const anaTicket = parseSignedInviteTicket(await service.signInviteTicket(VAULT, ANA))!;
    expect(await service.inviteTicketStateFor(VAULT, anaTicket, ANA)).toBe("valid");

    await service.revokeInviteTickets(VAULT);
    expect(signer.executed.map((calls) => calls.map((c) => [c.entrypoint, c.calldata]))).toEqual([
      [["revoke_invites", []]],
    ]);
    expect(state.epoch).toBe(1);
    expect(await service.inviteTicketStateFor(VAULT, anaTicket, ANA)).toBe("revoked");
    expect(await service.inviteTicketStateFor(VAULT, anaTicket, null)).toBe("revoked");

    // A ticket signed after the revoke carries the new epoch and works.
    const fresh = parseSignedInviteTicket(await service.signInviteTicket(VAULT, ANA))!;
    expect(fresh.epoch).toBe(1);
    expect(await service.inviteTicketStateFor(VAULT, fresh, ANA)).toBe("valid");
    chain.timestamp = fresh.expiresAt + 1;
    expect(await service.inviteTicketStateFor(VAULT, fresh, ANA)).toBe("expired");
  });

  it("refuses to revoke for anyone but the organizer, and outside invite-ticket mode, before sending", async () => {
    const other = setup({ signerAddress: BEN });
    await expect(other.service.revokeInviteTickets(VAULT)).rejects.toMatchObject({ key: "WRONG_ACCOUNT" });
    expect(other.signer.executed).toEqual([]);

    const v1 = setup({ inviteTickets: false });
    await expect(v1.service.revokeInviteTickets(VAULT)).rejects.toMatchObject({ key: "BAD_TICKET" });
    expect(v1.signer.executed).toEqual([]);
  });

  it("lists the tickets signed on this device with where each stands", async () => {
    const { service, state, chain } = setup();
    expect(await service.listIssuedTickets(VAULT)).toEqual([]);
    await service.signInviteTicket(VAULT, ANA);
    chain.timestamp += 10;
    await service.signInviteTicket(VAULT, BEN);
    chain.timestamp += 10;
    await service.signInviteTicket(VAULT, "0xc0de");
    chain.timestamp += 10;
    await service.signInviteTicket(VAULT, "0xd00d");
    state.pending.add(ANA);
    state.rejected.add(BEN);
    const statusOf = async () =>
      Object.fromEntries((await service.listIssuedTickets(VAULT)).map((e) => [e.ticket.applicant, e.status]));
    expect(await statusOf()).toEqual({ [ANA]: "requested", [BEN]: "declined", "0xc0de": "waiting", "0xd00d": "waiting" });

    state.pending.delete(ANA);
    state.members.add(ANA);
    await service.revokeInviteTickets(VAULT);
    expect(await statusOf()).toEqual({ [ANA]: "joined", [BEN]: "declined", "0xc0de": "revoked", "0xd00d": "revoked" });

    // Re-signing replaces the cancelled ticket; time then expires it.
    await service.signInviteTicket(VAULT, "0xc0de");
    expect((await statusOf())["0xc0de"]).toBe("waiting");
    chain.timestamp += 31 * 24 * 60 * 60;
    expect((await statusOf())["0xc0de"]).toBe("expired");
    const entry = (await service.listIssuedTickets(VAULT)).find((e) => e.ticket.applicant === "0xc0de")!;
    expect(parseSignedInviteTicket(entry.encoded)).toEqual(entry.ticket);
  });

  it("a declined account's join stops with REJECTED before anything is signed or sent", async () => {
    const org = setup();
    const ticket = parseSignedInviteTicket(await org.service.signInviteTicket(VAULT, BEN))!;
    const ben = setup({ signerAddress: BEN });
    ben.state.rejected.add(BEN);
    await expect(
      ben.service.requestJoin(VAULT, { address: BEN, displayName: "Ben", ticket })
    ).rejects.toMatchObject({ key: "REJECTED" });
    expect(ben.signer.executed).toEqual([]);

    // A cancelled ticket stops with BAD_TICKET, also before anything is sent.
    const again = setup({ signerAddress: BEN });
    again.state.epoch = 1;
    await expect(
      again.service.requestJoin(VAULT, { address: BEN, displayName: "Ben", ticket })
    ).rejects.toMatchObject({ key: "BAD_TICKET" });
    expect(again.signer.executed).toEqual([]);
  });
});
