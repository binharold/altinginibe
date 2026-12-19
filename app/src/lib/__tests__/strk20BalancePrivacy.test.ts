/**
 * Regression tests for STRK20 private balance consent, staleness, session transitions,
 * visibility lifecycle, ambiguous amount parsing, and exact non-rounding formatting.
 * Uses only synthetic addresses, balances, mocked wallets, and FakeChain.
 */
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../messages/en.json";
import {
  attachBalanceVisibilityListeners,
  beginBalanceRead,
  createBalanceVisibilityController,
  createBalanceVisibilityState,
  failBalanceRead,
  resolveBalanceRead,
  setPageVisibilityHidden,
  setPanelVisibility,
} from "../../components/private/balanceVisibility";
import { formatStrk, PrivateTestnetTools } from "../../components/private/PrivateTestnetTools";
import { formatUsdcAmount } from "../dates";
import { STRK20_SEPOLIA } from "../strk20/config";
import { REQUIRED_STARKNET_FEATURES } from "../strk20/discovery";
import { balanceFromEntries, type PrivateBalances } from "../strk20/privateTools";
import { FakeChain } from "./fakeChain";
import { installAnonymizer } from "./strk20Fixtures";

const TOKEN = "0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0";
const STRK = STRK20_SEPOLIA.strkToken;
const MAIN_A = "0x0111111111111111111111111111111111111111111111111111111111111111";
const MAIN_B = "0x0222222222222222222222222222222222222222222222222222222222222222";

const ENV = {
  NEXT_PUBLIC_PRIVATE_MODE: "1",
  NEXT_PUBLIC_WALLET_MODE: "starkzap",
  NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
  NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.invalid/rpc/v0_10",
  NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: "0xfac7",
  NEXT_PUBLIC_USDC_TOKEN_ADDRESS: TOKEN,
  NEXT_PUBLIC_VAULT_CLASS_HASH: "0xc1a55",
};

interface WalletRequest {
  type: string;
  params?: Record<string, unknown>;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mockPrivacyWallet(name: string, address: string, walletApiId = name.toLowerCase()) {
  const requests: WalletRequest[] = [];
  const changeListeners = new Set<(change: unknown) => void>();
  const balanceQueue: Array<() => unknown> = [];
  const answers: Record<string, unknown> = {
    wallet_supportedWalletApi: ["0.10.4"],
    wallet_requestChainId: STRK20_SEPOLIA.chainId,
    wallet_strk20InvokeTransaction: { transaction_hash: "0x7a7a" },
  };
  let activeAddress = address;
  const reusedAccount = {
    address,
    publicKey: new Uint8Array(),
    chains: ["starknet:SN_SEPOLIA"],
    features: [],
  };

  const features: Record<string, unknown> = Object.fromEntries(
    REQUIRED_STARKNET_FEATURES.map((f) => [f, { version: "1.0.0" }])
  );
  features["standard:connect"] = {
    version: "1.0.0",
    connect: async () => {
      reusedAccount.address = activeAddress;
      return { accounts: [reusedAccount] };
    },
  };
  features["standard:disconnect"] = {
    version: "1.0.0",
    disconnect: vi.fn(async () => undefined),
  };
  features["standard:events"] = {
    version: "1.0.0",
    on: (_event: string, cb: (change: unknown) => void) => {
      changeListeners.add(cb);
      return () => changeListeners.delete(cb);
    },
  };
  features["starknet:walletApi"] = {
    version: "1.0.0",
    id: walletApiId,
    walletVersion: "1.0.0",
    request: async (req: WalletRequest) => {
      requests.push(req);
      if (req.type === "wallet_strk20Balances" && balanceQueue.length > 0) {
        return balanceQueue.shift()!();
      }
      if (!(req.type in answers)) {
        throw new Error(`unexpected wallet request ${req.type}`);
      }
      return answers[req.type];
    },
  };

  return {
    wallet: {
      version: "1.0.0",
      name,
      icon: "data:image/svg+xml;base64,AA",
      chains: ["starknet:SN_SEPOLIA"],
      accounts: [],
      features,
    },
    requests,
    answers,
    enqueueBalance: (handler: () => unknown) => {
      balanceQueue.push(handler);
    },
    balanceReadCount: () => requests.filter((r) => r.type === "wallet_strk20Balances").length,
    invokeCount: () => requests.filter((r) => r.type === "wallet_strk20InvokeTransaction").length,
    setAddress: (next: string) => {
      activeAddress = next;
    },
    emitChange: (change: unknown = { accounts: [] }) => {
      for (const l of changeListeners) l(change);
    },
  };
}

function registerWallet(target: EventTarget, wallet: unknown) {
  target.dispatchEvent(
    new CustomEvent("wallet-standard:register-wallet", {
      detail: (api: { register: (w: unknown) => void }) => api.register(wallet),
    })
  );
}

async function loadModules() {
  vi.resetModules();
  const priv = await import("../strk20/privateSession");
  const tools = await import("../strk20/privateTools");
  return { priv, tools };
}

function infraChain() {
  const chain = new FakeChain();
  installAnonymizer(chain);
  return chain;
}

class TrackingEventTarget extends EventTarget {
  readonly counts = new Map<string, number>();

  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions
  ): void {
    this.counts.set(type, (this.counts.get(type) ?? 0) + 1);
    super.addEventListener(type, listener, options);
  }

  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions
  ): void {
    const prev = this.counts.get(type) ?? 0;
    this.counts.set(type, Math.max(0, prev - 1));
    super.removeEventListener(type, listener, options);
  }

  activeCount(type: string): number {
    return this.counts.get(type) ?? 0;
  }
}

