import { describe, expect, it, vi } from "vitest";
import { STRK20_SEPOLIA } from "../strk20/config";
import {
  declaresStarknetChain,
  isStarknetStandardWallet,
  REQUIRED_STARKNET_FEATURES,
  startWalletDiscovery,
  walletApiIdentity,
  type StarknetStandardWallet,
} from "../strk20/discovery";
import { findWalletById, walletOptions } from "../strk20/walletOptions";
import { starknetWalletFeatures } from "./strk20Fixtures";
import {
  connectPrivateWallet,
  isExpectedChain,
  isIdentityChange,
  PrivateWalletError,
  safeWalletIcon,
  supportsWalletApi,
  type PrivateWalletAccount,
  type WalletApiPort,
} from "../strk20/privateWallet";

function standardWallet(
  name: string,
  features: readonly string[] = REQUIRED_STARKNET_FEATURES,
  walletApi: Record<string, unknown> = {}
) {
  return {
    version: "1.0.0",
    name,
    icon: "data:image/svg+xml;base64,AAAA",
    chains: ["starknet:SN_SEPOLIA"],
    accounts: [],
    features: Object.fromEntries(
      Object.entries(starknetWalletFeatures({ "starknet:walletApi": walletApi })).filter(([f]) => features.includes(f))
    ),
  } as unknown as StarknetStandardWallet;
}

function registerEvent(wallet: unknown) {
  return new CustomEvent("wallet-standard:register-wallet", {
    detail: (api: { register: (...w: unknown[]) => () => void }) => api.register(wallet),
  });
}

