/**
 * Codex review, finding 2: a Cartridge connect (or session refresh) that completes late must not
 * overwrite a newer choice: sign-out, a private identity, or a newer passkey sign-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CircleSigner } from "../chain/signer";

const control = vi.hoisted(() => ({
  pending: [] as Array<{ resolve: (wallet: unknown) => void; address: string }>,
  updates: [] as Array<{ resolve: (reply: { code: string }) => void }>,
  disconnected: [] as string[],
  holdUpdates: false,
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
        getController: () => ({
          updateSession: () =>
            control.holdUpdates
              ? new Promise<{ code: string }>((resolve) => control.updates.push({ resolve }))
              : Promise.resolve({ code: "SUCCESS" }),
        }),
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
  resetWalletSessionForTests,
  SessionRefreshError,
  setPrivateIdentity,
} from "../wallets/session";
import { setSessionApprovalReaderForTests } from "../wallets/starkzapWallet";

const SEPOLIA = {
  rpcUrl: "https://api.zan.top/public/starknet-sepolia/rpc/v0_10",
  factory: "0x29f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83",
  token: "0x73e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0",
  classHash: "0x168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f",
};

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

/** Waits until `count` Cartridge connects are waiting, then completes connect number `index`. */
async function completeConnect(index: number, count = index + 1): Promise<void> {
  for (let i = 0; i < 50 && control.pending.length < count; i += 1) await settle();
  control.pending[index].resolve(undefined);
  await settle();
}

function shadowSigner(): CircleSigner {
  return {
    address: "0x5ad0",
    execute: vi.fn(async () => ({ transactionHash: "0x1" })),
    signTypedData: vi.fn(async () => ["0x1"]),
  } as unknown as CircleSigner;
}

describe("Codex finding 2: late wallet connections never replace a newer choice", () => {
  beforeEach(() => {
    control.pending.length = 0;
    control.updates.length = 0;
    control.disconnected.length = 0;
    control.holdUpdates = false;
    const map = new Map<string, string>();
    vi.stubGlobal("window", {
      location: { origin: "http://127.0.0.1:3000", protocol: "http:" },
      localStorage: {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => void map.set(k, v),
        removeItem: (k: string) => void map.delete(k),
      },
    });
    vi.stubEnv("NEXT_PUBLIC_WALLET_MODE", "starkzap");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_NETWORK", "sepolia");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_RPC_URL", SEPOLIA.rpcUrl);
    vi.stubEnv("NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS", SEPOLIA.factory);
    vi.stubEnv("NEXT_PUBLIC_USDC_TOKEN_ADDRESS", SEPOLIA.token);
    vi.stubEnv("NEXT_PUBLIC_VAULT_CLASS_HASH", SEPOLIA.classHash);
    setSessionApprovalReaderForTests(async () => []);
    resetWalletSessionForTests();
  });

  afterEach(() => {
    resetWalletSessionForTests();
    setSessionApprovalReaderForTests(null);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("sign-out while the passkey window is open: the late connection is closed, nothing is signed in", async () => {
    const connecting = connectCartridge();
    await settle();
    await disconnectWallet();
    await completeConnect(0);
    await connecting;
    expect(getActiveSigner()).toBeNull();
    expect(getWalletSnapshot()).toMatchObject({ status: "idle", kind: null, address: null });
    expect(control.disconnected).toEqual(["0xc0"]);
  });

  it("a private identity chosen meanwhile stays active; the late passkey connection is closed", async () => {
    const connecting = connectCartridge();
    await settle();
    const shadow = shadowSigner();
    setPrivateIdentity(shadow, "0x7a017");
    await completeConnect(0);
    await connecting;
    expect(getActiveSigner()).toBe(shadow);
    expect(getWalletSnapshot()).toMatchObject({ kind: "private", address: "0x5ad0" });
    expect(control.disconnected).toEqual(["0xc0"]);
  });

  it("two sign-ins: the newer one wins and the older result is dropped without logging it out", async () => {
    const first = connectCartridge();
    await settle();
    const second = connectCartridge();
    await completeConnect(1, 2);
    await second;
    expect(getWalletSnapshot()).toMatchObject({ kind: "cartridge", address: "0xc1" });
    await completeConnect(0, 2);
    await first;
    expect(getWalletSnapshot()).toMatchObject({ kind: "cartridge", address: "0xc1" });
    expect(getActiveSigner()?.address).toBe("0xc1");
    expect(control.disconnected).toEqual([]);
  });

  it("does not open a wallet prompt when sign-out supersedes a new connection immediately", async () => {
    const connecting = connectCartridge();
    await disconnectWallet();
    await connecting;

    expect(control.pending).toHaveLength(0);
    expect(getActiveSigner()).toBeNull();
    expect(getWalletSnapshot().status).toBe("idle");
  });

  it("does not expose the previous signer while a replacement wallet is connecting", async () => {
    const first = connectCartridge();
    await completeConnect(0);
    await first;
    expect(getActiveSigner()?.address).toBe("0xc0");

    const second = connectCartridge();
    expect(getWalletSnapshot().status).toBe("connecting");
    expect(getActiveSigner()).toBeNull();
    await completeConnect(1);
    await second;
    expect(getActiveSigner()?.address).toBe("0xc1");
  });

  it("sign-out during a session refresh: the refresh fails and the wallet stays signed out", async () => {
    const connecting = connectCartridge();
    await completeConnect(0);
    await connecting;
    expect(getWalletSnapshot().kind).toBe("cartridge");
    control.holdUpdates = true;
    const refreshing = ensureSessionCovers("0x7a099");
    await settle();
    expect(control.updates).toHaveLength(1);
    await disconnectWallet();
    control.updates[0].resolve({ code: "SUCCESS" });
    await expect(refreshing).rejects.toBeInstanceOf(SessionRefreshError);
    expect(getActiveSigner()).toBeNull();
    expect(getWalletSnapshot()).toMatchObject({ status: "idle", kind: null });
  });

  it("an undisturbed sign-in still connects normally", async () => {
    const connecting = connectCartridge();
    await completeConnect(0);
    await connecting;
    expect(getWalletSnapshot()).toMatchObject({ status: "connected", kind: "cartridge", address: "0xc0" });
    expect(control.disconnected).toEqual([]);
  });
});