describe("STRK20 balance parsing and exact formatting", () => {
  it("parses valid balance and amount formats including real zero losslessly", () => {
    expect(balanceFromEntries([{ token: TOKEN, balance: BigInt(0) }], TOKEN)).toBe(BigInt(0));
    expect(balanceFromEntries([{ token: TOKEN, balance: 0 }], TOKEN)).toBe(BigInt(0));
    expect(balanceFromEntries([{ token: TOKEN, balance: "0" }], TOKEN)).toBe(BigInt(0));
    expect(balanceFromEntries([{ token: TOKEN, balance: "0x0" }], TOKEN)).toBe(BigInt(0));
    expect(balanceFromEntries([{ token: TOKEN, amount: "0X10" }], TOKEN)).toBe(BigInt(16));
    expect(balanceFromEntries([{ token: TOKEN, balance: "1234567" }], TOKEN)).toBe(BigInt(1_234_567));
    expect(balanceFromEntries([{ token: TOKEN, amount: Number.MAX_SAFE_INTEGER }], TOKEN)).toBe(
      BigInt(Number.MAX_SAFE_INTEGER)
    );
    const aboveU128 = (BigInt(1) << BigInt(130)) + BigInt(42);
    expect(balanceFromEntries([{ token: TOKEN, balance: aboveU128.toString() }], TOKEN)).toBe(aboveU128);
    expect(balanceFromEntries([{ token: TOKEN, balance: `0x${aboveU128.toString(16)}` }], TOKEN)).toBe(aboveU128);
  });

  it("returns null for empty, whitespace, unsafe numbers, scientific notation, fractions, negatives, and ambiguous rows", () => {
    const invalidValues: unknown[] = [
      undefined,
      null,
      "",
      " ",
      "\t\n",
      " 10",
      "10 ",
      "-1",
      "-0",
      -0,
      -1,
      BigInt(-1),
      1.5,
      "1.5",
      "1e6",
      "1E6",
      "+10",
      "1_000",
      "0x",
      "0b10",
      "0o10",
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      "NaN",
      "Infinity",
      true,
      false,
      {},
      [],
    ];
    for (const raw of invalidValues) {
      expect(balanceFromEntries([{ token: TOKEN, balance: raw }], TOKEN), `balance=${String(raw)}`).toBeNull();
      expect(balanceFromEntries([{ token: TOKEN, amount: raw }], TOKEN), `amount=${String(raw)}`).toBeNull();
    }

    // Conflicting balance vs amount on the same entry.
    expect(balanceFromEntries([{ token: TOKEN, balance: "10", amount: "11" }], TOKEN)).toBeNull();
    expect(balanceFromEntries([{ token: TOKEN, balance: "10", amount: "bad" }], TOKEN)).toBeNull();
    // Equal balance and amount are consistent.
    expect(balanceFromEntries([{ token: TOKEN, balance: "10", amount: "0xa" }], TOKEN)).toBe(BigInt(10));
    // Duplicate token entries are ambiguous.
    expect(
      balanceFromEntries(
        [
          { token: TOKEN, balance: "10" },
          { token: TOKEN, balance: "20" },
        ],
        TOKEN
      )
    ).toBeNull();
    // Corrupt row for one token must not break reading the other token.
    const corrupt = {
      get token() {
        throw new Error("boom");
      },
    };
    expect(
      balanceFromEntries([corrupt, { token: TOKEN, balance: "bad" }, { token: STRK, balance: "100" }], STRK)
    ).toBe(BigInt(100));
    // Non-array responses return null.
    expect(balanceFromEntries({ token: TOKEN, balance: "10" }, TOKEN)).toBeNull();
  });

  it("formats STRK (18 decimals) and USDC (6 decimals) without rounding or truncation", () => {
    expect(formatStrk(BigInt(0))).toBe("0");
    expect(formatStrk(BigInt(1))).toBe("0.000000000000000001");
    expect(formatStrk(BigInt("1505000000000000000"))).toBe("1.505");
    expect(formatStrk(BigInt("1505000000000000001"))).toBe("1.505000000000000001");
    expect(formatStrk(BigInt("999999999999999999"))).toBe("0.999999999999999999");
    expect(formatStrk(BigInt("123456789012345678901234567890"))).toBe("123456789012.34567890123456789");
    expect(() => formatStrk(BigInt(-1))).toThrow(RangeError);

    expect(formatUsdcAmount(BigInt(0))).toBe("0");
    expect(formatUsdcAmount(BigInt(1))).toBe("0.000001");
    expect(formatUsdcAmount(BigInt(1_234_567))).toBe("1.234567");
  });
});