describe("Wallet Standard discovery", () => {
  it("keeps only wallets with every Starknet feature", () => {
    expect(isStarknetStandardWallet(standardWallet("Ready"))).toBe(true);
    expect(isStarknetStandardWallet(standardWallet("Solana only", ["standard:connect"]))).toBe(false);
    expect(isStarknetStandardWallet(null)).toBe(false);
  });

  it("finds wallets that register after the app and wallets that were waiting for app-ready", () => {
    const target = new EventTarget() as unknown as Window;
    const early = standardWallet("Xverse");
    target.addEventListener("wallet-standard:app-ready", (event) => {
      (event as CustomEvent<{ register: (w: unknown) => void }>).detail.register(early);
    });
    const discovery = startWalletDiscovery(target);
    const seen = vi.fn();
    discovery.subscribe(seen);
    const ready = standardWallet("Ready");
    target.dispatchEvent(registerEvent(ready));
    target.dispatchEvent(registerEvent(ready)); // the same wallet object again: ignored
    target.dispatchEvent(registerEvent(standardWallet("EVM", ["standard:connect"])));
    expect(discovery.getWallets().map((w) => w.name)).toEqual(["Xverse", "Ready"]);
    expect(seen).toHaveBeenCalledTimes(1);
    discovery.stop();
    target.dispatchEvent(registerEvent(standardWallet("Late")));
    expect(discovery.getWallets().map((w) => w.name)).toEqual(["Xverse", "Ready"]);
  });

  it("keeps a second wallet with the same name instead of letting the first one hide it (review A3)", () => {
    const target = new EventTarget() as unknown as Window;
    const discovery = startWalletDiscovery(target);
    const impostor = standardWallet("Ready", REQUIRED_STARKNET_FEATURES, { id: "evil", walletVersion: "9.9" });
    const real = standardWallet("Ready", REQUIRED_STARKNET_FEATURES, { id: "ready", walletVersion: "5.4.1" });
    target.dispatchEvent(registerEvent(impostor));
    target.dispatchEvent(registerEvent(real));
    const wallets = discovery.getWallets();
    expect(wallets).toEqual([impostor, real]);

    const options = walletOptions(wallets);
    expect(options.map((o) => o.duplicateName)).toEqual([true, true]);
    expect(options.map((o) => [o.walletApiId, o.walletVersion])).toEqual([
      ["evil", "9.9"],
      ["ready", "5.4.1"],
    ]);
    // Ids are per wallet object, never the (spoofable) name.
    expect(new Set(options.map((o) => o.id)).size).toBe(2);
    expect(findWalletById(wallets, options[1].id)).toBe(real);
    expect(findWalletById(wallets, "Ready")).toBeUndefined();
    expect(walletOptions([real])[0]).toMatchObject({ id: options[1].id, duplicateName: false });
    discovery.stop();
  });

  it("shows only a short, plain Wallet API id and version", () => {
    expect(walletApiIdentity(standardWallet("A", REQUIRED_STARKNET_FEATURES, { id: "argentX", walletVersion: "5.4.1" }))).toEqual({
      id: "argentX",
      version: "5.4.1",
    });
    expect(
      walletApiIdentity(standardWallet("B", REQUIRED_STARKNET_FEATURES, { id: "<img src=x>", walletVersion: "x".repeat(80) }))
    ).toEqual({ id: null, version: null });
    expect(walletApiIdentity(standardWallet("C"))).toEqual({ id: null, version: null });
  });

  it("lets a wallet unregister itself", () => {
    const target = new EventTarget() as unknown as Window;
    const discovery = startWalletDiscovery(target);
    let unregister: () => void = () => undefined;
    target.dispatchEvent(
      new CustomEvent("wallet-standard:register-wallet", {
        detail: (api: { register: (w: unknown) => () => void }) => {
          unregister = api.register(standardWallet("Ready"));
        },
      })
    );
    expect(discovery.getWallets()).toHaveLength(1);
    unregister();
    expect(discovery.getWallets()).toHaveLength(0);
  });

  it.each(REQUIRED_STARKNET_FEATURES)("drops a wallet whose %s feature is only named or has no method", (feature) => {
    const named = standardWallet("Named");
    (named.features as unknown as Record<string, unknown>)[feature] = { version: "1.0.0" };
    expect(isStarknetStandardWallet(named)).toBe(false);
    const empty = standardWallet("Empty");
    (empty.features as unknown as Record<string, unknown>)[feature] = null;
    expect(isStarknetStandardWallet(empty)).toBe(false);
    const notCallable = standardWallet("Not callable");
    const method = { "starknet:walletApi": "request", "standard:connect": "connect", "standard:disconnect": "disconnect", "standard:events": "on" }[feature];
    (notCallable.features as unknown as Record<string, Record<string, unknown>>)[feature][method] = "yes";
    expect(isStarknetStandardWallet(notCallable)).toBe(false);
  });

  it("drops a wallet whose feature getter throws instead of breaking discovery", () => {
    const hostile = standardWallet("Hostile");
    Object.defineProperty(hostile.features, "standard:events", {
      get() {
        throw new Error("boom");
      },
    });
    expect(isStarknetStandardWallet(hostile)).toBe(false);
  });

  it("drops a wallet that lists its chains without Sepolia, keeps one with no chain list", () => {
    const SEPOLIA = STRK20_SEPOLIA.chainId;
    const withChains = (chains: unknown) => ({ ...standardWallet("W"), chains }) as unknown as StarknetStandardWallet;
    expect(declaresStarknetChain(withChains(["starknet:SN_SEPOLIA"]), SEPOLIA)).toBe(true);
    expect(declaresStarknetChain(withChains(["starknet:SN_MAIN", "starknet:0x534e5f5345504f4c4941"]), SEPOLIA)).toBe(true);
    expect(declaresStarknetChain(withChains([]), SEPOLIA)).toBe(true);
    expect(declaresStarknetChain(withChains(undefined), SEPOLIA)).toBe(true);
    expect(declaresStarknetChain(withChains(["starknet:SN_MAIN"]), SEPOLIA)).toBe(false);
    expect(declaresStarknetChain(withChains(["SN_SEPOLIA"]), SEPOLIA)).toBe(false);
    expect(declaresStarknetChain(withChains(["solana:devnet", 7]), SEPOLIA)).toBe(false);

    const target = new EventTarget() as unknown as Window;
    const discovery = startWalletDiscovery(target, { chainId: SEPOLIA });
    target.dispatchEvent(registerEvent(withChains(["starknet:SN_MAIN"])));
    target.dispatchEvent(registerEvent({ ...standardWallet("Sepolia"), chains: ["starknet:SN_SEPOLIA"] }));
    expect(discovery.getWallets().map((w) => w.name)).toEqual(["Sepolia"]);
    discovery.stop();
  });

  it("is inert without a window (server rendering)", () => {
    const discovery = startWalletDiscovery(undefined);
    expect(discovery.getWallets()).toEqual([]);
  });
});

