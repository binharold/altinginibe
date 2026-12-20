/**
 * Test-only STRK20 privacy wallet for the private-mode browser suite (no real wallet, no real
 * money). The page side is a small Wallet Standard wallet (Wallet API 0.10.4) registered by an
 * init script; each request goes to `TestPrivacyWallet.handle` in the test process through
 * page.exposeFunction. That side keeps the member's shielded balance as a ledger and runs the
 * actions on starknet-devnet:
 *
 * - the member's main account and the shadow account's stand-in are devnet accounts; the app
 *   only ever sees the derived shadow address (strk20Proxy.mjs maps it on reads);
 * - `withdraw` to the shadow account mints the same test mUSDC to the stand-in in the same
 *   transaction as the circle calls (MockUSDC has a public test mint), and the ledger pays it;
 * - `transfer OPEN` + `collect_policy: all` moves the stand-in's whole balance back into the
 *   ledger (a second devnet transaction, mined before the answer);
 * - `deposit` (shield) moves the main account's public mUSDC into the ledger.
 *
 * It refuses anything the real wallet would refuse for this flow: another dapp name or nonce,
 * calls the app did not send in Wallet API form, a withdraw larger than the ledger. It also
 * records "exact" violations: a funded invoke whose shadow balance did not come back to its
 * starting value, which `collect_policy: exact 0x0` promises.
 */
import { RpcProvider } from "starknet";
import { normalizeFelt, sameFelt } from "../../src/lib/chain/config";
import type { CircleSigner } from "../../src/lib/chain/signer";
import type { ContractCall } from "../../src/lib/contract/callBuilder";
import { buildMintCall } from "../../src/lib/wallets/devnetWallet";

export const TEST_WALLET_NAME = "Crewturn test privacy wallet";
const SEPOLIA_CHAIN_ID = "0x534e5f5345504f4c4941";
const WALLET_API_ERRORS = { USER_REFUSED_OP: 113, INSUFFICIENT_PRIVATE_BALANCE: 119 } as const;

export interface WalletRequestRecord {
  type: string;
  params: unknown;
}

export interface WalletApiError {
  code: number;
  message: string;
}

