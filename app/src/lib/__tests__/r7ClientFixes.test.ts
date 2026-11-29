/**
 * R7 client leftovers:
 * - X-7: verified display-name re-claim with backoff, and once on circle load.
 * - D-8: real helpers live in circleRules.ts; production code never imports mock.ts.
 * - X-3: the paymaster per-instance limiter keys IPv6 per /64 and ::ffff:IPv4 as IPv4.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateInviteCode } from "../circleRules";
import { normalizeFelt } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import {
  MemoryDisplayNameStore,
  StarknetCircleService,
  VERIFIED_RECLAIM_DELAYS_MS,
  type DisplayNameStore,
} from "../chain/starknetCircleService";
import { FIXTURE_FACTORY_ADDRESS, FIXTURE_MOCK_USDC_ADDRESS } from "../contract/network";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import {
  MetadataError,
  type CircleMetadataClient,
  type ClaimBody,
} from "../metadata/types";
import { handlePaymasterPost } from "../paymasterHandler";
import { InMemoryRateLimiter, type PaymasterPolicyDeps } from "../paymasterPolicy";
import type { CircleDetails, Member } from "../types";
import {
  CHAIN_ID,
  FakeChain,
  FakeSigner,
  installVault,
  signTyped,
  TEST_CONFIG,
  VAULT,
} from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x1111";
const BOB = "0xb0b";
const BOB_KEY = "0x2222";
const NOW = 1_900_000_000;
const INVITE = "f00dfacecafebeef0123456789abcdef";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ------------------------------------------------------------------ helpers

type ClaimFn = (vault: string, body: ClaimBody) => Promise<{ verified: boolean }>;

function stubMetadata(claim: ClaimFn): CircleMetadataClient & { claim: ReturnType<typeof vi.fn> } {
  const fail = async () => {
    throw new Error("not used in this test");
  };
  return {
    register: fail,
    view: fail,
    addInviteCode: fail,
    claim: vi.fn(claim),
  } as unknown as CircleMetadataClient & { claim: ReturnType<typeof vi.fn> };
}

function stubService(
  claim: ClaimFn,
  opts: { chain?: FakeChain; signer?: FakeSigner | null; displayNames?: DisplayNameStore } = {}
) {
  const chain = opts.chain ?? new FakeChain();
  const signer = opts.signer === undefined ? new FakeSigner(BOB, chain, BOB_KEY) : opts.signer;
  const keyring = new MemoryInviteKeyring();
  keyring.set(VAULT, INVITE);
  const metadata = stubMetadata(claim);
  const sleeps: number[] = [];
  const warnings: string[] = [];
  const service = new StarknetCircleService({
    config: TEST_CONFIG,
    rpc: chain,
    getSigner: () => signer,
    metadata,
    keyring,
    now: () => NOW,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    displayNames: opts.displayNames,
    warn: (m) => warnings.push(m),
  });
  return { service, metadata, sleeps, warnings, chain, keyring };
}

/** Claim answers in order; the last one repeats. */
function scripted(...answers: Array<{ verified: boolean } | Error>): ClaimFn {
  let i = 0;
  return async () => {
    const answer = answers[Math.min(i, answers.length - 1)];
    i += 1;
    if (answer instanceof Error) throw answer;
    return answer;
  };
}

function details(member: Partial<Member> | null, metadataAvailable = true): CircleDetails {
  const members: Member[] = member
    ? [
        {
          address: normalizeFelt(BOB),
          displayName: "0xb0b…",
          status: "approved",
          confirmedOrderVersion: 0,
          exitEffectiveRound: 0,
          ...member,
        } as Member,
      ]
    : [];
  return {
    circle: { vaultAddress: normalizeFelt(VAULT), metadataAvailable } as CircleDetails["circle"],
    members,
    contributions: [],
    rounds: [],
  } as unknown as CircleDetails;
}

// ------------------------------------------------------------------ X-7 retry