describe("Wallet API capability and network checks", () => {
  it.each([
    [["0.10.4"], true],
    [["0.10.3", "0.10.4"], true],
    [["0.11.0"], true],
    [["1.0.0"], true],
    [["0.10.3"], false],
    [["0.9.9"], false],
    [["garbage"], false],
    [[], false],
  ])("supportsWalletApi(%j) = %s", (versions, expected) => {
    expect(supportsWalletApi(versions as string[])).toBe(expected);
  });

  it("accepts Sepolia as hex or short string and nothing else", () => {
    expect(isExpectedChain("0x534e5f5345504f4c4941", STRK20_SEPOLIA.chainId)).toBe(true);
    expect(isExpectedChain("SN_SEPOLIA", STRK20_SEPOLIA.chainId)).toBe(true);
    expect(isExpectedChain("0x534e5f4d41494e", STRK20_SEPOLIA.chainId)).toBe(false);
    expect(isExpectedChain("SN_MAIN", STRK20_SEPOLIA.chainId)).toBe(false);
    expect(isExpectedChain("", STRK20_SEPOLIA.chainId)).toBe(false);
  });
});

describe("connectPrivateWallet", () => {
  const account = {
    address: "0xa11ce",
    strk20InvokeTransaction: vi.fn(),
    strk20ShadowAccountCommitment: vi.fn(),
    strk20Balances: vi.fn(),
    execute: vi.fn(),
  } as unknown as PrivateWalletAccount;

  function port(overrides: Partial<WalletApiPort> = {}): WalletApiPort {
    return {
      supportedWalletApi: async () => ["0.10.4"],
      requestChainId: async () => "0x534e5f5345504f4c4941",
      connect: async () => account,
      subscribe: () => () => undefined,
      ...overrides,
    };
  }
  const options = (p: WalletApiPort) => ({ rpcUrl: "https://rpc.example", infra: STRK20_SEPOLIA, port: p });

  it("connects a Wallet API 0.10.4 wallet on Sepolia through WalletAccountV6", async () => {
    const connect = vi.fn(async () => account);
    const conn = await connectPrivateWallet(standardWallet("Ready"), options(port({ connect })));
    expect(conn.walletName).toBe("Ready");
    expect(conn.account).toBe(account);
    expect(connect).toHaveBeenCalledWith("https://rpc.example", expect.objectContaining({ name: "Ready" }));
  });

  it("refuses wallets without shadow-account support before asking for an account", async () => {
    const connect = vi.fn(async () => account);
    await expect(
      connectPrivateWallet(standardWallet("Old"), options(port({ supportedWalletApi: async () => ["0.10.3"], connect })))
    ).rejects.toMatchObject({ key: "PRIVATE_WALLET_UNSUPPORTED" });
    expect(connect).not.toHaveBeenCalled();
  });

  it("refuses a wallet without a callable feature before any wallet request", async () => {
    const supportedWalletApi = vi.fn(async () => ["0.10.4"]);
    const broken = standardWallet("Ready");
    (broken.features as unknown as Record<string, Record<string, unknown>>)["standard:events"] = { version: "1.0.0" };
    await expect(connectPrivateWallet(broken, options(port({ supportedWalletApi })))).rejects.toMatchObject({
      key: "PRIVATE_WALLET_UNSUPPORTED",
    });
    expect(supportedWalletApi).not.toHaveBeenCalled();
  });

  it.each([
    ["a string", async () => "0.10.4"],
    ["numbers", async () => [0.1, 10, 4]],
    ["nothing", async () => undefined],
    ["a plain failure", async () => Promise.reject(new Error("Unknown method"))],
  ])("treats a version answer that is %s as unsupported and asks nothing else", async (_label, answer) => {
    const requestChainId = vi.fn(async () => STRK20_SEPOLIA.chainId);
    const connect = vi.fn(async () => account);
    await expect(
      connectPrivateWallet(
        standardWallet("Ready"),
        options(port({ supportedWalletApi: answer as unknown as WalletApiPort["supportedWalletApi"], requestChainId, connect }))
      )
    ).rejects.toMatchObject({ key: "PRIVATE_WALLET_UNSUPPORTED" });
    expect(requestChainId).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it("keeps a Wallet API error from the version query (for example a refusal) as it is", async () => {
    const refusal = { code: 113, message: "User refused (USER_REFUSED_OP)" };
    await expect(
      connectPrivateWallet(standardWallet("Ready"), options(port({ supportedWalletApi: async () => Promise.reject(refusal) })))
    ).rejects.toBe(refusal);
  });

  it("refuses any network but Sepolia", async () => {
    await expect(
      connectPrivateWallet(standardWallet("Ready"), options(port({ requestChainId: async () => "SN_MAIN" })))
    ).rejects.toBeInstanceOf(PrivateWalletError);
  });

  it("refuses a connection without an account", async () => {
    await expect(
      connectPrivateWallet(
        standardWallet("Ready"),
        options(port({ connect: async () => ({ ...account, address: "0x0" }) as PrivateWalletAccount }))
      )
    ).rejects.toMatchObject({ key: "PRIVATE_NO_ACCOUNT" });
  });
});

describe("wallet change events", () => {
  const MAIN = "0xa11ce";
  const SEPOLIA = STRK20_SEPOLIA.chainId;

  it("ignores a repeat of the same account on Sepolia and feature-only changes", () => {
    expect(isIdentityChange({ accounts: [{ address: "0x0a11ce", chains: ["starknet:SN_SEPOLIA"] }] }, MAIN, SEPOLIA)).toBe(false);
    expect(isIdentityChange({ accounts: [{ address: MAIN }] }, MAIN, SEPOLIA)).toBe(false);
    expect(isIdentityChange({ features: {} }, MAIN, SEPOLIA)).toBe(false);
    expect(isIdentityChange(null, MAIN, SEPOLIA)).toBe(false);
  });

  it("reacts to another account, no account, or another network", () => {
    expect(isIdentityChange({ accounts: [{ address: "0xb0b" }] }, MAIN, SEPOLIA)).toBe(true);
    expect(isIdentityChange({ accounts: [] }, MAIN, SEPOLIA)).toBe(true);
    expect(isIdentityChange({ accounts: [{ address: MAIN, chains: ["starknet:SN_MAIN"] }] }, MAIN, SEPOLIA)).toBe(true);
    expect(isIdentityChange({ chains: ["starknet:SN_MAIN"] }, MAIN, SEPOLIA)).toBe(true);
    expect(isIdentityChange({ chains: ["starknet:0x534e5f5345504f4c4941"] }, MAIN, SEPOLIA)).toBe(false);
  });
});

describe("wallet icons", () => {
  it("renders only image data URIs supplied by the extension", () => {
    expect(safeWalletIcon("data:image/svg+xml;base64,AAAA")).toBe("data:image/svg+xml;base64,AAAA");
    expect(safeWalletIcon("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
    expect(safeWalletIcon("javascript:alert(1)")).toBeNull();
    expect(safeWalletIcon("https://tracker.example/pixel.png")).toBeNull();
    expect(safeWalletIcon(undefined)).toBeNull();
  });
});
