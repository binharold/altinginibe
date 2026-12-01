import { validateCircleName } from "../circleRules";
import { validateDisplayName } from "../metadata/typedData";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as listCircles } from "../../app/api/circles/route";
import { GET as getClaims } from "../../app/api/circles/[vault]/claims/route";
import { GET as getView } from "../../app/api/circles/[vault]/view/route";
import { normalizeFelt } from "../chain/config";
import {
  displayNameKey,
  handleClaim,
  handleRegister,
  handleView,
  seedFromManifest,
  MAX_CLAIMS_PER_CIRCLE,
  MAX_UNVERIFIED_CLAIMS_PER_CIRCLE,
  UNVERIFIED_CLAIM_TTL_SECONDS,
  type MetadataDeps,
} from "../metadata/handlers";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MetadataError } from "../metadata/types";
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

describe("human-readable names", () => {
  it("rejects bidirectional overrides while preserving Urdu names", () => {
    expect(() => validateCircleName("Family\u202e group")).toThrow(/bidirectional/);
    expect(() => validateDisplayName("Ada\u2067")).toThrow(/bidirectional/);
    expect(validateCircleName("خاندانی کمیٹی")).toBe("خاندانی کمیٹی");
    expect(validateDisplayName("زینب")).toBe("زینب");
  });
});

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

