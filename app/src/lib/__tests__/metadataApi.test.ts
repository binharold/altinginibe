import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as listCircles } from "../../app/api/circles/route";
import { GET as getClaims } from "../../app/api/circles/[vault]/claims/route";
import { GET as getView } from "../../app/api/circles/[vault]/view/route";
import { normalizeFelt } from "../chain/config";
import { handleClaim, handleRegister, handleView, seedFromManifest, MAX_CLAIMS_PER_CIRCLE, type MetadataDeps } from "../metadata/handlers";
import { JsonFileMetadataStore, MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { CHAIN_ID, FakeChain, installVault, signTyped, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;

function registerBody(overrides: Record<string, unknown> = {}, signerKey = ORG_KEY, signerAddr = ORG) {
  return (async () => {
    const fields = {
      name: "Our susu",
      homeTimezone: "Africa/Lagos",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizerName: "Ada",
    };
    const td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields, issuedAt: NOW });
    return {
      vault: VAULT,
      ...fields,
      address: signerAddr,
      issuedAt: NOW,
      signature: signTyped(td, signerAddr, signerKey),
      ...overrides,
    };
  })();
}

async function claimBody(address: string, key: string, displayName = "Bob", issuedAt = NOW) {
  const td = buildCircleActionTypedData({
    chainId: CHAIN_ID,
    action: "claim",
    vault: normalizeFelt(VAULT),
    fields: { displayName, inviteCodeHash: await sha256Hex(CODE) },
    issuedAt,
  });
  return { inviteCode: CODE, address, displayName, issuedAt, signature: signTyped(td, address, key) };
}

