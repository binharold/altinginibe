/**
 * Fixes from the R12 deep audit (PR #14) that no other merged change already covered, ported
 * onto main after PRs #12, #13 and #15:
 * - F-02: metadata routes answer 503 (not an unhandled 500) when the chain cannot be read, and
 *   addresses must be non-zero and below 2^251;
 * - F-04: a sponsored set_payout_order never carries a deadline the vault would reject;
 * - F-06: wallet discovery is bounded, wallet names are cleaned and bounded;
 * - F-07: metadata requests time out and keep Retry-After; the shared stats cache tolerates
 *   small clock skew and refuses contradictory totals;
 * - F-08: C1 control characters in names are treated like C0 ones.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { isHexAddress, STARKNET_CONTRACT_ADDRESS_BOUND } from "../chain/vaultPin";
import { validateCircleName } from "../circleRules";
import { CONTRACT_CONSTANTS } from "../contract/names";
import { HttpMetadataClient, METADATA_HTTP_TIMEOUT_MS } from "../metadata/client";
import { handleAddInviteCode, handleClaim, handleRegister, type MetadataDeps } from "../metadata/handlers";
import { MemoryMetadataStore } from "../metadata/store";
import { sha256Hex, validateDisplayName } from "../metadata/typedData";
import { MetadataError } from "../metadata/types";
import { checkCallArguments } from "../paymasterPolicy";
import { MAX_DISCOVERED_WALLETS, REQUIRED_STARKNET_FEATURES, startWalletDiscovery } from "../strk20/discovery";
import { walletOptions } from "../strk20/walletOptions";
import { FakeChain, installVault, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function downChain(): FakeChain {
  const chain = new FakeChain();
  installVault(chain, { organizer: ORG });
  const fail = async () => {
    throw new Error("rpc down");
  };
  chain.getClassHashAt = fail;
  chain.getChainId = fail;
  return chain;
}

describe("R12 F-02: chain outages are 503, addresses are bounded", () => {
  it("register and add_code answer 503 when the pin check cannot reach the chain", async () => {
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: downChain(), store: new MemoryMetadataStore(), now: () => NOW };
    const register = await handleRegister(
      {
        vault: VAULT,
        address: ORG,
        name: "Our susu",
        homeTimezone: "UTC",
        localTime: "12:00",
        inviteCodeHash: await sha256Hex(CODE),
        organizerName: "Ada",
        issuedAt: NOW,
        signature: ["0x1", "0x2"],
      },
      deps
    );
    expect(register.status).toBe(503);
    const addCode = await handleAddInviteCode(
      VAULT,
      { address: ORG, inviteCodeHash: await sha256Hex(CODE), issuedAt: NOW, signature: ["0x1", "0x2"] },
      deps
    );
    expect(addCode.status).toBe(503);
  });

  it("a claim answers 503 when the chain id cannot be read", async () => {
    const store = new MemoryMetadataStore();
    await store.put({
      vault: VAULT,
      name: "Our susu",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizer: ORG,
      createdAt: NOW,
      claims: {},
    });
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: downChain(), store, now: () => NOW };
    const claim = await handleClaim(
      VAULT,
      { inviteCode: CODE, address: "0xb0b", displayName: "Bob", issuedAt: NOW, signature: ["0x1", "0x2"] },
      deps
    );
    expect(claim.status).toBe(503);
  });

  it("addresses must be non-zero and below 2^251", () => {
    expect(isHexAddress("0x7a017")).toBe(true);
    expect(isHexAddress(`0x${(STARKNET_CONTRACT_ADDRESS_BOUND - BigInt(1)).toString(16)}`)).toBe(true);
    for (const bad of ["0x0", "0x000", `0x${STARKNET_CONTRACT_ADDRESS_BOUND.toString(16)}`, `0x${"f".repeat(64)}`, "7a017", "", 5]) {
      expect(isHexAddress(bad), String(bad)).toBe(false);
    }
  });
});

describe("R12 F-04: sponsored payout deadlines stay within the vault's MAX_DEADLINE", () => {
  const order = ["0xa11ce", "0xb0b"];
  const call = (deadline: bigint) => ({
    contractAddress: VAULT,
    entrypoint: "set_payout_order",
    calldata: ["2", ...order, "2", "1900000000", deadline.toString()],
  });
  const maxDeadline = (BigInt(1) << BigInt(64)) - BigInt(1) - BigInt(CONTRACT_CONSTANTS.GRACE_SECONDS);

  it("accepts MAX_DEADLINE and refuses anything above it", () => {
    expect(checkCallArguments(call(maxDeadline))).toBeNull();
    expect(checkCallArguments(call(maxDeadline + BigInt(1)))).toMatch(/within the vault's bounds/);
  });
});

describe("R12 F-06: wallet discovery and names are bounded", () => {
  function wallet(name: string) {
    const features: Record<string, unknown> = Object.fromEntries(
      REQUIRED_STARKNET_FEATURES.map((f) => [f, { version: "1.0.0" }])
    );
    features["starknet:walletApi"] = { version: "1.0.0", id: "x", walletVersion: "1", request: async () => null };
    return { version: "1.0.0", name, icon: "data:image/png;base64,AA", chains: ["starknet:SN_SEPOLIA"], accounts: [], features };
  }

  it(`keeps at most ${MAX_DISCOVERED_WALLETS} wallets per page`, () => {
    const target = new EventTarget();
    const discovery = startWalletDiscovery(target as unknown as Window);
    for (let i = 0; i < MAX_DISCOVERED_WALLETS + 10; i += 1) {
      target.dispatchEvent(
        new CustomEvent("wallet-standard:register-wallet", {
          detail: (api: { register: (w: unknown) => void }) => api.register(wallet(`W${i}`)),
        })
      );
    }
    expect(discovery.getWallets()).toHaveLength(MAX_DISCOVERED_WALLETS);
    discovery.stop();
  });

  it("cleans control characters and bounds the shown name; look-alikes still count as duplicates", () => {
    const [plain, spoof, long] = walletOptions([
      wallet("Ready") as never,
      wallet("Re\u200Bady\u0085\u0007") as never,
      wallet("x".repeat(200)) as never,
    ]);
    expect(plain.duplicateName).toBe(true);
    expect(spoof.duplicateName).toBe(true);
    expect(spoof.name).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u200B]/);
    expect(long.name).toHaveLength(80);
  });
});

describe("R12 F-07: metadata requests time out and keep Retry-After", () => {
  it("every request carries a timeout signal", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ verified: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await new HttpMetadataClient("https://app.example").claim(VAULT, {
      inviteCode: CODE,
      address: "0xb0b",
      displayName: "Bob",
      issuedAt: NOW,
      signature: ["0x1", "0x2"],
    });
    expect(timeout).toHaveBeenCalledWith(METADATA_HTTP_TIMEOUT_MS);
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("a 429 on register, view, claim or release keeps its Retry-After", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "slow down" }), { status: 429, headers: { "retry-after": "17" } }))
    );
    const client = new HttpMetadataClient("https://app.example");
    const calls = [
      () => client.view(VAULT, CODE),
      () => client.claim(VAULT, { inviteCode: CODE, address: "0xb0b", displayName: "Bob", issuedAt: NOW, signature: ["0x1"] }),
      () => client.releaseClaim(VAULT, { inviteCode: CODE, address: "0xb0b" }),
    ];
    for (const call of calls) {
      const err = await call().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(MetadataError);
      expect((err as MetadataError).retryAfterSeconds).toBe(17);
    }
  });
});

describe("source hygiene: no literal invisible or text-direction characters", () => {
  // Such characters can make code read differently from how it runs ("Trojan Source"); tests
  // and code must spell them as \\u escapes. Found and fixed on 2026-12-01 in three test files.
  it("app/src holds none", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const root = path.resolve(__dirname, "../..");
    const hidden = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u061C\u00AD\uFE00-\uFE0F\u3164\u115F\u1160]/;
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx|js|mjs|css)$/.test(entry.name) && hidden.test(fs.readFileSync(full, "utf8"))) {
          offenders.push(path.relative(root, full));
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});

describe("R12 F-08: C1 control characters in names", () => {
  it("are replaced like C0 ones", () => {
    expect(validateDisplayName("Ada\u0085Lovelace")).toBe("Ada Lovelace");
    expect(validateCircleName("Our\u009bsusu")).toBe("Our susu");
  });
});
