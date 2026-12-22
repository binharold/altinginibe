/**
 * R7 client leftovers:
 * - X-7: verified display-name re-claim with backoff after request_join. The load-time
 *   re-claim was removed in round 5 (XCF-2): a circle read never asks for a signature.
 * - D-8: real helpers live in circleRules.ts; production code never imports mock.ts.
 * - X-3: the paymaster per-instance limiter keys IPv6 per /64 and ::ffff:IPv4 as IPv4.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateInviteCode } from "../circleRules";
import { normalizeFelt } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import {
  LocalStorageDisplayNameStore,
  MAX_STORED_DISPLAY_NAMES,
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
  MetadataTransportError,
  type CircleMetadataClient,
  type ClaimBody,
} from "../metadata/types";
import { handlePaymasterPost } from "../paymasterHandler";
import { InMemoryRateLimiter, type PaymasterPolicyDeps } from "../paymasterPolicy";
import {
  CHAIN_ID,
  FakeChain,
  FakeSigner,
  installVault,
  signTyped,
  TEST_CONFIG,
  VAULT,
} from "./fakeChain";
import { NETLIFY_ENV, netlifyEdgeHeaders } from "./fixtures/netlify";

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

// ------------------------------------------------------------------ X-7 retry

describe("R7 X-7: verified re-claim after request_join retries with backoff", () => {
  it("uses about 2 s / 5 s / 12 s / 25 s waits (R8 round 3 F2)", () => {
    expect(VERIFIED_RECLAIM_DELAYS_MS).toEqual([2_000, 5_000, 12_000, 25_000]);
  });

  it("succeeds on the 2nd try after a 503", async () => {
    const { service, metadata, sleeps, warnings } = stubService(
      scripted(new MetadataError(503, "Signature check unavailable"), { verified: true })
    );
    const outcome = await service.reclaimVerifiedName(VAULT, "Bob");
    expect(outcome).toEqual({ status: "verified", attempts: 2 });
    expect(metadata.claim).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([2_000, 5_000]);
    expect(warnings).toEqual([]);
  });

  it("succeeds on the 2nd try after a network error (tagged fetch failure) or a 429", async () => {
    const network = new MetadataTransportError(undefined, { cause: new TypeError("Failed to fetch") });
    for (const first of [network, new MetadataError(429, "Too many")]) {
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

  it("gives up after 4 tries, records the outcome and warns once", async () => {
    const { service, metadata, sleeps, warnings } = stubService(
      scripted(new MetadataError(502, "Bad gateway"))
    );
    const outcome = await service.reclaimVerifiedName(VAULT, "Bob");
    expect(outcome).toEqual({ status: "failed", attempts: 4, reason: "http", httpStatus: 502 });
    expect(metadata.claim).toHaveBeenCalledTimes(4);
    expect(sleeps).toEqual([2_000, 5_000, 12_000, 25_000]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("failed after 4 attempt(s)");
    expect(warnings[0]).toContain("HTTP 502");
  });

  it.each([400, 401, 403, 409, 413])("does not retry on HTTP %i", async (status) => {
    const { service, metadata, sleeps, warnings } = stubService(
      scripted(new MetadataError(status, "No"), { verified: true })
    );
    const outcome = await service.reclaimVerifiedName(VAULT, "Bob");
    expect(outcome).toEqual({ status: "failed", attempts: 1, reason: "http", httpStatus: status });
    expect(metadata.claim).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([2_000]);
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
    // XCF-6: the re-claim runs detached after the join resolved.
    await service.pendingNameReclaimForTests();
    expect(metadata.claim).toHaveBeenCalledTimes(1 + VERIFIED_RECLAIM_DELAYS_MS.length);
    expect(warnings).toHaveLength(1);
    for (const line of [...warnings, ...consoleWarn.mock.calls.flat().map(String)]) {
      expect(line).not.toContain(INVITE);
      expect(line).not.toContain(await sha256Hex(INVITE));
    }
  });

  it("2026-12-04 F-C: a full unverified-claim cap does not block the join; the verified name follows", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG, roster: [ORG] });
    chain.addAccount(ORG, ORG_KEY);
    const signer = new FakeSigner(BOB, chain, BOB_KEY, () => chain.addAccount(BOB, BOB_KEY));
    const capFull = new MetadataError(429, "Too many pending unverified claims for this circle.", "UNVERIFIED_CAP");
    const { service, metadata } = stubService(scripted(capFull, { verified: true }), { chain, signer });
    (metadata as unknown as { view: () => Promise<null> }).view = async () => null;
    const result = await service.requestJoin(VAULT, { address: BOB, displayName: "Bob" });
    expect(result.circle.vaultAddress).toBe(normalizeFelt(VAULT));
    await service.pendingNameReclaimForTests();
    expect(metadata.claim).toHaveBeenCalledTimes(2);
  });

  it("2026-12-04 F-C: an ordinary 429 (rate limit, no code) still stops the join", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG, roster: [ORG] });
    chain.addAccount(ORG, ORG_KEY);
    const signer = new FakeSigner(BOB, chain, BOB_KEY, () => chain.addAccount(BOB, BOB_KEY));
    const limited = new MetadataError(429, "Too many requests.", undefined, 30);
    const { service, metadata } = stubService(scripted(limited), { chain, signer });
    (metadata as unknown as { view: () => Promise<null> }).view = async () => null;
    await expect(service.requestJoin(VAULT, { address: BOB, displayName: "Bob" })).rejects.toBe(limited);
    expect(signer.executed).toHaveLength(0);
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

// ------------------------------------------------------------------ XCF-2: loads never sign

describe("R7 X-7 / XCF-2: a circle load never re-claims the name", () => {
  it("claimName stores the name on the device, never the invite code", async () => {
    const names = new MemoryDisplayNameStore();
    const set = vi.spyOn(names, "set");
    const { service } = stubService(scripted({ verified: true }), { displayNames: names });
    await service.claimName(VAULT, "  Bob  ");
    expect(set).toHaveBeenCalledWith(VAULT, BOB, "Bob");
    expect(JSON.stringify(set.mock.calls)).not.toContain(INVITE);
    expect(names.get(VAULT, BOB)).toBe("Bob");
  });

  it("end to end: getCircle leaves an unverified claim unverified and never signs (XCF-2)", async () => {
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
    const sign = vi.spyOn(bob, "signTypedData");
    await service.getCircle(VAULT);
    await service.getCircle(VAULT);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sign).not.toHaveBeenCalled();
    const claim = (await store.get(VAULT))?.claims[normalizeFelt(BOB)];
    expect(claim).toMatchObject({ displayName: "Bob", verified: false });
  });
});

// ------------------------------------------------------------------ XCF-7

describe("R7 XCF-7: display-name store enforces cap and hydration validation", () => {
  function addr(n: number): string {
    return `0x${(0x1000 + n).toString(16)}`;
  }

  function makeFakeStorage() {
    const map = new Map<string, string>();
    return {
      map,
      storage: {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
          map.set(k, v);
        },
        removeItem: (k: string) => {
          map.delete(k);
        },
        clear: () => map.clear(),
        key: (i: number) => [...map.keys()][i] ?? null,
        get length() {
          return map.size;
        },
      },
    };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("MemoryDisplayNameStore evicts the oldest entry immediately on the 101st insert", () => {
    const store = new MemoryDisplayNameStore();
    for (let i = 1; i <= MAX_STORED_DISPLAY_NAMES + 1; i += 1) {
      store.set(addr(i), addr(10_000 + i), `Member ${i}`);
    }
    expect(store.get(addr(1), addr(10_001))).toBeNull();
    expect(store.get(addr(2), addr(10_002))).toBe("Member 2");
    expect(store.get(addr(101), addr(10_101))).toBe("Member 101");
  });

  it("LocalStorageDisplayNameStore trims 101 entries on insert and on hydration, and rejects malformed data", () => {
    const { map, storage } = makeFakeStorage();
    vi.stubGlobal("window", { localStorage: storage });

    // 1. Insert 101 entries through the store: oldest evicted immediately, no invite material written.
    const store = new LocalStorageDisplayNameStore("devnet:0xfac");
    for (let i = 1; i <= MAX_STORED_DISPLAY_NAMES + 1; i += 1) {
      store.set(addr(i), addr(20_000 + i), `User ${i}`);
    }
    expect(store.get(addr(1), addr(20_001))).toBeNull();
    expect(store.get(addr(2), addr(20_002))).toBe("User 2");
    expect(store.get(addr(101), addr(20_101))).toBe("User 101");

    const rawPersisted = [...map.values()][0] ?? "";
    expect(rawPersisted).not.toContain("invite");
    expect(Object.keys(JSON.parse(rawPersisted))).toHaveLength(MAX_STORED_DISPLAY_NAMES);

    // 2. Hydrate from storage containing 101 valid entries + malformed keys/values.
    const storageKey = [...map.keys()][0];
    const seeded: Record<string, unknown> = {
      "not-an-address": "Bad Key",
      "0x1": "Missing Separator",
      "0x1|0x2|0x3": "Too Many Parts",
      "0x123|0x456": "https://evil.example/phish",
      "0x124|0x457": "   ",
      "0x125|0x458": 42,
      "0x126|0x459": "0xabcdef123456",
      "0x127|0x45a": "A".repeat(80),
      "0x128|0x45b": "Alice\u202eSpoof",
    };
    for (let i = 1; i <= MAX_STORED_DISPLAY_NAMES + 1; i += 1) {
      seeded[`${normalizeFelt(addr(i))}|${normalizeFelt(addr(30_000 + i))}`] = `Hydrated ${i}`;
    }
    map.set(storageKey, JSON.stringify(seeded));

    const hydrated = new LocalStorageDisplayNameStore("devnet:0xfac");
    // Oldest of the 101 valid hydrated entries is immediately unavailable.
    expect(hydrated.get(addr(1), addr(30_001))).toBeNull();
    expect(hydrated.get(addr(2), addr(30_002))).toBe("Hydrated 2");
    expect(hydrated.get(addr(101), addr(30_101))).toBe("Hydrated 101");
    // All malformed entries were rejected during hydration.
    expect(hydrated.get("0x123", "0x456")).toBeNull();
    expect(hydrated.get("0x124", "0x457")).toBeNull();
    expect(hydrated.get("0x125", "0x458")).toBeNull();
    expect(hydrated.get("0x126", "0x459")).toBeNull();
    expect(hydrated.get("0x127", "0x45a")).toBeNull();
    expect(hydrated.get("0x128", "0x45b")).toBeNull();
  });
});

// ------------------------------------------------------------------ D-8 / XCF-8

const SRC_ROOT = join(__dirname, "..", "..");

function productionSources(dir = SRC_ROOT): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "__tests__") continue;
      out.push(...productionSources(full));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs|cts|mts)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function resolvesToMockModule(relFile: string, specifier: string): boolean {
  const trimmed = specifier.trim();
  const withoutExt = trimmed.replace(/\.(ts|tsx|js|jsx|mjs|cjs|cts|mts)$/, "");
  let resolved: string;
  if (withoutExt.startsWith("@/")) {
    resolved = posix.normalize(withoutExt.slice(2));
  } else if (withoutExt.startsWith("./") || withoutExt.startsWith("../")) {
    resolved = posix.normalize(posix.join(posix.dirname(relFile), withoutExt));
  } else {
    return false;
  }
  return resolved === "lib/mock" || resolved === "lib/mock/index";
}

interface MockImportScanResult {
  staticMock: string[];
  dynamicMock: string[];
  computedSpecifiers: string[];
}

/**
 * TypeScript AST scanner (XCF-8): inspects static imports, re-exports, import-equals,
 * literal require() and dynamic import() — immune to comments, line breaks, and strings —
 * and flags unresolved computed require()/import() specifiers.
 */
