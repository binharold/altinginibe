/**
 * Regression tests for the F2-REV independent review (docs/reviews/F2-app-review.md).
 * Each describe block names the finding it locks in.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeFelt } from "../chain/config";
import { CircleTxError } from "../chain/errors";
import { MemoryInviteKeyring } from "../chain/keyring";
import { withChainGuard } from "../chain/rpc";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { assertChainIdAllowed, SN_MAIN_CHAIN_ID, SN_SEPOLIA_CHAIN_ID } from "../contract/network";
import { formatDeadlineForViewer, formatLocalMonth } from "../dates";
import {
  handleAddInviteCode,
  handleClaim,
  handleRegister,
  handleView,
  MAX_EXTRA_INVITE_CODES,
  type MetadataDeps,
} from "../metadata/handlers";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { JsonFileMetadataStore, MemoryMetadataStore, type MetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { isDevnetAvailable } from "../wallets/devnetWallet";
import {
  CHAIN_ID,
  FakeChain,
  FakeSigner,
  installVault,
  roundInfoFelts,
  signTyped,
  TEST_CONFIG,
  VAULT,
} from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const CAROL = "0xca201";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;

async function registerBody(issuedAt = NOW, name = "Our susu") {
  const fields = {
    name,
    homeTimezone: "Africa/Lagos",
    localTime: "12:00",
    inviteCodeHash: await sha256Hex(CODE),
    organizerName: "Ada",
  };
  const td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields, issuedAt });
  return { vault: VAULT, ...fields, address: ORG, issuedAt, signature: signTyped(td, ORG, ORG_KEY) };
}

async function claimBody(address: string, key: string, displayName: string, issuedAt = NOW, code = CODE) {
  const td = buildCircleActionTypedData({
    chainId: CHAIN_ID,
    action: "claim",
    vault: normalizeFelt(VAULT),
    fields: { displayName, inviteCodeHash: await sha256Hex(code) },
    issuedAt,
  });
  return { inviteCode: code, address, displayName, issuedAt, signature: signTyped(td, address, key) };
}

async function addCodeBody(code: string, issuedAt = NOW, signer = ORG, key = ORG_KEY) {
  const fields = { inviteCodeHash: await sha256Hex(code) };
  const td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "add_code", vault: normalizeFelt(VAULT), fields, issuedAt });
  return { ...fields, address: signer, issuedAt, signature: signTyped(td, signer, key) };
}

function freshChain(): FakeChain {
  const chain = new FakeChain();
  installVault(chain, { organizer: ORG });
  chain.addAccount(ORG, ORG_KEY);
  chain.addAccount(BOB, BOB_KEY);
  return chain;
}

// ---------------------------------------------------------------- F2R-01

describe("F2R-01: the RPC chain id is checked, not only the env flag", () => {
  it("refuses SN_MAIN on every network and requires SN_SEPOLIA for sepolia", () => {
    expect(() => assertChainIdAllowed("sepolia", SN_MAIN_CHAIN_ID)).toThrow(/mainnet/i);
    expect(() => assertChainIdAllowed("devnet", SN_MAIN_CHAIN_ID)).toThrow(/mainnet/i);
    expect(() => assertChainIdAllowed("sepolia", "0x1234")).toThrow(/SN_SEPOLIA/);
    expect(() => assertChainIdAllowed("sepolia", "not-a-felt")).toThrow();
    expect(() => assertChainIdAllowed("sepolia", SN_SEPOLIA_CHAIN_ID)).not.toThrow();
    expect(() => assertChainIdAllowed("devnet", SN_SEPOLIA_CHAIN_ID)).not.toThrow();
  });

  it("makes no read at all when the RPC serves mainnet", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    chain.getChainId = async () => SN_MAIN_CHAIN_ID;
    const guarded = withChainGuard(chain, "sepolia");
    await expect(guarded.callContract({ contractAddress: VAULT, entrypoint: "phase" })).rejects.toThrow(/mainnet/i);
    await expect(guarded.getClassHashAt(VAULT)).rejects.toThrow(/mainnet/i);
    await expect(guarded.waitForTransaction("0x1")).rejects.toThrow(/mainnet/i);
    await expect(guarded.getChainId()).rejects.toThrow(/mainnet/i);
    expect(chain.reads).toHaveLength(0);
  });

  it("passes reads through once the chain id matches and checks it only once", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    let asked = 0;
    chain.getChainId = async () => {
      asked += 1;
      return SN_SEPOLIA_CHAIN_ID;
    };
    const guarded = withChainGuard(chain, "sepolia");
    await guarded.callContract({ contractAddress: VAULT, entrypoint: "phase" });
    await guarded.callContract({ contractAddress: VAULT, entrypoint: "phase" });
    expect(asked).toBe(1);
    expect(chain.reads).toHaveLength(2);
  });

  it("metadata writes fail closed when the server RPC serves mainnet", async () => {
    const chain = freshChain();
    chain.getChainId = async () => SN_MAIN_CHAIN_ID;
    const deps: MetadataDeps = {
      config: TEST_CONFIG,
      rpc: withChainGuard(chain, "devnet"),
      store: new MemoryMetadataStore(),
      now: () => NOW,
    };
    // The pin check swallows the guard error into "Unknown circle"; either way nothing is stored.
    const res = await handleRegister(await registerBody(), deps).catch((e: Error) => ({ status: 500, body: { error: e.message } }));
    expect(res.status).not.toBe(200);
    expect(chain.reads).toHaveLength(0);
    expect(await deps.store.get(VAULT)).toBeNull();
  });

  describe("devnet local wallet", () => {
    const realFetch = globalThis.fetch;
    afterEach(() => {
      globalThis.fetch = realFetch;
    });

    function fakeDevnetNode(chainId: string) {
      globalThis.fetch = vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
        const { method } = JSON.parse(String(init?.body ?? "{}")) as { method: string };
        const result =
          method === "devnet_getConfig" ? { total_accounts: 10 } : method === "starknet_chainId" ? chainId : null;
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200 });
      }) as unknown as typeof fetch;
    }

    it("is refused on a devnet node started with the mainnet chain id", async () => {
      fakeDevnetNode(SN_MAIN_CHAIN_ID);
      expect(await isDevnetAvailable({ network: "devnet", rpcUrl: "http://127.0.0.1:1/rpc" })).toBe(false);
    });

    it("is enabled on a normal devnet node and never on a sepolia build", async () => {
      fakeDevnetNode(SN_SEPOLIA_CHAIN_ID);
      expect(await isDevnetAvailable({ network: "devnet", rpcUrl: "http://127.0.0.1:1/rpc" })).toBe(true);
      expect(await isDevnetAvailable({ network: "sepolia", rpcUrl: "http://127.0.0.1:1/rpc" })).toBe(false);
    });

    it("session.ts reaches the key-handling module only through the devnet-literal dynamic import", () => {
      const src = fs.readFileSync(path.join(__dirname, "..", "wallets", "session.ts"), "utf8");
      expect(src).not.toMatch(/^import\s+\{[^}]*\}\s+from\s+"\.\/devnetWallet"/m);
      expect(src).toMatch(/process\.env\.NEXT_PUBLIC_STARKNET_NETWORK !== "devnet"\) return null;\s*return import\("\.\/devnetWallet"\)/);
    });
  });
});

// ---------------------------------------------------------------- F2R-02

describe("F2R-02: concurrent metadata writes are never lost", () => {
  const tmpDirs: string[] = [];
  afterEach(() => {
    for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });

  function stores(): Array<[string, MetadataStore]> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "f2rev-"));
    tmpDirs.push(dir);
    return [
      ["memory", new MemoryMetadataStore()],
      ["json file", new JsonFileMetadataStore(path.join(dir, "circles.json"))],
    ];
  }

  it.each(stores())("keeps every one of 12 simultaneous claims (%s store)", async (_label, store) => {
    const chain = freshChain();
    const keys = Array.from({ length: 12 }, (_, i) => ({
      address: normalizeFelt(BigInt(0x5000 + i)),
      key: normalizeFelt(BigInt(0x777000 + i)),
    }));
    for (const k of keys) chain.addAccount(k.address, k.key);
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store, now: () => NOW };
    expect((await handleRegister(await registerBody(), deps)).status).toBe(200);

    const bodies = await Promise.all(keys.map((k, i) => claimBody(k.address, k.key, `Member ${i}`)));
    const results = await Promise.all(bodies.map((b) => handleClaim(VAULT, b, deps)));
    expect(results.every((r) => r.status === 200)).toBe(true);

    const record = await store.get(VAULT);
    for (const k of keys) expect(record!.claims[k.address]?.verified).toBe(true);
    // organizer + 12 members
    expect(Object.keys(record!.claims)).toHaveLength(13);
  });

  it("an organizer update racing a claim keeps the claim", async () => {
    const chain = freshChain();
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => NOW };
    await handleRegister(await registerBody(NOW - 5), deps);
    const [update, claim] = await Promise.all([
      handleRegister(await registerBody(NOW, "Renamed susu"), deps),
      handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob"), deps),
    ]);
    expect(update.status).toBe(200);
    expect(claim.status).toBe(200);
    const record = await deps.store.get(VAULT);
    expect(record!.name).toBe("Renamed susu");
    expect(record!.claims[normalizeFelt(BOB)]?.displayName).toBe("Bob");
  });
});

// ---------------------------------------------------------------- F2R-05

describe("F2R-05: signed metadata requests cannot be replayed", () => {
  let deps: MetadataDeps;
  beforeEach(() => {
    deps = { config: TEST_CONFIG, rpc: freshChain(), store: new MemoryMetadataStore(), now: () => NOW };
  });

  it("rejects the same register twice and an older register after a newer one", async () => {
    const older = await registerBody(NOW - 30, "Old name");
    const newer = await registerBody(NOW, "New name");
    expect((await handleRegister(newer, deps)).status).toBe(200);
    expect((await handleRegister(newer, deps)).status).toBe(409);
    expect((await handleRegister(older, deps)).status).toBe(409);
    expect((await deps.store.get(VAULT))!.name).toBe("New name");
  });

  it("rejects a replayed claim but accepts a newer one", async () => {
    await handleRegister(await registerBody(NOW - 60), deps);
    const first = await claimBody(BOB, BOB_KEY, "Bob", NOW - 10);
    expect((await handleClaim(VAULT, first, deps)).status).toBe(200);
    expect((await handleClaim(VAULT, first, deps)).status).toBe(409);
    expect((await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Robert", NOW), deps)).status).toBe(200);
    expect((await deps.store.get(VAULT))!.claims[normalizeFelt(BOB)].displayName).toBe("Robert");
  });
});

// ---------------------------------------------------------------- F2R-03

describe("F2R-03: last payment never resubmits a payment the chain already has", () => {
  const c = BigInt(1_000_000);

  function lastPayerSetup(paid: () => boolean) {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG, phase: 1, contribution: c, currentRound: 1, size: 2 });
    chain.setView(VAULT, "round_info", roundInfoFelts({ recipient: CAROL, requiredPayers: 1, payers: 0, total: BigInt(0) }));
    chain.setView(VAULT, "has_paid", () => [paid() ? "0x1" : "0x0"]);
    const signer = new FakeSigner(BOB, chain);
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: new InProcessMetadataClient({ config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => NOW }),
      keyring: new MemoryInviteKeyring(),
      now: () => NOW,
    });
    return { chain, signer, service };
  }

  it("a lost receipt after inclusion is reported as paid, with no second transaction", async () => {
    let paid = false;
    const { chain, signer, service } = lastPayerSetup(() => paid);
    // The bundle lands (paid flips) but waiting for the receipt fails.
    chain.waitForTransaction = async () => {
      paid = true;
      throw new Error("fetch failed");
    };
    const result = await service.payContribution(VAULT, 1, BOB);
    expect(result.alreadyOnChain).toBe(true);
    expect(result.contribution.paid).toBe(true);
    expect(signer.executed).toHaveLength(1);
    expect(signer.executed[0].map((x) => x.entrypoint)).toEqual(["approve", "contribute", "release_payout"]);
  });

  it("ALREADY_PAID (paid from another device) shows paid and does not retry", async () => {
    const { signer, service } = lastPayerSetup(() => true);
    signer.nextFailure = new Error("execution reverted: 'ALREADY_PAID'");
    const result = await service.payContribution(VAULT, 1, BOB);
    expect(result.alreadyOnChain).toBe(true);
    expect(signer.executed).toHaveLength(0);
  });

  it("errors from the contribution itself are not retried without release", async () => {
    const { signer, service } = lastPayerSetup(() => false);
    signer.nextFailure = new Error("ERC20: insufficient balance");
    await expect(service.payContribution(VAULT, 1, BOB)).rejects.toMatchObject({ key: "INSUFFICIENT_BALANCE" });
    expect(signer.executed).toHaveLength(0);
  });

  it("a release-side revert still retries once without release and charges once", async () => {
    let paid = false;
    const { chain, signer, service } = lastPayerSetup(() => paid);
    signer.nextFailure = new Error("execution reverted: 'TOKEN_FAILED'");
    chain.waitForTransaction = async (hash) => {
      paid = true;
      return { transactionHash: hash, executionStatus: "SUCCEEDED", events: [] };
    };
    const result = await service.payContribution(VAULT, 1, BOB);
    expect(result.alreadyOnChain).toBeUndefined();
    expect(signer.executed).toHaveLength(1);
    expect(signer.executed[0].map((x) => x.entrypoint)).toEqual(["approve", "contribute"]);
    expect(signer.executed[0][0].calldata).toEqual([VAULT, "1000000", "0"]);
  });

  it("if the release-free retry fails and nothing is on chain, the error surfaces", async () => {
    const { chain, signer, service } = lastPayerSetup(() => false);
    signer.nextFailure = new Error("execution reverted: 'NOTHING_OWED'");
    chain.waitForTransaction = async (hash) => ({
      transactionHash: hash,
      executionStatus: "REVERTED",
      revertReason: "execution reverted: 'TOKEN_FAILED'",
      events: [],
    });
    await expect(service.payContribution(VAULT, 1, BOB)).rejects.toBeInstanceOf(CircleTxError);
    expect(signer.executed).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- F2R-04

describe("F2R-04: contract deadlines are rendered in the viewer's zone", () => {
  // 2027-03-01 00:30 in Istanbul (UTC+3) = 2027-02-28 21:30 UTC = 16:30 in New York.
  const deadline = Date.UTC(2027, 1, 28, 21, 30) / 1000;

  it("shows the viewer's local wall time first and the home time only when it differs", () => {
    const v = formatDeadlineForViewer(deadline, "Europe/Istanbul", "America/New_York");
    expect(v.local).toMatch(/Feb 28, 2027/);
    expect(v.local).toMatch(/4:30/);
    expect(v.home).toMatch(/Mar 1, 2027/);
    expect(v.home).toMatch(/12:30/);
    const same = formatDeadlineForViewer(deadline, "Europe/Istanbul", "Europe/Istanbul");
    expect(same.home).toBeNull();
  });

  it("month-end instants map to the month the viewer actually sees (no off-by-one)", () => {
    expect(formatLocalMonth(deadline, "en-US", "America/New_York")).toBe("February");
    expect(formatLocalMonth(deadline, "en-US", "Europe/Istanbul")).toBe("March");
    // Exactly at a UTC month boundary.
    const boundary = Date.UTC(2027, 3, 1, 0, 0) / 1000;
    expect(formatLocalMonth(boundary, "en-US", "UTC")).toBe("April");
    expect(formatLocalMonth(boundary - 1, "en-US", "UTC")).toBe("March");
  });

  it("the home screen no longer renders deadlines in the home zone under a 'your local time' label", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "..", "components", "HomeDashboard.tsx"), "utf8");
    expect(src).not.toMatch(/formatLocalDateTime\(roundDeadline, "en-US", homeTz\)/);
    expect(src).not.toMatch(/formatLocalMonth\(userPayoutDeadline, "en-US", homeTz\)/);
    const panel = fs.readFileSync(path.join(__dirname, "..", "..", "components", "FormingConfirmationPanel.tsx"), "utf8");
    expect(panel).not.toMatch(/formatLocalDateTime\(deadline, "en-US", homeTz\)/);
  });
});

// ---------------------------------------------------------------- F2R-06

describe("F2R-06: organizer can add an invite code from a second device", () => {
  const SECOND = "fedcba9876543210fedcba9876543210";
  let chain: FakeChain;
  let deps: MetadataDeps;
  beforeEach(async () => {
    chain = freshChain();
    deps = { config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => NOW };
    await handleRegister(await registerBody(NOW - 60), deps);
  });

  it("the new code works, the old one keeps working, and claims bind to the code used", async () => {
    expect((await handleAddInviteCode(VAULT, await addCodeBody(SECOND), deps)).status).toBe(200);
    expect((await handleView(VAULT, { inviteCode: SECOND }, deps)).status).toBe(200);
    expect((await handleView(VAULT, { inviteCode: CODE }, deps)).status).toBe(200);
    const claim = await handleClaim(VAULT, await claimBody(BOB, BOB_KEY, "Bob", NOW, SECOND), deps);
    expect(claim).toEqual({ status: 200, body: { verified: true } });
    const record = await deps.store.get(VAULT);
    expect(JSON.stringify(record)).not.toContain(SECOND);
  });

  it("only vault.organizer() can add codes; replay, unknown circles and the cap are refused", async () => {
    expect((await handleAddInviteCode(VAULT, await addCodeBody(SECOND, NOW, BOB, BOB_KEY), deps)).status).toBe(403);
    const forged = await addCodeBody(SECOND, NOW, ORG, BOB_KEY);
    expect((await handleAddInviteCode(VAULT, forged, deps)).status).toBe(401);
    const good = await addCodeBody(SECOND, NOW - 30);
    expect((await handleAddInviteCode(VAULT, good, deps)).status).toBe(200);
    expect((await handleAddInviteCode(VAULT, good, deps)).status).toBe(409);
    for (let i = 1; i < MAX_EXTRA_INVITE_CODES; i += 1) {
      const code = `${"a".repeat(30)}${String(i).padStart(2, "0")}`;
      expect((await handleAddInviteCode(VAULT, await addCodeBody(code, NOW - 30 + i), deps)).status).toBe(200);
    }
    const overCap = await addCodeBody("b".repeat(32), NOW);
    expect((await handleAddInviteCode(VAULT, overCap, deps)).status).toBe(429);

    const empty: MetadataDeps = { ...deps, store: new MemoryMetadataStore() };
    expect((await handleAddInviteCode(VAULT, await addCodeBody(SECOND), empty)).status).toBe(404);
  });

  it("the service creates the code on this device, keeps it local and can share again", async () => {
    const keyring = new MemoryInviteKeyring();
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => new FakeSigner(ORG, chain, ORG_KEY),
      metadata: new InProcessMetadataClient(deps),
      keyring,
      now: () => NOW,
    });
    expect(keyring.get(VAULT)).toBeFalsy();
    const details = await service.addDeviceInviteCode(VAULT);
    const code = keyring.get(VAULT)!;
    expect(code).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
    expect(details.circle.inviteCode).toBe(code);
    expect(details.circle.name).toBe("Our susu");
    expect((await handleView(VAULT, { inviteCode: code }, deps)).status).toBe(200);

    const notOrganizer = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => new FakeSigner(BOB, chain, BOB_KEY),
      metadata: new InProcessMetadataClient(deps),
      keyring: new MemoryInviteKeyring(),
      now: () => NOW,
    });
    await expect(notOrganizer.addDeviceInviteCode(VAULT)).rejects.toMatchObject({ key: "WRONG_ACCOUNT" });
  });

  it("the codes route refuses GET (no listing)", async () => {
    const { GET } = await import("../../app/api/circles/[vault]/codes/route");
    expect((await GET()).status).toBe(405);
  });
});

// ---------------------------------------------------------------- F2R-07

describe("F2R-07: a counterfactual account's name becomes verified after request_join", () => {
  it("re-signs the claim once the join transaction has deployed the account", async () => {
    const chain = freshChain();
    const NEW = "0x7e57";
    const NEW_KEY = "0x7e575eed";
    const store = new MemoryMetadataStore();
    let clock = NOW;
    const now = () => (clock += 1);
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store, now: () => clock };
    await handleRegister(await registerBody(NOW - 60), deps);
    // request_join deploys the account (Cartridge/Starkzap counterfactual accounts).
    const signer = new FakeSigner(NEW, chain, NEW_KEY, () => chain.addAccount(NEW, NEW_KEY));
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, CODE);
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: new InProcessMetadataClient(deps),
      keyring,
      now,
    });
    await service.requestJoin(VAULT, { address: NEW, displayName: "Newcomer" });
    // XCF-6 (round 5): the post-join name re-claim runs detached; wait for it here.
    await service.pendingNameReclaimForTests();
    expect(signer.executed.map((c) => c[0].entrypoint)).toEqual(["request_join"]);
    const claim = (await store.get(VAULT))!.claims[normalizeFelt(NEW)];
    expect(claim).toMatchObject({ displayName: "Newcomer", verified: true, source: "signature" });
  });
});

// ---------------------------------------------------------------- F2R-08

describe("F2R-08: invite codes only come from a CSPRNG", () => {
  it("throws instead of using Math.random when crypto.getRandomValues is missing", async () => {
    const { generateInviteCode } = await import("../mock");
    expect(generateInviteCode()).toMatch(/^[0-9a-f]{32}$/);
    const spy = vi.spyOn(Math, "random");
    vi.stubGlobal("crypto", undefined);
    try {
      expect(() => generateInviteCode()).toThrow(/secure random/);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      spy.mockRestore();
    }
  });
});