describe("R7 X-7: verified re-claim after request_join retries with backoff", () => {
  it("uses about 1 s / 3 s / 9 s waits", () => {
    expect(VERIFIED_RECLAIM_DELAYS_MS).toEqual([1_000, 3_000, 9_000]);
  });

  it("succeeds on the 2nd try after a 503", async () => {
    const { service, metadata, sleeps, warnings } = stubService(
      scripted(new MetadataError(503, "Signature check unavailable"), { verified: true })
    );
    const outcome = await service.reclaimVerifiedName(VAULT, "Bob");
    expect(outcome).toEqual({ status: "verified", attempts: 2 });
    expect(metadata.claim).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([1_000, 3_000]);
    expect(warnings).toEqual([]);
  });

  it("succeeds on the 2nd try after a network error (fetch TypeError) or a 429", async () => {
    for (const first of [new TypeError("Failed to fetch"), new MetadataError(429, "Too many")]) {
      const { service, metadata } = stubService(scripted(first, { verified: true }));
      expect(await service.reclaimVerifiedName(VAULT, "Bob")).toEqual({
        status: "verified",
        attempts: 2,
      });
      expect(metadata.claim).toHaveBeenCalledTimes(2);
    }
  });

  it("retries a still-unverified answer (RPC lag right after deploy)", async () => {
    const { service, metadata } = stubService(scripted({ verified: false }, { verified: true }));
    expect(await service.reclaimVerifiedName(VAULT, "Bob")).toEqual({
      status: "verified",
      attempts: 2,
    });
    expect(metadata.claim).toHaveBeenCalledTimes(2);
  });

  it("gives up after 3 tries, records the outcome and warns once", async () => {
    const { service, metadata, sleeps, warnings } = stubService(
      scripted(new MetadataError(502, "Bad gateway"))
    );
    const outcome = await service.reclaimVerifiedName(VAULT, "Bob");
    expect(outcome).toEqual({ status: "failed", attempts: 3, reason: "http", httpStatus: 502 });
    expect(metadata.claim).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([1_000, 3_000, 9_000]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("failed after 3 attempt(s)");
    expect(warnings[0]).toContain("HTTP 502");
  });

  it.each([400, 401, 403, 409, 413])("does not retry on HTTP %i", async (status) => {
    const { service, metadata, sleeps, warnings } = stubService(
      scripted(new MetadataError(status, "No"), { verified: true })
    );
    const outcome = await service.reclaimVerifiedName(VAULT, "Bob");
    expect(outcome).toEqual({ status: "failed", attempts: 1, reason: "http", httpStatus: status });
    expect(metadata.claim).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([1_000]);
    expect(warnings).toHaveLength(1);
  });

  it("does not retry a rejected signature or a missing invite code", async () => {
    const { service, metadata, keyring } = stubService(scripted({ verified: true }));
    const signer = new FakeSigner(BOB, new FakeChain(), BOB_KEY);
    vi.spyOn(signer, "signTypedData").mockRejectedValue(new Error("User rejected"));
    const rejecting = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: new FakeChain(),
      getSigner: () => signer,
      metadata,
      keyring,
      now: () => NOW,
      sleep: async () => undefined,
      warn: () => undefined,
    });
    expect(await rejecting.reclaimVerifiedName(VAULT, "Bob")).toMatchObject({
      status: "failed",
      attempts: 1,
      reason: "other",
    });
    expect(await service.reclaimVerifiedName("0x999", "Bob")).toMatchObject({
      status: "failed",
      attempts: 1,
      reason: "other",
    });
    expect(metadata.claim).not.toHaveBeenCalled();
  });

  it("requestJoin still returns when every re-claim fails, and the log never has the invite code", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG, roster: [ORG] });
    chain.addAccount(ORG, ORG_KEY);
    const signer = new FakeSigner(BOB, chain, BOB_KEY, () => chain.addAccount(BOB, BOB_KEY));
    // The server echoes the code in its error text: it must still not reach the log.
    const echo = new MetadataError(503, `upstream said ${INVITE}`);
    const { service, metadata, warnings } = stubService(
      scripted({ verified: false }, echo),
      { chain, signer }
    );
    // readDetails needs a metadata view; none is fine (null = metadata unavailable).
    (metadata as unknown as { view: () => Promise<null> }).view = async () => null;
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const result = await service.requestJoin(VAULT, { address: BOB, displayName: "Bob" });
    expect(result.circle.vaultAddress).toBe(normalizeFelt(VAULT));
    expect(metadata.claim).toHaveBeenCalledTimes(1 + 3);
    expect(warnings).toHaveLength(1);
    for (const line of [...warnings, ...consoleWarn.mock.calls.flat().map(String)]) {
      expect(line).not.toContain(INVITE);
      expect(line).not.toContain(await sha256Hex(INVITE));
    }
  });

  it("the default logger is console.warn and also leaves the invite code out", async () => {
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, INVITE);
    const chain = new FakeChain();
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => new FakeSigner(BOB, chain, BOB_KEY),
      metadata: stubMetadata(scripted(new MetadataError(500, INVITE))),
      keyring,
      now: () => NOW,
      sleep: async () => undefined,
    });
    await service.reclaimVerifiedName(VAULT, "Bob");
    expect(consoleWarn).toHaveBeenCalledTimes(1);
    expect(consoleWarn.mock.calls.flat().join(" ")).not.toContain(INVITE);
  });
});

