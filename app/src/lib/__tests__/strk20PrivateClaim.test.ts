import { beforeEach, describe, expect, it } from "vitest";
import { GET as getPrivateClaims } from "../../app/api/circles/[vault]/private-claims/route";
import { normalizeFelt } from "../chain/config";
import {
  handleClaim,
  handlePrivateClaim,
  handleRegister,
  handleView,
  type MetadataDeps,
  type VaultLimitKind,
} from "../metadata/handlers";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { claimProofTarget } from "../strk20/claimProof";
import { STRK20_SEPOLIA } from "../strk20/config";
import { CHAIN_ID, FakeChain, installVault, signTyped, TEST_CONFIG, TOKEN, VAULT } from "./fakeChain";
import { installAnonymizer, joinReceipt } from "./strk20Fixtures";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const SHADOW = "0x5ad0";
const COMMITMENT = "0xc0ffee";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;
/** Only the joining client knows this; the chain shows just claimProofTarget(SECRET). */
const SECRET = "0x5ec2e7c0de";
const JOIN_TX = "0x10a1";

async function registerCircle(deps: MetadataDeps) {
  const fields = {
    name: "Our susu",
    homeTimezone: "Europe/Istanbul",
    localTime: "12:00",
    inviteCodeHash: await sha256Hex(CODE),
    organizerName: "Ada",
  };
  const td = buildCircleActionTypedData({
    chainId: CHAIN_ID,
    action: "register",
    vault: normalizeFelt(VAULT),
    fields,
    issuedAt: NOW,
  });
  const res = await handleRegister(
    { vault: VAULT, ...fields, address: ORG, issuedAt: NOW, signature: signTyped(td, ORG, ORG_KEY) },
    deps
  );
  expect(res.status).toBe(200);
}

function privateBody(overrides: Record<string, unknown> = {}) {
  return {
    address: SHADOW,
    commitment: COMMITMENT,
    inviteCode: CODE,
    displayName: "Zeynep",
    joinTx: JOIN_TX,
    claimSecret: SECRET,
    ...overrides,
  };
}

