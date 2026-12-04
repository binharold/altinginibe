/**
 * 2026-12-01 audit (aq1/aq3), G2: choosing a privacy wallet did not start a new identity
 * generation while the wallet kind was still empty (a passkey sign-in in flight), so the late
 * Cartridge result could become the active signer while private mode connected. The choice now
 * counts from the first click. Both directions are checked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeFelt } from "../chain/config";
import { STRK20_SEPOLIA } from "../strk20/config";
import { REQUIRED_STARKNET_FEATURES } from "../strk20/discovery";
import {
  acknowledgePrivateWarning,
  bindPrivateCircle,
  connectPrivateWalletById,
  getPrivateSessionSnapshot,
  initPrivateSession,
  resetPrivateSessionForTests,
  setPrivateSessionRpcForTests,
} from "../strk20/privateSession";
import { shadowAddressFromCommitment } from "../strk20/shadowIdentity";
import { FakeChain } from "./fakeChain";
import { installAnonymizer, installPinnedRotatingVaults } from "./strk20Fixtures";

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

import {
  connectCartridge,
  getActiveSigner,
  getWalletSnapshot,
  resetWalletSessionForTests,
} from "../wallets/session";
import { setSessionApprovalReaderForTests } from "../wallets/starkzapWallet";

const VAULT = "0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55";
const TOKEN = "0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0";
const MAIN = "0x0123456789abcdef";
const COMMITMENT = "0x4c0ffee";
const SHADOW = shadowAddressFromCommitment(COMMITMENT, STRK20_SEPOLIA);

const ENV = {
  NEXT_PUBLIC_PRIVATE_MODE: "1",
  NEXT_PUBLIC_WALLET_MODE: "starkzap",
  NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
  NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.invalid/rpc/v0_10",
  NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: "0xfac7",
  NEXT_PUBLIC_USDC_TOKEN_ADDRESS: TOKEN,
  NEXT_PUBLIC_VAULT_CLASS_HASH: "0xc1a55",
};

/** Minimal Wallet Standard privacy wallet (Wallet API 0.10.4), like Ready or Xverse. */
function privacyWallet() {
  const answers: Record<string, unknown> = {
    wallet_supportedWalletApi: ["0.10.4"],
    wallet_requestChainId: STRK20_SEPOLIA.chainId,
    wallet_strk20ShadowAccountCommitment: COMMITMENT,
  };
  const features: Record<string, unknown> = Object.fromEntries(
    REQUIRED_STARKNET_FEATURES.map((f) => [f, { version: "1.0.0" }])
  );
  features["standard:connect"] = {
    version: "1.0.0",
    connect: async () => ({
      accounts: [{ address: MAIN, publicKey: new Uint8Array(), chains: ["starknet:SN_SEPOLIA"], features: [] }],
    }),
  };
  features["standard:disconnect"] = { version: "1.0.0", disconnect: vi.fn(async () => undefined) };
  features["standard:events"] = { version: "1.0.0", on: () => () => undefined };
  features["starknet:walletApi"] = {
    version: "1.0.0",
    id: "mock",
    walletVersion: "1.0.0",
    request: async (req: { type: string }) => {
      if (!(req.type in answers)) throw new Error(`unexpected wallet request ${req.type}`);
      return answers[req.type];
    },
  };
  return {
    version: "1.0.0",
    name: "Mock Ready",
    icon: "data:image/svg+xml;base64,AA",
    chains: ["starknet:SN_SEPOLIA"],
    accounts: [],
    features,
  };
}

function infraChain(): FakeChain {
  const chain = new FakeChain();
  installAnonymizer(chain);
  installPinnedRotatingVaults(chain, [VAULT], { token: TOKEN });
  chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", ["0x0"]);
  return chain;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

async function waitForConnects(count: number): Promise<void> {
  for (let i = 0; i < 50 && control.pending.length < count; i += 1) await settle();
  expect(control.pending.length).toBeGreaterThanOrEqual(count);
}

describe("G2: a private wallet choice counts from the first click", () => {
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
    setPrivateSessionRpcForTests(infraChain());
    initPrivateSession();
    target.dispatchEvent(
      new CustomEvent("wallet-standard:register-wallet", {
        detail: (api: { register: (w: unknown) => void }) => api.register(privacyWallet()),
      })
    );
    acknowledgePrivateWarning();
  });

  afterEach(() => {
    resetPrivateSessionForTests();
    resetWalletSessionForTests();
    setSessionApprovalReaderForTests(null);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const walletId = () => getPrivateSessionSnapshot().wallets[0].id;

  it("a passkey sign-in still open when the private wallet is chosen never becomes active", async () => {
    const signingIn = connectCartridge();
    await waitForConnects(1);
    expect(getWalletSnapshot()).toMatchObject({ status: "connecting", kind: null });
    await connectPrivateWalletById(walletId());
    expect(getPrivateSessionSnapshot().connection).toBe("connected");
    control.pending[0].resolve(undefined);
    await signingIn;
    await settle();
    expect(getWalletSnapshot().kind).not.toBe("cartridge");
    expect(getActiveSigner()).toBeNull();
    expect(control.disconnected).toEqual(["0xc0"]);
    // The private identity binds and stays active.
    await bindPrivateCircle(VAULT);
    expect(getWalletSnapshot()).toMatchObject({ kind: "private", address: normalizeFelt(SHADOW) });
  });

  it("an active passkey session is signed out at the first click", async () => {
    const signingIn = connectCartridge();
    await waitForConnects(1);
    control.pending[0].resolve(undefined);
    await signingIn;
    expect(getWalletSnapshot()).toMatchObject({ kind: "cartridge", address: "0xc0" });
    const choosing = connectPrivateWalletById(walletId());
    expect(getActiveSigner()).toBeNull();
    expect(getWalletSnapshot()).toMatchObject({ status: "idle", kind: null });
    await choosing;
    expect(control.disconnected).toEqual(["0xc0"]);
  });

  it("the other direction: a passkey sign-in after private mode ends private mode and connects", async () => {
    await connectPrivateWalletById(walletId());
    await bindPrivateCircle(VAULT);
    expect(getWalletSnapshot().kind).toBe("private");
    const signingIn = connectCartridge();
    await waitForConnects(1);
    expect(getPrivateSessionSnapshot().connection).toBe("none");
    control.pending[0].resolve(undefined);
    await signingIn;
    expect(getWalletSnapshot()).toMatchObject({ status: "connected", kind: "cartridge", address: "0xc0" });
    expect(control.disconnected).toEqual([]);
  });
});
