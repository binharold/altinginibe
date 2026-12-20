/**
 * Private mode (beta) session, end to end through the real starknet.js WalletAccountV6 /
 * walletV6 layer with a mocked Wallet Standard privacy wallet (no real wallet, no network).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeFelt } from "../chain/config";
import { buildContributeMulticall, buildPayArrearsMulticall } from "../contract/callBuilder";
import { STRK20_SEPOLIA } from "../strk20/config";
import { REQUIRED_STARKNET_FEATURES } from "../strk20/discovery";
import { shadowAddressFromCommitment, shadowNonceForVault } from "../strk20/shadowIdentity";
import { FakeChain } from "./fakeChain";
import { installAnonymizer, installPinnedRotatingVaults } from "./strk20Fixtures";

const VAULT = "0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55";
const TOKEN = "0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0";
const MAIN = "0x0123456789abcdef";
const COMMITMENT = "0x4c0ffee";
const SHADOW = shadowAddressFromCommitment(COMMITMENT, STRK20_SEPOLIA);
const VAULT_B = "0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a";
/** Synthetic full commitment the mock wallet returns for VAULT_B's nonce. */
const COMMITMENT_B = "0x5b0b";
const SHADOW_B = shadowAddressFromCommitment(COMMITMENT_B, STRK20_SEPOLIA);

/**
 * Like a real wallet, a different nonce gives a different full commitment: VAULT -> COMMITMENT,
 * VAULT_B -> COMMITMENT_B, any other nonce -> a synthetic value derived from the nonce.
 */
function commitmentPerNonce(params?: Record<string, unknown>): string {
  const nonce = String(params?.nonce ?? "");
  if (nonce === shadowNonceForVault(VAULT)) return COMMITMENT;
  if (nonce === shadowNonceForVault(VAULT_B)) return COMMITMENT_B;
  return normalizeFelt(BigInt(nonce) + BigInt(0x1000));
}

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

/** A Wallet Standard wallet that answers Wallet API 0.10.4 requests like Ready / Xverse. */
function mockPrivacyWallet(name = "Mock Ready", walletApiId = "mock") {
  const requests: WalletRequest[] = [];
  const changeListeners = new Set<(change: unknown) => void>();
  const answers: Record<string, unknown> = {
    wallet_supportedWalletApi: ["0.10.4"],
    wallet_requestChainId: STRK20_SEPOLIA.chainId,
    wallet_strk20ShadowAccountCommitment: commitmentPerNonce,
    wallet_strk20InvokeTransaction: { transaction_hash: "0x7a7a" },
  };
  const failures: Record<string, unknown> = {};
  const features: Record<string, unknown> = Object.fromEntries(
    REQUIRED_STARKNET_FEATURES.map((f) => [f, { version: "1.0.0" }])
  );
  features["standard:connect"] = {
    version: "1.0.0",
    connect: async () => ({
      accounts: [{ address: MAIN, publicKey: new Uint8Array(), chains: ["starknet:SN_SEPOLIA"], features: [] }],
    }),
  };
  const disconnect = vi.fn(async () => undefined);
  features["standard:disconnect"] = { version: "1.0.0", disconnect };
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
      if (req.type in failures) throw failures[req.type];
      if (!(req.type in answers)) throw new Error(`unexpected wallet request ${req.type}`);
      const answer = answers[req.type];
      return typeof answer === "function" ? answer(req.params) : answer;
    },
  };
  return {
    wallet: { version: "1.0.0", name, icon: "data:image/svg+xml;base64,AA", chains: ["starknet:SN_SEPOLIA"], accounts: [], features },
    requests,
    answers,
    failures,
    disconnect,
    emitChange: (change: unknown = { accounts: [] }) => {
      for (const l of changeListeners) l(change);
    },
  };
}

/** Canonical anonymizer; the shadow account is undeployed unless `deployed`. */
function infraChain(deployed = false) {
  const chain = new FakeChain();
  installAnonymizer(chain);
  installPinnedRotatingVaults(chain, [VAULT, VAULT_B], { token: TOKEN });
  for (const vault of [VAULT, VAULT_B]) {
    chain.setView(vault, "config", ["0xa11", TOKEN, "0x3", "0xf4240", "0x0"]);
  }
  if (deployed) chain.classHashes.set(normalizeFelt(SHADOW), STRK20_SEPOLIA.shadowAccountClassHash);
  chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", (cd) =>
    deployed && BigInt(cd[0]) === BigInt(COMMITMENT) ? [SHADOW] : ["0x0"]
  );
  return chain;
}

function registerWallet(target: EventTarget, wallet: unknown) {
  target.dispatchEvent(
    new CustomEvent("wallet-standard:register-wallet", {
      detail: (api: { register: (w: unknown) => void }) => api.register(wallet),
    })
  );
}

const CONTRIBUTION_CALLS = buildContributeMulticall({
  tokenAddress: TOKEN,
  vaultAddress: VAULT,
  round: 1,
  contributionBaseUnits: BigInt(1_000_000),
});

async function loadModules() {
  vi.resetModules();
  const session = await import("../wallets/session");
  const priv = await import("../strk20/privateSession");
  return { session, priv };
}