describe("private member claims (STRK20 private mode, beta)", () => {
  let chain: FakeChain;
  let deps: MetadataDeps;
  let pending: Set<bigint>;
  let limited: VaultLimitKind[];

  beforeEach(async () => {
    chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    installAnonymizer(chain);
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    pending = new Set([BigInt(SHADOW), BigInt(BOB)]);
    chain.setView(VAULT, "is_pending", (cd) => (pending.has(BigInt(cd[0])) ? ["0x1"] : ["0x0"]));
    // The anonymizer registry knows exactly one deployed shadow account.
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", (cd) =>
      BigInt(cd[0]) === BigInt(COMMITMENT) ? [SHADOW] : ["0x0"]
    );
    chain.classHashes.set(normalizeFelt(SHADOW), STRK20_SEPOLIA.shadowAccountClassHash);
    // The member's own join: JoinRequested(SHADOW) plus the zero-value proof marker.
    chain.receipts.set(
      JOIN_TX,
      joinReceipt({ hash: JOIN_TX, vault: VAULT, token: TOKEN, member: SHADOW, markers: [{ to: claimProofTarget(SECRET) }] })
    );
    limited = [];
    deps = {
      config: TEST_CONFIG,
      rpc: chain,
      store: new MemoryMetadataStore(),
      strk20: STRK20_SEPOLIA,
      now: () => NOW,
      limitVault: async (kind) => {
        limited.push(kind);
        return null;
      },
    };
    await registerCircle(deps);
  });

  it("stores an unsigned name as a never-verified Private member", async () => {
    const res = await handlePrivateClaim(VAULT, privateBody(), deps);
    expect(res.status).toBe(200);
    const view = await handleView(VAULT, { inviteCode: CODE }, deps);
    const claims = (view.body as { claims: Array<Record<string, unknown>> }).claims;
    // The view never shows the proof transaction or anything about the secret.
    expect(claims).toContainEqual({ address: normalizeFelt(SHADOW), displayName: "Zeynep", verified: false, source: "private" });
  });

  it("is closed (404) when private mode is off on the server", async () => {
    expect((await handlePrivateClaim(VAULT, privateBody(), { ...deps, strk20: null })).status).toBe(404);
    expect((await handlePrivateClaim(VAULT, privateBody(), { ...deps, strk20: undefined })).status).toBe(404);
  });

  it("needs the invite code like every other read or write", async () => {
    expect((await handlePrivateClaim(VAULT, privateBody({ inviteCode: "e".repeat(32) }), deps)).status).toBe(404);
  });

  it("refuses a claim without the join's secret: watching the chain is not enough (review A1)", async () => {
    // Everything an observer with the invite link can see: address, commitment, join tx.
    const wrongSecret = await handlePrivateClaim(VAULT, privateBody({ claimSecret: "0xbadbad", displayName: "Organizer" }), deps);
    expect(wrongSecret.status).toBe(422);
    // The public target itself is not the secret either.
    const target = await handlePrivateClaim(VAULT, privateBody({ claimSecret: claimProofTarget(SECRET) }), deps);
    expect(target.status).toBe(422);
    expect((await handlePrivateClaim(VAULT, privateBody({ claimSecret: undefined }), deps)).status).toBe(400);
    const record = await deps.store.get(normalizeFelt(VAULT));
    expect(record?.claims[normalizeFelt(SHADOW)]).toBeUndefined();
    // The member, with the secret, can still claim afterwards.
    expect((await handlePrivateClaim(VAULT, privateBody(), deps)).status).toBe(200);
  });

  it("accepts the proof only from this address's own successful join", async () => {
    const target = claimProofTarget(SECRET);
    const cases: Array<[string, ReturnType<typeof joinReceipt>]> = [
      ["0x20a1", joinReceipt({ hash: "0x20a1", vault: VAULT, token: TOKEN, member: BOB, markers: [{ from: SHADOW, to: target }] })],
      ["0x20a2", joinReceipt({ hash: "0x20a2", vault: VAULT, token: TOKEN, member: SHADOW, markers: [{ to: target }], status: "REVERTED" })],
      ["0x20a3", joinReceipt({ hash: "0x20a3", vault: VAULT, token: TOKEN, member: SHADOW })],
      ["0x20a4", joinReceipt({ hash: "0x20a4", vault: VAULT, token: TOKEN, member: SHADOW, markers: [{ to: target, low: "0x1" }] })],
      ["0x20a5", joinReceipt({ hash: "0x20a5", vault: "0x7a018", token: TOKEN, member: SHADOW, markers: [{ to: target }] })],
      ["0x20a6", joinReceipt({ hash: "0x20a6", vault: VAULT, token: "0x70c4", member: SHADOW, markers: [{ to: target }] })],
      // Ambiguous: a second zero-value Transfer from the address (transfer_from(address, x, 0)).
      ["0x20a7", joinReceipt({ hash: "0x20a7", vault: VAULT, token: TOKEN, member: SHADOW, markers: [{ to: target }, { to: "0xe71" }] })],
    ];
    for (const [hash, receipt] of cases) {
      chain.receipts.set(hash, receipt);
      expect((await handlePrivateClaim(VAULT, privateBody({ joinTx: hash }), deps)).status).toBe(422);
    }
  });

  it("answers 403 while the join transaction is not visible yet (the client retries)", async () => {
    const res = await handlePrivateClaim(VAULT, privateBody({ joinTx: "0x404" }), deps);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Join transaction not found yet." });
  });

  it("refuses an address that is not the anonymizer's shadow account for the commitment", async () => {
    expect((await handlePrivateClaim(VAULT, privateBody({ commitment: "0xbad" }), deps)).status).toBe(403);
    // A normal account that is pending cannot use the unsigned route either.
    expect((await handlePrivateClaim(VAULT, privateBody({ address: BOB }), deps)).status).toBe(403);
  });

  it("refuses a shadow account that is no longer pending or a member on-chain", async () => {
    pending.delete(BigInt(SHADOW));
    const res = await handlePrivateClaim(VAULT, privateBody(), deps);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Join the circle on-chain before claiming a name." });
  });

  it("answers 503 with an on-chain (not signature) message and stores nothing when the chain cannot be read (review S1)", async () => {
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", () => {
      throw new Error("fetch failed");
    });
    const res = await handlePrivateClaim(VAULT, privateBody(), deps);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "On-chain check temporarily unavailable. Try again shortly." });
    const record = await deps.store.get(normalizeFelt(VAULT));
    expect(record?.claims[normalizeFelt(SHADOW)]).toBeUndefined();
  });

  it("checks the STRK20 infrastructure on the server too and fails closed when it changed", async () => {
    chain.classHashes.set(normalizeFelt(STRK20_SEPOLIA.anonymizer), "0xdead");
    expect((await handlePrivateClaim(VAULT, privateBody(), deps)).status).toBe(503);
    const record = await deps.store.get(normalizeFelt(VAULT));
    expect(record?.claims[normalizeFelt(SHADOW)]).toBeUndefined();
  });

  it("counts against its own per-vault rate limit, after the invite code matched (review A6)", async () => {
    limited.length = 0; // registerCircle used the organizer bucket
    await handlePrivateClaim(VAULT, privateBody({ inviteCode: "e".repeat(32) }), deps);
    expect(limited).toEqual([]);
    await handlePrivateClaim(VAULT, privateBody(), deps);
    expect(limited).toEqual(["privateClaim"]);
    const refused = await handlePrivateClaim(VAULT, privateBody(), { ...deps, limitVault: async () => 30 });
    expect(refused.status).toBe(429);
    expect(refused.headers).toEqual({ "retry-after": "30" });
  });

  it("is write-once, and the same proven claim sent again answers 200", async () => {
    expect((await handlePrivateClaim(VAULT, privateBody(), deps)).status).toBe(200);
    expect((await handlePrivateClaim(VAULT, privateBody(), deps)).status).toBe(200);
    expect((await handlePrivateClaim(VAULT, privateBody({ displayName: "Mallory" }), deps)).status).toBe(409);
    const record = await deps.store.get(normalizeFelt(VAULT));
    expect(record?.claims[normalizeFelt(SHADOW)]).toMatchObject({
      displayName: "Zeynep",
      source: "private",
      verified: false,
      proofTx: normalizeFelt(JOIN_TX),
    });
  });

  it("cannot take a name a verified member holds, and verified members cannot take it back", async () => {
    const td = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "claim",
      vault: normalizeFelt(VAULT),
      fields: { displayName: "Bob", inviteCodeHash: await sha256Hex(CODE) },
      issuedAt: NOW,
    });
    const bob = await handleClaim(
      VAULT,
      { inviteCode: CODE, address: BOB, displayName: "Bob", issuedAt: NOW, signature: signTyped(td, BOB, BOB_KEY) },
      deps
    );
    expect(bob.body).toEqual({ verified: true });
    const taken = await handlePrivateClaim(VAULT, privateBody({ displayName: "bob" }), deps);
    expect(taken.status).toBe(409);
    expect(taken.body).toMatchObject({ code: "NAME_TAKEN" });

    expect((await handlePrivateClaim(VAULT, privateBody({ displayName: "Zeynep" }), deps)).status).toBe(200);
    const td2 = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "claim",
      vault: normalizeFelt(VAULT),
      fields: { displayName: "Zeynep", inviteCodeHash: await sha256Hex(CODE) },
      issuedAt: NOW + 1,
    });
    const steal = await handleClaim(
      VAULT,
      { inviteCode: CODE, address: BOB, displayName: "Zeynep", issuedAt: NOW + 1, signature: signTyped(td2, BOB, BOB_KEY) },
      deps
    );
    expect(steal.status).toBe(409);
  });

  it("never lets the signed route overwrite a private member's name", async () => {
    expect((await handlePrivateClaim(VAULT, privateBody(), deps)).status).toBe(200);
    // Hypothetical: even if the shadow address answered VALID to a signature check.
    chain.setView(SHADOW, "is_valid_signature", ["0x56414c4944"]);
    const td = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "claim",
      vault: normalizeFelt(VAULT),
      fields: { displayName: "Mallory", inviteCodeHash: await sha256Hex(CODE) },
      issuedAt: NOW,
    });
    const res = await handleClaim(
      VAULT,
      { inviteCode: CODE, address: SHADOW, displayName: "Mallory", issuedAt: NOW, signature: signTyped(td, SHADOW, "0x1") },
      deps
    );
    expect(res.status).toBe(409);
    const record = await deps.store.get(normalizeFelt(VAULT));
    expect(record?.claims[normalizeFelt(SHADOW)]).toMatchObject({ displayName: "Zeynep", source: "private" });
  });

  it("validates the body", async () => {
    const felt252Overflow = `0x${"f".repeat(64)}`;
    for (const bad of [
      { commitment: "0x0" },
      { commitment: "zz" },
      { address: "nope" },
      { displayName: "see https://x.io" },
      { joinTx: undefined },
      { joinTx: "0x0" },
      { joinTx: felt252Overflow },
      { claimSecret: "0x0" },
      { claimSecret: "secret" },
      { claimSecret: felt252Overflow },
    ]) {
      expect((await handlePrivateClaim(VAULT, privateBody(bad), deps)).status).toBe(400);
    }
    expect((await handlePrivateClaim(VAULT, null, deps)).status).toBe(400);
  });

  it("keeps the route write-only (no listing, red line 4)", async () => {
    expect((await getPrivateClaims()).status).toBe(405);
  });
});
