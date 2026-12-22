/**
 * Test-only port of the Active-phase rules of contracts/src/circle_vault.cairo (contribute,
 * settle_round, release_payout, pay_arrears, drain, C-01 netting) behind the FakeChain views.
 * `execute` runs a multicall atomically: the first revert undoes every call, as on Starknet.
 */
import type { ChainReceipt } from "../chain/rpc";
import type { CircleSigner, PrivateShadowInfo } from "../chain/signer";
import type { ContractCall } from "../contract/callBuilder";
import { FakeChain, felt, installVault, roundInfoFelts, selector, signTyped, TOKEN, VAULT } from "./fakeChain";

export const DAY = 86_400;
export const WEEK = 7 * DAY;
export const C = BigInt(1_000_000);
const ZERO = BigInt(0);

interface State {
  phase: 1 | 2;
  head: number;
  paid: Set<string>;
  payers: number[];
  total: bigint[];
  settled: boolean[];
  owed: bigint[];
  balances: Map<string, bigint>;
  allowance: Map<string, bigint>;
}

const same = (a: string, b: string) => BigInt(a) === BigInt(b);

export class VaultSim {
  readonly chain = new FakeChain();
  readonly startedAt = 1_900_000_000;
  readonly deadlines: number[];
  readonly forfeited: boolean[];
  readonly exitRound: number[];
  /** Transfers to this address revert (a blocklisted recipient). */
  blocked: string | null = null;
  state: State;

  constructor(readonly order: string[]) {
    const n = order.length;
    this.deadlines = order.map((_, i) => this.startedAt + (i + 1) * WEEK);
    this.forfeited = order.map(() => false);
    this.exitRound = order.map(() => 0);
    this.state = {
      phase: 1,
      head: 1,
      paid: new Set(),
      payers: order.map(() => 0),
      total: order.map(() => ZERO),
      settled: order.map(() => false),
      owed: order.map(() => ZERO),
      balances: new Map(order.map((m) => [BigInt(m).toString(), C * BigInt(100)])),
      allowance: new Map(),
    };
    const { chain } = this;
    installVault(chain, {
      organizer: order[0], phase: 1, roster: order, size: n, currentRound: 1, orderVersion: 1, order,
      deadlines: this.deadlines, contribution: C, capacity: n,
    });
    chain.setView(VAULT, "phase", () => [felt(this.state.phase)]);
    chain.setView(VAULT, "current_round", () => [felt(this.state.head)]);
    chain.setView(VAULT, "round_info", (cd) => this.roundInfo(Number(cd[0])));
    chain.setView(VAULT, "has_paid", (cd) => [this.state.paid.has(this.key(Number(cd[0]), cd[1])) ? "0x1" : "0x0"]);
    chain.setView(VAULT, "owes", (cd) => [this.owes(Number(cd[0]), cd[1]) ? "0x1" : "0x0"]);
    chain.setView(VAULT, "exit_round", (cd) => [felt(this.exitRound[this.indexOf(cd[0])])]);
    this.at(this.startedAt);
  }

  at(time: number): this {
    this.chain.timestamp = time;
    return this;
  }
  closesAt(round: number) {
    return this.deadlines[round - 1] + DAY;
  }
  opensAt(round: number) {
    return round === 1 ? this.startedAt : this.deadlines[round - 2];
  }
  balance(member: string) {
    return this.state.balances.get(BigInt(member).toString()) ?? ZERO;
  }
  /** leave() before any opened slot of `member`: forfeits its round from round `effective` on. */
  leave(member: string, effective: number) {
    const i = this.indexOf(member);
    this.exitRound[i] = effective;
    this.forfeited[i] = true;
  }
  vaultHolds(): bigint {
    return this.balance(VAULT);
  }