describe("private session with a mocked privacy wallet", () => {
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

  /** Id of the first discovered wallet with this name (ids never come from names). */
  function walletId(priv: Awaited<ReturnType<typeof loadModules>>["priv"], name = "Mock Ready"): string {
    const option = priv.getPrivateSessionSnapshot().wallets.find((w) => w.name === name);
    if (!option) throw new Error(`no wallet ${name}`);
    return option.id;
  }

  async function connected(chain = infraChain()) {
    const mods = await loadModules();
    const mock = mockPrivacyWallet();
    mods.priv.setPrivateSessionRpcForTests(chain);
    mods.priv.initPrivateSession();
    registerWallet(target, mock.wallet);
    mods.priv.acknowledgePrivateWarning();
    await mods.priv.connectPrivateWalletById(walletId(mods.priv));
    return { ...mods, mock, chain };
  }

  it("is on with the flag, discovers the wallet and remembers the warning per device", async () => {
    const { priv } = await loadModules();
    priv.initPrivateSession();
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({ availability: "on", acknowledged: false });
    target.dispatchEvent(
      new CustomEvent("wallet-standard:register-wallet", {
        detail: (api: { register: (w: unknown) => void }) => api.register(mockPrivacyWallet().wallet),
      })
    );
    expect(priv.getPrivateSessionSnapshot().wallets.map((w) => w.name)).toEqual(["Mock Ready"]);
    priv.acknowledgePrivateWarning();
    expect(priv.PRIVATE_WARNING_ACK_KEY).toBe("altinginibe:private-mode-ack:v2");
    expect(storage.get(priv.PRIVATE_WARNING_ACK_KEY)).toBe("1");
  });

  it("shows the changed warning again: an acknowledgement of the old version does not count", async () => {
    storage.set("altinginibe:private-mode-ack:v1", "1");
    const { priv } = await loadModules();
    priv.initPrivateSession();
    expect(priv.getPrivateSessionSnapshot().acknowledged).toBe(false);
  });

  it("never binds a contract that fails the vault pin, even without a savings factory (2026-12-04)", async () => {
    const { priv, session, mock } = await connected();
    expect(priv.getPrivateSessionSnapshot().connection).toBe("connected");
    await priv.bindPrivateCircle("0xbad0bad");
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({ boundVault: null, errorKey: "PRIVATE_CALL_REJECTED" });
    expect(session.getWalletSnapshot().kind).not.toBe("private");
    expect(mock.requests.some((r) => r.type === "wallet_strk20ShadowAccountCommitment")).toBe(false);
  });

  it("does not connect before the warning is accepted", async () => {
    const { priv } = await loadModules();
    priv.initPrivateSession();
    registerWallet(target, mockPrivacyWallet().wallet);
    await priv.connectPrivateWalletById(walletId(priv));
    expect(priv.getPrivateSessionSnapshot().connection).toBe("none");
  });

  it("lists two wallets with the same name and connects exactly the chosen one (review A3)", async () => {
    const { priv } = await loadModules();
    priv.setPrivateSessionRpcForTests(infraChain());
    priv.initPrivateSession();
    const impostor = mockPrivacyWallet("Mock Ready", "impostor");
    const real = mockPrivacyWallet("Mock Ready", "real");
    registerWallet(target, impostor.wallet);
    registerWallet(target, real.wallet);
    const options = priv.getPrivateSessionSnapshot().wallets;
    expect(options.map((o) => [o.name, o.walletApiId, o.duplicateName])).toEqual([
      ["Mock Ready", "impostor", true],
      ["Mock Ready", "real", true],
    ]);
    priv.acknowledgePrivateWarning();
    await priv.connectPrivateWalletById(options[1].id);
    expect(priv.getPrivateSessionSnapshot().connection).toBe("connected");
    expect(impostor.requests).toEqual([]);
    expect(real.requests.length).toBeGreaterThan(0);
  });

  it("ignores a second connect while the first is still connecting (review S3)", async () => {
    const { priv } = await loadModules();
    priv.setPrivateSessionRpcForTests(infraChain());
    priv.initPrivateSession();
    const mock = mockPrivacyWallet();
    registerWallet(target, mock.wallet);
    priv.acknowledgePrivateWarning();
    const id = walletId(priv);
    await Promise.all([priv.connectPrivateWalletById(id), priv.connectPrivateWalletById(id)]);
    expect(mock.requests.filter((r) => r.type === "wallet_supportedWalletApi")).toHaveLength(1);
    expect(priv.getPrivateSessionSnapshot().connection).toBe("connected");
  });

  it("checks Wallet API 0.10.4 and Sepolia, then connects without reading private balances", async () => {
    const { priv, mock } = await connected();
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({ connection: "connected", walletName: "Mock Ready" });
    expect(mock.requests.map((r) => r.type)).toEqual(["wallet_supportedWalletApi", "wallet_requestChainId"]);
  });

  it("binds a circle with the FULL commitment of that circle only, and makes the shadow account the signer", async () => {
    const { priv, session, mock } = await connected();
    await priv.bindPrivateCircle(VAULT);
    const commitmentRequests = mock.requests.filter((r) => r.type === "wallet_strk20ShadowAccountCommitment");
    expect(commitmentRequests).toEqual([
      { type: "wallet_strk20ShadowAccountCommitment", params: { dapp_name: "altinginibe", nonce: shadowNonceForVault(VAULT) } },
    ]);
    // Never the partial commitment (no nonce), which would link all circles.
    expect(commitmentRequests.every((r) => r.params?.nonce !== undefined)).toBe(true);
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({ boundVault: normalizeFelt(VAULT), shadowAddress: SHADOW, shadowDeployed: false });
    expect(session.getWalletSnapshot()).toMatchObject({ kind: "private", address: SHADOW, privateVault: normalizeFelt(VAULT) });
    expect(session.getActiveSigner()?.address).toBe(SHADOW);
  });

  it("binds the latest circle when another bind arrives while one is running (review S2)", async () => {
    const { priv, mock } = await connected();
    const first = priv.bindPrivateCircle(VAULT);
    const second = priv.bindPrivateCircle(VAULT_B);
    await Promise.all([first, second]);
    await vi.waitFor(() => expect(priv.getPrivateSessionSnapshot().boundVault).toBe(normalizeFelt(VAULT_B)));
    expect(priv.getPrivateSessionSnapshot().binding).toBe(false);
    const nonces = mock.requests
      .filter((r) => r.type === "wallet_strk20ShadowAccountCommitment")
      .map((r) => r.params?.nonce);
    expect(nonces).toEqual([shadowNonceForVault(VAULT), shadowNonceForVault(VAULT_B)]);
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({ shadowAddress: SHADOW_B, errorKey: null });
  });

  it("asks the wallet again for another circle and gets a different identity", async () => {
    const { priv, session, mock } = await connected();
    await priv.bindPrivateCircle(VAULT);
    const first = priv.getPrivateSessionSnapshot().shadowAddress;
    await priv.bindPrivateCircle(VAULT_B);
    const nonces = mock.requests
      .filter((r) => r.type === "wallet_strk20ShadowAccountCommitment")
      .map((r) => r.params?.nonce);
    expect(nonces).toEqual([shadowNonceForVault(VAULT), shadowNonceForVault(VAULT_B)]);
    expect(first).toBe(SHADOW);
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({
      boundVault: normalizeFelt(VAULT_B),
      shadowAddress: SHADOW_B,
      errorKey: null,
    });
    expect(SHADOW_B).not.toBe(first);
    expect(session.getActiveSigner()?.address).toBe(SHADOW_B);
    expect(session.getWalletSnapshot().privateVault).toBe(normalizeFelt(VAULT_B));
  });

  it("sends wallet-API-shaped actions for a contribution (withdraw exact amount, then the vault calls)", async () => {
    const { priv, session, mock } = await connected(infraChain(true));
    await priv.bindPrivateCircle(VAULT);
    const signer = session.getActiveSigner();
    expect(await signer?.execute(CONTRIBUTION_CALLS)).toEqual({ transactionHash: "0x7a7a" });
    const submit = mock.requests.find((r) => r.type === "wallet_strk20InvokeTransaction");
    const actions = submit?.params?.actions as Array<Record<string, unknown>>;
    expect(actions[0]).toEqual({ type: "withdraw", token: normalizeFelt(TOKEN), amount: "0xf4240", recipient: SHADOW });
    expect(actions[1]).toMatchObject({
      type: "shadow_account_invoke",
      dapp_name: "altinginibe",
      nonce: shadowNonceForVault(VAULT),
      collect_policy: { type: "exact", amount: "0x0" },
    });
    const walletCalls = actions[1].calls as Array<{ contract_address: string; entry_point: string; calldata: string[] }>;
    expect(walletCalls.map((c) => c.entry_point)).toEqual(["approve", "contribute"]);
    expect(walletCalls[0].calldata.map((x) => BigInt(x))).toEqual([BigInt(VAULT), BigInt(1_000_000), BigInt(0)]);
  });

  it("moves no funds to a shadow account the anonymizer has not deployed (review S4)", async () => {
    const { priv, session, mock } = await connected(infraChain(false));
    await priv.bindPrivateCircle(VAULT);
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({ shadowAddress: SHADOW, shadowDeployed: false });
    await expect(session.getActiveSigner()?.execute(CONTRIBUTION_CALLS)).rejects.toMatchObject({
      key: "PRIVATE_IDENTITY_MISMATCH",
    });
    expect(mock.requests.some((r) => r.type === "wallet_strk20InvokeTransaction")).toBe(false);
  });

  it("stops funding when a deployed shadow address changes class", async () => {
    const { priv, session, chain, mock } = await connected(infraChain(true));
    await priv.bindPrivateCircle(VAULT);
    chain.classHashes.set(normalizeFelt(SHADOW), "0xdead");
    await expect(session.getActiveSigner()?.execute(CONTRIBUTION_CALLS)).rejects.toMatchObject({
      key: "PRIVATE_IDENTITY_MISMATCH",
    });
    expect(mock.requests.some((r) => r.type === "wallet_strk20InvokeTransaction")).toBe(false);
  });

  it("checks the infrastructure again after 10 minutes before moving funds (review A5)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-11-30T10:00:00Z"));
      const chain = infraChain(true);
      const { priv, session, mock } = await connected(chain);
      await priv.bindPrivateCircle(VAULT);
      const poolReads = () => chain.reads.filter((r) => r.entrypoint === "get_privacy_contract").length;
      expect(poolReads()).toBe(1);
      // Within the TTL: no new infrastructure read, but the registry is read again.
      vi.setSystemTime(new Date("2026-11-30T10:05:00Z"));
      await session.getActiveSigner()?.execute(CONTRIBUTION_CALLS);
      expect(poolReads()).toBe(1);
      // After the TTL the anonymizer was replaced: nothing is sent.
      vi.setSystemTime(new Date("2026-11-30T10:11:00Z"));
      chain.classHashes.set(normalizeFelt(STRK20_SEPOLIA.anonymizer), "0xdead");
      const sentBefore = mock.requests.filter((r) => r.type === "wallet_strk20InvokeTransaction").length;
      await expect(session.getActiveSigner()?.execute(CONTRIBUTION_CALLS)).rejects.toMatchObject({
        key: "PRIVATE_INFRA_CHANGED",
      });
      expect(mock.requests.filter((r) => r.type === "wallet_strk20InvokeTransaction")).toHaveLength(sentBefore);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops funding when the session changes during the registry check", async () => {
    const { priv, session, chain, mock } = await connected(infraChain(true));
    await priv.bindPrivateCircle(VAULT);
    const signer = session.getActiveSigner()!;
    const registry = Promise.withResolvers<string[]>();
    const read = chain.callContract.bind(chain);
    const calls = vi.spyOn(chain, "callContract").mockImplementation((call) =>
      call.entrypoint === "get_shadow_account" ? registry.promise : read(call)
    );
    const submission = signer.execute(CONTRIBUTION_CALLS);
    const stopped = expect(submission).rejects.toMatchObject({ key: "WRONG_ACCOUNT" });
    await vi.waitFor(() => expect(calls).toHaveBeenCalled());
    mock.emitChange();
    registry.resolve([SHADOW]);
    await stopped;
    expect(mock.requests.some((r) => r.type === "wallet_strk20InvokeTransaction")).toBe(false);
  });

  it("rejects a silent network switch while resolving the shadow identity", async () => {
    const { priv, session, mock, chain } = await connected();
    const reply = Promise.withResolvers<string>();
    mock.answers.wallet_strk20ShadowAccountCommitment = reply.promise;
    const bind = priv.bindPrivateCircle(VAULT);
    await vi.waitFor(() => expect(mock.requests.some(
      (r) => r.type === "wallet_strk20ShadowAccountCommitment"
    )).toBe(true));
    mock.answers.wallet_requestChainId = "SN_OTHER";
    reply.resolve(COMMITMENT);
    await bind;
    expect(session.getActiveSigner()).toBeNull();
    expect(priv.getPrivateSessionSnapshot().errorKey).toBe("PRIVATE_WRONG_NETWORK");
    expect(chain.reads.some((call) => call.entrypoint === "get_shadow_account")).toBe(false);
  });

  it("discards a shielded balance if the network changed during the wallet prompt", async () => {
    const { mock } = await connected();
    const { readPrivateBalances } = await import("../strk20/privateTools");
    const reply = Promise.withResolvers<unknown>();
    mock.answers.wallet_strk20Balances = reply.promise;
    const pending = readPrivateBalances();
    await vi.waitFor(() =>
      expect(mock.requests.some((r) => r.type === "wallet_strk20Balances")).toBe(true)
    );
    mock.answers.wallet_requestChainId = "SN_OTHER";
    reply.resolve([{ token: TOKEN, balance: "1" }]);
    await expect(pending).rejects.toMatchObject({ key: "PRIVATE_WRONG_NETWORK" });
  });

  it.each(["0x7a120", "0x1e8480"])("requires the exact vault contribution (%s)", async (amount) => {
    const { priv, session, chain, mock } = await connected(infraChain(true));
    chain.setView(VAULT, "config", ["0xa11", TOKEN, "0x3", amount, "0x0"]);
    await priv.bindPrivateCircle(VAULT);
    await expect(session.getActiveSigner()?.execute(CONTRIBUTION_CALLS)).rejects.toMatchObject({
      key: "PRIVATE_CALL_REJECTED",
    });
    expect(mock.requests.some((r) => r.type === "wallet_strk20InvokeTransaction")).toBe(false);
  });

  it("checks arrears as well and leaves pot collection independent of the contribution", async () => {
    const { priv, session, chain, mock } = await connected(infraChain(true));
    await priv.bindPrivateCircle(VAULT);
    const signer = session.getActiveSigner()!;
    const arrears = (amount: bigint) => buildPayArrearsMulticall({
      vaultAddress: VAULT, tokenAddress: TOKEN, contributionBaseUnits: amount, round: 1,
    });
    await expect(signer.execute(arrears(BigInt(1_000_001)))).rejects.toMatchObject({
      key: "PRIVATE_CALL_REJECTED",
    });
    await signer.execute(arrears(BigInt(1_000_000)));
    chain.setView(VAULT, "config", []);
    await expect(signer.execute(CONTRIBUTION_CALLS)).rejects.toMatchObject({ key: "NETWORK" });
    await signer.privateShadow!.collectToPrivate([]);
    expect(mock.requests.filter((r) => r.type === "wallet_strk20InvokeTransaction")).toHaveLength(2);
  });

  it("publishes no signer when the network changes during the registry lookup", async () => {
    const { priv, session, mock, chain } = await connected();
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", () => {
      mock.answers.wallet_requestChainId = "SN_OTHER";
      return ["0x0"];
    });
    await priv.bindPrivateCircle(VAULT);
    expect(session.getActiveSigner()).toBeNull();
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({
      boundVault: null,
      errorKey: "PRIVATE_WRONG_NETWORK",
    });
  });

  it("sends nothing when the network changes silently while the amount is checked", async () => {
    const { priv, session, chain, mock } = await connected(infraChain(true));
    await priv.bindPrivateCircle(VAULT);
    chain.setView(VAULT, "config", () => {
      mock.answers.wallet_requestChainId = "SN_OTHER";
      return ["0xa11", TOKEN, "0x3", "0xf4240", "0x0"];
    });
    await expect(session.getActiveSigner()?.execute(CONTRIBUTION_CALLS)).rejects.toMatchObject({
      key: "PRIVATE_WRONG_NETWORK",
    });
    expect(mock.requests.some((r) => r.type === "wallet_strk20InvokeTransaction")).toBe(false);
  });

  it("a balance network check answered after a reconnect returns nothing and keeps the new session", async () => {
    const { priv, session, mock } = await connected();
    const { readPrivateBalances } = await import("../strk20/privateTools");
    const lateChainId = Promise.withResolvers<string>();
    let balancesAnswered = false;
    mock.answers.wallet_strk20Balances = () => {
      balancesAnswered = true;
      return [{ token: TOKEN, balance: "1" }];
    };
    mock.answers.wallet_requestChainId = () =>
      balancesAnswered ? lateChainId.promise : STRK20_SEPOLIA.chainId;
    const pending = readPrivateBalances();
    await vi.waitFor(() => {
      expect(balancesAnswered).toBe(true);
      expect(mock.requests.at(-1)?.type).toBe("wallet_requestChainId");
    });
    await session.disconnectWallet();
    const fresh = mockPrivacyWallet("New wallet");
    registerWallet(target, fresh.wallet);
    await priv.connectPrivateWalletById(walletId(priv, "New wallet"));
    lateChainId.resolve("SN_OTHER");
    await expect(pending).resolves.toBeNull();
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({
      connection: "connected",
      walletName: "New wallet",
      errorKey: null,
    });
    expect(fresh.disconnect).not.toHaveBeenCalled();
    expect(fresh.requests.some((r) => r.type === "wallet_strk20Balances")).toBe(false);
  });

  it("rechecks the wallet network before a confirm or join", async () => {
    const { priv, session, mock } = await connected();
    await priv.bindPrivateCircle(VAULT);
    mock.answers.wallet_requestChainId = "SN_MAIN";
    await expect(session.getActiveSigner()?.execute([
      { contractAddress: VAULT, entrypoint: "request_join", calldata: [] },
    ])).rejects.toMatchObject({ key: "PRIVATE_WRONG_NETWORK" });
    expect(mock.requests.some((r) => r.type === "wallet_strk20InvokeTransaction")).toBe(false);
  });

  it("discards a wallet commitment returned after disconnect", async () => {
    const { priv, session, mock } = await connected();
    const stale = Promise.withResolvers<string>();
    mock.answers.wallet_strk20ShadowAccountCommitment = stale.promise;
    const oldBind = priv.bindPrivateCircle(VAULT);
    await vi.waitFor(() => expect(mock.requests.some(
      (r) => r.type === "wallet_strk20ShadowAccountCommitment"
    )).toBe(true));
    await session.disconnectWallet();
    const newWallet = mockPrivacyWallet("New wallet");
    newWallet.answers.wallet_strk20ShadowAccountCommitment = "0x123456";
    registerWallet(target, newWallet.wallet);
    await priv.connectPrivateWalletById(walletId(priv, "New wallet"));
    stale.resolve(COMMITMENT);
    await oldBind;
    await priv.bindPrivateCircle(VAULT);
    expect(session.getActiveSigner()?.address).toBe(
      shadowAddressFromCommitment("0x123456", STRK20_SEPOLIA)
    );
  });

  it("lets the join through while the shadow account is not deployed yet (no funds move)", async () => {
    const { priv, session, mock } = await connected(infraChain(false));
    await priv.bindPrivateCircle(VAULT);
    const readsBefore = mock.requests.length;
    await session.getActiveSigner()?.execute([
      { contractAddress: VAULT, entrypoint: "request_join", calldata: [] },
    ]);
    const submit = mock.requests.slice(readsBefore).find((r) => r.type === "wallet_strk20InvokeTransaction");
    expect((submit?.params?.actions as Array<{ type: string }>).map((a) => a.type)).toEqual([
      "shadow_account_invoke",
    ]);
  });

  it("stops before anything is sent when the deployed shadow account does not match the derivation", async () => {
    const chain = infraChain();
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", ["0xbad"]);
    const { priv, session } = await connected(chain);
    await priv.bindPrivateCircle(VAULT);
    expect(priv.getPrivateSessionSnapshot().errorKey).toBe("PRIVATE_IDENTITY_MISMATCH");
    expect(session.getActiveSigner()).toBeNull();
  });

  it("fails closed when the anonymizer was replaced", async () => {
    const chain = infraChain();
    chain.classHashes.set(normalizeFelt(STRK20_SEPOLIA.anonymizer), "0xdead");
    const { priv, session } = await connected(chain);
    await priv.bindPrivateCircle(VAULT);
    expect(priv.getPrivateSessionSnapshot().errorKey).toBe("PRIVATE_INFRA_CHANGED");
    expect(session.getActiveSigner()).toBeNull();
  });

  it("explains an unregistered wallet (shield first)", async () => {
    const { priv, mock } = await connected();
    mock.failures.wallet_strk20ShadowAccountCommitment = { code: 118, message: "An error occurred (NOT_REGISTERED)" };
    await priv.bindPrivateCircle(VAULT);
    expect(priv.getPrivateSessionSnapshot().errorKey).toBe("PRIVATE_NOT_REGISTERED");
  });

  it("refuses an old wallet and a wrong network", async () => {
    const mods = await loadModules();
    const mock = mockPrivacyWallet();
    mock.answers.wallet_supportedWalletApi = ["0.10.3"];
    mods.priv.setPrivateSessionRpcForTests(infraChain());
    mods.priv.initPrivateSession();
    registerWallet(target, mock.wallet);
    mods.priv.acknowledgePrivateWarning();
    await mods.priv.connectPrivateWalletById(walletId(mods.priv));
    expect(mods.priv.getPrivateSessionSnapshot()).toMatchObject({ connection: "none", errorKey: "PRIVATE_WALLET_UNSUPPORTED" });
    mock.answers.wallet_supportedWalletApi = ["0.10.4"];
    mock.answers.wallet_requestChainId = "0x534e5f4d41494e";
    mods.priv.clearPrivateError();
    await mods.priv.connectPrivateWalletById(walletId(mods.priv));
    expect(mods.priv.getPrivateSessionSnapshot().errorKey).toBe("PRIVATE_WRONG_NETWORK");
  });

  it("drops every private identity when the wallet switches account or network", async () => {
    const { priv, session, mock } = await connected();
    await priv.bindPrivateCircle(VAULT);
    mock.emitChange();
    await vi.waitFor(() => expect(priv.getPrivateSessionSnapshot().errorKey).toBe("PRIVATE_WALLET_CHANGED"));
    expect(session.getActiveSigner()).toBeNull();
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({ connection: "none", boundVault: null, shadowAddress: null });
  });

  it("keeps the session when the wallet repeats the same account or only changes features", async () => {
    const { priv, session, mock } = await connected();
    await priv.bindPrivateCircle(VAULT);
    mock.emitChange({ accounts: [{ address: MAIN, chains: ["starknet:SN_SEPOLIA"] }] });
    mock.emitChange({ features: {} });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({ connection: "connected", errorKey: null });
    expect(session.getActiveSigner()?.address).toBe(SHADOW);
  });

  it("drops the private identity when the wallet moves off Sepolia", async () => {
    const { priv, session, mock } = await connected();
    await priv.bindPrivateCircle(VAULT);
    mock.emitChange({ accounts: [{ address: MAIN, chains: ["starknet:SN_MAIN"] }] });
    await vi.waitFor(() => expect(priv.getPrivateSessionSnapshot().errorKey).toBe("PRIVATE_WALLET_CHANGED"));
    expect(session.getActiveSigner()).toBeNull();
  });

  it("rejects shielding from a wallet that moved off Sepolia", async () => {
    const { mock } = await connected();
    const tools = await import("../strk20/privateTools");
    mock.answers.wallet_requestChainId = "SN_MAIN";
    await expect(tools.shieldTestToken(BigInt(1_000_000))).rejects.toMatchObject({
      key: "PRIVATE_WRONG_NETWORK",
    });
    expect(mock.requests.some((r) => r.type === "wallet_strk20InvokeTransaction")).toBe(false);
  });

  it("reads private balances on request and says 'could not read' instead of 0 (review S5)", async () => {
    const { priv, mock } = await connected();
    const tools = await import("../strk20/privateTools");
    mock.answers.wallet_strk20Balances = [
      { token: TOKEN, balance: "0x2faf080" },
      { token: STRK20_SEPOLIA.strkToken, balance: "not a number" },
    ];
    expect(await tools.readPrivateBalances()).toEqual({ token: BigInt(50_000_000), strk: null });
    mock.answers.wallet_strk20Balances = [{ token: TOKEN, amount: "0x10" }];
    expect(await tools.readPrivateBalances()).toEqual({ token: BigInt(16), strk: null });
    mock.answers.wallet_strk20Balances = { unexpected: true };
    expect(await tools.readPrivateBalances()).toEqual({ token: null, strk: null });
    mock.failures.wallet_strk20Balances = { code: 113, message: "An error occurred (USER_REFUSED_OP)" };
    await expect(tools.readPrivateBalances()).rejects.toMatchObject({ key: "USER_REJECTED" });
    expect(priv.getPrivateSessionSnapshot().connection).toBe("connected");
  });

  it("maps a missing chain configuration to a private-mode error, not a raw one (review S5)", async () => {
    const { priv } = await connected();
    const tools = await import("../strk20/privateTools");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_NETWORK", "devnet");
    await expect(tools.readPrivateBalances()).rejects.toMatchObject({ key: "PRIVATE_INFRA_CHANGED" });
    expect(priv.getPrivateSessionSnapshot().connection).toBe("connected");
  });

  describe("one shadow identity per circle within a connection", () => {
    const commitmentRequests = (mock: ReturnType<typeof mockPrivacyWallet>) =>
      mock.requests.filter((r) => r.type === "wallet_strk20ShadowAccountCommitment");
    const registryReads = (chain: FakeChain) =>
      chain.reads.filter((r) => r.entrypoint === "get_shadow_account");
    const invokes = (mock: ReturnType<typeof mockPrivacyWallet>) =>
      mock.requests.filter((r) => r.type === "wallet_strk20InvokeTransaction");

    /** Distinct private identities that became the active signer during the test. */
    function trackIdentities(session: Awaited<ReturnType<typeof loadModules>>["session"]) {
      const seen: string[] = [];
      session.subscribeWallet(() => {
        const snap = session.getWalletSnapshot();
        if (snap.kind === "private" && snap.address && !seen.includes(snap.address)) seen.push(snap.address);
      });
      return seen;
    }

    async function expectRejected(
      mods: Awaited<ReturnType<typeof connected>>,
      oldSigner: ReturnType<Awaited<ReturnType<typeof loadModules>>["session"]["getActiveSigner"]>
    ) {
      const { priv, session, mock } = mods;
      expect(priv.getPrivateSessionSnapshot()).toMatchObject({
        connection: "none",
        boundVault: null,
        shadowAddress: null,
        binding: false,
        errorKey: "PRIVATE_IDENTITY_MISMATCH",
      });
      expect(session.getActiveSigner()).toBeNull();
      expect(session.getWalletSnapshot()).toMatchObject({ kind: null, address: null, privateVault: null });
      expect(mock.disconnect).toHaveBeenCalled();
      expect(invokes(mock)).toHaveLength(0);
      // Even a kept reference to the earlier signer can no longer reach the wallet.
      if (oldSigner) {
        const before = mock.requests.length;
        await expect(oldSigner.execute(CONTRIBUTION_CALLS)).rejects.toMatchObject({ key: "WRONG_ACCOUNT" });
        await expect(
          oldSigner.execute([{ contractAddress: VAULT, entrypoint: "request_join", calldata: [] }])
        ).rejects.toMatchObject({ key: "WRONG_ACCOUNT" });
        expect(mock.requests.length).toBe(before);
      }
    }

    it("A -> B -> A: two different identities, and the first one comes back for A", async () => {
      const { priv, session, mock, chain } = await connected(infraChain(true));
      const identities = trackIdentities(session);
      await priv.bindPrivateCircle(VAULT);
      await priv.bindPrivateCircle(VAULT_B);
      await priv.bindPrivateCircle(VAULT);
      expect(priv.getPrivateSessionSnapshot()).toMatchObject({ boundVault: normalizeFelt(VAULT), shadowAddress: SHADOW, errorKey: null });
      expect(session.getActiveSigner()?.address).toBe(SHADOW);
      expect(identities).toEqual([SHADOW, SHADOW_B]);
      // The wallet is asked once per circle; A's commitment is reused from memory.
      expect(commitmentRequests(mock).map((r) => r.params?.nonce)).toEqual([
        shadowNonceForVault(VAULT),
        shadowNonceForVault(VAULT_B),
      ]);
      expect(registryReads(chain)).toHaveLength(3);
      expect(await session.getActiveSigner()?.execute(CONTRIBUTION_CALLS)).toEqual({ transactionHash: "0x7a7a" });
      expect(invokes(mock)).toHaveLength(1);
    });

    it("rebinding the same circle, also written differently, keeps its identity", async () => {
      const { priv, session, mock } = await connected();
      const identities = trackIdentities(session);
      await priv.bindPrivateCircle(VAULT);
      await priv.bindPrivateCircle(VAULT.replace("0x", "0x000").toUpperCase().replace("0X", "0x"));
      await priv.bindPrivateCircle(VAULT);
      expect(priv.getPrivateSessionSnapshot()).toMatchObject({ boundVault: normalizeFelt(VAULT), shadowAddress: SHADOW, errorKey: null });
      expect(identities).toEqual([SHADOW]);
      expect(commitmentRequests(mock)).toHaveLength(1);
    });

    it("stops when the wallet repeats A's full commitment for B (sequential)", async () => {
      const chain = infraChain();
      const mods = await connected(chain);
      const { priv, session, mock } = mods;
      mock.answers.wallet_strk20ShadowAccountCommitment = COMMITMENT;
      const identities = trackIdentities(session);
      await priv.bindPrivateCircle(VAULT);
      const signerA = session.getActiveSigner();
      expect(signerA?.address).toBe(SHADOW);
      const readsBefore = registryReads(chain).length;
      await priv.bindPrivateCircle(VAULT_B);
      // No registry query with the repeated identity, no signer for B.
      expect(registryReads(chain)).toHaveLength(readsBefore);
      expect(identities).toEqual([SHADOW]);
      await expectRejected(mods, signerA);
      expect(invokes(mock)).toHaveLength(0);
    });

    it("stops when the repeated commitment uses an equivalent hex spelling", async () => {
      const mods = await connected();
      const { priv, session, mock } = mods;
      mock.answers.wallet_strk20ShadowAccountCommitment = (params?: Record<string, unknown>) =>
        params?.nonce === shadowNonceForVault(VAULT) ? COMMITMENT : "0x0004C0FFEE";
      const identities = trackIdentities(session);
      await priv.bindPrivateCircle(VAULT);
      const signerA = session.getActiveSigner();
      await priv.bindPrivateCircle(VAULT_B);
      expect(identities).toEqual([SHADOW]);
      await expectRejected(mods, signerA);
    });

    it("stops a queued bind that would reuse the identity, and binds nothing after it", async () => {
      const mods = await connected();
      const { priv, session, mock } = mods;
      mock.answers.wallet_strk20ShadowAccountCommitment = COMMITMENT;
      const identities = trackIdentities(session);
      let signerA: ReturnType<typeof session.getActiveSigner> = null;
      session.subscribeWallet(() => {
        signerA ??= session.getActiveSigner();
      });
      const first = priv.bindPrivateCircle(VAULT);
      const second = priv.bindPrivateCircle(VAULT_B);
      await Promise.all([first, second]);
      await vi.waitFor(() => expect(priv.getPrivateSessionSnapshot().errorKey).toBe("PRIVATE_IDENTITY_MISMATCH"));
      expect(identities).toEqual([SHADOW]);
      expect(signerA).not.toBeNull();
      await expectRejected(mods, signerA);
      // A third request after the rejection does nothing: the connection is gone.
      const before = mock.requests.length;
      await priv.bindPrivateCircle(VAULT);
      expect(mock.requests.length).toBe(before);
      expect(session.getActiveSigner()).toBeNull();
    });

    it("clears the local identity even when the wallet's disconnect fails", async () => {
      const mods = await connected();
      const { priv, mock } = mods;
      mock.answers.wallet_strk20ShadowAccountCommitment = COMMITMENT;
      mock.disconnect.mockRejectedValue(new Error("wallet refused to disconnect"));
      await priv.bindPrivateCircle(VAULT);
      const signerA = mods.session.getActiveSigner();
      await expect(priv.bindPrivateCircle(VAULT_B)).resolves.toBeUndefined();
      await expectRejected(mods, signerA);
    });

    it("a repeated commitment answered after a disconnect does not close the new session", async () => {
      const mods = await connected();
      const { priv, session, mock } = mods;
      await priv.bindPrivateCircle(VAULT);
      const late = Promise.withResolvers<string>();
      mock.answers.wallet_strk20ShadowAccountCommitment = late.promise;
      const staleBind = priv.bindPrivateCircle(VAULT_B);
      await vi.waitFor(() => expect(commitmentRequests(mock)).toHaveLength(2));
      await session.disconnectWallet();
      const fresh = mockPrivacyWallet("New wallet");
      registerWallet(target, fresh.wallet);
      await priv.connectPrivateWalletById(walletId(priv, "New wallet"));
      await priv.bindPrivateCircle(VAULT);
      const signer = session.getActiveSigner();
      expect(signer?.address).toBe(SHADOW);
      late.resolve(COMMITMENT);
      await staleBind;
      expect(priv.getPrivateSessionSnapshot()).toMatchObject({
        connection: "connected",
        walletName: "New wallet",
        boundVault: normalizeFelt(VAULT),
        errorKey: null,
      });
      expect(session.getActiveSigner()).toBe(signer);
      expect(fresh.disconnect).not.toHaveBeenCalled();
      expect(invokes(mock)).toHaveLength(0);
      expect(invokes(fresh)).toHaveLength(0);
    });

    it("a new connection starts with an empty identity map", async () => {
      const mods = await connected();
      const { priv, session, mock } = mods;
      mock.answers.wallet_strk20ShadowAccountCommitment = COMMITMENT;
      await priv.bindPrivateCircle(VAULT);
      await priv.bindPrivateCircle(VAULT_B);
      expect(priv.getPrivateSessionSnapshot().errorKey).toBe("PRIVATE_IDENTITY_MISMATCH");
      // Reconnecting the same wallet is a new session: nothing from the old one carries over.
      mock.answers.wallet_strk20ShadowAccountCommitment = commitmentPerNonce;
      priv.clearPrivateError();
      await priv.connectPrivateWalletById(walletId(priv));
      await priv.bindPrivateCircle(VAULT_B);
      expect(priv.getPrivateSessionSnapshot()).toMatchObject({ boundVault: normalizeFelt(VAULT_B), shadowAddress: SHADOW_B, errorKey: null });
      expect(session.getActiveSigner()?.address).toBe(SHADOW_B);
    });

    it("stops when the wallet switches account while the commitment is pending", async () => {
      const mods = await connected();
      const { priv, session, mock } = mods;
      const pending = Promise.withResolvers<string>();
      mock.answers.wallet_strk20ShadowAccountCommitment = pending.promise;
      const bind = priv.bindPrivateCircle(VAULT);
      await vi.waitFor(() => expect(commitmentRequests(mock)).toHaveLength(1));
      mock.emitChange();
      pending.resolve(COMMITMENT);
      await bind;
      expect(session.getActiveSigner()).toBeNull();
      expect(priv.getPrivateSessionSnapshot()).toMatchObject({ connection: "none", boundVault: null, errorKey: "PRIVATE_WALLET_CHANGED" });
      expect(registryReads(mods.chain)).toHaveLength(0);
      expect(invokes(mock)).toHaveLength(0);
    });
  });

  it("ends private mode when the user signs out from the header", async () => {
    const { priv, session } = await connected();
    await priv.bindPrivateCircle(VAULT);
    await session.disconnectWallet();
    expect(priv.getPrivateSessionSnapshot().connection).toBe("none");
    expect(session.getWalletSnapshot()).toMatchObject({ kind: null, address: null });
  });

  it("stays off on init and connect when V2 invite tickets are enabled", async () => {
    vi.stubEnv("NEXT_PUBLIC_INVITE_TICKETS", "1");
    const mods = await loadModules();
    const mock = mockPrivacyWallet();
    mods.priv.setPrivateSessionRpcForTests(infraChain());
    mods.priv.initPrivateSession();
    registerWallet(target, mock.wallet);
    mods.priv.acknowledgePrivateWarning();
    await mods.priv.connectPrivateWalletById("w-0");
    expect(mods.priv.getPrivateSessionSnapshot()).toMatchObject({
      availability: "unsupportedInviteMode",
      connection: "none",
      boundVault: null,
    });
    expect(mods.session.getActiveSigner()).toBeNull();
    expect(mock.requests).toEqual([]);
  });

  it("refuses bindPrivateCircle on a V2 invite-ticket deployment before asking the wallet", async () => {
    const { priv, session, mock } = await connected();
    vi.stubEnv("NEXT_PUBLIC_INVITE_TICKETS", "1");
    const requestsBefore = mock.requests.length;
    await priv.bindPrivateCircle(VAULT);
    expect(priv.getPrivateSessionSnapshot()).toMatchObject({
      errorKey: "PRIVATE_CALL_REJECTED",
      boundVault: null,
    });
    expect(session.getActiveSigner()).toBeNull();
    expect(
      mock.requests.slice(requestsBefore).some((r) => r.type === "wallet_strk20ShadowAccountCommitment")
    ).toBe(false);
  });
});
