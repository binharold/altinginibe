import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hash } from "starknet";
import { ERC20_ENTRYPOINTS, SAVINGS_VAULT_WRITE_ENTRYPOINTS,
  VAULT_WRITE_ENTRYPOINTS } from "../contract/names";
import {
  buildControllerSessionPolicies,
  buildSessionPolicies,
  setSessionApprovalReaderForTests,
  readSessionApprovals,
  SESSION_VAULT_METHODS,
  toControllerSessionPolicies,
} from "../wallets/starkzapWallet";
import { FakeChain, installVault, TEST_CONFIG, TOKEN } from "./fakeChain";

// docs/reviews/R9-security-review.md

const APP_DIR = path.resolve(__dirname, "../../..");
const SEPOLIA = {
  network: "sepolia" as const,
  factoryAddress: "0x29f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83",
  tokenAddress: "0x73e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0",
};
const VAULT_A = "0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55";
const VAULT_B = "0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a";

function sessionFor(vaults: string[], amounts: bigint[]) {
  return toControllerSessionPolicies(
    buildSessionPolicies(SEPOLIA, vaults),
    SEPOLIA.tokenAddress,
    vaults.map((spender, i) => ({ spender, amount: amounts[i] }))
  );
}

describe("R9 security review", () => {
  it("R9-4: Next.js does not send X-Powered-By", () => {
    const config = fs.readFileSync(path.join(APP_DIR, "next.config.ts"), "utf8");
    expect(config).toMatch(/poweredByHeader:\s*false/);
  });

  it("R9-1/R9-2: no method-only token approve and no leave in the method policies", () => {
    const policies = buildSessionPolicies(SEPOLIA, [VAULT_A]);
    expect(policies.some((p) => p.method === ERC20_ENTRYPOINTS.approve)).toBe(false);
    expect(policies.some((p) => p.method === VAULT_WRITE_ENTRYPOINTS.leave)).toBe(false);
    expect(SESSION_VAULT_METHODS).not.toContain(VAULT_WRITE_ENTRYPOINTS.leave);
    expect(SESSION_VAULT_METHODS).toHaveLength(
      Object.values(VAULT_WRITE_ENTRYPOINTS).length - 1 + Object.values(SAVINGS_VAULT_WRITE_ENTRYPOINTS).length
    );
  });

  it("R9-1: every approval is bounded to one vault and its contribution", () => {
    const session = sessionFor([VAULT_A, VAULT_B], [BigInt(100_000_000), BigInt(25_000_000)]);
    const token = session.contracts[SEPOLIA.tokenAddress];
    const approves = token.methods.filter((m) => m.entrypoint === "approve");
    expect(approves).toEqual([
      { name: "Approve one contribution", entrypoint: "approve", spender: VAULT_A, amount: "0x5f5e100" },
      { name: "Approve one contribution", entrypoint: "approve", spender: VAULT_B, amount: "0x17d7840" },
    ]);
    // Zero amounts and duplicate spenders give no approval.
    const odd = toControllerSessionPolicies([], SEPOLIA.tokenAddress, [
      { spender: VAULT_A, amount: BigInt(0) },
      { spender: VAULT_B, amount: BigInt(5) },
      { spender: VAULT_B.toUpperCase().replace("0X", "0x"), amount: BigInt(6) },
    ]);
    expect(odd.contracts[SEPOLIA.tokenAddress].methods).toHaveLength(1);
  });

  it("the object form passes Starkzap's length check but never serializes a length key", () => {
    const session = sessionFor([VAULT_A], [BigInt(1)]);
    expect(Array.isArray(session)).toBe(false);
    expect(session.length).toBeGreaterThan(0);
    expect(Object.keys(session)).toEqual(["contracts", "messages"]);
    expect(JSON.stringify(session)).not.toContain("length");
  });

  it("the installed Cartridge Controller turns it into bounded ApprovalPolicies (pinned 0.13.16)", async () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(APP_DIR, "node_modules/@cartridge/controller/package.json"), "utf8")
    );
    expect(pkg.version).toBe("0.13.16");
    const cartridge = await import("@cartridge/controller");
    const session = sessionFor([VAULT_A, VAULT_B], [BigInt(100_000_000), BigInt(25_000_000)]);
    // Starkzap hands the policies to toSessionPolicies: a non-array comes back unchanged.
    expect(cartridge.toSessionPolicies(session as never)).toBe(session);
    const wasm = cartridge.toWasmPolicies(cartridge.parsePolicies(session as never)) as unknown as Array<
      Record<string, string>
    >;
    const approvals = wasm.filter((p) => "spender" in p);
    expect(approvals.map((p) => [BigInt(p.target), BigInt(p.spender), BigInt(p.amount)])).toEqual([
      [BigInt(SEPOLIA.tokenAddress), BigInt(VAULT_A), BigInt(100_000_000)],
      [BigInt(SEPOLIA.tokenAddress), BigInt(VAULT_B), BigInt(25_000_000)],
    ]);
    // No method-level approve (any spender, any amount) and no leave anywhere in the session.
    const methods = wasm.filter((p) => "method" in p).map((p) => BigInt(p.method));
    expect(methods).not.toContain(BigInt(hash.getSelectorFromName("approve")));
    expect(methods).not.toContain(BigInt(hash.getSelectorFromName("leave")));
    expect(methods).toContain(BigInt(hash.getSelectorFromName("contribute")));
  });

  it("Starkzap still forwards non-array policies unchanged (pinned 4.0.1)", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(APP_DIR, "node_modules/starkzap/package.json"), "utf8"));
    expect(pkg.version).toBe("4.0.1");
    const source = fs.readFileSync(
      path.join(APP_DIR, "node_modules/starkzap/dist/src/wallet/cartridge.js"),
      "utf8"
    );
    expect(source).toContain("if (options.policies && options.policies.length > 0) {");
    expect(source).toContain("controllerOptions.policies = toSessionPolicies(options.policies);");
  });

  it("grants no session method permissions to a vault that fails verification", async () => {
    const chain = new FakeChain();
    const verified = "0x7a017";
    const rejected = "0x7a018";
    installVault(chain, { vault: verified, organizer: "0xa11ce" });
    setSessionApprovalReaderForTests((config, vaults) => readSessionApprovals(config, vaults, chain));
    try {
      const result = await buildControllerSessionPolicies(TEST_CONFIG, [verified, rejected]);
      expect(result.coveredVaults).toEqual([verified]);
      expect(result.policies.contracts[verified].methods).toContainEqual(
        expect.objectContaining({ entrypoint: "contribute" })
      );
      expect(result.policies.contracts[rejected]).toBeUndefined();
    } finally {
      setSessionApprovalReaderForTests(null);
    }
  });

  it("approvals come only from pinned vaults, with the on-chain contribution", async () => {
    const chain = new FakeChain();
    const good = "0x7a017";
    const unpinned = "0x7a018";
    installVault(chain, { vault: good, organizer: "0xa11ce", contribution: BigInt(42_000_000) });
    installVault(chain, { vault: unpinned, organizer: "0xa11ce", contribution: BigInt(9) });
    chain.classHashes.set(unpinned, "0xbad"); // wrong class: never approved
    const approvals = await readSessionApprovals(TEST_CONFIG, [good, unpinned, "0x7a019"], chain);
    expect(approvals).toEqual([{ spender: good, amount: BigInt(42_000_000) }]);
    expect(TOKEN).toBe(TEST_CONFIG.tokenAddress);
  });
});
