import { describe, expect, it } from "vitest";
import { normalizeFelt } from "../chain/config";
import { handleRegister, handleView, type MetadataDeps } from "../metadata/handlers";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { CHAIN_ID, FakeChain, installVault, signTyped, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;
const TICKET = "v1:0:1900003600:0x1,0x2";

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

describe("legacy ticket metadata", () => {
  it("rejects publishing tickets on the register endpoint and omits old saved tickets from reads", async () => {
    const deps = setup(true);
    expect((await handleRegister(await registerBody({ inviteTicket: TICKET }), deps)).status).toBe(400);
    expect((await handleRegister(await registerBody(), deps)).status).toBe(200);
    const original = (await deps.store.get(VAULT))!;
    const legacy = { ...original, inviteTicket: { epoch: 0, expiresAt: NOW + 3600, signature: ["0x1"] } };
    await deps.store.put(legacy);
    const view = await handleView(VAULT, { inviteCode: CODE }, deps);
    expect(view.status).toBe(200);
    expect(view.body).not.toHaveProperty("inviteTicket");
  });
});