// ------------------------------------------------------------------ X-7 on load

describe("R7 X-7: re-claim once on circle load", () => {
  function deployedChain(): FakeChain {
    const chain = new FakeChain();
    chain.addAccount(BOB, BOB_KEY);
    return chain;
  }

  function withStoredName(name = "Bob"): MemoryDisplayNameStore {
    const store = new MemoryDisplayNameStore();
    store.set(VAULT, BOB, name);
    return store;
  }

  it("re-claims when deployed and the claim is missing (stored name, no backoff loop)", async () => {
    const { service, metadata, sleeps } = stubService(scripted({ verified: true }), {
      chain: deployedChain(),
      displayNames: withStoredName("Bobby"),
    });
    const outcome = await service.reclaimOnLoad(details({ claimMatched: false }));
    expect(outcome).toEqual({ status: "verified", attempts: 1 });
    expect(metadata.claim).toHaveBeenCalledTimes(1);
    expect(metadata.claim.mock.calls[0][1].displayName).toBe("Bobby");
    expect(sleeps).toEqual([0]);
  });

  it("re-claims when deployed and the claim is unverified, falling back to the server's name", async () => {
    const { service, metadata } = stubService(scripted({ verified: true }), {
      chain: deployedChain(),
    });
    await service.reclaimOnLoad(
      details({ claimMatched: true, nameVerified: false, displayName: "Bob S" })
    );
    expect(metadata.claim).toHaveBeenCalledTimes(1);
    expect(metadata.claim.mock.calls[0][1].displayName).toBe("Bob S");
  });

  it("does nothing when the claim is already verified", async () => {
    const { service, metadata } = stubService(scripted({ verified: true }), {
      chain: deployedChain(),
      displayNames: withStoredName(),
    });
    expect(
      await service.reclaimOnLoad(details({ claimMatched: true, nameVerified: true }))
    ).toBeNull();
    expect(metadata.claim).not.toHaveBeenCalled();
  });

  it("does nothing when the account is not deployed or the deploy check fails", async () => {
    const notDeployed = stubService(scripted({ verified: true }), {
      displayNames: withStoredName(),
    });
    expect(await notDeployed.service.reclaimOnLoad(details({ claimMatched: false }))).toBeNull();
    expect(notDeployed.metadata.claim).not.toHaveBeenCalled();

    const chain = new FakeChain();
    vi.spyOn(chain, "getClassHashAt").mockRejectedValue(new Error("RPC down"));
    const rpcDown = stubService(scripted({ verified: true }), {
      chain,
      displayNames: withStoredName(),
    });
    expect(await rpcDown.service.reclaimOnLoad(details({ claimMatched: false }))).toBeNull();
    expect(rpcDown.metadata.claim).not.toHaveBeenCalled();
  });

  it("skips non-members, missing signer, unavailable metadata, missing invite code or no name", async () => {
    const run = async (
      d: CircleDetails,
      opts: Parameters<typeof stubService>[1] = {},
      clearCode = false
    ) => {
      const s = stubService(scripted({ verified: true }), {
        chain: deployedChain(),
        displayNames: withStoredName(),
        ...opts,
      });
      if (clearCode) s.keyring.set(VAULT, "");
      expect(await s.service.reclaimOnLoad(d)).toBeNull();
      expect(s.metadata.claim).not.toHaveBeenCalled();
    };
    await run(details(null));
    await run(details({ claimMatched: false }), { signer: null });
    await run(details({ claimMatched: false }, false));
    await run(details({ claimMatched: false }), {}, true);
    await run(details({ claimMatched: false }), { displayNames: new MemoryDisplayNameStore() });
  });

  it("runs at most once per circle per page load, even if it fails", async () => {
    const { service, metadata } = stubService(scripted(new MetadataError(503, "down")), {
      chain: deployedChain(),
      displayNames: withStoredName(),
    });
    const d = details({ claimMatched: false });
    expect(await service.reclaimOnLoad(d)).toMatchObject({ status: "failed", attempts: 1 });
    expect(await service.reclaimOnLoad(d)).toBeNull();
    expect(await service.reclaimOnLoad(d)).toBeNull();
    expect(metadata.claim).toHaveBeenCalledTimes(1);
  });

  it("claimName stores the name on the device, never the invite code", async () => {
    const names = new MemoryDisplayNameStore();
    const set = vi.spyOn(names, "set");
    const { service } = stubService(scripted({ verified: true }), { displayNames: names });
    await service.claimName(VAULT, "  Bob  ");
    expect(set).toHaveBeenCalledWith(VAULT, BOB, "Bob");
    expect(JSON.stringify(set.mock.calls)).not.toContain(INVITE);
    expect(names.get(VAULT, BOB)).toBe("Bob");
  });

  it("end to end: getCircle upgrades an expired-risk unverified claim once the account is deployed", async () => {
    const chain = new FakeChain();
    chain.addAccount(ORG, ORG_KEY);
    installVault(chain, { organizer: ORG, roster: [ORG, BOB] });
    const store = new MemoryMetadataStore();
    const metadata = () =>
      new InProcessMetadataClient({ config: TEST_CONFIG, rpc: chain, store, now: () => NOW });
    const fields = {
      name: "Load Circle",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(INVITE),
      organizerName: "Alice",
    };
    const td = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "register",
      vault: VAULT,
      fields,
      issuedAt: NOW - 5,
    });
    await metadata().register({
      vault: VAULT,
      ...fields,
      address: normalizeFelt(ORG),
      issuedAt: NOW - 5,
      signature: signTyped(td, ORG, ORG_KEY),
    });

    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, INVITE);
    const bob = new FakeSigner(BOB, chain, BOB_KEY);
    let clock = NOW;
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => bob,
      metadata: metadata(),
      keyring,
      now: () => clock,
      sleep: async () => undefined,
      displayNames: new MemoryDisplayNameStore(),
      warn: () => undefined,
    });
    // Bob claims while his account is still counterfactual: stored unverified.
    expect(await service.claimName(VAULT, "Bob")).toEqual({ verified: false });
    // He is deployed later (e.g. by request_join from another tab), then opens the circle.
    chain.addAccount(BOB, BOB_KEY);
    clock += 2;
    const reclaim = vi.spyOn(service, "reclaimOnLoad");
    await service.getCircle(VAULT);
    expect(reclaim).toHaveBeenCalledTimes(1);
    await reclaim.mock.results[0].value;
    const claim = (await store.get(VAULT))?.claims[normalizeFelt(BOB)];
    expect(claim).toMatchObject({ displayName: "Bob", verified: true, source: "signature" });
    // A second load does not sign again.
    const sign = vi.spyOn(bob, "signTypedData");
    await service.getCircle(VAULT);
    await reclaim.mock.results[1].value;
    expect(sign).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------ D-8

