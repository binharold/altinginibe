import { RpcError, RpcProvider } from "starknet";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeFelt } from "../chain/config";
import { createChainRpc, isContractNotFoundError, withChainGuard } from "../chain/rpc";
import { SN_MAIN_CHAIN_ID } from "../contract/network";
import { handleAddInviteCode, handleClaim, handleRegister, type MetadataDeps } from "../metadata/handlers";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { SignatureCheckUnavailableError, verifyAccountSignature } from "../metadata/verify";
import { CHAIN_ID, FakeChain, installVault, signTyped, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const GHOST = "0x6057";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;

function td(issuedAt = NOW) {
  return buildCircleActionTypedData({
    chainId: CHAIN_ID,
    action: "claim",
    vault: normalizeFelt(VAULT),
    fields: { displayName: "Ghost", inviteCodeHash: "0".repeat(64) },
    issuedAt,
  });
}

/** starknet.js error exactly as the provider throws it for a JSON-RPC error reply. */
function rpcError(code: number, message: string): RpcError {
  return new RpcError({ code, message } as never, "starknet_getClassHashAt", {});
}

/** A real RpcProvider (batching like production) whose node replies with `reply`. */
function providerReplying(reply: (method: string) => { result?: unknown; error?: unknown }): RpcProvider {
  const baseFetch = async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as unknown;
    const answer = (req: { id: number; method: string }) => ({ jsonrpc: "2.0", id: req.id, ...reply(req.method) });
    const out = Array.isArray(body) ? body.map(answer) : answer(body as { id: number; method: string });
    return new Response(JSON.stringify(out), { headers: { "content-type": "application/json" } });
  };
  return new RpcProvider({ nodeUrl: "http://127.0.0.1:1/rpc", batch: 0, baseFetch: baseFetch as typeof fetch });
}

describe("transaction receipt status", () => {
  it("requires an explicit execution status before reporting success", async () => {
    const provider = providerReplying(() => ({ result: null }));
    const wait = vi.spyOn(provider, "waitForTransaction");
    const chain = createChainRpc(provider);
    wait.mockResolvedValueOnce({ value: { events: [] } } as never);
    wait.mockResolvedValueOnce({ value: { execution_status: "SUCCEEDED", events: [] } } as never);

    expect((await chain.waitForTransaction("0x123")).executionStatus).toBe("UNKNOWN");
    expect((await chain.waitForTransaction("0x456")).executionStatus).toBe("SUCCEEDED");
  });
});

describe("isContractNotFoundError", () => {
  it("accepts only JSON-RPC code 20", () => {
    expect(isContractNotFoundError(rpcError(20, "Contract not found"))).toBe(true);
    expect(isContractNotFoundError({ baseError: { code: 20 } })).toBe(true);
    expect(isContractNotFoundError(rpcError(24, "Block not found"))).toBe(false);
    expect(isContractNotFoundError(rpcError(-32603, "Internal error"))).toBe(false);
    expect(isContractNotFoundError(new Error("Contract not found"))).toBe(false);
    expect(isContractNotFoundError(new TypeError("fetch failed"))).toBe(false);
    expect(isContractNotFoundError(null)).toBe(false);
    expect(isContractNotFoundError("20")).toBe(false);
  });

  it("matches what starknet.js really throws for an undeployed account (batched provider)", async () => {
    const rpc = createChainRpc(
      providerReplying((method) =>
        method === "starknet_getClassHashAt"
          ? { error: { code: 20, message: "Contract not found" } }
          : { result: "0.9.0" }
      )
    );
    const err = await rpc.getClassHashAt(GHOST).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RpcError);
    expect(isContractNotFoundError(err)).toBe(true);
    const sig = signTyped(td(), GHOST, "0x777");
    expect(await verifyAccountSignature(rpc, GHOST, td(), sig)).toBe("unverifiable");
  });

  it("fails closed when the real provider gets another error", async () => {
    const rpc = createChainRpc(
      providerReplying(() => ({ error: { code: -32603, message: "Internal error" } }))
    );
    const sig = signTyped(td(), GHOST, "0x777");
    await expect(verifyAccountSignature(rpc, GHOST, td(), sig)).rejects.toBeInstanceOf(
      SignatureCheckUnavailableError
    );
  });
});

