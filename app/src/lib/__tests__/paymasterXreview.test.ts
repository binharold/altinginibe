/**
 * R7 Y-1 cross-review tests (reviewer account, see docs/reviews/R7-xreview-paymaster.md).
 * Each block pins one reviewer finding or one owner requirement.
 */
import { typedData as snTypedData, type Call } from "starknet";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SN_MAIN_CHAIN_ID, SN_SEPOLIA_CHAIN_ID } from "../contract/network";
import { handlePaymasterPost, resetPaymasterRateLimiter } from "../paymasterHandler";
import {
  checkCallArguments,
  validatePaymasterRequest,
  validateSponsoredCalls,
  type PaymasterPolicyDeps,
} from "../paymasterPolicy";
import {
  ANY_CALLER_HEX,
  approveCall,
  buildBody,
  clone,
  CONTRIBUTE_BUNDLE,
  CONTRIBUTION,
  CREATE_CIRCLE,
  contributeCall,
  executeBody,
  FACTORY,
  FINAL_PAYER_BUNDLE,
  FORWARDER,
  outsideExecutionTypedData,
  TOKEN,
  transferCall,
  USER,
  VAULT,
} from "./fixtures/snip29";

/* eslint-disable @typescript-eslint/no-explicit-any */

const deps: PaymasterPolicyDeps = {
  factoryAddress: FACTORY,
  usdcTokenAddress: TOKEN,
  chainId: SN_SEPOLIA_CHAIN_ID,
  outsideExecutionCallers: [FORWARDER],
  isCircle: async (addr) => BigInt(addr) === BigInt(VAULT),
  getVaultContribution: async (addr) => (BigInt(addr) === BigInt(VAULT) ? BigInt(CONTRIBUTION) : null),
};

const OTHER_USER = "0x0600df00d";

function post(body: unknown): Request {
  return new Request("http://localhost:3000/api/paymaster", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function forwarded(body: unknown, d: PaymasterPolicyDeps = deps): Promise<{ status: number; sent: any }> {
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(
    async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), { status: 200 })
  );
  const res = await handlePaymasterPost(post(body), d);
  const sent = spy.mock.calls.length > 0 ? JSON.parse(String(spy.mock.calls[0][1]?.body)) : undefined;
  spy.mockRestore();
  return { status: res.status, sent };
}

const typedOf = (body: any) => body.params.transaction.invoke.typed_data;

