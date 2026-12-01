import { PaymasterRpc, shortString, type Call } from "starknet";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SN_MAIN_CHAIN_ID, SN_SEPOLIA_CHAIN_ID } from "../contract/network";
import {
  getDefaultPolicyDeps,
  handlePaymasterPost,
  readPaymasterForwarders,
  resetPaymasterRateLimiter,
} from "../paymasterHandler";
import {
  PAYMASTER_MAX_EXECUTE_BEFORE_WINDOW_SECONDS,
  PAYMASTER_MAX_SIGNATURE_LENGTH,
  validatePaymasterRequest,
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
  createCircleCall,
  executeBody,
  expectedUpstream,
  FACTORY,
  FINAL_PAYER_BUNDLE,
  FORWARDER,
  nextNonce,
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

const KEY = "test-secret-key-xyz";
const URL_ = "https://paymaster.example.invalid/rpc";

function post(body: unknown): Request {
  return new Request("http://localhost:3000/api/paymaster", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function okUpstream() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { transaction_hash: "0x1", tracking_id: "0x0" } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  );
}

/** Collects every key path of a JSON value, e.g. "params.transaction.invoke.calls[].to". */
function keyPaths(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((v) => keyPaths(v, `${prefix}[]`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => [`${prefix}.${k}`, ...keyPaths(v, `${prefix}.${k}`)]);
  }
  return [];
}

async function forwardedBody(body: unknown): Promise<{ status: number; forwarded: any }> {
  const fetchSpy = okUpstream();
  const res = await handlePaymasterPost(post(body), deps);
  const forwarded =
    fetchSpy.mock.calls.length > 0 ? JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) : undefined;
  fetchSpy.mockRestore();
  return { status: res.status, forwarded };
}

describe("R7 Y-1: fixtures match what starknet.js PaymasterRpc actually sends", () => {
  async function capture(run: (rpc: PaymasterRpc) => Promise<unknown>): Promise<any> {
    let captured: string | undefined;
    const rpc = new PaymasterRpc({
      nodeUrl: "http://localhost/api/paymaster",
      baseFetch: (async (_url: unknown, init?: { body?: string }) => {
        captured = init?.body;
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: 1, message: "stop" } }));
      }) as any,
    });
    await run(rpc).catch(() => undefined);
    return JSON.parse(captured!);
  }

  it("buildTransaction body equals the fixture (with and without time bounds)", async () => {
    const calls = CONTRIBUTE_BUNDLE();
    const sent = await capture((rpc) =>
      rpc.buildTransaction(
        { type: "invoke", invoke: { userAddress: USER, calls } },
        { version: "0x1", feeMode: { mode: "sponsored" } }
      )
    );
    expect(sent).toEqual(buildBody(calls));

    const executeBefore = Math.floor(Date.now() / 1000) + 600;
    const bounded = await capture((rpc) =>
      rpc.buildTransaction(
        { type: "invoke", invoke: { userAddress: USER, calls } },
        { version: "0x1", feeMode: { mode: "sponsored" }, timeBounds: { executeBefore } }
      )
    );
    expect(bounded).toEqual(buildBody(calls, { timeBounds: { executeBefore } }));
  });

  it("executeTransaction body equals the fixture", async () => {
    const calls = FINAL_PAYER_BUNDLE();
    const typedData = outsideExecutionTypedData(calls);
    const sent = await capture((rpc) =>
      rpc.executeTransaction(
        { type: "invoke", invoke: { userAddress: USER, typedData: typedData as any, signature: ["0x1a2b", "0x3c4d"] } },
        { version: "0x1", feeMode: { mode: "sponsored" } }
      )
    );
    expect(sent).toEqual(executeBody(calls, { typedData, id: 1 }));
  });
});