function inspectMockImports(relFile: string, sourceText: string): MockImportScanResult {
  const scriptKind = relFile.endsWith(".tsx") || relFile.endsWith(".jsx")
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(relFile, sourceText, ts.ScriptTarget.Latest, true, scriptKind);
  const result: MockImportScanResult = {
    staticMock: [],
    dynamicMock: [],
    computedSpecifiers: [],
  };

  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      if (resolvesToMockModule(relFile, spec)) result.staticMock.push(spec);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      const spec = node.moduleSpecifier.text;
      if (resolvesToMockModule(relFile, spec)) result.staticMock.push(spec);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      const expr = node.moduleReference.expression;
      if (ts.isStringLiteralLike(expr)) {
        if (resolvesToMockModule(relFile, expr.text)) result.staticMock.push(expr.text);
      } else {
        result.computedSpecifiers.push(expr.getText(sf));
      }
    } else if (ts.isCallExpression(node)) {
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
      if ((isDynamicImport || isRequire) && node.arguments.length >= 1) {
        const arg = node.arguments[0];
        if (ts.isStringLiteralLike(arg)) {
          if (resolvesToMockModule(relFile, arg.text)) {
            if (isDynamicImport) result.dynamicMock.push(arg.text);
            else result.staticMock.push(arg.text);
          }
        } else {
          result.computedSpecifiers.push(node.getText(sf));
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return result;
}

/** Modules allowed to reach the mock service statically by design. */
const MOCK_OWNERS = new Set(["lib/mock.ts", "lib/services.ts"]);
/** Narrow exception: only the lazy mock-mode dynamic import in paymasterHandler.ts (R7 D-8). */
const LAZY_MOCK_IMPORTERS = new Map<string, number>([["lib/paymasterHandler.ts", 1]]);
/**
 * Production files still allowed to import mock.ts statically. Empty since R7 round 4
 * (docs/archive/notes/r7-d6-d8.md): every helper and DEFAULT_CIRCLE_ID now come from
 * circleRules.ts. Keep it empty; only services.ts and the lazy paymaster path remain.
 */
const PENDING_IMPORTERS = new Set<string>([]);

describe("R7 D-8 / XCF-8: production code does not import the mock module (AST scanner)", () => {
  const files = productionSources().map((f) => {
    const rel = relative(SRC_ROOT, f).split(sep).join("/");
    const text = readFileSync(f, "utf8");
    return { rel, text, scan: inspectMockImports(rel, text) };
  });

  it("finds the production sources", () => {
    expect(files.some((f) => f.rel === "lib/chain/starknetCircleService.ts")).toBe(true);
    expect(files.some((f) => f.rel.includes("__tests__"))).toBe(false);
  });

  it("AST scanner catches every syntax family including comments, line breaks, templates, aliases, and computed specifiers", () => {
    const staticCases: Array<[string, string]> = [
      ["lib/foo.ts", 'import { x } from "./mock";'],
      ["lib/foo.ts", "import /* c */ { x }\nfrom /* c */ '../lib/mock';"],
      ["lib/chain/bar.ts", 'import { x } from "../mock";'],
      ["lib/foo.ts", 'export { x } from "./mock";'],
      ["lib/foo.ts", 'export * from "@/lib/mock";'],
      ["lib/foo.ts", 'const a = 1; import "./mock";'],
      ["lib/foo.ts", 'import m = require("./mock");'],
      ["lib/chain/bar.ts", 'const m = require("../mock");'],
      ["lib/foo.ts", "const m = require(`./mock`);"],
      ["components/X.tsx", 'import { x } from "@/lib/mock";'],
    ];
    for (const [file, code] of staticCases) {
      const scan = inspectMockImports(file, code);
      expect(scan.staticMock.length, `${file}: ${code}`).toBeGreaterThan(0);
    }

    const dynamicCases: Array<[string, string]> = [
      ["lib/foo.ts", 'async function f() { return await import("./mock"); }'],
      ["lib/foo.ts", "async function f() { return await import(/* c */ `./mock`); }"],
      ["lib/chain/bar.ts", 'async function f() { return await import("@/lib/mock"); }'],
    ];
    for (const [file, code] of dynamicCases) {
      const scan = inspectMockImports(file, code);
      expect(scan.dynamicMock.length, `${file}: ${code}`).toBeGreaterThan(0);
    }

    // Computed dynamic specifiers are explicitly flagged.
    const computed = inspectMockImports("lib/foo.ts", 'async function f(p: string) { return import(p); }');
    expect(computed.computedSpecifiers).toHaveLength(1);
    const computedReq = inspectMockImports("lib/foo.ts", 'const p = "./mock"; const m = require(p);');
    expect(computedReq.computedSpecifiers).toHaveLength(1);

    // Harmless comments, strings, and lookalike modules are NOT flagged.
    const harmless = [
      '// import { x } from "./mock";',
      '/* export * from "@/lib/mock"; */',
      'const note = \'import "./mock"; await import("./mock"); require("./mock")\';',
      'import { x } from "./mockups";',
      'import { x } from "./circleRules";',
      'import { x } from "../wallets/mockWallet";',
    ].join("\n");
    expect(inspectMockImports("lib/foo.ts", harmless)).toEqual({
      staticMock: [],
      dynamicMock: [],
      computedSpecifiers: [],
    });
  });

  it("no static import of mock.ts outside mock.ts, services.ts and the pending list", () => {
    const offenders = files
      .filter((f) => !MOCK_OWNERS.has(f.rel) && !PENDING_IMPORTERS.has(f.rel))
      .filter((f) => f.scan.staticMock.length > 0)
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it("dynamic import of mock.ts only in the single lazy mock-mode path, and no computed specifiers", () => {
    const dynamicOffenders = files
      .filter((f) => !MOCK_OWNERS.has(f.rel))
      .filter((f) => {
        const allowed = LAZY_MOCK_IMPORTERS.get(f.rel) ?? 0;
        return f.scan.dynamicMock.length > allowed;
      })
      .map((f) => f.rel);
    expect(dynamicOffenders).toEqual([]);

    const computedOffenders = files
      .filter((f) => !MOCK_OWNERS.has(f.rel))
      .filter((f) => f.scan.computedSpecifiers.length > 0)
      .map((f) => `${f.rel}: ${f.scan.computedSpecifiers.join(", ")}`);
    expect(computedOffenders).toEqual([]);
  });

  it("the chain service and paymaster handler have no static mock import", () => {
    for (const rel of ["lib/chain/starknetCircleService.ts", "lib/paymasterHandler.ts"]) {
      const f = files.find((x) => x.rel === rel);
      expect(f, rel).toBeDefined();
      expect(f!.scan.staticMock, rel).toEqual([]);
    }
  });

  it("every pending importer still exists and still imports mock.ts (list only shrinks)", () => {
    for (const rel of PENDING_IMPORTERS) {
      const f = files.find((x) => x.rel === rel);
      expect(f, rel).toBeDefined();
      expect(f!.scan.staticMock.length, `${rel}: remove it from PENDING_IMPORTERS`).toBeGreaterThan(
        0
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
  async function post(limiter: InMemoryRateLimiter, ip: string) {
    const req = new Request("http://localhost/api/paymaster", {
      method: "POST",
      headers: { "content-type": "application/json", ...netlifyEdgeHeaders({ ip }) },
      body: "{}",
    });
    return handlePaymasterPost(req, deps, limiter, NETLIFY_ENV, new InMemoryRateLimiter(1_000));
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
