/**
 * Red Team wallet-session & STRK20 private-session race regression tests:
 * 1. Sign-out during slow endPrivateMode while connectCartridge is starting must stay signed out.
 * 2. ensureSessionCovers fallback drops getActiveSigner() before conn.disconnect() resolves.
 * 3. A late connectPrivateWallet resolution after teardown is disconnected (no connection leak).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STRK20_SEPOLIA } from "../strk20/config";
import { REQUIRED_STARKNET_FEATURES } from "../strk20/discovery";
import {
  acknowledgePrivateWarning,
  connectPrivateWalletById,
  disconnectPrivateWallet,
  initPrivateSession,
  resetPrivateSessionForTests,
  setPrivateSessionRpcForTests,
} from "../strk20/privateSession";
import { FakeChain } from "./fakeChain";
import { installAnonymizer } from "./strk20Fixtures";

const control = vi.hoisted(() => ({
  connects: [] as Array<{ resolve: () => void; address: string }>,
  disconnects: [] as Array<{ resolve: () => void; address: string }>,
  holdDisconnect: false,
  noUpdateSession: false,
}));

vi.mock("starkzap", () => ({
  StarkZap: class {
    connectCartridge() {
      const address = `0x${(0xd0 + control.connects.length).toString(16)}`;
      return new Promise<void>((resolve) => {
        control.connects.push({ resolve, address });
      }).then(() => ({
        address,
        execute: vi.fn(async () => ({ hash: "0xtx" })),
        signMessage: vi.fn(async () => ["0x1", "0x2"]),
        disconnect: vi.fn(() =>
          control.holdDisconnect
            ? new Promise<void>((resolve) => {
                control.disconnects.push({ resolve, address });
              })
            : Promise.resolve()
        ),
        getController: () => (control.noUpdateSession ? {} : { updateSession: async () => ({ code: "SUCCESS" }) }),
      }));
    }
  },
}));

import {
  connectCartridge,
  disconnectWallet,
  ensureSessionCovers,
  getActiveSigner,
  getWalletSnapshot,
  registerPrivateTeardown,
  resetWalletSessionForTests,
} from "../wallets/session";
import { setSessionApprovalReaderForTests } from "../wallets/starkzapWallet";

const ENV = {
  NEXT_PUBLIC_PRIVATE_MODE: "1",
  NEXT_PUBLIC_WALLET_MODE: "starkzap",
  NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
  NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.invalid/rpc/v0_10",
  NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: "0xfac7",
  NEXT_PUBLIC_USDC_TOKEN_ADDRESS: "0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0",
  NEXT_PUBLIC_VAULT_CLASS_HASH: "0xc1a55",
};

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

describe("Red Team: wallet session and private connection race fixes", () => {
  let target: EventTarget;

  beforeEach(() => {
    control.connects.length = 0;
    control.disconnects.length = 0;
    control.holdDisconnect = false;
    control.noUpdateSession = false;
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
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
  });

  afterEach(() => {
    resetPrivateSessionForTests();
    resetWalletSessionForTests();
    setSessionApprovalReaderForTests(null);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("disconnectWallet during slow endPrivateMode stops connectCartridge from resuming", async () => {
    let finishTeardown!: () => void;
    registerPrivateTeardown(
      () =>
        new Promise<void>((resolve) => {
          finishTeardown = resolve;
        })
    );

    const signingIn = connectCartridge();
    await settle();
    expect(getWalletSnapshot()).toMatchObject({ status: "connecting", kind: null });

    // User clicks sign-out while private teardown is still awaiting.
    await disconnectWallet();
    expect(getWalletSnapshot()).toMatchObject({ status: "idle", kind: null });

    finishTeardown();
    await signingIn;
    await settle();

    // connectCartridge must NOT have opened a Cartridge session or changed state.
    expect(control.connects).toHaveLength(0);
    expect(getActiveSigner()).toBeNull();
    expect(getWalletSnapshot()).toMatchObject({ status: "idle", kind: null });
  });

  it("ensureSessionCovers fallback clears active signer BEFORE awaiting conn.disconnect()", async () => {
    control.noUpdateSession = true;
    const connecting = connectCartridge();
    await settle();
    control.connects[0].resolve();
    await connecting;
    expect(getActiveSigner()?.address).toBe("0xd0");

    control.holdDisconnect = true;
    const refreshing = ensureSessionCovers("0x7a017");
    await settle();
    expect(control.disconnects).toHaveLength(1);
    // Active signer must already be null while disconnect is still pending!
    expect(getActiveSigner()).toBeNull();
    expect(getWalletSnapshot()).toMatchObject({ status: "idle", kind: null });

    control.disconnects[0].resolve();
    await settle();
    control.connects[1].resolve();
    await refreshing;
    expect(getActiveSigner()?.address).toBe("0xd1");
  });

  it("disconnects a late private wallet connection if torn down before connect resolves", async () => {
    const chain = new FakeChain();
    installAnonymizer(chain);
    setPrivateSessionRpcForTests(chain);
    initPrivateSession();

    let resolveConnect!: (value: unknown) => void;
    const disconnectSpy = vi.fn(async () => undefined);
    const features: Record<string, unknown> = Object.fromEntries(
      REQUIRED_STARKNET_FEATURES.map((f) => [f, { version: "1.0.0" }])
    );
    features["standard:connect"] = {
      version: "1.0.0",
      connect: () =>
        new Promise((resolve) => {
          resolveConnect = resolve;
        }),
    };
    features["standard:disconnect"] = { version: "1.0.0", disconnect: disconnectSpy };
    features["standard:events"] = { version: "1.0.0", on: () => () => undefined };
    features["starknet:walletApi"] = {
      version: "1.0.0",
      id: "slow",
      walletVersion: "1.0.0",
      request: async (req: { type: string }) => {
        if (req.type === "wallet_supportedWalletApi") return ["0.10.4"];
        if (req.type === "wallet_requestChainId") return STRK20_SEPOLIA.chainId;
        return "0x1";
      },
    };
    const wallet = {
      version: "1.0.0",
      name: "SlowWallet",
      icon: "data:image/svg+xml;base64,AA",
      chains: ["starknet:SN_SEPOLIA"],
      accounts: [],
      features,
    };
    target.dispatchEvent(
      new CustomEvent("wallet-standard:register-wallet", {
        detail: (api: { register: (w: unknown) => void }) => api.register(wallet),
      })
    );
    acknowledgePrivateWarning();

    // Start connecting, then cancel/disconnect before the wallet extension resolves.
    const wallets = (await import("../strk20/privateSession")).getPrivateSessionSnapshot().wallets;
    const connecting = connectPrivateWalletById(wallets[0].id);
    await settle();
    await disconnectPrivateWallet();

    // Now the wallet finally resolves: it MUST be disconnected immediately, not leaked.
    resolveConnect({
      accounts: [{ address: "0xabc", publicKey: new Uint8Array(), chains: ["starknet:SN_SEPOLIA"], features: [] }],
    });
    await connecting;
    await settle();

    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });
});