describe("R7 Y-1: strict SNIP-29 paymaster proxy", () => {
  beforeEach(() => {
    vi.stubEnv("PAYMASTER_ALLOW_SELF_HOSTED", "1");
    vi.stubEnv("PAYMASTER_API_KEY", KEY);
    vi.stubEnv("PAYMASTER_URL", URL_);
    resetPaymasterRateLimiter();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const bundles: [string, () => Call[]][] = [
    ["approve + contribute", CONTRIBUTE_BUNDLE],
    ["approve + contribute + release_payout", FINAL_PAYER_BUNDLE],
    ["single create_circle", CREATE_CIRCLE],
  ];

  for (const [label, bundle] of bundles) {
    it(`build: ${label} is sponsored and forwarded exactly as rebuilt`, async () => {
      const body = buildBody(bundle());
      const { status, forwarded } = await forwardedBody(body);
      expect(status).toBe(200);
      expect(forwarded).toEqual(expectedUpstream(body));
      const verdict = await validatePaymasterRequest(clone(body), deps);
      expect(forwarded).toEqual(verdict.upstreamBody);
      expect(keyPaths(forwarded).sort()).toEqual(keyPaths(body).sort());
    });

    for (const version of ["2", "1"] as const) {
      it(`execute (SNIP-9 v${version}): ${label} is sponsored and forwarded exactly as rebuilt`, async () => {
        const body = executeBody(bundle(), { version });
        const { status, forwarded } = await forwardedBody(body);
        expect(status).toBe(200);
        expect(forwarded).toEqual(expectedUpstream(body));
        expect(keyPaths(forwarded).sort()).toEqual(keyPaths(body).sort());
      });
    }
  }

  it("execute: accepts ANY_CALLER and AVNU-style hex domain fields", async () => {
    const typed: any = outsideExecutionTypedData(CONTRIBUTE_BUNDLE(), { caller: "ANY_CALLER" });
    expect((await forwardedBody(executeBody([], { typedData: typed }))).status).toBe(200);

    const hexDomain = clone(typed);
    hexDomain.message.Caller = ANY_CALLER_HEX;
    // A second signed execution carries its own nonce (R13-1 counts each nonce once).
    hexDomain.message.Nonce = nextNonce();
    hexDomain.domain = {
      name: shortString.encodeShortString("Account.execute_from_outside"),
      version: "0x2",
      chainId: SN_SEPOLIA_CHAIN_ID,
      revision: 1,
    };
    const { status, forwarded } = await forwardedBody(executeBody([], { typedData: hexDomain }));
    expect(status).toBe(200);
    expect(forwarded.params.transaction.invoke.typed_data).toEqual(
      expectedUpstream(executeBody([], { typedData: hexDomain })).params.transaction.invoke.typed_data
    );
  });

  it("bypass: a decoy params.calls next to evil transaction.invoke.calls is rejected and never forwarded", async () => {
    const evil = buildBody([transferCall()]);
    const body: any = clone(evil);
    body.params.calls = [
      { contractAddress: FACTORY, entrypoint: "create_circle", calldata: ["5", CONTRIBUTION, "1"] },
    ];
    const { status, forwarded } = await forwardedBody(body);
    expect(status).toBe(400);
    expect(forwarded).toBeUndefined();

    // The old nested-decoy layout (params.transaction.calls) is rejected too.
    const nested: any = clone(evil);
    nested.params.transaction.calls = body.params.calls;
    expect((await forwardedBody(nested)).status).toBe(400);

    // The evil call alone is refused by the allowlist.
    expect((await forwardedBody(evil)).status).toBe(403);
  });

  it("bypass: unknown keys at every level are rejected with 400", async () => {
    const mutations: ((b: any) => void)[] = [
      (b) => (b.extra = 1),
      (b) => (b.params.extra = 1),
      (b) => (b.params.transaction.extra = 1),
      (b) => (b.params.transaction.invoke.extra = 1),
      (b) => (b.params.transaction.invoke.calls[0].extra = 1),
      (b) => (b.params.transaction.invoke.calls[0].contractAddress = VAULT),
      (b) => (b.params.parameters.extra = 1),
      (b) => (b.params.parameters.fee_mode.tip = "fast"),
      (b) => (b.params.parameters.time_bounds = { execute_after: 1, execute_before: 2e9, x: 1 }),
      (b) => (b.params.transaction.deployment = { address: USER }),
    ];
    for (const mutate of mutations) {
      const body = clone(buildBody(CONTRIBUTE_BUNDLE()));
      mutate(body);
      expect((await forwardedBody(body)).status, JSON.stringify(body).slice(0, 120)).toBe(400);
    }

    const executeMutations: ((b: any) => void)[] = [
      (b) => (b.params.transaction.invoke.calls = []),
      (b) => (b.params.transaction.invoke.typed_data.extra = 1),
      (b) => (b.params.transaction.invoke.typed_data.domain.extra = 1),
      (b) => (b.params.transaction.invoke.typed_data.message.extra = 1),
      (b) => (b.params.transaction.invoke.typed_data.message.Calls[0].extra = 1),
      (b) => (b.params.transaction.invoke.typed_data.types.Extra = []),
    ];
    for (const mutate of executeMutations) {
      const body = clone(executeBody(CONTRIBUTE_BUNDLE()));
      mutate(body);
      expect((await forwardedBody(body)).status, JSON.stringify(body).slice(0, 120)).toBe(400);
    }
  });

  it("rejects batches, positional params, deploy types, default fee mode and bad versions with 400", async () => {
    const good = buildBody(CREATE_CIRCLE());
    const cases: any[] = [
      [good],
      [good, good],
      { ...clone(good), params: [clone(good).params] },
      { ...clone(good), jsonrpc: "1.0" },
      { ...clone(good), id: { x: 1 } },
      { ...clone(good), method: "paymaster_executeDirectTransaction" },
      { ...clone(good), method: "starknet_addInvokeTransaction" },
    ];
    const deploy: any = clone(good);
    deploy.params.transaction = { type: "deploy", deployment: { address: USER } };
    const deployAndInvoke: any = clone(good);
    deployAndInvoke.params.transaction.type = "deploy_and_invoke";
    deployAndInvoke.params.transaction.deployment = { address: USER };
    const feeDefault: any = clone(good);
    feeDefault.params.parameters.fee_mode = { mode: "default", gas_token: TOKEN };
    const version: any = clone(good);
    version.params.parameters.version = "0x2";
    const noCalls: any = clone(good);
    noCalls.params.transaction.invoke.calls = [];
    const fourCalls = buildBody([...FINAL_PAYER_BUNDLE(), createCircleCall()]);
    const namedSelector: any = clone(good);
    namedSelector.params.transaction.invoke.calls[0].selector = "create_circle";
    cases.push(deploy, deployAndInvoke, feeDefault, version, noCalls, fourCalls, namedSelector);
    for (const body of cases) {
      expect((await forwardedBody(body)).status, JSON.stringify(body).slice(0, 160)).toBe(400);
    }
  });

  it("execute: a typed_data token transfer is refused with 403 even when build calls were valid", async () => {
    for (const calls of [[transferCall()], [approveCall(), transferCall()], [approveCall()]]) {
      const { status, forwarded } = await forwardedBody(executeBody(calls));
      expect(status).toBe(403);
      expect(forwarded).toBeUndefined();
    }
    // Unlimited or mismatched approve inside a signed bundle.
    const huge = executeBody([approveCall(VAULT, "0xffffffffffffffffffffffffffffffff", "0xffffffffffffffffffffffffffffffff"), {
      contractAddress: VAULT,
      entrypoint: "contribute",
      calldata: ["2"],
    }]);
    expect((await forwardedBody(huge)).status).toBe(403);
    const wrongSpender = executeBody([approveCall(USER), CONTRIBUTE_BUNDLE()[1]]);
    expect((await forwardedBody(wrongSpender)).status).toBe(403);
  });

  it("execute: wrong or mainnet chain id is refused with 403", async () => {
    for (const chainId of [SN_MAIN_CHAIN_ID, "SN_MAIN", "0x1234"]) {
      const { status } = await forwardedBody(executeBody(CONTRIBUTE_BUNDLE(), { chainId }));
      expect(status).toBe(403);
    }
  });

  it("execute: checks primaryType, domain name, revision, types, Caller and time window", async () => {
    const base = () => clone(executeBody(CONTRIBUTE_BUNDLE())) as any;
    const td = (b: any) => b.params.transaction.invoke.typed_data;

    const primary = base();
    td(primary).primaryType = "Mail";
    const name = base();
    td(name).domain.name = "Evil.app";
    const revision = base();
    td(revision).domain.revision = "2";
    const typeSwap = base();
    td(typeSwap).types.Call[1].type = "felt";
    const caller = base();
    td(caller).message.Caller = USER;
    const expired = base();
    td(expired).message["Execute Before"] = Math.floor(Date.now() / 1000) - 5;
    const tooLong = base();
    td(tooLong).message["Execute Before"] =
      Math.floor(Date.now() / 1000) + PAYMASTER_MAX_EXECUTE_BEFORE_WINDOW_SECONDS + 600;
    for (const body of [primary, name, revision, typeSwap, caller, expired, tooLong]) {
      expect((await forwardedBody(body)).status, JSON.stringify(td(body)).slice(0, 200)).toBe(403);
    }

    // v1 layout with a lying calls_len / calldata_len, or a v2 body claiming v1.
    const v1 = clone(executeBody(CONTRIBUTE_BUNDLE(), { version: "1" })) as any;
    td(v1).message.calls_len = 1;
    const v1Calldata = clone(executeBody(CONTRIBUTE_BUNDLE(), { version: "1" })) as any;
    td(v1Calldata).message.calls[0].calldata_len = 9;
    const mixed = base();
    td(mixed).domain.version = "1";
    for (const body of [v1, v1Calldata, mixed]) {
      expect((await forwardedBody(body)).status).toBe(400);
    }
  });

  it("execute: user_address and signature must be well formed", async () => {
    const cases = [
      executeBody(CONTRIBUTE_BUNDLE(), { signature: [] }),
      executeBody(CONTRIBUTE_BUNDLE(), {
        signature: Array.from({ length: PAYMASTER_MAX_SIGNATURE_LENGTH + 1 }, () => "0x1"),
      }),
      executeBody(CONTRIBUTE_BUNDLE(), { signature: ["not-a-felt"] }),
      executeBody(CONTRIBUTE_BUNDLE(), { user: "0x0" }),
      executeBody(CONTRIBUTE_BUNDLE(), { user: "alice" }),
    ];
    for (const body of cases) {
      expect((await forwardedBody(body)).status).toBe(400);
    }
    // A call to the user's own account (e.g. an account upgrade) is never sponsored.
    const selfCall = executeBody([{ contractAddress: USER, entrypoint: "upgrade", calldata: ["0x1"] }]);
    expect((await forwardedBody(selfCall)).status).toBe(403);
    // user_address must not be one of our own contracts.
    expect((await forwardedBody(buildBody(CREATE_CIRCLE(), { user: FACTORY }))).status).toBe(403);
  });

  it("build: time_bounds outside the allowed window are refused", async () => {
    const now = Math.floor(Date.now() / 1000);
    const past = buildBody(CREATE_CIRCLE(), { timeBounds: { executeBefore: now - 10 } });
    const far = buildBody(CREATE_CIRCLE(), {
      timeBounds: { executeBefore: now + PAYMASTER_MAX_EXECUTE_BEFORE_WINDOW_SECONDS + 600 },
    });
    expect((await forwardedBody(past)).status).toBe(403);
    expect((await forwardedBody(far)).status).toBe(403);
    expect((await forwardedBody(buildBody(CREATE_CIRCLE(), { timeBounds: { executeBefore: now + 600 } }))).status).toBe(200);
  });

  it("forwards only the rebuilt object: no prototype tricks, no client field order dependence", async () => {
    const body: any = clone(buildBody(CONTRIBUTE_BUNDLE()));
    const raw = JSON.stringify(body).replace('"jsonrpc":"2.0"', '"jsonrpc":"2.0","__proto__":{"evil":1}');
    const { status, forwarded } = await forwardedBody(raw);
    expect(status).toBe(400);
    expect(forwarded).toBeUndefined();

    // Reordered client keys still produce the canonical rebuilt order.
    const reordered = {
      params: { parameters: body.params.parameters, transaction: body.params.transaction },
      method: body.method,
      id: body.id,
      jsonrpc: "2.0",
    };
    const ok = await forwardedBody(reordered);
    expect(ok.status).toBe(200);
    expect(Object.keys(ok.forwarded)).toEqual(["jsonrpc", "id", "method", "params"]);
  });
});

describe("R7 Y-1: server configuration for typed_data checks", () => {
  it("reads PAYMASTER_FORWARDER_ADDRESS (comma list, hex only) and pins SN_SEPOLIA", () => {
    expect(readPaymasterForwarders({})).toEqual([]);
    expect(
      readPaymasterForwarders({ PAYMASTER_FORWARDER_ADDRESS: ` ${FORWARDER}, junk, 0x0 ,0xabc` })
    ).toEqual([FORWARDER, "0xabc"]);
    const mockDeps = getDefaultPolicyDeps({ PAYMASTER_FORWARDER_ADDRESS: FORWARDER });
    expect(mockDeps.chainId).toBe(SN_SEPOLIA_CHAIN_ID);
    expect(mockDeps.outsideExecutionCallers).toEqual([FORWARDER]);
  });

  it("without a configured forwarder only ANY_CALLER passes", async () => {
    const bare = { ...deps, outsideExecutionCallers: undefined };
    const forwarder = await validatePaymasterRequest(executeBody(CONTRIBUTE_BUNDLE()), bare);
    expect(forwarder.status).toBe(403);
    const any = await validatePaymasterRequest(executeBody(CONTRIBUTE_BUNDLE(), { caller: "ANY_CALLER" }), bare);
    expect(any.allowed).toBe(true);
  });
});
