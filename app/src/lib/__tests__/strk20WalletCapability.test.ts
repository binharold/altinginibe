/**
 * Private mode (beta): a privacy wallet that cannot work must not look supported. The chooser
 * offers only wallets whose Starknet features are callable and that support Sepolia; the
 * click re-checks that before the passkey session is signed out; a wallet that cannot report
 * its Wallet API version is refused as unsupported. Synthetic wallets only (no real wallet).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STRK20_SEPOLIA } from "../strk20/config";
import {
  acknowledgePrivateWarning,
  connectPrivateWalletById,
  getPrivateSessionSnapshot,
  initPrivateSession,
  resetPrivateSessionForTests,
  setPrivateSessionRpcForTests,
} from "../strk20/privateSession";
import { privateStep } from "../strk20/privateFlow";
import { FakeChain } from "./fakeChain";
import { installAnonymizer, starknetWalletFeatures } from "./strk20Fixtures";

const control = vi.hoisted(() => ({
  pending: [] as Array<{ resolve: (value: unknown) => void; address: string }>,
  disconnected: [] as string[],
}));

vi.mock("starkzap", () => ({
  StarkZap: class {
    connectCartridge() {
      const address = `0x${(0xc0 + control.pending.length).toString(16)}`;
      return new Promise((resolve) => {
        control.pending.push({ resolve, address });
      }).then(() => ({
        address,
        execute: vi.fn(async () => ({ hash: "0xtx" })),
        signMessage: vi.fn(async () => ["0x1", "0x2"]),
        disconnect: vi.fn(async () => {
          control.disconnected.push(address);
        }),
        getController: () => ({ updateSession: async () => ({ code: "SUCCESS" }) }),
      }));
    }
  },
}));

import { connectCartridge, getWalletSnapshot, resetWalletSessionForTests } from "../wallets/session";
import { setSessionApprovalReaderForTests } from "../wallets/starkzapWallet";

const MAIN = "0x0123456789abcdef";
const ENV = {
  NEXT_PUBLIC_PRIVATE_MODE: "1",
  NEXT_PUBLIC_WALLET_MODE: "starkzap",
  NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
  NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.invalid/rpc/v0_10",
  NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: "0xfac7",
  NEXT_PUBLIC_USDC_TOKEN_ADDRESS: "0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0",
  NEXT_PUBLIC_VAULT_CLASS_HASH: "0xc1a55",
};

/** A Wallet API wallet; `answers` overrides what each request type returns. */
function privacyWallet(name: string, opts: { chains?: unknown; answers?: Record<string, unknown> } = {}) {
  const requests: string[] = [];
  const connect = vi.fn(async () => ({
    accounts: [{ address: MAIN, publicKey: new Uint8Array(), chains: ["starknet:SN_SEPOLIA"], features: [] }],
  }));
  const answers: Record<string, unknown> = {
    wallet_supportedWalletApi: ["0.10.4"],
    wallet_requestChainId: STRK20_SEPOLIA.chainId,
    ...opts.answers,
  };
  const wallet = {
    version: "1.0.0",
    name,
    icon: "data:image/svg+xml;base64,AA",
    chains: "chains" in opts ? opts.chains : ["starknet:SN_SEPOLIA"],
    accounts: [],
    features: starknetWalletFeatures({
      "standard:connect": { connect },
      "starknet:walletApi": {
        id: "mock",
        walletVersion: "1.0.0",
        request: async (req: { type: string }) => {
          requests.push(req.type);
          if (!(req.type in answers)) throw new Error(`unexpected wallet request ${req.type}`);
          return answers[req.type];
        },
      },
    }) as Record<string, Record<string, unknown>>,
  };
  return { wallet, requests, connect };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

describe("privacy wallets that cannot work are not offered as supported", () => {
  let target: EventTarget;

  beforeEach(() => {
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
    control.pending.length = 0;
    control.disconnected.length = 0;
    const storage = new Map<string, string>();
    const localStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    };
    target = Object.assign(new EventTarget(), {
      location: { origin: "http://127.0.0.1:3000", protocol: "http:" },
      localStorage,
    });
    vi.stubGlobal("window", target);
    vi.stubGlobal("localStorage", localStorage);
    setSessionApprovalReaderForTests(async () => []);
    resetWalletSessionForTests();
    resetPrivateSessionForTests();
    const chain = new FakeChain();
    installAnonymizer(chain);
    setPrivateSessionRpcForTests(chain);
    initPrivateSession();
    acknowledgePrivateWarning();
  });

  afterEach(() => {
    resetPrivateSessionForTests();
    resetWalletSessionForTests();
    setSessionApprovalReaderForTests(null);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function register(...wallets: unknown[]) {
    target.dispatchEvent(
      new CustomEvent("wallet-standard:register-wallet", {
        detail: (api: { register: (...w: unknown[]) => void }) => api.register(...wallets),
      })
    );
  }

  async function signInWithPasskey(): Promise<void> {
    const signingIn = connectCartridge();
    for (let i = 0; i < 50 && control.pending.length < 1; i += 1) await settle();
    control.pending[0].resolve(undefined);
    await signingIn;
    expect(getWalletSnapshot()).toMatchObject({ kind: "cartridge", address: "0xc0" });
  }

  function flowStep(): string {
    const snap = getPrivateSessionSnapshot();
    return privateStep({
      availability: snap.availability,
      acknowledged: snap.acknowledged,
      walletCount: snap.wallets.length,
      connection: snap.connection,
      boundVault: snap.boundVault,
      viewedVault: null,
      binding: snap.binding,
      errorKey: snap.errorKey,
    });
  }

  it("lists only wallets with callable features that support Sepolia", () => {
    const mainnetOnly = privacyWallet("Mainnet only", { chains: ["starknet:SN_MAIN"] });
    const otherEcosystem = privacyWallet("Other chain", { chains: ["solana:mainnet"] });
    const noRequest = privacyWallet("No request");
    delete noRequest.wallet.features["starknet:walletApi"].request;
    const namedEvents = privacyWallet("Named events");
    namedEvents.wallet.features["standard:events"] = { version: "1.0.0" };
    register(mainnetOnly.wallet, otherEcosystem.wallet, noRequest.wallet, namedEvents.wallet);
    expect(getPrivateSessionSnapshot().wallets).toEqual([]);
    expect(flowStep()).toBe("noWallet");

    const hexSepolia = privacyWallet("Hex Sepolia", { chains: ["starknet:SN_MAIN", "starknet:0x534e5f5345504f4c4941"] });
    const noChainList = privacyWallet("No chain list", { chains: [] });
    register(hexSepolia.wallet, noChainList.wallet);
    expect(getPrivateSessionSnapshot().wallets.map((w) => w.name)).toEqual(["Hex Sepolia", "No chain list"]);
    expect(flowStep()).toBe("chooseWallet");
  });

  it("refuses a wallet that lost a required feature after it was listed, before signing out the passkey", async () => {
    const changed = privacyWallet("Ready");
    register(changed.wallet);
    const [option] = getPrivateSessionSnapshot().wallets;
    expect(option.name).toBe("Ready");
    await signInWithPasskey();

    delete changed.wallet.features["standard:connect"].connect;
    await connectPrivateWalletById(option.id);
    await settle();

    expect(getPrivateSessionSnapshot()).toMatchObject({ connection: "none", errorKey: "PRIVATE_WALLET_UNSUPPORTED" });
    expect(getWalletSnapshot()).toMatchObject({ kind: "cartridge", address: "0xc0" });
    expect(control.disconnected).toEqual([]);
    expect(changed.requests).toEqual([]);
  });

  it.each([
    ["no list", { versions: "0.10.4" }],
    ["a list with a non-string", { versions: ["0.10.4", 10] }],
    ["an object", { versions: { "0.10.4": true } }],
  ])("refuses a wallet whose Wallet API versions are %s, without connecting it", async (_label, { versions }) => {
    const odd = privacyWallet("Odd", { answers: { wallet_supportedWalletApi: versions } });
    register(odd.wallet);
    await connectPrivateWalletById(getPrivateSessionSnapshot().wallets[0].id);
    expect(getPrivateSessionSnapshot()).toMatchObject({ connection: "none", errorKey: "PRIVATE_WALLET_UNSUPPORTED" });
    expect(odd.requests).toEqual(["wallet_supportedWalletApi"]);
    expect(odd.connect).not.toHaveBeenCalled();
  });

  it("refuses a wallet that cannot answer the Wallet API version query", async () => {
    const silent = privacyWallet("Silent");
    silent.wallet.features["starknet:walletApi"].request = async (req: { type: string }) => {
      silent.requests.push(req.type);
      throw new Error(`Unknown method ${req.type}`);
    };
    register(silent.wallet);
    await connectPrivateWalletById(getPrivateSessionSnapshot().wallets[0].id);
    expect(getPrivateSessionSnapshot()).toMatchObject({ connection: "none", errorKey: "PRIVATE_WALLET_UNSUPPORTED" });
    expect(silent.requests).toEqual(["wallet_supportedWalletApi"]);
    expect(silent.connect).not.toHaveBeenCalled();
  });

  it("still connects a wallet that reports Wallet API 0.10.4 and Sepolia", async () => {
    const ready = privacyWallet("Ready");
    register(ready.wallet);
    await connectPrivateWalletById(getPrivateSessionSnapshot().wallets[0].id);
    expect(getPrivateSessionSnapshot()).toMatchObject({ connection: "connected", walletName: "Ready", errorKey: null });
    expect(ready.requests.slice(0, 2)).toEqual(["wallet_supportedWalletApi", "wallet_requestChainId"]);
    expect(ready.requests).not.toContain("wallet_strk20Balances");
  });
});