describe("verifyAccountSignature (R7 O-1: fail closed)", () => {
  let chain: FakeChain;

  beforeEach(() => {
    chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    chain.addAccount(ORG, ORG_KEY);
  });

  it("is valid / invalid for a deployed account", async () => {
    expect(await verifyAccountSignature(chain, ORG, td(), signTyped(td(), ORG, ORG_KEY))).toBe("valid");
    expect(await verifyAccountSignature(chain, ORG, td(), signTyped(td(), ORG, "0x1"))).toBe("invalid");
  });

  it("is unverifiable only for CONTRACT_NOT_FOUND", async () => {
    expect(await verifyAccountSignature(chain, GHOST, td(), ["0x1", "0x2"])).toBe("unverifiable");
  });

  it("throws on an RPC outage, timeout, other RPC error or wrong chain", async () => {
    for (const failure of [
      new TypeError("fetch failed"),
      new Error("The operation was aborted due to timeout"),
      rpcError(-32603, "Internal error"),
      rpcError(24, "Block not found"),
    ]) {
      chain.getClassHashAt = async () => {
        throw failure;
      };
      await expect(verifyAccountSignature(chain, GHOST, td(), ["0x1", "0x2"])).rejects.toBeInstanceOf(
        SignatureCheckUnavailableError
      );
    }
    const mainnet = new FakeChain();
    mainnet.getChainId = async () => SN_MAIN_CHAIN_ID;
    await expect(
      verifyAccountSignature(withChainGuard(mainnet, "sepolia"), GHOST, td(), ["0x1", "0x2"])
    ).rejects.toBeInstanceOf(SignatureCheckUnavailableError);
  });
});

describe("handlers answer 503 and store nothing when the signature check is unavailable", () => {
  let chain: FakeChain;
  let deps: MetadataDeps;

  beforeEach(() => {
    chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    chain.addAccount(ORG, ORG_KEY);
    deps = { config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => NOW };
  });

  async function register() {
    const fields = {
      name: "Our susu",
      homeTimezone: "Africa/Lagos",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizerName: "Ada",
    };
    const t = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields, issuedAt: NOW });
    return { vault: VAULT, ...fields, address: ORG, issuedAt: NOW, signature: signTyped(t, ORG, ORG_KEY) };
  }

  async function claim(issuedAt = NOW) {
    const t = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "claim",
      vault: normalizeFelt(VAULT),
      fields: { displayName: "Ghost", inviteCodeHash: await sha256Hex(CODE) },
      issuedAt,
    });
    return { inviteCode: CODE, address: GHOST, displayName: "Ghost", issuedAt, signature: signTyped(t, GHOST, "0x777") };
  }

  function outageFor(address: string) {
    const original = chain.getClassHashAt.bind(chain);
    chain.getClassHashAt = async (a: string) => {
      if (normalizeFelt(a) === normalizeFelt(address)) throw new TypeError("fetch failed");
      return original(a);
    };
  }

  it("claim: outage -> 503 and no unverified claim is stored; CONTRACT_NOT_FOUND -> stored unverified", async () => {
    expect((await handleRegister(await register(), deps)).status).toBe(200);
    outageFor(GHOST);
    const res = await handleClaim(VAULT, await claim(), deps);
    expect(res.status).toBe(503);
    expect((await deps.store.get(VAULT))!.claims[normalizeFelt(GHOST)]).toBeUndefined();

    chain = new FakeChain();
    installVault(chain, { organizer: ORG });
    deps = { ...deps, rpc: chain };
    expect(await handleClaim(VAULT, await claim(NOW + 1), deps)).toEqual({ status: 200, body: { verified: false } });
    expect((await deps.store.get(VAULT))!.claims[normalizeFelt(GHOST)]).toMatchObject({ verified: false });
  });

  it("register and add-code: outage -> 503 and nothing written", async () => {
    outageFor(ORG);
    expect((await handleRegister(await register(), deps)).status).toBe(503);
    expect(await deps.store.get(VAULT)).toBeNull();
    const res = await handleAddInviteCode(VAULT, { address: ORG, issuedAt: NOW, signature: ["0x1", "0x2"], inviteCodeHash: "a".repeat(64) }, deps);
    expect(res.status).toBe(503);
  });
});