describe("readPrivateBalances session, consent, and ordering safety", () => {
  let storage: Map<string, string>;
  let target: EventTarget;

  beforeEach(() => {
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
    storage = new Map();
    target = new EventTarget();
    vi.stubGlobal("window", target);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function walletId(priv: Awaited<ReturnType<typeof loadModules>>["priv"], name: string): string {
    const option = priv.getPrivateSessionSnapshot().wallets.find((w) => w.name === name);
    if (!option) throw new Error(`no wallet ${name}`);
    return option.id;
  }

  it("discards a delayed response when the wallet disconnects before resolution", async () => {
    const { priv, tools } = await loadModules();
    const walletA = mockPrivacyWallet("Wallet A", MAIN_A);
    priv.setPrivateSessionRpcForTests(infraChain());
    priv.initPrivateSession();
    registerWallet(target, walletA.wallet);
    priv.acknowledgePrivateWarning();
    await priv.connectPrivateWalletById(walletId(priv, "Wallet A"));
    expect(walletA.balanceReadCount()).toBe(0);

    const deferred = createDeferred<unknown>();
    walletA.enqueueBalance(() => deferred.promise);

    const readPromise = tools.readPrivateBalances();
    await vi.waitFor(() => expect(walletA.balanceReadCount()).toBe(1));

    await priv.disconnectPrivateWallet();
    deferred.resolve([
      { token: TOKEN, balance: "5000000" },
      { token: STRK, balance: "1000000000000000000" },
    ]);

    expect(await readPromise).toBeNull();
    expect(walletA.balanceReadCount()).toBe(1);
  });

  it("discards account A's delayed response after switching to account B", async () => {
    const { priv, tools } = await loadModules();
    const walletA = mockPrivacyWallet("Wallet A", MAIN_A);
    const walletB = mockPrivacyWallet("Wallet B", MAIN_B);
    priv.setPrivateSessionRpcForTests(infraChain());
    priv.initPrivateSession();
    registerWallet(target, walletA.wallet);
    registerWallet(target, walletB.wallet);
    priv.acknowledgePrivateWarning();
    await priv.connectPrivateWalletById(walletId(priv, "Wallet A"));

    const deferredA = createDeferred<unknown>();
    walletA.enqueueBalance(() => deferredA.promise);
    const readA = tools.readPrivateBalances();
    await vi.waitFor(() => expect(walletA.balanceReadCount()).toBe(1));

    walletA.emitChange({ accounts: [{ address: MAIN_B, chains: ["starknet:SN_SEPOLIA"] }] });
    await vi.waitFor(() => expect(priv.getPrivateSessionSnapshot().connection).toBe("none"));
    await priv.connectPrivateWalletById(walletId(priv, "Wallet B"));

    deferredA.resolve([{ token: TOKEN, balance: "99000000" }]);
    expect(await readA).toBeNull();

    walletB.enqueueBalance(() => [{ token: TOKEN, balance: "2000000" }]);
    expect(await tools.readPrivateBalances()).toEqual({ token: BigInt(2_000_000), strk: null });
    expect(walletA.balanceReadCount()).toBe(1);
    expect(walletB.balanceReadCount()).toBe(1);
  });

  it("discards an in-flight response if account.address mutates in place", async () => {
    const { priv, tools } = await loadModules();
    const walletA = mockPrivacyWallet("Wallet Mutate", MAIN_A);
    priv.setPrivateSessionRpcForTests(infraChain());
    priv.initPrivateSession();
    registerWallet(target, walletA.wallet);
    priv.acknowledgePrivateWarning();
    await priv.connectPrivateWalletById(walletId(priv, "Wallet Mutate"));

    const deferred = createDeferred<unknown>();
    walletA.enqueueBalance(() => deferred.promise);
    const readPromise = tools.readPrivateBalances();
    await vi.waitFor(() => expect(walletA.balanceReadCount()).toBe(1));

    const account = priv.currentPrivateAccount() as unknown as { address: string };
    account.address = MAIN_B;
    deferred.resolve([{ token: TOKEN, balance: "123000000" }]);

    expect(await readPromise).toBeNull();
    expect(walletA.balanceReadCount()).toBe(1);
  });

  it("discards an earlier response after disconnecting and reconnecting with the SAME address (reused account object)", async () => {
    const { priv, tools } = await loadModules();
    const walletSame = mockPrivacyWallet("Wallet Same", MAIN_A);
    priv.setPrivateSessionRpcForTests(infraChain());
    priv.initPrivateSession();
    registerWallet(target, walletSame.wallet);
    priv.acknowledgePrivateWarning();
    await priv.connectPrivateWalletById(walletId(priv, "Wallet Same"));

    const deferredOld = createDeferred<unknown>();
    walletSame.enqueueBalance(() => deferredOld.promise);
    const oldRead = tools.readPrivateBalances();
    await vi.waitFor(() => expect(walletSame.balanceReadCount()).toBe(1));

    await priv.disconnectPrivateWallet();
    await priv.connectPrivateWalletById(walletId(priv, "Wallet Same"));

    deferredOld.resolve([{ token: TOKEN, balance: "77000000" }]);
    expect(await oldRead).toBeNull();

    walletSame.enqueueBalance(() => [{ token: TOKEN, balance: "3000000" }]);
    expect(await tools.readPrivateBalances()).toEqual({ token: BigInt(3_000_000), strk: null });
    expect(walletSame.balanceReadCount()).toBe(2);
  });

  it("discards an earlier response after reconnecting with a fresh account object of the SAME address", async () => {
    const { priv, tools } = await loadModules();
    const walletFirst = mockPrivacyWallet("Wallet First", MAIN_A, "first");
    const walletSecond = mockPrivacyWallet("Wallet Second", MAIN_A, "second");
    priv.setPrivateSessionRpcForTests(infraChain());
    priv.initPrivateSession();
    registerWallet(target, walletFirst.wallet);
    registerWallet(target, walletSecond.wallet);
    priv.acknowledgePrivateWarning();
    await priv.connectPrivateWalletById(walletId(priv, "Wallet First"));

    const deferredOld = createDeferred<unknown>();
    walletFirst.enqueueBalance(() => deferredOld.promise);
    const oldRead = tools.readPrivateBalances();
    await vi.waitFor(() => expect(walletFirst.balanceReadCount()).toBe(1));

    await priv.disconnectPrivateWallet();
    await priv.connectPrivateWalletById(walletId(priv, "Wallet Second"));

    deferredOld.resolve([{ token: TOKEN, balance: "88000000" }]);
    expect(await oldRead).toBeNull();

    walletSecond.enqueueBalance(() => [{ token: TOKEN, balance: "4000000" }]);
    expect(await tools.readPrivateBalances()).toEqual({ token: BigInt(4_000_000), strk: null });
    expect(walletFirst.balanceReadCount()).toBe(1);
    expect(walletSecond.balanceReadCount()).toBe(1);
  });

  it("discards an older overlapping read when two responses resolve in reverse order", async () => {
    const { priv, tools } = await loadModules();
    const walletA = mockPrivacyWallet("Wallet A", MAIN_A);
    priv.setPrivateSessionRpcForTests(infraChain());
    priv.initPrivateSession();
    registerWallet(target, walletA.wallet);
    priv.acknowledgePrivateWarning();
    await priv.connectPrivateWalletById(walletId(priv, "Wallet A"));

    const first = createDeferred<unknown>();
    const second = createDeferred<unknown>();
    walletA.enqueueBalance(() => first.promise);
    walletA.enqueueBalance(() => second.promise);

    const read1 = tools.readPrivateBalances();
    await vi.waitFor(() => expect(walletA.balanceReadCount()).toBe(1));
    const read2 = tools.readPrivateBalances();
    await vi.waitFor(() => expect(walletA.balanceReadCount()).toBe(2));

    second.resolve([{ token: TOKEN, balance: "2000000" }]);
    expect(await read2).toEqual({ token: BigInt(2_000_000), strk: null });

    first.resolve([{ token: TOKEN, balance: "1000000" }]);
    expect(await read1).toBeNull();
    expect(walletA.balanceReadCount()).toBe(2);
  });

  it("invalidates an in-flight balance read when shield starts without cancelling the shield transaction", async () => {
    const { priv, tools } = await loadModules();
    const walletA = mockPrivacyWallet("Wallet A", MAIN_A);
    const chain = infraChain();
    chain.receipts.set("0x7a7a", { transactionHash: "0x7a7a", executionStatus: "SUCCEEDED", events: [] });
    priv.setPrivateSessionRpcForTests(chain);
    priv.initPrivateSession();
    registerWallet(target, walletA.wallet);
    priv.acknowledgePrivateWarning();
    await priv.connectPrivateWalletById(walletId(priv, "Wallet A"));

    const deferred = createDeferred<unknown>();
    walletA.enqueueBalance(() => deferred.promise);
    const readPromise = tools.readPrivateBalances();
    await vi.waitFor(() => expect(walletA.balanceReadCount()).toBe(1));

    await tools.shieldTestToken(BigInt(5_000_000));
    expect(walletA.invokeCount()).toBe(1);

    deferred.resolve([{ token: TOKEN, balance: "1000000" }]);
    expect(await readPromise).toBeNull();
    expect(walletA.balanceReadCount()).toBe(1);
  });

  it("maps active rejection to USER_REJECTED and silently discards stale rejection after disconnect", async () => {
    const { priv, tools } = await loadModules();
    const walletA = mockPrivacyWallet("Wallet A", MAIN_A);
    priv.setPrivateSessionRpcForTests(infraChain());
    priv.initPrivateSession();
    registerWallet(target, walletA.wallet);
    priv.acknowledgePrivateWarning();
    await priv.connectPrivateWalletById(walletId(priv, "Wallet A"));

    const activeReject = createDeferred<unknown>();
    walletA.enqueueBalance(() => activeReject.promise);
    const firstRead = tools.readPrivateBalances();
    await vi.waitFor(() => expect(walletA.balanceReadCount()).toBe(1));
    activeReject.reject({ code: 113, message: "An error occurred (USER_REFUSED_OP)" });
    await expect(firstRead).rejects.toMatchObject({ key: "USER_REJECTED" });
    expect(priv.getPrivateSessionSnapshot().connection).toBe("connected");

    const staleReject = createDeferred<unknown>();
    walletA.enqueueBalance(() => staleReject.promise);
    const secondRead = tools.readPrivateBalances();
    await vi.waitFor(() => expect(walletA.balanceReadCount()).toBe(2));
    await priv.disconnectPrivateWallet();
    staleReject.reject({ code: 113, message: "An error occurred (USER_REFUSED_OP)" });
    expect(await secondRead).toBeNull();
  });

  it("exposes only an opaque numeric session token and address-free subscription with idempotent cleanup", async () => {
    const { priv, tools } = await loadModules();
    const walletA = mockPrivacyWallet("Wallet A", MAIN_A);
    priv.setPrivateSessionRpcForTests(infraChain());
    priv.initPrivateSession();
    registerWallet(target, walletA.wallet);
    priv.acknowledgePrivateWarning();

    expect(tools.getPrivateBalanceSessionToken()).toBeNull();

    const receivedArgs: unknown[][] = [];
    const unsub = tools.subscribePrivateBalanceSession((...args: unknown[]) => {
      receivedArgs.push(args);
    });

    await priv.connectPrivateWalletById(walletId(priv, "Wallet A"));
    const token1 = tools.getPrivateBalanceSessionToken();
    expect(typeof token1).toBe("number");
    expect(String(token1)).not.toContain("0x");
    expect(receivedArgs.length).toBeGreaterThan(0);
    expect(receivedArgs.every((args) => args.length === 0)).toBe(true);

    await priv.disconnectPrivateWallet();
    expect(tools.getPrivateBalanceSessionToken()).toBeNull();

    await priv.connectPrivateWalletById(walletId(priv, "Wallet A"));
    const token2 = tools.getPrivateBalanceSessionToken();
    expect(typeof token2).toBe("number");
    expect(token2).not.toBe(token1);

    const callsBeforeUnsub = receivedArgs.length;
    unsub();
    unsub(); // idempotent
    await priv.disconnectPrivateWallet();
    expect(receivedArgs.length).toBe(callsBeforeUnsub);
    expect(walletA.balanceReadCount()).toBe(0);
  });
});

describe("balanceVisibility state transitions, controller, and listener cleanup", () => {
  it("pure transitions prevent stale, closed, hidden, or failed results from appearing", () => {
    const initial = createBalanceVisibilityState({ panelOpen: true, pageHidden: false });
    const r1 = beginBalanceRead(initial);
    expect(r1.state.balances).toBeNull();

    // Closing while r1 is pending invalidates r1.
    const closed = setPanelVisibility(r1.state, false);
    expect(closed.balances).toBeNull();
    expect(closed.panelOpen).toBe(false);

    // Reopening does not restore balances and bumps generation.
    const reopened = setPanelVisibility(closed, true);
    expect(reopened.panelOpen).toBe(true);
    expect(reopened.balances).toBeNull();
    const afterLateR1 = resolveBalanceRead(reopened, r1.readId, { token: BigInt(10), strk: BigInt(20) });
    expect(afterLateR1.balances).toBeNull();

    // Hiding page clears balances and blocks late resolutions.
    const r2 = beginBalanceRead(reopened);
    const shown = resolveBalanceRead(r2.state, r2.readId, { token: BigInt(5), strk: BigInt(6) });
    expect(shown.balances).toEqual({ token: BigInt(5), strk: BigInt(6) });
    const hidden = setPageVisibilityHidden(shown, true);
    expect(hidden.balances).toBeNull();
    const visible = setPageVisibilityHidden(hidden, false);
    expect(visible.balances).toBeNull();

    // Stale failure does not clear a newer active read.
    const r3 = beginBalanceRead(visible);
    const r4 = beginBalanceRead(r3.state);
    expect(failBalanceRead(r4.state, r3.readId)).toEqual(r4.state);
    const r4Resolved = resolveBalanceRead(r4.state, r4.readId, { token: BigInt(99), strk: BigInt(1) });
    expect(r4Resolved.balances).toEqual({ token: BigInt(99), strk: BigInt(1) });
  });

  it("reads only on explicit click, clears on every invalidation event, and ignores focus/reconnect/reopen", async () => {
    let sessionToken: number | null = 1;
    const sessionListeners = new Set<() => void>();
    const subscribeSession = (listener: () => void) => {
      sessionListeners.add(listener);
      return () => sessionListeners.delete(listener);
    };
    const emitSession = (next: number | null) => {
      sessionToken = next;
      for (const l of [...sessionListeners]) l();
    };

    const queue: Array<Deferred<PrivateBalances | null>> = [];
    let readCalls = 0;
    const readBalances = vi.fn(() => {
      readCalls += 1;
      const d = createDeferred<PrivateBalances | null>();
      queue.push(d);
      return d.promise;
    });

    const controller = createBalanceVisibilityController({
      readBalances,
      getSessionToken: () => sessionToken,
    });

    const doc = Object.assign(new TrackingEventTarget(), {
      hidden: false,
      visibilityState: "visible" as DocumentVisibilityState,
    });
    const win = new TrackingEventTarget();
    let panelOpen = false;
    const cleanup = attachBalanceVisibilityListeners(controller, {
      document: doc,
      window: win,
      isPanelOpen: () => panelOpen,
      subscribeSession,
    });

    // Mount, open, close, reopen, visibility visible, pageshow, focus, session reconnect -> 0 reads.
    panelOpen = true;
    controller.setPanelOpen(true);
    controller.setPanelOpen(false);
    controller.setPanelOpen(true);
    doc.dispatchEvent(new Event("visibilitychange"));
    win.dispatchEvent(new Event("pageshow"));
    win.dispatchEvent(new Event("focus"));
    emitSession(2);
    expect(readCalls).toBe(0);
    expect(controller.getState().balances).toBeNull();

    // 1. Explicit click -> shows exact balance.
    const firstClick = controller.requestRead();
    expect(readCalls).toBe(1);
    queue[0].resolve({ token: BigInt(1_234_567), strk: BigInt("1505000000000000001") });
    await firstClick;
    expect(controller.getState().balances).toEqual({
      token: BigInt(1_234_567),
      strk: BigInt("1505000000000000001"),
    });

    // 2. Starting a new read immediately clears the old balance before resolving.
    const secondClick = controller.requestRead();
    expect(readCalls).toBe(2);
    expect(controller.getState().balances).toBeNull();

    // 3. Close -> reopen -> old pending response never fills reopened panel.
    controller.setPanelOpen(false);
    controller.setPanelOpen(true);
    queue[1].resolve({ token: BigInt(9_000_000), strk: BigInt(0) });
    await secondClick;
    expect(controller.getState().balances).toBeNull();
    expect(readCalls).toBe(2);

    // 4. Overlapping reads resolving in reverse order -> newer wins, older discarded.
    const thirdClick = controller.requestRead();
    const fourthClick = controller.requestRead();
    expect(readCalls).toBe(4);
    queue[3].resolve({ token: BigInt(4_000_000), strk: BigInt(4) });
    await fourthClick;
    expect(controller.getState().balances).toEqual({ token: BigInt(4_000_000), strk: BigInt(4) });
    queue[2].resolve({ token: BigInt(3_000_000), strk: BigInt(3) });
    await thirdClick;
    expect(controller.getState().balances).toEqual({ token: BigInt(4_000_000), strk: BigInt(4) });

    // 5. Rejection on next read clears prior balance and rethrows the active error.
    const fifthClick = controller.requestRead();
    expect(controller.getState().balances).toBeNull();
    const rejection = new Error("rejected");
    queue[4].reject(rejection);
    await expect(fifthClick).rejects.toBe(rejection);
    expect(controller.getState().balances).toBeNull();

    // 6. Shield start clears displayed balance and ignores an in-flight read.
    const sixthClick = controller.requestRead();
    controller.onShieldStarted();
    expect(controller.getState().balances).toBeNull();
    queue[5].resolve({ token: BigInt(5_000_000), strk: BigInt(5) });
    await sixthClick;
    expect(controller.getState().balances).toBeNull();

    // 7. visibilitychange (hidden) clears displayed balance; returning visible does not restore or read.
    const seventhClick = controller.requestRead();
    queue[6].resolve({ token: BigInt(7_000_000), strk: BigInt(7) });
    await seventhClick;
    expect(controller.getState().balances).toEqual({ token: BigInt(7_000_000), strk: BigInt(7) });
    doc.hidden = true;
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(controller.getState().balances).toBeNull();
    doc.hidden = false;
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(controller.getState().balances).toBeNull();
    expect(readCalls).toBe(7);

    // 8. pagehide clears displayed balance; blur alone does NOT clear an active display.
    const eighthClick = controller.requestRead();
    queue[7].resolve({ token: BigInt(8_000_000), strk: BigInt(8) });
    await eighthClick;
    win.dispatchEvent(new Event("blur"));
    expect(controller.getState().balances).toEqual({ token: BigInt(8_000_000), strk: BigInt(8) });
    win.dispatchEvent(new Event("pagehide"));
    expect(controller.getState().balances).toBeNull();

    // 9. Unmount cleanup removes all DOM and session listeners; late resolution does not notify.
    doc.hidden = false;
    doc.visibilityState = "visible";
    win.dispatchEvent(new Event("pageshow"));
    expect(controller.getState().balances).toBeNull();
    const notifications = vi.fn();
    controller.subscribe(notifications);
    const ninthClick = controller.requestRead();
    cleanup();
    cleanup(); // idempotent
    notifications.mockClear();
    expect(doc.activeCount("visibilitychange")).toBe(0);
    expect(win.activeCount("pagehide")).toBe(0);
    expect(win.activeCount("pageshow")).toBe(0);
    expect(sessionListeners.size).toBe(0);
    queue[8].resolve({ token: BigInt(9_000_000), strk: BigInt(9) });
    await ninthClick;
    expect(controller.getState().balances).toBeNull();
    expect(notifications).not.toHaveBeenCalled();
  });

  it("does not let a stale read resolving after a session switch wipe the new session's read", async () => {
    let sessionToken: number | null = 1;
    const sessionListeners = new Set<() => void>();
    const subscribeSession = (listener: () => void) => {
      sessionListeners.add(listener);
      return () => sessionListeners.delete(listener);
    };
    const emitSession = (next: number | null) => {
      sessionToken = next;
      for (const l of [...sessionListeners]) l();
    };

    const queue: Array<Deferred<PrivateBalances | null>> = [];
    const controller = createBalanceVisibilityController({
      readBalances: () => {
        const d = createDeferred<PrivateBalances | null>();
        queue.push(d);
        return d.promise;
      },
      getSessionToken: () => sessionToken,
      initialPanelOpen: true,
    });
    const unsub = subscribeSession(() => controller.onSessionChanged());

    const readA = controller.requestRead();
    emitSession(2);
    const readB = controller.requestRead();

    queue[0].resolve({ token: BigInt(111), strk: BigInt(111) });
    await readA;
    expect(controller.getState().activeReadId).not.toBeNull();

    queue[1].resolve({ token: BigInt(222), strk: BigInt(222) });
    await readB;
    expect(controller.getState().balances).toEqual({ token: BigInt(222), strk: BigInt(222) });
    unsub();
  });

  it("renders PrivateTestnetTools initially closed without showing any balance", () => {
    const providerProps = {
      locale: "en",
      messages: enMessages,
      timeZone: "UTC",
    } as unknown as ComponentProps<typeof NextIntlClientProvider>;
    const html = renderToStaticMarkup(
      createElement(
        NextIntlClientProvider,
        providerProps,
        createElement(PrivateTestnetTools, {
          busy: null,
          run: async () => undefined,
          onNotice: () => undefined,
          onError: () => undefined,
        })
      )
    );
    expect(html).toContain("<details");
    expect(html).not.toMatch(/<details[^>]*\bopen\b/);
    expect(html).not.toContain("Private balance:");
  });
});