describe("off-chain metadata API", () => {
  let chain: FakeChain;
  let deps: MetadataDeps;

  beforeEach(() => {
    chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    deps = { config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => NOW };
  });

  it("has no listing or search endpoint (red line 4)", async () => {
    for (const res of [await listCircles(), await getView(), await getClaims()]) {
      expect(res.status).toBe(405);
    }
    const store = new MemoryMetadataStore() as unknown as Record<string, unknown>;
    expect(store.list).toBeUndefined();
    expect(store.search).toBeUndefined();
  });

  it("registers organizer metadata and stores only the code hash", async () => {
    const res = await handleRegister(await registerBody(), deps);
    expect(res.status).toBe(200);
    const record = await deps.store.get(VAULT);
    expect(record?.inviteCodeHash).toBe(await sha256Hex(CODE));
    expect(JSON.stringify(record)).not.toContain(CODE);
  });

  it("rejects a register signed by someone other than vault.organizer()", async () => {
    const res = await handleRegister(await registerBody({}, BOB_KEY, BOB), deps);
    expect(res.status).toBe(403);
  });

  it("rejects a bad or stale organizer signature", async () => {
    const tampered = await registerBody({ name: "Changed after signing" });
    expect((await handleRegister(tampered, deps)).status).toBe(401);
    const forged = await registerBody({}, BOB_KEY, ORG);
    expect((await handleRegister(forged, deps)).status).toBe(401);
    const stale = await registerBody({ issuedAt: NOW - 3600 });
    expect((await handleRegister(stale, deps)).status).toBe(401);
  });

  it("refuses metadata for an unpinned vault", async () => {
    chain.classHashes.set(normalizeFelt(VAULT), "0xbad");
    expect((await handleRegister(await registerBody(), deps)).status).toBe(404);
  });

  it("requires the invite code for every read; wrong code and unknown vault look the same", async () => {
    await handleRegister(await registerBody(), deps);
    const ok = await handleView(VAULT, { inviteCode: CODE }, deps);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ name: "Our susu", homeTimezone: "Africa/Lagos" });
    const wrong = await handleView(VAULT, { inviteCode: "f".repeat(32) }, deps);
    const unknown = await handleView("0x999", { inviteCode: CODE }, deps);
    const missing = await handleView(VAULT, {}, deps);
    expect(wrong).toEqual(unknown);
    expect(wrong.status).toBe(404);
    expect(missing.status).toBe(404);
  });

  it("accepts a verified member claim and rejects a bad signature", async () => {
    await handleRegister(await registerBody(), deps);
    const good = await handleClaim(VAULT, await claimBody(BOB, BOB_KEY), deps);
    expect(good).toEqual({ status: 200, body: { verified: true } });

    const bad = await claimBody(BOB, ORG_KEY, "Impostor");
    expect((await handleClaim(VAULT, bad, deps)).status).toBe(401);
    const wrongCode = { ...(await claimBody(BOB, BOB_KEY)), inviteCode: "e".repeat(32) };
    expect((await handleClaim(VAULT, wrongCode, deps)).status).toBe(404);

    const view = await handleView(VAULT, { inviteCode: CODE }, deps);
    const claims = (view.body as { claims: Array<{ address: string; displayName: string; verified: boolean }> }).claims;
    expect(claims.find((c) => c.address === normalizeFelt(BOB))).toMatchObject({ displayName: "Bob", verified: true });
  });

  it("stores claims from undeployed accounts as unverified and never lets them replace a verified name", async () => {
    await handleRegister(await registerBody(), deps);
    const ghost = "0x6057";
    const res = await handleClaim(VAULT, await claimBody(ghost, "0x777", "Ghost"), deps);
    expect(res).toEqual({ status: 200, body: { verified: false } });
    const record = await deps.store.get(VAULT);
    expect(record!.claims[normalizeFelt(ghost)]).toMatchObject({ verified: false, source: "unverifiable" });

    await handleClaim(VAULT, await claimBody(BOB, BOB_KEY), deps);
    chain.classHashes.delete(normalizeFelt(BOB)); // pretend BOB is now unverifiable
    const overwrite = await handleClaim(VAULT, await claimBody(BOB, "0x1", "Mallory"), deps);
    expect(overwrite.status).toBe(409);
  });

  it("caps the number of claims per circle", async () => {
    await handleRegister(await registerBody(), deps);
    const record = (await deps.store.get(VAULT))!;
    for (let i = 0; i < MAX_CLAIMS_PER_CIRCLE; i += 1) {
      const a = normalizeFelt(BigInt(0x100000 + i));
      record.claims[a] = { address: a, displayName: `m${i}`, verified: false, source: "unverifiable", claimedAt: NOW };
    }
    await deps.store.put(record);
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY), deps)).status).toBe(429);
  });

  it("seeds demo metadata only on devnet and ignores malformed entries", async () => {
    const manifest = {
      network: "devnet",
      chain_id: "0x534e5f5345504f4c4941",
      extra_field: true,
      accounts: [{ index: 1, address: ORG, display_name: "Ada" }],
      circles: [
        { key: "a", vault: VAULT, name: "Demo", timezone: "UTC", invite_code: CODE, organizer: ORG, members: [ORG, { address: BOB }] },
        { key: "bad", vault: "nope", name: "x", timezone: "UTC", invite_code: CODE },
      ],
    };
    const sepoliaStore = new MemoryMetadataStore();
    expect(await seedFromManifest(manifest, sepoliaStore, "sepolia")).toBe(0);
    expect(await seedFromManifest({ ...manifest, network: "sepolia" }, deps.store, "devnet")).toBe(0);
    expect(await seedFromManifest(manifest, deps.store, "devnet", NOW)).toBe(1);
    const view = await handleView(VAULT, { inviteCode: CODE }, deps);
    expect(view.status).toBe(200);
    const claims = (view.body as { claims: Array<{ displayName: string; verified: boolean; source: string }> }).claims;
    expect(claims).toEqual([{ address: normalizeFelt(ORG), displayName: "Ada", verified: false, source: "seed" }]);
  });

  it("persists to a JSON file store", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "circle-meta-"));
    const file = path.join(dir, "nested", "circles.json");
    const store = new JsonFileMetadataStore(file);
    await store.put({ vault: "0x0abc", name: "n", homeTimezone: "UTC", localTime: "12:00", inviteCodeHash: "0".repeat(64), organizer: "0x1", createdAt: 1, claims: {} });
    expect((await new JsonFileMetadataStore(file).get("0xabc"))?.name).toBe("n");
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