describe("R7 O-1 / O-2: unverified cap, expiry and unique display names", () => {
  let chain: FakeChain;
  let deps: MetadataDeps;
  let now: number;
  const CAROL = "0xca201";
  const CAROL_KEY = "0xca201eed";

  beforeEach(async () => {
    chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    chain.addAccount(CAROL, CAROL_KEY);
    now = NOW;
    deps = { config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => now };
    expect((await handleRegister(await registerBody(), deps)).status).toBe(200);
  });

  const ghost = (i: number) => normalizeFelt(BigInt(0x6000000 + i));

  async function claimGhost(i: number, name = `Ghost ${i}`, issuedAt = now) {
    return handleClaim(VAULT, await claimBody(ghost(i), "0x777", name, issuedAt), deps);
  }

  it("folds case, width and whitespace for name comparison", () => {
    expect(displayNameKey("  Ada   Lovelace ")).toBe(displayNameKey("ada lovelace"));
    expect(displayNameKey("Ａｄａ")).toBe(displayNameKey("ADA"));
    expect(displayNameKey("Ada")).not.toBe(displayNameKey("Adb"));
  });

  it("rejects a second claim of a taken name with 409 NAME_TAKEN, first claim wins", async () => {
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob"), deps)).status).toBe(200);
    for (const name of ["Bob", "bob", "  BOB ", "Ｂｏｂ"]) {
      const res = await handleClaim(VAULT, await claimBody(CAROL, CAROL_KEY, name), deps);
      expect(res).toEqual({ status: 409, body: { error: "Name already taken in this circle.", code: "NAME_TAKEN" } });
    }
    const record = (await deps.store.get(VAULT))!;
    expect(record.claims[normalizeFelt(BOB)].displayName).toBe("Bob");
    expect(record.claims[normalizeFelt(CAROL)]).toBeUndefined();
  });

  it("reserves the organizer's registered name", async () => {
    const res = await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "ada"), deps);
    expect(res.status).toBe(409);
    expect((res.body as { code?: string }).code).toBe("NAME_TAKEN");
  });

  it("lets the same address re-claim (or re-case) its own name", async () => {
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob"), deps)).status).toBe(200);
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "BOB", NOW + 1), deps)).status).toBe(200);
    // Unverified first claim, then verified re-claim of the same name by the same address.
    expect((await claimGhost(1, "Dee")).status).toBe(200);
    chain.addAccount(ghost(1), "0x777");
    expect(await claimGhost(1, "Dee", NOW + 1)).toEqual({ status: 200, body: { verified: true } });
  });

  it("refuses an organizer re-register that would take a member's name", async () => {
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob"), deps)).status).toBe(200);
    const fields = { name: "Our susu", homeTimezone: "Africa/Lagos", localTime: "12:00", inviteCodeHash: await sha256Hex(CODE), organizerName: "bob" };
    const td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields, issuedAt: NOW + 5 });
    const res = await handleRegister({ vault: VAULT, ...fields, address: ORG, issuedAt: NOW + 5, signature: signTyped(td, ORG, ORG_KEY) }, deps);
    expect(res.status).toBe(409);
    expect((res.body as { code?: string }).code).toBe("NAME_TAKEN");
  });

  it("surfaces NAME_TAKEN on MetadataError through the in-process client", async () => {
    const client = new InProcessMetadataClient(deps);
    const err = await client.claim(VAULT, await claimBody(BOB, BOB_KEY, "Ada")).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MetadataError);
    expect((err as MetadataError).status).toBe(409);
    expect((err as MetadataError).code).toBe("NAME_TAKEN");
    expect((err as MetadataError).message).toBe("Name already taken in this circle.");
    const other = await client.claim(VAULT, await claimBody(BOB, ORG_KEY, "Zed")).catch((e: unknown) => e);
    expect((other as MetadataError).code).toBeUndefined();
  });

  it("caps live unverified claims lower than the total cap; verified joins still pass", async () => {
    expect(MAX_UNVERIFIED_CLAIMS_PER_CIRCLE).toBeLessThan(MAX_CLAIMS_PER_CIRCLE);
    for (let i = 0; i < MAX_UNVERIFIED_CLAIMS_PER_CIRCLE; i += 1) {
      expect((await claimGhost(i)).status).toBe(200);
    }
    const over = await claimGhost(99);
    expect(over.status).toBe(429);
    expect((await deps.store.get(VAULT))!.claims[ghost(99)]).toBeUndefined();
    // An unverified holder may still refresh its own claim (no new slot).
    expect((await claimGhost(0, "Ghost 0", NOW + 1)).status).toBe(200);
    // A deployed account is never blocked by the unverified cap.
    expect(await handleClaim(VAULT, await claimBody(BOB, BOB_KEY), deps)).toEqual({ status: 200, body: { verified: true } });
  });

  it("expires unverified claims that are never upgraded, frees slot and name, never evicts verified", async () => {
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob"), deps)).status).toBe(200);
    for (let i = 0; i < MAX_UNVERIFIED_CLAIMS_PER_CIRCLE; i += 1) {
      expect((await claimGhost(i, i === 0 ? "Squatter" : `Ghost ${i}`)).status).toBe(200);
    }
    // An unverified claimant cannot take a squatted name (a verified one evicts it: R8 F3).
    expect((await claimGhost(99, "squatter")).status).toBe(409);

    // Just before expiry the cap still holds; hidden from views only after the TTL.
    now = NOW + UNVERIFIED_CLAIM_TTL_SECONDS;
    expect((await claimGhost(50, "x", now)).status).toBe(429);

    now = NOW + UNVERIFIED_CLAIM_TTL_SECONDS + 1;
    const view = await handleView(VAULT, { inviteCode: CODE }, deps);
    const names = (view.body as { claims: Array<{ displayName: string }> }).claims.map((c) => c.displayName).sort();
    expect(names).toEqual(["Ada", "Bob"]);

    // The next write prunes them: name and slots are free again.
    const td = await claimBody(CAROL, CAROL_KEY, "Squatter", now);
    expect(await handleClaim(VAULT, td, deps)).toEqual({ status: 200, body: { verified: true } });
    const record = (await deps.store.get(VAULT))!;
    expect(Object.keys(record.claims).sort()).toEqual([normalizeFelt(ORG), normalizeFelt(BOB), normalizeFelt(CAROL)].sort());
    expect(record.claims[normalizeFelt(BOB)]).toMatchObject({ verified: true, displayName: "Bob" });
    expect((await claimGhost(60, "Fresh", now)).status).toBe(200);
  });
});
