/**
 * Test-only in-memory ChainRpc. Views are programmable per (contract, entrypoint);
 * accounts verify SNIP-12 signatures with a real Stark key so signature tests
 * exercise the real typed-data hashing.
 */
import { ec, hash, typedData as snTypedData, type TypedData } from "starknet";
import { normalizeFelt, type ChainConfig } from "../chain/config";
import type { ChainEvent, ChainReceipt, ChainRpc, EventScan, ReadCall } from "../chain/rpc";
import type { CircleSigner } from "../chain/signer";
import type { ContractCall } from "../contract/callBuilder";

export const FACTORY = "0xfac7";
export const TOKEN = "0x70c3";
export const VAULT_CLASS = "0xc1a55";
export const VAULT = "0x7a017";
export const CHAIN_ID = "0x534e5f5345504f4c4941";

export const TEST_CONFIG: ChainConfig = {
  network: "devnet",
  rpcUrl: "http://127.0.0.1:1/rpc",
  factoryAddress: FACTORY,
  tokenAddress: TOKEN,
  vaultClassHash: VAULT_CLASS,
};

type ViewFn = (calldata: string[]) => string[];

export class FakeChain implements ChainRpc {
  readonly reads: ReadCall[] = [];
  readonly classHashes = new Map<string, string>();
  readonly views = new Map<string, ViewFn>();
  events: ChainEvent[] = [];
  /** D-6: value reported as EventScan.truncated by getEvents. */
  eventsTruncated = false;
  readonly receipts = new Map<string, ChainReceipt>();
  timestamp = 1_900_000_000;

  private key(addr: string, entrypoint: string) {
    return `${normalizeFelt(addr)}:${entrypoint}`;
  }

  setView(addr: string, entrypoint: string, fn: ViewFn | string[]): void {
    this.views.set(this.key(addr, entrypoint), typeof fn === "function" ? fn : () => fn);
  }

  async callContract(call: ReadCall): Promise<string[]> {
    this.reads.push(call);
    const fn = this.views.get(this.key(call.contractAddress, call.entrypoint));
    if (!fn) throw new Error(`Fake: no view ${call.entrypoint} on ${call.contractAddress}`);
    return fn(call.calldata ?? []);
  }

  async getClassHashAt(address: string): Promise<string> {
    const found = this.classHashes.get(normalizeFelt(address));
    // Same shape as starknet.js RpcError for JSON-RPC error 20 (CONTRACT_NOT_FOUND).
    if (!found) throw Object.assign(new Error("20: Contract not found"), { code: 20 });
    return found;
  }

  async waitForTransaction(transactionHash: string): Promise<ChainReceipt> {
    return (
      this.receipts.get(transactionHash) ?? {
        transactionHash,
        executionStatus: "SUCCEEDED",
        events: [],
      }
    );
  }

  async getTransactionReceipt(transactionHash: string): Promise<ChainReceipt | null> {
    return this.receipts.get(transactionHash) ?? null;
  }

  async getBlockTimestamp(): Promise<number> {
    return this.timestamp;
  }

  async getEvents(): Promise<EventScan> {
    return { events: this.events, truncated: this.eventsTruncated };
  }

  async getChainId(): Promise<string> {
    return CHAIN_ID;
  }

  /** Registers a deployed account whose is_valid_signature checks a real Stark signature. */
  addAccount(address: string, privateKey: string): void {
    const pub = ec.starkCurve.getPublicKey(privateKey, false);
    this.classHashes.set(normalizeFelt(address), "0xacc");
    this.setView(address, "is_valid_signature", (calldata) => {
      const [msgHash, len, r, s] = calldata;
      if (Number(len) !== 2) return ["0x0"];
      const ok = ec.starkCurve.verify(
        new ec.starkCurve.Signature(BigInt(r), BigInt(s)),
        BigInt(msgHash).toString(16).padStart(64, "0"),
        pub
      );
      return [ok ? "0x56414c4944" : "0x0"];
    });
  }
}

export function signTyped(td: TypedData, address: string, privateKey: string): string[] {
  const msgHash = snTypedData.getMessageHash(td, address);
  const sig = ec.starkCurve.sign(BigInt(msgHash).toString(16).padStart(64, "0"), privateKey);
  return [normalizeFelt(sig.r), normalizeFelt(sig.s)];
}

/** Signer that records calls and returns scripted receipts. */
export class FakeSigner implements CircleSigner {
  readonly executed: ContractCall[][] = [];
  private counter = 0;
  nextFailure: Error | null = null;