  private key(round: number, member: string) {
    return `${round}:${BigInt(member)}`;
  }
  private indexOf(member: string) {
    return this.order.findIndex((m) => same(m, member));
  }
  private eligible(round: number, member: string) {
    const i = this.indexOf(member);
    if (i < 0 || this.forfeited[round - 1] || i === round - 1) return false;
    return this.exitRound[i] === 0 || round < this.exitRound[i];
  }
  private owes(round: number, member: string) {
    return this.eligible(round, member) && !this.state.paid.has(this.key(round, member));
  }
  private required(round: number) {
    return this.order.filter((m) => this.eligible(round, m)).length;
  }
  private roundInfo(r: number) {
    const s = this.state;
    return roundInfoFelts({
      opensAt: this.opensAt(r), deadline: this.deadlines[r - 1], closesAt: this.closesAt(r),
      recipient: this.order[r - 1], requiredPayers: this.required(r), payers: s.payers[r - 1],
      total: s.total[r - 1], settled: s.settled[r - 1], forfeited: this.forfeited[r - 1], payoutOwed: s.owed[r - 1],
    });
  }

  private closeRound(r: number, events: ChainReceipt["events"]) {
    const s = this.state;
    const recipient = this.order[r - 1];
    let owed = s.total[r - 1];
    for (let j = 1; j < r && owed >= C; j += 1) {
      if (!this.owes(j, recipient)) continue;
      owed -= C;
      s.owed[j - 1] += C;
      s.paid.add(this.key(j, recipient));
    }
    s.settled[r - 1] = true;
    s.owed[r - 1] = owed;
    events.push({ fromAddress: VAULT, keys: [selector("RoundSettled"), felt(r)], data: [recipient, felt(owed), "0x0"] });
  }
  private drain(events: ChainReceipt["events"]) {
    const s = this.state;
    const n = this.order.length;
    while (s.head <= n) {
      const r = s.head;
      if (this.forfeited[r - 1]) s.settled[r - 1] = true;
      else if (this.opensAt(r) <= this.chain.timestamp && s.payers[r - 1] === this.required(r)) this.closeRound(r, events);
      else break;
      s.head += 1;
    }
    if (s.head > n) {
      s.head = 0;
      s.phase = 2;
    }
  }
  private move(from: string, to: string, amount: bigint) {
    if (this.blocked && same(to, this.blocked)) throw new Error("Blocklisted recipient");
    if (this.balance(from) < amount) throw new Error("u256_sub Overflow");
    this.state.balances.set(BigInt(from).toString(), this.balance(from) - amount);
    this.state.balances.set(BigInt(to).toString(), this.balance(to) + amount);
  }
  /** transfer_from through the exact allowance; it must be used up. */
  private pull(from: string, to: string) {
    const k = BigInt(from).toString();
    if ((this.state.allowance.get(k) ?? ZERO) < C) throw new Error("ERC20: insufficient allowance");
    this.state.allowance.set(k, this.state.allowance.get(k)! - C);
    this.move(from, to, C);
  }