/** Registers the page-side wallet. Runs in the browser before any app script. */
export function installTestPrivacyWallet(input: { name: string; mainAddress: string }): void {
  type Listener = (change: unknown) => void;
  const listeners = new Set<Listener>();
  const bridge = (window as unknown as { __crewturnTestWallet: (json: string) => Promise<string> })
    .__crewturnTestWallet;
  const wallet = {
    version: "1.0.0",
    name: input.name,
    icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=",
    chains: ["starknet:SN_SEPOLIA"],
    accounts: [],
    features: {
      "standard:connect": {
        version: "1.0.0",
        connect: async () => ({
          accounts: [
            { address: input.mainAddress, publicKey: new Uint8Array(), chains: ["starknet:SN_SEPOLIA"], features: [] },
          ],
        }),
      },
      "standard:disconnect": { version: "1.0.0", disconnect: async () => undefined },
      "standard:events": {
        version: "1.0.0",
        on: (_event: string, listener: Listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      "starknet:walletApi": {
        version: "1.0.0",
        id: "crewturn-test",
        walletVersion: "0.0.0-test",
        request: async (req: unknown) => {
          const answer = JSON.parse(await bridge(JSON.stringify(req))) as { result?: unknown; error?: unknown };
          if (answer.error) throw answer.error;
          return answer.result;
        },
      },
    },
  };
  const register = (api: { register: (w: unknown) => unknown }) => api.register(wallet);
  window.addEventListener("wallet-standard:app-ready", (event) =>
    register((event as CustomEvent<{ register: (w: unknown) => unknown }>).detail)
  );
  window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
}

type Strk20Action = Record<string, unknown> & { type: string };

export class TestPrivacyWallet {
  /** Shielded test mUSDC of the member, in base units. */
  privateBalance = BigInt(0);
  readonly requests: WalletRequestRecord[] = [];
  /** Funded invokes after which the shadow balance differed from its starting value. */
  readonly exactViolations: string[] = [];
  /** Every devnet transaction the stand-in sent, with its calls (privacy checks). */
  readonly standInCalls: ContractCall[][] = [];
  /** When set, the next private transaction prompt is refused as if the member tapped Reject. */
  refuseNextInvoke = false;
  /**
   * When set, the next private transaction fails with this Wallet API error before anything is
   * signed or sent (for example 114 INVALID_REQUEST_PAYLOAD, as a wallet that cannot read the
   * request would answer).
   */
  failNextInvoke: WalletApiError | null = null;
  /** Every request the wallet refused or failed, with the wallet error it returned. */
  readonly errors: { type: string; code: number; message: string }[] = [];
  private deployed = false;

  constructor(
    private readonly opts: {
      devnetRpcUrl: string;
      token: string;
      main: CircleSigner;
      standIn: CircleSigner;
      /** Where shielded funds "go" on devnet (another devnet account). */
      sink: string;
      shadowAddress: string;
      commitment: string;
      dappName: string;
      nonce: string;
      strkToken: string;
      /** Tells strk20Proxy.mjs that the shadow account now exists. */
      markDeployed: () => Promise<void>;
    }
  ) {}

  private get provider() {
    return new RpcProvider({ nodeUrl: this.opts.devnetRpcUrl });
  }

  async balanceOf(address: string): Promise<bigint> {
    const [low, high] = await this.provider.callContract(
      { contractAddress: this.opts.token, entrypoint: "balance_of", calldata: [address] },
      "latest"
    );
    return BigInt(low) + (BigInt(high) << BigInt(128));
  }

  private async run(signer: CircleSigner, calls: ContractCall[]): Promise<string> {
    const { transactionHash } = await signer.execute(calls);
    const receipt = await this.provider.waitForTransaction(transactionHash);
    if (!receipt.isSuccess()) throw { code: 1, message: "Transaction reverted" } satisfies WalletApiError;
    return transactionHash;
  }

  /** Shadow address -> stand-in inside the calls the app asked the shadow account to make. */
  private toStandIn(calls: unknown): ContractCall[] {
    if (!Array.isArray(calls) || calls.length === 0) {
      throw { code: 1, message: "shadow_account_invoke needs calls" } satisfies WalletApiError;
    }
    return calls.map((raw) => {
      // Wallet API form (starknet.js toWalletApiCall): contract_address, entry_point, calldata.
      const call = raw as { contract_address?: unknown; entry_point?: unknown; calldata?: unknown };
      if (typeof call.contract_address !== "string" || typeof call.entry_point !== "string" || !Array.isArray(call.calldata)) {
        throw { code: 1, message: "Unexpected call shape" } satisfies WalletApiError;
      }
      return {
        contractAddress: normalizeFelt(call.contract_address),
        entrypoint: call.entry_point,
        calldata: call.calldata.map((v) =>
          sameFelt(String(v), this.opts.shadowAddress) ? normalizeFelt(this.opts.standIn.address) : String(v)
        ),
      };
    });
  }

  private assertShadowInvoke(action: Strk20Action): void {
    if (action.dapp_name !== this.opts.dappName || !sameFelt(String(action.nonce), this.opts.nonce)) {
      throw { code: WALLET_API_ERRORS.USER_REFUSED_OP, message: "Unknown shadow identity (USER_REFUSED_OP)" } satisfies WalletApiError;
    }
  }

  private async invoke(actions: Strk20Action[]): Promise<{ transaction_hash: string }> {
    const types = actions.map((a) => a.type).join(",");
    const { token, standIn } = this.opts;
    if (types === "deposit") {
      const [deposit] = actions;
      const amount = BigInt(String(deposit.amount));
      if (!sameFelt(String(deposit.token), token) || amount <= BigInt(0)) {
        throw { code: 1, message: "Unexpected deposit" } satisfies WalletApiError;
      }
      const hash = await this.run(this.opts.main, [
        { contractAddress: token, entrypoint: "transfer", calldata: [this.opts.sink, amount.toString(), "0"] },
      ]);
      this.privateBalance += amount;
      return { transaction_hash: hash };
    }
    if (types === "shadow_account_invoke" || types === "withdraw,shadow_account_invoke") {
      const withdraw = actions.length === 2 ? actions[0] : null;
      const shadowInvoke = actions[actions.length - 1];
      this.assertShadowInvoke(shadowInvoke);
      const policy = shadowInvoke.collect_policy as { type?: string; amount?: string } | undefined;
      if (policy?.type !== "exact" || !sameFelt(String(policy.amount), "0x0")) {
        throw { code: 1, message: "Unexpected collect policy" } satisfies WalletApiError;
      }
      const calls = this.toStandIn(shadowInvoke.calls);
      let funded = BigInt(0);
      if (withdraw) {
        if (!sameFelt(String(withdraw.token), token) || !sameFelt(String(withdraw.recipient), this.opts.shadowAddress)) {
          throw { code: 1, message: "Unexpected withdraw" } satisfies WalletApiError;
        }
        funded = BigInt(String(withdraw.amount));
        if (funded > this.privateBalance) {
          throw { code: WALLET_API_ERRORS.INSUFFICIENT_PRIVATE_BALANCE, message: "(INSUFFICIENT_PRIVATE_BALANCE)" } satisfies WalletApiError;
        }
        calls.unshift(buildMintCall(token, standIn.address, funded));
      }
      const before = await this.balanceOf(standIn.address);
      const hash = await this.run(standIn, calls);
      this.standInCalls.push(calls);
      this.privateBalance -= funded;
      const after = await this.balanceOf(standIn.address);
      if (funded > BigInt(0) && after !== before) {
        this.exactViolations.push(`${shadowInvoke.calls ? "invoke" : ""} left ${after - before} base units`);
      }
      await this.markShadowDeployed();
      return { transaction_hash: hash };
    }
    if (types === "transfer,shadow_account_invoke") {
      const [note, shadowInvoke] = actions;
      this.assertShadowInvoke(shadowInvoke);
      const policy = shadowInvoke.collect_policy as { type?: string } | undefined;
      if (note.amount !== "OPEN" || !sameFelt(String(note.token), token) || policy?.type !== "all") {
        throw { code: 1, message: "Unexpected open note" } satisfies WalletApiError;
      }
      if (!sameFelt(String(note.recipient), this.opts.main.address)) {
        throw { code: 1, message: "The open note must go to the member's own account" } satisfies WalletApiError;
      }
      const calls = this.toStandIn(shadowInvoke.calls);
      const hash = await this.run(standIn, calls);
      this.standInCalls.push(calls);
      const collected = await this.balanceOf(standIn.address);
      if (collected > BigInt(0)) {
        const sweep: ContractCall[] = [
          { contractAddress: token, entrypoint: "transfer", calldata: [this.opts.sink, collected.toString(), "0"] },
        ];
        await this.run(standIn, sweep);
        this.standInCalls.push(sweep);
      }
      this.privateBalance += collected;
      await this.markShadowDeployed();
      return { transaction_hash: hash };
    }
    throw { code: 1, message: `Unsupported STRK20 actions: ${types}` } satisfies WalletApiError;
  }

  private async markShadowDeployed(): Promise<void> {
    if (this.deployed) return;
    await this.opts.markDeployed();
    this.deployed = true;
  }

  /** Page bridge: JSON request in, JSON `{ result }` or `{ error }` out. */
  async handle(json: string): Promise<string> {
    const req = JSON.parse(json) as { type: string; params?: Record<string, unknown> };
    this.requests.push({ type: req.type, params: req.params ?? null });
    try {
      return JSON.stringify({ result: await this.answer(req) });
    } catch (err) {
      const e = err as Partial<WalletApiError>;
      const error = { code: typeof e.code === "number" ? e.code : 1, message: e.message ?? String(err) };
      this.errors.push({ type: req.type, ...error });
      return JSON.stringify({ error });
    }
  }

  private async answer(req: { type: string; params?: Record<string, unknown> }): Promise<unknown> {
    const params = req.params ?? {};
    switch (req.type) {
      case "wallet_supportedWalletApi":
        return ["0.10.4"];
      case "wallet_requestChainId":
        return SEPOLIA_CHAIN_ID;
      case "wallet_getPermissions":
        return ["accounts"];
      case "wallet_requestAccounts":
        return [this.opts.main.address];
      case "wallet_strk20ShadowAccountCommitment":
        if (params.dapp_name !== this.opts.dappName || !sameFelt(String(params.nonce), this.opts.nonce)) {
          throw { code: WALLET_API_ERRORS.USER_REFUSED_OP, message: "Unexpected identity request (USER_REFUSED_OP)" };
        }
        return this.opts.commitment;
      case "wallet_strk20Balances": {
        const tokens = Array.isArray(params.tokens) ? params.tokens.map(String) : [];
        return tokens.map((t) => ({
          token: t,
          balance: `0x${(sameFelt(t, this.opts.token) ? this.privateBalance : BigInt(0)).toString(16)}`,
        }));
      }
      case "wallet_addInvokeTransaction": {
        // Public testnet helper only: mint test mUSDC to the member's own main account.
        const calls = (params.calls as Array<Record<string, unknown>> | undefined) ?? [];
        const mapped: ContractCall[] = calls.map((c) => ({
          contractAddress: String(c.contract_address),
          entrypoint: String(c.entry_point),
          calldata: (c.calldata as unknown[]).map(String),
        }));
        const mintOnly = mapped.every(
          (c) => sameFelt(c.contractAddress, this.opts.token) && c.entrypoint === "mint" && sameFelt(c.calldata[0], this.opts.main.address)
        );
        if (mapped.length === 0 || !mintOnly) throw { code: WALLET_API_ERRORS.USER_REFUSED_OP, message: "(USER_REFUSED_OP)" };
        return { transaction_hash: await this.run(this.opts.main, mapped) };
      }
      case "wallet_strk20InvokeTransaction":
        if (this.refuseNextInvoke) {
          // The member taps "Reject" in the wallet: nothing is signed or sent.
          this.refuseNextInvoke = false;
          throw { code: WALLET_API_ERRORS.USER_REFUSED_OP, message: "(USER_REFUSED_OP)" } satisfies WalletApiError;
        }
        if (this.failNextInvoke) {
          const error = this.failNextInvoke;
          this.failNextInvoke = null;
          throw error;
        }
        return this.invoke((params.actions as Strk20Action[] | undefined) ?? []);
      default:
        throw { code: 163, message: `Test wallet: unsupported request ${req.type}` };
    }
  }
}