  constructor(
    readonly address: string,
    private readonly chain: FakeChain,
    private readonly privateKey = "0x1234",
    private readonly onExecute?: (calls: ContractCall[], hash: string) => void
  ) {}

  async execute(calls: ContractCall[]) {
    if (this.nextFailure) {
      const err = this.nextFailure;
      this.nextFailure = null;
      throw err;
    }
    this.executed.push(calls);
    this.counter += 1;
    const transactionHash = `0x${(0xabc000 + this.counter).toString(16)}`;
    this.onExecute?.(calls, transactionHash);
    return { transactionHash };
  }

  async signTypedData(td: TypedData) {
    return signTyped(td, this.address, this.privateKey);
  }
}

export function felt(n: number | bigint): string {
  return `0x${BigInt(n).toString(16)}`;
}

export function selector(name: string): string {
  return normalizeFelt(hash.getSelectorFromName(name));
}

/** Programs a healthy vault (pinned class, registered, our factory and token). */
export function installVault(
  chain: FakeChain,
  opts: {
    vault?: string;
    organizer: string;
    phase?: number;
    contribution?: bigint;
    capacity?: number;
    roster?: string[];
    size?: number;
    currentRound?: number;
    orderVersion?: number;
    order?: string[];
    deadlines?: number[];
  }
): void {
  const vault = opts.vault ?? VAULT;
  chain.classHashes.set(normalizeFelt(vault), VAULT_CLASS);
  const prevIsCircle = chain.views.get(`${normalizeFelt(FACTORY)}:is_circle`);
  chain.setView(FACTORY, "is_circle", (cd) =>
    BigInt(cd[0]) === BigInt(vault) ? ["0x1"] : prevIsCircle ? prevIsCircle(cd) : ["0x0"]
  );
  const contribution = opts.contribution ?? BigInt(1_000_000);
  chain.setView(vault, "factory", [FACTORY]);
  chain.setView(vault, "token", [TOKEN]);
  chain.setView(vault, "organizer", [opts.organizer]);
  chain.setView(vault, "config", [
    opts.organizer,
    TOKEN,
    felt(opts.capacity ?? 3),
    felt(contribution),
    "0x0",
  ]);
  chain.setView(vault, "phase", [felt(opts.phase ?? 0)]);
  const roster = opts.roster ?? [];
  chain.setView(vault, "size", [felt(opts.size ?? 0)]);
  chain.setView(vault, "approved_count", [felt(roster.length)]);
  chain.setView(vault, "current_round", [felt(opts.currentRound ?? 0)]);
  chain.setView(vault, "started_at", ["0x0"]);
  chain.setView(vault, "grace_seconds", [felt(86400)]);
  chain.setView(vault, "members", [felt(roster.length), ...roster]);
  chain.setView(vault, "order_version", [felt(opts.orderVersion ?? 0)]);
  const order = opts.order ?? [];
  const deadlines = opts.deadlines ?? [];
  chain.setView(vault, "proposed_schedule", [
    felt(order.length),
    ...order,
    felt(deadlines.length),
    ...deadlines.map(felt),
  ]);
  chain.setView(vault, "is_confirmed", ["0x0"]);
  chain.setView(vault, "exit_round", ["0x0"]);
  chain.setView(vault, "is_pending", ["0x1"]);
  chain.setView(vault, "is_member", (cd) =>
    roster.some((m) => BigInt(m) === BigInt(cd[0] ?? "0")) ? ["0x1"] : ["0x0"]
  );
  chain.setView(vault, "has_paid", ["0x0"]);
  chain.setView(vault, "owes", ["0x0"]);
}

/** Encodes a RoundInfo struct the way the vault returns it. */
export function roundInfoFelts(r: {
  opensAt?: number;
  deadline?: number;
  closesAt?: number;
  recipient: string;
  requiredPayers: number;
  payers: number;
  total: bigint;
  settled?: boolean;
  forfeited?: boolean;
  payoutOwed?: bigint;
}): string[] {
  return [
    felt(r.opensAt ?? 0),
    felt(r.deadline ?? 0),
    felt(r.closesAt ?? 0),
    r.recipient,
    felt(r.requiredPayers),
    felt(r.payers),
    felt(r.total),
    "0x0",
    r.settled ? "0x1" : "0x0",
    r.forfeited ? "0x1" : "0x0",
    felt(r.payoutOwed ?? 0),
    "0x0",
  ];
}
