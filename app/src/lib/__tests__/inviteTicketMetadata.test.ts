/**
 * V2 invite tickets in the metadata store (NEXT_PUBLIC_INVITE_TICKETS): the organizer's register
 * may carry the signed ticket inside its signed fields; the invite-code view returns it until it
 * expires. Without the flag, or in any non-canonical form, the ticket is refused.
 */
import { describe, expect, it } from "vitest";
import { normalizeFelt } from "../chain/config";
import { encodeSignedInviteTicket } from "../contract/inviteTicket";
import { handleRegister, handleView, type MetadataDeps } from "../metadata/handlers";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { CHAIN_ID, FakeChain, installVault, signTyped, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;
const TICKET = encodeSignedInviteTicket({ epoch: 0, expiresAt: NOW + 3600, signature: ["0x1", "0x2"] });

async function registerBody(extra: Record<string, string> = {}, issuedAt = NOW) {
  const fields = {
    name: "Ticket circle",
    homeTimezone: "UTC",
    localTime: "12:00",
    inviteCodeHash: await sha256Hex(CODE),
    organizerName: "Ada",
    ...extra,
  };
  const td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields, issuedAt });
  return { vault: VAULT, ...fields, address: ORG, issuedAt, signature: signTyped(td, ORG, ORG_KEY) };
}

function setup(inviteTickets: boolean, now = NOW): MetadataDeps {
  const chain = new FakeChain();
  installVault(chain, { organizer: ORG });
  chain.addAccount(ORG, ORG_KEY);
  return {
    config: { ...TEST_CONFIG, ...(inviteTickets ? { inviteTickets: true } : {}) },
    rpc: chain,
    store: new MemoryMetadataStore(),
    now: () => now,
  };
}

describe("V2 invite tickets in the metadata store", () => {
  it("stores the signed ticket from the organizer's register and shows it with the invite code", async () => {
    const deps = setup(true);
    expect((await handleRegister(await registerBody({ inviteTicket: TICKET }), deps)).status).toBe(200);
    const view = await handleView(VAULT, { inviteCode: CODE }, deps);
    expect(view.status).toBe(200);
    expect((view.body as { inviteTicket?: unknown }).inviteTicket).toEqual({
      epoch: 0,
      expiresAt: NOW + 3600,
      signature: ["0x1", "0x2"],
    });
    // A later register without a ticket keeps it; an expired ticket is no longer shown.
    expect((await handleRegister(await registerBody({}, NOW + 1), deps)).status).toBe(200);
    expect(((await handleView(VAULT, { inviteCode: CODE }, deps)).body as { inviteTicket?: unknown }).inviteTicket).toBeTruthy();
    deps.now = () => NOW + 3600;
    expect(((await handleView(VAULT, { inviteCode: CODE }, deps)).body as { inviteTicket?: unknown }).inviteTicket).toBeUndefined();
  });

  it("the ticket is part of the signed fields: swapping it breaks the organizer's signature", async () => {
    const deps = setup(true);
    const signed = await registerBody({ inviteTicket: TICKET });
    const other = encodeSignedInviteTicket({ epoch: 0, expiresAt: NOW + 3600, signature: ["0x9"] });
    expect((await handleRegister({ ...signed, inviteTicket: other }, deps)).status).toBe(401);
  });

  it("refuses a ticket without the flag, in a non-canonical form, or already expired", async () => {
    expect((await handleRegister(await registerBody({ inviteTicket: TICKET }), setup(false))).status).toBe(400);
    const deps = setup(true);
    expect((await handleRegister(await registerBody({ inviteTicket: "v1:0:1900003600:0x01" }), deps)).status).toBe(400);
    const expired = encodeSignedInviteTicket({ epoch: 0, expiresAt: NOW, signature: ["0x1"] });
    expect((await handleRegister(await registerBody({ inviteTicket: expired }), deps)).status).toBe(400);
  });
});