  private call(call: ContractCall, caller: string, events: ChainReceipt["events"]) {
    const s = this.state;
    const now = this.chain.timestamp;
    const fail = (name: string): never => {
      throw new Error(`Execution failed: '${name}'`);
    };
    if (same(call.contractAddress, TOKEN)) {
      if (call.entrypoint !== "approve" || !same(call.calldata[0], VAULT)) fail("UNEXPECTED_TOKEN_CALL");
      s.allowance.set(BigInt(caller).toString(), BigInt(call.calldata[1]));
      return;
    }
    if (!same(call.contractAddress, VAULT)) fail("UNEXPECTED_CONTRACT");
    const r = Number(call.calldata[0]);
    const i = r - 1;
    const round = felt(r);
    switch (call.entrypoint) {
      case "contribute":
        if (s.phase !== 1) fail("WRONG_PHASE");
        if (now < this.opensAt(r)) fail("TOO_EARLY");
        if (s.settled[i] || this.forfeited[i] || now >= this.closesAt(r)) fail("WRONG_ROUND");
        if (!this.eligible(r, caller)) fail("BAD_MEMBER");
        if (s.paid.has(this.key(r, caller))) fail("ALREADY_PAID");
        s.paid.add(this.key(r, caller));
        s.payers[i] += 1;
        s.total[i] += C;
        events.push({
          fromAddress: VAULT,
          keys: [selector("Contributed"), round, caller],
          data: [felt(C), now > this.deadlines[i] ? "0x1" : "0x0"],
        });
        this.drain(events);
        this.pull(caller, VAULT);
        return;
      case "settle_round":
        if (s.phase !== 1) fail("WRONG_PHASE");
        if (r !== s.head || s.settled[i] || this.forfeited[i]) fail("WRONG_ROUND");
        if (now < this.opensAt(r)) fail("TOO_EARLY");
        if (s.payers[i] < this.required(r) && now < this.closesAt(r)) fail("TOO_EARLY");
        this.closeRound(r, events);
        s.head = r + 1;
        this.drain(events);
        return;
      case "release_payout": {
        if (!s.settled[i] || this.forfeited[i]) fail("WRONG_ROUND");
        const amount = s.owed[i];
        if (amount === ZERO) fail("NOTHING_OWED");
        s.owed[i] = ZERO;
        events.push({ fromAddress: VAULT, keys: [selector("PayoutReleased"), round], data: [this.order[i], felt(amount), "0x0"] });
        this.move(VAULT, this.order[i], amount);
        return;
      }
      case "pay_arrears":
        if (!s.settled[i] || this.forfeited[i]) fail("WRONG_ROUND");
        if (!this.eligible(r, caller)) fail("BAD_MEMBER");
        if (s.paid.has(this.key(r, caller))) fail("ALREADY_PAID");
        s.paid.add(this.key(r, caller));
        this.pull(caller, this.order[i]);
        return;
      default:
        fail(`UNEXPECTED_${call.entrypoint}`);
    }
  }

  /** One atomic transaction. */
  execute(calls: readonly ContractCall[], caller: string): ChainReceipt["events"] {
    const before = this.state;
    this.state = {
      ...before,
      paid: new Set(before.paid),
      payers: [...before.payers],
      total: [...before.total],
      settled: [...before.settled],
      owed: [...before.owed],
      balances: new Map(before.balances),
      allowance: new Map(before.allowance),
    };
    const events: ChainReceipt["events"] = [];
    try {
      for (const call of calls) this.call(call, caller, events);
    } catch (err) {
      this.state = before;
      throw err;
    }
    return events;
  }
  pay(member: string, round: number) {
    this.execute(
      [
        { contractAddress: TOKEN, entrypoint: "approve", calldata: [VAULT, C.toString(), "0"] },
        { contractAddress: VAULT, entrypoint: "contribute", calldata: [String(round)] },
      ],
      member
    );
  }
  settle(round: number) {
    this.execute([{ contractAddress: VAULT, entrypoint: "settle_round", calldata: [String(round)] }], this.order[0]);
  }
  release(round: number) {
    this.execute([{ contractAddress: VAULT, entrypoint: "release_payout", calldata: [String(round)] }], this.order[0]);
  }
}

/** Signs for one member against the simulated vault and records every submitted bundle. */
export class SimSigner implements CircleSigner {
  readonly submitted: ContractCall[][] = [];
  /** Runs right before a submission reaches the vault (another member or the keeper is faster). */
  beforeSubmit: ((attempt: number) => void) | null = null;
  /** The transaction lands but its receipt is lost. */
  loseReceipts = false;
  private counter = 0;

  constructor(
    private readonly sim: VaultSim,
    readonly address: string,
    readonly privateShadow?: PrivateShadowInfo
  ) {}

  async execute(calls: ContractCall[]) {
    this.submitted.push(calls);
    this.beforeSubmit?.(this.submitted.length);
    const events = this.sim.execute(calls, this.address);
    this.counter += 1;
    const transactionHash = `0x${(0xabc000 + this.counter).toString(16)}`;
    if (this.loseReceipts) throw new Error("fetch failed");
    this.sim.chain.receipts.set(transactionHash, { transactionHash, executionStatus: "SUCCEEDED", events });
    return { transactionHash };
  }
  async signTypedData(td: Parameters<CircleSigner["signTypedData"]>[0]) {
    return signTyped(td, this.address, "0x1234");
  }
}
