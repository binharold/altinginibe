import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { config as proxyConfig } from "../../proxy";
import { handleNetlifyEdgeRequest, type NetlifyEdgeContext } from "../netlifyEdgeGate";
import { createChainPolicyDeps, getDefaultPolicyDeps } from "../paymasterHandler";
import { validatePaymasterRequest } from "../paymasterPolicy";
import { getWalletConfig } from "../wallet";
import { buildSessionPolicies } from "../wallets/starkzapWallet";
import { buildBody } from "./fixtures/snip29";
import { FACTORY, FakeChain, installVault, TEST_CONFIG, TOKEN, VAULT, VAULT_CLASS } from "./fakeChain";

const ORG = "0xa11ce";

describe("paymaster deps in chain modes", () => {
  it("fail closed when a chain mode has no chain configuration", async () => {
    const deps = getDefaultPolicyDeps({ NEXT_PUBLIC_WALLET_MODE: "devnet", NEXT_PUBLIC_STARKNET_NETWORK: "devnet" });
    expect(await deps.isCircle(VAULT)).toBe(false);
    expect(await deps.getVaultContribution!(VAULT)).toBeNull();
  });

  it("sponsor only pinned vaults and only the exact on-chain contribution", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: ORG, contribution: BigInt(5_000_000) });
    const deps = createChainPolicyDeps(TEST_CONFIG, chain);
    expect(await deps.isCircle(VAULT)).toBe(true);
    expect(await deps.getVaultContribution!(VAULT)).toBe(BigInt(5_000_000));

    // R7 Y-1: strict SNIP-29 body, as starknet.js PaymasterRpc sends it.
    const request = (amount: string) =>
      buildBody([
        { contractAddress: TOKEN, entrypoint: "approve", calldata: [VAULT, amount, "0"] },
        { contractAddress: VAULT, entrypoint: "contribute", calldata: ["1"] },
      ]);
    expect((await validatePaymasterRequest(request("5000000"), deps)).allowed).toBe(true);
    expect((await validatePaymasterRequest(request("5000001"), deps)).allowed).toBe(false);

    // A registered vault deployed from another class is refused (class-hash pin).
    chain.classHashes.set(VAULT, "0xbad");
    expect(await deps.isCircle(VAULT)).toBe(false);
    expect((await validatePaymasterRequest(request("5000000"), deps)).allowed).toBe(false);
    expect(VAULT_CLASS).toBeTruthy();
  });
});

describe("wallet modes", () => {
  it("accepts mock|devnet|starkzap and needs no Starkzap app ID", () => {
    expect(getWalletConfig({ NEXT_PUBLIC_WALLET_MODE: "starkzap", NEXT_PUBLIC_STARKNET_NETWORK: "sepolia" }).mode).toBe("starkzap");
    expect(getWalletConfig({ NEXT_PUBLIC_WALLET_MODE: "devnet", NEXT_PUBLIC_STARKNET_NETWORK: "devnet" }).mode).toBe("devnet");
    expect(() => getWalletConfig({ NEXT_PUBLIC_WALLET_MODE: "privy", NEXT_PUBLIC_STARKNET_NETWORK: "devnet" })).toThrow();
  });

  it("never allows the devnet test wallet on Sepolia", () => {
    expect(() =>
      getWalletConfig({ NEXT_PUBLIC_WALLET_MODE: "devnet", NEXT_PUBLIC_STARKNET_NETWORK: "sepolia" })
    ).toThrow(/devnet/);
  });

  it("requests narrow Cartridge session policies (factory and known vault writes; no method-only approve, no leave)", () => {
    const policies = buildSessionPolicies(TEST_CONFIG, [VAULT, VAULT.toUpperCase().replace("0X", "0x")]);
    expect(policies[0]).toEqual({ target: FACTORY, method: "create_circle" });
    const methods = policies.slice(1).map((p) => p.method);
    expect(methods).toHaveLength(15); // 12 rotating writes (no leave) + 3 savings writes
    expect(methods).not.toContain("approve");
    expect(methods).not.toContain("leave");
    expect(methods).not.toContain("transfer");
    expect(methods).not.toContain("transfer_from");
    expect(policies.some((p) => p.target === TOKEN)).toBe(false);
    expect(policies.every((p) => p.target !== "*")).toBe(true);
  });
});

function appRoutes(): string[] {
  const appDir = path.resolve(__dirname, "../../app");
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "page.tsx" || entry.name === "route.ts") {
        const rel = path.relative(appDir, path.dirname(full)).split(path.sep).join("/");
        const route = `/${rel}`
          .replace(/\[[^\]]+\]/g, "0x7a017")
          .replace(/\/$/, "");
        out.push(route === "" ? "/" : route);
      }
    }
  };
  walk(appDir);
  return out;
}

describe("country gate covers every page and API route (red line 7)", () => {
  // Netlify is the only hosting platform: its edge function gates every route the proxy matches.
  const env: Record<string, string> = { BLOCKED_COUNTRIES: "IN,GH,ZA" };
  const readEnv = (name: string) => env[name];
  const routes = appRoutes();
  const gate = (route: string, country: string, read: (name: string) => string | undefined = readEnv) => {
    const context: NetlifyEdgeContext = {
      geo: { country: { code: country } },
      ip: "203.0.113.7",
      next: async () => new Response("origin", { status: 200 }),
    };
    return handleNetlifyEdgeRequest(new Request(`https://circle.example.com${route}`), context, read);
  };

  it("discovers the new routes", () => {
    for (const r of ["/", "/create", "/join/0x7a017", "/api/circles", "/api/circles/0x7a017/view", "/api/circles/0x7a017/claims", "/api/paymaster"]) {
      expect(routes).toContain(r);
    }
  });

  it.each(["IN", "GH", "ZA"])("blocks %s on every route except /blocked", async (country) => {
    const matcher = new RegExp(`^${proxyConfig.matcher[0]}$`);
    for (const route of routes) {
      expect(matcher.test(route), `proxy matcher skips ${route}`).toBe(true);
      const res = await gate(route, country);
      if (route === "/blocked") {
        expect(res.status).toBe(200);
      } else if (route.startsWith("/api/")) {
        expect(res.status, route).toBe(451);
      } else {
        expect(res.status, route).toBe(307);
        expect(res.headers.get("location")).toContain("/blocked");
      }
    }
  });

  it("lets other countries through and honours a configured list", async () => {
    expect((await gate("/api/circles", "MX")).status).toBe(200);
    const custom = (name: string) => (name === "BLOCKED_COUNTRIES" ? "MX" : undefined);
    expect((await gate("/api/circles", "MX", custom)).status).toBe(451);
  });
});