beforeEach(() => {
  vi.stubEnv("PAYMASTER_ALLOW_SELF_HOSTED", "1");
  vi.stubEnv("PAYMASTER_API_KEY", "xreview-test-key");
  vi.stubEnv("PAYMASTER_URL", "https://paymaster.example.invalid/rpc");
  resetPaymasterRateLimiter();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("signature integrity of the rebuilt typed_data", () => {
  // starknet.js cannot hash the literal "ANY_CALLER" as a v2 ContractAddress, so
  // v2 uses its felt (what wallets sign); v1 (felt type) takes the short string.
  const variants = (version: "1" | "2"): [string, Call[], Parameters<typeof outsideExecutionTypedData>[1]][] => [
    ["forwarder caller", CONTRIBUTE_BUNDLE(), {}],
    ["ANY_CALLER", FINAL_PAYER_BUNDLE(), { caller: version === "1" ? "ANY_CALLER" : ANY_CALLER_HEX }],
    ["create_circle", CREATE_CIRCLE(), { nonce: "123456789" }],
  ];
  for (const version of ["1", "2"] as const) {
    for (const [label, calls, opts] of variants(version)) {
      it(`v${version} ${label}: getMessageHash(rebuilt) equals getMessageHash(original)`, async () => {
        const body = executeBody(calls, { ...opts, version });
        const original = clone(typedOf(body));
        const { status, sent } = await forwarded(body);
        expect(status).toBe(200);
        const rebuilt = typedOf(sent);
        expect(rebuilt).not.toEqual(original); // canonical hex differs in form...
        expect(snTypedData.getMessageHash(rebuilt, USER)).toBe(snTypedData.getMessageHash(original, USER)); // ...not in value
        // The signature array is forwarded unchanged, element by element.
        expect(sent.params.transaction.invoke.signature).toEqual(body.params.transaction.invoke.signature);
      });
    }
  }

  it("a decimal or mixed-form signature is forwarded byte for byte", async () => {
    const signature = ["123", "0x00ab", "0xFF", "0"];
    const { status, sent } = await forwarded(executeBody(CONTRIBUTE_BUNDLE(), { signature }));
    expect(status).toBe(200);
    expect(sent.params.transaction.invoke.signature).toEqual(signature);
  });

  it("user_address mismatch: the signed hash binds the account, and the proxy never rewrites user_address", async () => {
    const td = outsideExecutionTypedData(CONTRIBUTE_BUNDLE());
    // A signature made for USER cannot verify for OTHER_USER: the account address is in the hash.
    expect(snTypedData.getMessageHash(td, USER)).not.toBe(snTypedData.getMessageHash(td, OTHER_USER));
    const { sent } = await forwarded(executeBody(CONTRIBUTE_BUNDLE(), { user: OTHER_USER, typedData: td }));
    expect(BigInt(sent.params.transaction.invoke.user_address)).toBe(BigInt(OTHER_USER));
    // user_address equal to a call target (here the vault) is never sponsored.
    expect((await forwarded(executeBody(CONTRIBUTE_BUNDLE(), { user: VAULT }))).status).toBe(403);
    expect((await forwarded(buildBody(CONTRIBUTE_BUNDLE(), { user: VAULT }))).status).toBe(403);
    expect((await forwarded(buildBody(CREATE_CIRCLE(), { user: TOKEN }))).status).toBe(403);
  });
});

describe("no client object reaches the fetch body", () => {
  function objects(value: unknown, into = new Set<object>()): Set<object> {
    if (value && typeof value === "object") {
      into.add(value);
      for (const v of Object.values(value)) objects(v, into);
    }
    return into;
  }

  for (const [label, make] of [
    ["build", () => buildBody(FINAL_PAYER_BUNDLE(), { timeBounds: { executeBefore: Math.floor(Date.now() / 1000) + 600 } })],
    ["execute v1", () => executeBody(FINAL_PAYER_BUNDLE(), { version: "1" })],
    ["execute v2", () => executeBody(FINAL_PAYER_BUNDLE(), { version: "2" })],
  ] as const) {
    it(`${label}: upstreamBody shares no object or array with the parsed client JSON`, async () => {
      const client = clone(make());
      const verdict = await validatePaymasterRequest(client, deps);
      expect(verdict.allowed).toBe(true);
      const clientObjects = objects(client);
      for (const o of objects(verdict.upstreamBody)) expect(clientObjects.has(o)).toBe(false);
      // Mutating the client JSON afterwards cannot change what is sent.
      const before = JSON.stringify(verdict.upstreamBody);
      for (const o of clientObjects) if (Array.isArray(o)) o.push("0xbad");
      expect(JSON.stringify(verdict.upstreamBody)).toBe(before);
    });
  }

  it("decimal calldata is forwarded as the canonical hex of the value the allowlist checked", async () => {
    const body: any = buildBody(CONTRIBUTE_BUNDLE());
    body.params.transaction.invoke.calls[0].calldata = [VAULT, CONTRIBUTION, "0"]; // decimal amount
    const { status, sent } = await forwarded(body);
    expect(status).toBe(200);
    expect(sent.params.transaction.invoke.calls[0].calldata).toEqual([
      `0x${BigInt(VAULT).toString(16)}`,
      `0x${BigInt(CONTRIBUTION).toString(16)}`,
      "0x0",
    ]);
  });
});

describe("unknown and prototype keys are rejected at every level", () => {
  const buildPaths = [
    "",
    ".params",
    ".params.transaction",
    ".params.transaction.invoke",
    ".params.transaction.invoke.calls[0]",
    ".params.parameters",
    ".params.parameters.fee_mode",
    ".params.parameters.time_bounds",
  ];
  const executePaths = (v: "1" | "2") => [
    ".params.transaction.invoke",
    ".params.transaction.invoke.typed_data",
    ".params.transaction.invoke.typed_data.domain",
    ".params.transaction.invoke.typed_data.types",
    `.params.transaction.invoke.typed_data.types.OutsideExecution[0]`,
    ".params.transaction.invoke.typed_data.message",
    `.params.transaction.invoke.typed_data.message.${v === "2" ? "Calls" : "calls"}[0]`,
  ];

  function at(body: any, path: string): any {
    return path
      .split(/\.|\[|\]/)
      .filter(Boolean)
      .reduce((o, k) => o[k], body);
  }

  /** Inserts a raw key into the serialized JSON at `path` (JSON.parse keeps __proto__ as an own key). */
  function withRawKey(body: any, path: string, key: string): string {
    const marker = "__xreview_marker__";
    at(body, path)[marker] = 1;
    return JSON.stringify(body).replace(`"${marker}":1`, `"${key}":{"polluted":true}`);
  }

  const now = () => Math.floor(Date.now() / 1000);
  for (const key of ["extra", "__proto__", "constructor", "prototype"]) {
    it(`build: "${key}" at each level -> 400, nothing forwarded`, async () => {
      for (const path of buildPaths) {
        const body = clone(buildBody(CONTRIBUTE_BUNDLE(), { timeBounds: { executeBefore: now() + 600 } }));
        const { status, sent } = await forwarded(withRawKey(body, path, key));
        expect(status, `${key} at ${path || "top"}`).toBe(400);
        expect(sent).toBeUndefined();
      }
    });
    for (const v of ["1", "2"] as const) {
      it(`execute v${v}: "${key}" at each level -> 400, nothing forwarded`, async () => {
        for (const path of executePaths(v)) {
          const body = clone(executeBody(CONTRIBUTE_BUNDLE(), { version: v }));
          const { status, sent } = await forwarded(withRawKey(body, path, key));
          expect(status, `${key} at ${path}`).toBe(400);
          expect(sent).toBeUndefined();
        }
        expect(({} as any).polluted).toBeUndefined();
      });
    }
  }

  it("an empty JSON-RPC batch and a batch of valid requests are refused", async () => {
    expect((await forwarded([])).status).toBe(400);
    expect((await forwarded([buildBody(CREATE_CIRCLE()), executeBody(CREATE_CIRCLE())])).status).toBe(400);
  });

  it("params.calls decoy next to an arbitrary signed execute is refused and never forwarded", async () => {
    const body: any = executeBody([transferCall()]);
    body.params.calls = [{ to: FACTORY, selector: "0x1", calldata: ["5", CONTRIBUTION, "1"] }];
    const res = await forwarded(body);
    expect(res.status).toBe(400);
    expect(res.sent).toBeUndefined();
    // A decoy-free arbitrary execute is still refused by the allowlist.
    expect((await forwarded(executeBody([transferCall()]))).status).toBe(403);
    // Valid build calls plus an evil signed typed_data in one body: unknown key in invoke.
    const mixed: any = executeBody([transferCall()]);
    mixed.params.transaction.invoke.calls = buildBody(CONTRIBUTE_BUNDLE()).params.transaction.invoke.calls;
    expect((await forwarded(mixed)).status).toBe(400);
  });
});

describe("typed_data rejection cases (v1 and v2)", () => {
  for (const v of ["1", "2"] as const) {
    it(`v${v}: SN_MAIN chain id is refused (felt and short-string forms)`, async () => {
      for (const chainId of [SN_MAIN_CHAIN_ID, "SN_MAIN"]) {
        expect((await forwarded(executeBody(CONTRIBUTE_BUNDLE(), { version: v, chainId }))).status).toBe(403);
      }
      // Even a deployment misconfigured to SN_MAIN refuses mainnet typed data.
      const mainDeps = { ...deps, chainId: SN_MAIN_CHAIN_ID };
      const res = await validatePaymasterRequest(executeBody(CONTRIBUTE_BUNDLE(), { version: v, chainId: SN_MAIN_CHAIN_ID }), mainDeps);
      expect(res.allowed).toBe(false);
    });

    it(`v${v}: Caller that is neither ANY_CALLER nor the configured forwarder is refused`, async () => {
      for (const caller of [USER, OTHER_USER, VAULT, "0x1"]) {
        expect((await forwarded(executeBody(CONTRIBUTE_BUNDLE(), { version: v, caller }))).status, caller).toBe(403);
      }
      // The forwarder passes only when configured.
      expect((await forwarded(executeBody(CONTRIBUTE_BUNDLE(), { version: v }))).status).toBe(200);
      const noForwarder = { ...deps, outsideExecutionCallers: [] };
      expect((await forwarded(executeBody(CONTRIBUTE_BUNDLE(), { version: v }), noForwarder)).status).toBe(403);
    });
  }

  it("v1: calls_len that does not match calls is refused in every encoding", async () => {
    for (const lie of [1, 3, "0x1", "3", "0x0"]) {
      const body: any = clone(executeBody(CONTRIBUTE_BUNDLE(), { version: "1" }));
      typedOf(body).message.calls_len = lie;
      expect((await forwarded(body)).status, String(lie)).toBe(400);
    }
  });
});

describe("one allowlist for build calls and typed_data calls", () => {
  const lists: [string, Call[]][] = [
    ["contribute bundle", CONTRIBUTE_BUNDLE()],
    ["final payer bundle", FINAL_PAYER_BUNDLE()],
    ["create_circle", CREATE_CIRCLE()],
    ["transfer", [transferCall()]],
    ["standalone approve", [approveCall()]],
    ["approve too much", [approveCall(VAULT, "100000001"), contributeCall()]],
    ["approve wrong spender", [approveCall(USER), contributeCall()]],
    ["round 0", [approveCall(), contributeCall("0")]],
    ["round 31", [approveCall(), contributeCall("31")]],
    ["create_circle capacity 31", [{ contractAddress: FACTORY, entrypoint: "create_circle", calldata: ["31", CONTRIBUTION, "1"] }]],
    ["start with args", [{ contractAddress: VAULT, entrypoint: "start", calldata: ["0x1"] }]],
  ];
  for (const [label, calls] of lists) {
    it(`${label}: build, execute v1 and execute v2 get the same verdict`, async () => {
      const verdicts = await Promise.all([
        validatePaymasterRequest(buildBody(calls), deps),
        validatePaymasterRequest(executeBody(calls, { version: "1" }), deps),
        validatePaymasterRequest(executeBody(calls, { version: "2" }), deps),
      ]);
      const shape = verdicts.map((r) => [r.allowed, r.status ?? 200, r.reason ?? ""]);
      expect(shape[1]).toEqual(shape[0]);
      expect(shape[2]).toEqual(shape[0]);
    });
  }
});

describe("default deny when policy dependencies are missing or fail", () => {
  const body = () => buildBody(CONTRIBUTE_BUNDLE());
  it("refuses an approve bundle without getVaultContribution", async () => {
    const { getVaultContribution: _omit, ...partial } = deps;
    void _omit;
    const res = await validatePaymasterRequest(body(), partial as PaymasterPolicyDeps);
    expect(res.allowed).toBe(false);
    expect(res.status).toBe(403);
  });

  it("refuses everything without isCircle, factory or token", async () => {
    const { isCircle: _omit, ...noCircle } = deps;
    void _omit;
    const broken: PaymasterPolicyDeps[] = [
      noCircle as PaymasterPolicyDeps,
      { ...deps, factoryAddress: "0x0" },
      { ...deps, usdcTokenAddress: "" },
    ];
    for (const d of broken) {
      for (const b of [body(), buildBody(CREATE_CIRCLE())]) {
        expect((await validatePaymasterRequest(b, d)).allowed).toBe(false);
      }
    }
    expect((await validateSponsoredCalls([], undefined as any)).allowed).toBe(false);
  });

  it("treats throwing lookups as deny, not as a crash", async () => {
    const throwing: PaymasterPolicyDeps = {
      ...deps,
      isCircle: async () => {
        throw new Error("rpc down");
      },
      getVaultContribution: async () => {
        throw new Error("rpc down");
      },
    };
    expect((await forwarded(body(), throwing)).status).toBe(403);
    const onlyAmountThrows = { ...deps, getVaultContribution: throwing.getVaultContribution };
    expect((await forwarded(body(), onlyAmountThrows)).status).toBe(403);
  });
});

describe("call argument bounds", () => {
  const create = (...calldata: string[]) => ({ contractAddress: FACTORY, entrypoint: "create_circle", calldata });
  const vault = (entrypoint: string, ...calldata: string[]) => ({ contractAddress: VAULT, entrypoint, calldata });

  it("create_circle: capacity 2..30, contribution 1..2^128-1, period Weekly|Monthly, exactly 3 args", () => {
    for (const ok of [create("2", "1", "0"), create("30", "0xffffffffffffffffffffffffffffffff", "1"), create("0x5", CONTRIBUTION, "0x1")]) {
      expect(checkCallArguments(ok)).toBeNull();
    }
    const bad = [
      create("1", CONTRIBUTION, "1"),
      create("31", CONTRIBUTION, "1"),
      create("5", "0", "1"),
      create("5", (BigInt(1) << BigInt(128)).toString(), "1"),
      create("5", CONTRIBUTION, "2"),
      create("5", CONTRIBUTION),
      create("5", CONTRIBUTION, "1", "0"),
    ];
    for (const call of bad) expect(checkCallArguments(call), call.calldata.join(",")).not.toBeNull();
  });

  it("vault writes: exact arity and value ranges", () => {
    const now = String(Math.floor(Date.now() / 1000) + 86_400);
    const ok = [
      vault("request_join"),
      vault("start"),
      vault("leave"),
      vault("cancel"),
      vault("approve_member", USER),
      vault("confirm_order", "1"),
      vault("contribute", "1"),
      vault("release_payout", "30"),
      vault("settle_round", "0x2"),
      vault("pay_arrears", "3"),
      vault("set_payout_order", "2", USER, OTHER_USER, "2", now, now),
    ];
    for (const call of ok) expect(checkCallArguments(call), call.entrypoint).toBeNull();
    const bad = [
      vault("start", "1"),
      vault("approve_member"),
      vault("approve_member", "0"),
      vault("remove_member", USER, USER),
      vault("confirm_order", "0"),
      vault("contribute", "0"),
      vault("contribute", "31"),
      vault("contribute", "1", "1"),
      vault("set_payout_order", "2", USER, OTHER_USER, "1", now),
      vault("set_payout_order", "2", USER, OTHER_USER, "2", now),
      vault("set_payout_order", "31"),
      vault("set_payout_order", "1", "0", "1", now),
      vault("set_payout_order", "1", USER, "1", (BigInt(1) << BigInt(64)).toString()),
      vault("transfer", USER),
    ];
    for (const call of bad) expect(checkCallArguments(call), `${call.entrypoint}(${call.calldata.join(",")})`).not.toBeNull();
  });

  it("out-of-bounds arguments are refused through the proxy for build and execute", async () => {
    const overCapacity = [create("31", CONTRIBUTION, "1")];
    expect((await forwarded(buildBody(overCapacity))).status).toBe(403);
    expect((await forwarded(executeBody(overCapacity))).status).toBe(403);
    expect((await forwarded(buildBody([approveCall(), contributeCall("0")]))).status).toBe(403);
  });
});