const SRC_ROOT = join(__dirname, "..", "..");

function productionSources(dir = SRC_ROOT): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "__tests__") continue;
      out.push(...productionSources(full));
    } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

/** Static imports, re-exports and require() of the mock module ('./mock', '../mock', '@/lib/mock'). */
const STATIC_MOCK_IMPORT =
  /(?:\bfrom\s*|\brequire\s*\(\s*|^\s*import\s*)["'](?:\.{1,2}\/(?:\.\.\/)*(?:lib\/)?mock|@\/lib\/mock)["']/m;
const DYNAMIC_MOCK_IMPORT = /\bimport\s*\(\s*["'](?:\.{1,2}\/(?:\.\.\/)*(?:lib\/)?mock|@\/lib\/mock)["']/;

/** Modules allowed to reach the mock service by design. */
const MOCK_OWNERS = new Set(["lib/mock.ts", "lib/services.ts"]);
/** Lazy import of the mock-mode store, only on the mock-mode path (R7 D-8). */
const LAZY_MOCK_IMPORTERS = new Set(["lib/paymasterHandler.ts"]);
/**
 * Not this worker's files (R7 round 3 file split). They import moved helpers through
 * mock.ts's re-export, or the mock-only DEFAULT_CIRCLE_ID; listed in
 * docs/notes/r7-client-fixes.md under "Changes needed outside my files". The test fails
 * when one of them stops importing mock.ts, so the list can only shrink.
 */
const PENDING_IMPORTERS = new Set([
  "lib/metadata/handlers.ts",
  "app/join/[id]/page.tsx",
  "app/create/page.tsx",
  "components/FormingConfirmationPanel.tsx",
  "components/HomeDashboard.tsx",
  "components/InviteView.tsx",
]);

describe("R7 D-8: production code does not import the mock module", () => {
  const files = productionSources().map((f) => ({
    rel: relative(SRC_ROOT, f).split(sep).join("/"),
    text: readFileSync(f, "utf8"),
  }));

  it("finds the production sources", () => {
    expect(files.some((f) => f.rel === "lib/chain/starknetCircleService.ts")).toBe(true);
    expect(files.some((f) => f.rel.includes("__tests__"))).toBe(false);
  });

  it("the import pattern catches every form", () => {
    for (const line of [
      'import { x } from "./mock";',
      "import { x } from '../mock';",
      'import { x } from "../../mock";',
      'export { x } from "./mock";',
      'import "./mock";',
      'const m = require("../mock");',
      'import { x } from "@/lib/mock";',
    ]) {
      expect(STATIC_MOCK_IMPORT.test(line), line).toBe(true);
    }
    expect(DYNAMIC_MOCK_IMPORT.test('await import("./mock")')).toBe(true);
    for (const line of [
      'import { x } from "./mockups";',
      'import { x } from "./circleRules";',
      'import { x } from "../wallets/mockWallet";',
    ]) {
      expect(STATIC_MOCK_IMPORT.test(line), line).toBe(false);
    }
  });

  it("no static import of mock.ts outside mock.ts, services.ts and the pending list", () => {
    const offenders = files
      .filter((f) => !MOCK_OWNERS.has(f.rel) && !PENDING_IMPORTERS.has(f.rel))
      .filter((f) => STATIC_MOCK_IMPORT.test(f.text))
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it("dynamic import of mock.ts only in the lazy mock-mode path", () => {
    const offenders = files
      .filter((f) => !MOCK_OWNERS.has(f.rel) && !LAZY_MOCK_IMPORTERS.has(f.rel))
      .filter((f) => DYNAMIC_MOCK_IMPORT.test(f.text))
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it("the chain service and paymaster handler have no static mock import", () => {
    for (const rel of ["lib/chain/starknetCircleService.ts", "lib/paymasterHandler.ts"]) {
      const f = files.find((x) => x.rel === rel);
      expect(f, rel).toBeDefined();
      expect(STATIC_MOCK_IMPORT.test(f!.text), rel).toBe(false);
    }
  });

  it("every pending importer still exists and still imports mock.ts (list only shrinks)", () => {
    for (const rel of PENDING_IMPORTERS) {
      const f = files.find((x) => x.rel === rel);
      expect(f, rel).toBeDefined();
      expect(STATIC_MOCK_IMPORT.test(f!.text), `${rel}: remove it from PENDING_IMPORTERS`).toBe(
        true
      );
    }
  });

  it("mock.ts re-exports the same helper objects as circleRules.ts", async () => {
    const mock = await import("../mock");
    const rules = await import("../circleRules");
    for (const name of [
      "generateInviteCode",
      "validateCircleName",
      "extractInviteCodeFromHash",
      "canStartCircle",
      "getMemberArrears",
      "canMemberLeave",
      "MAX_CIRCLE_NAME_LENGTH",
    ] as const) {
      expect(mock[name], name).toBe(rules[name]);
    }
  });

  it("paymasterHandler mock-mode policy deps still read the mock store lazily", async () => {
    const { getDefaultPolicyDeps } = await import("../paymasterHandler");
    const { DEFAULT_VAULT_ADDRESS } = await import("../mock");
    const deps = getDefaultPolicyDeps({ NEXT_PUBLIC_WALLET_MODE: "mock" });
    expect(await deps.isCircle(DEFAULT_VAULT_ADDRESS)).toBe(true);
    expect(await deps.isCircle("0x123")).toBe(false);
    expect(await deps.getVaultContribution(DEFAULT_VAULT_ADDRESS)).toBeGreaterThan(BigInt(0));
  });
});

describe("R7 D-8: generateInviteCode uses crypto randomness", () => {
  it("returns 32 hex chars from crypto.getRandomValues, never Math.random", () => {
    const rv = vi.spyOn(globalThis.crypto, "getRandomValues");
    const mr = vi.spyOn(Math, "random");
    const a = generateInviteCode();
    const b = generateInviteCode();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).not.toBe(b);
    expect(rv).toHaveBeenCalledTimes(2);
    expect((rv.mock.calls[0][0] as Uint8Array).length).toBe(16);
    expect(mr).not.toHaveBeenCalled();
  });

  it("throws instead of falling back when crypto is missing", () => {
    vi.stubGlobal("crypto", undefined);
    expect(() => generateInviteCode()).toThrow(/cryptographically secure/);
  });

  it("circleRules.ts has no Math.random", () => {
    const text = readFileSync(join(SRC_ROOT, "lib", "circleRules.ts"), "utf8");
    expect(text).not.toMatch(/Math\.random/);
  });
});

// ------------------------------------------------------------------ X-3

class RecordingLimiter extends InMemoryRateLimiter {
  readonly keys: string[] = [];
  override check(key: string, nowMs?: number): boolean {
    this.keys.push(key);
    return super.check(key, nowMs);
  }
}

describe("R7 X-3: paymaster per-instance limiter buckets", () => {
  const deps: PaymasterPolicyDeps = {
    factoryAddress: FIXTURE_FACTORY_ADDRESS,
    usdcTokenAddress: FIXTURE_MOCK_USDC_ADDRESS,
    isCircle: async () => false,
    getVaultContribution: async () => null,
  };
  const vercel = { VERCEL: "1" };

  async function post(limiter: InMemoryRateLimiter, ip: string) {
    const req = new Request("http://localhost/api/paymaster", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: "{}",
    });
    return handlePaymasterPost(req, deps, limiter, vercel, new InMemoryRateLimiter(1_000));
  }

  it("keys IPv6 clients per /64", async () => {
    const limiter = new RecordingLimiter();
    await post(limiter, "2001:db8:1:2:aaaa::1");
    await post(limiter, "2001:db8:1:2:ffff:ffff:ffff:ffff");
    await post(limiter, "2001:db8:1:3::1");
    expect(limiter.keys).toEqual(["2001:db8:1:2::/64", "2001:db8:1:2::/64", "2001:db8:1:3::/64"]);
  });

  it("keys ::ffff:a.b.c.d as the IPv4 address", async () => {
    const limiter = new RecordingLimiter();
    await post(limiter, "::ffff:198.51.100.7");
    await post(limiter, "198.51.100.7");
    expect(limiter.keys).toEqual(["198.51.100.7", "198.51.100.7"]);
  });

  it("addresses in one /64 share the per-instance limit (429)", async () => {
    const limiter = new InMemoryRateLimiter(2, 60_000);
    expect((await post(limiter, "2001:db8::1")).status).not.toBe(429);
    expect((await post(limiter, "2001:db8::2")).status).not.toBe(429);
    expect((await post(limiter, "2001:db8::3")).status).toBe(429);
    // A different /64 still has its own budget.
    expect((await post(limiter, "2001:db8:0:1::1")).status).not.toBe(429);
  });
});
