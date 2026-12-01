/**
 * 2026-12-01 audit (aq2) Bulgu 5: the create page's "approve session and join" recovery called
 * requestJoin (with an extra name signature) and approveMember. After a half-finished attempt
 * (request_join landed, approve_member failed) a second press sent request_join again and the
 * vault reverted with BAD_MEMBER. ensureOrganizerJoined reads the chain and sends only what is
 * missing, without a name claim.
 */
import { describe, expect, it, vi } from "vitest";
import { normalizeFelt } from "../chain/config";
import { CircleTxError } from "../chain/errors";
import { MemoryInviteKeyring } from "../chain/keyring";
import { MemoryDisplayNameStore, StarknetCircleService } from "../chain/starknetCircleService";
import type { CircleMetadataClient } from "../metadata/types";
import { FakeChain, FakeSigner, installVault, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const BOB = "0xb0b";

function setup(state: { member?: boolean; pending?: boolean }, signerAddress = ORG) {
  const chain = new FakeChain();
  installVault(chain, { organizer: ORG, roster: state.member ? [ORG] : [] });
  const pending = new Set<string>(state.pending ? [normalizeFelt(ORG)] : []);
  chain.setView(VAULT, "is_pending", (cd) => (pending.has(normalizeFelt(cd[0])) ? ["0x1"] : ["0x0"]));
  const signer = new FakeSigner(signerAddress, chain);
  const signTypedData = vi.spyOn(signer, "signTypedData");
  const metadata = {
    register: vi.fn(),
    view: vi.fn(async () => null),
    claim: vi.fn(),
    addInviteCode: vi.fn(),
  } as unknown as CircleMetadataClient;
  const keyring = new MemoryInviteKeyring();
  keyring.set(VAULT, "0123456789abcdef0123456789abcdef");
  const service = new StarknetCircleService({
    config: TEST_CONFIG,
    rpc: chain,
    getSigner: () => signer,
    metadata,
    keyring,
    now: () => 1_900_000_000,
    sleep: async () => undefined,
    displayNames: new MemoryDisplayNameStore(),
    warn: () => undefined,
  });
  const sent = () => signer.executed.map((calls) => calls.map((c) => c.entrypoint));
  return { service, sent, signTypedData, metadata };
}

describe("Bulgu 5: the organizer's own join is safe to repeat", () => {
  it("nothing done yet: request_join then approve_member, and no name signature", async () => {
    const { service, sent, signTypedData, metadata } = setup({});
    await service.ensureOrganizerJoined(VAULT);
    expect(sent()).toEqual([["request_join"], ["approve_member"]]);
    expect(signTypedData).not.toHaveBeenCalled();
    expect(metadata.claim).not.toHaveBeenCalled();
  });

  it("half-finished (request_join landed): only approve_member, never a second request_join", async () => {
    const { service, sent } = setup({ pending: true });
    await service.ensureOrganizerJoined(VAULT);
    expect(sent()).toEqual([["approve_member"]]);
  });

  it("already a member: nothing is sent", async () => {
    const { service, sent } = setup({ member: true });
    await service.ensureOrganizerJoined(VAULT);
    expect(sent()).toEqual([]);
  });

  it("only the vault's organizer can run it", async () => {
    const { service, sent } = setup({}, BOB);
    await expect(service.ensureOrganizerJoined(VAULT)).rejects.toBeInstanceOf(CircleTxError);
    expect(sent()).toEqual([]);
  });

  it("the create page uses it for the recovery button", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const page = fs.readFileSync(path.resolve(__dirname, "../../app/create/page.tsx"), "utf8");
    const handler = page.slice(page.indexOf("async function handleApproveSessionAndJoin"));
    const body = handler.slice(0, handler.indexOf("\n  }\n"));
    expect(body).toContain("ensureOrganizerJoined(pendingSessionVault)");
    expect(body).not.toContain("requestJoin(");
  });
});
