/**
 * Rounds nobody finished paying: a member's own payment, or one tap on "Close round", also sends
 * the permissionless settle_round / release_payout calls. Checked against a port of the vault's
 * rules (vaultSim.ts), so a wrong call, order or prediction reverts here as it would on-chain.
 */
import { createTranslator } from "next-intl";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryInviteKeyring } from "../chain/keyring";
import { txStatusBus, type PrivateShadowInfo, type TxEvent } from "../chain/signer";
import { StarknetCircleService } from "../chain/starknetCircleService";
import type { ContractCall } from "../contract/callBuilder";
import {
  isPastGrace,
  MAX_SETTLES_PER_TX,
  payoutsAfterClosing,
  planRoundClosing,
  type ClosingRound,
} from "../contract/roundClosing";
import { getHomeActions } from "../homeActions";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { assertShadowBundle } from "../strk20/actions";
import { buildSessionPolicies } from "../wallets/starkzapWallet";
import enMessages from "../../../messages/en.json";
import tlMessages from "../../../messages/tl.json";
import urMessages from "../../../messages/ur.json";
import { TEST_CONFIG, TOKEN, VAULT } from "./fakeChain";
import { C, DAY, SimSigner, VaultSim } from "./vaultSim";

const [A, B, D, E] = ["0xa11ce", "0xb0b", "0xda5e", "0xe11a"];
const names = (calls: readonly ContractCall[]) =>
  calls.map((c) => (c.entrypoint === "approve" ? "approve" : `${c.entrypoint}(${c.calldata.join()})`));

function serviceFor(sim: VaultSim, member: string, privateShadow?: PrivateShadowInfo) {
  const signer = new SimSigner(sim, member, privateShadow);
  const service = new StarknetCircleService({
    config: TEST_CONFIG,
    rpc: sim.chain,
    getSigner: () => signer,
    metadata: new InProcessMetadataClient({
      config: TEST_CONFIG, rpc: sim.chain, store: new MemoryMetadataStore(), now: () => sim.chain.timestamp,
    }),
    keyring: new MemoryInviteKeyring(),
    now: () => sim.chain.timestamp,
  });
  return { signer, service };
}

/** Round 1 (pot to A): B paid, D and E did not; its grace period is over, round 2 is open. */
function overdue() {
  const sim = new VaultSim([A, B, D, E]);
  sim.pay(B, 1);
  return sim.at(sim.closesAt(1));
}

let unsubscribe: (() => void) | null = null;
function recordToasts(): TxEvent[] {
  const events: TxEvent[] = [];
  unsubscribe = txStatusBus.subscribe((e) => events.push(e));
  return events;
}
afterEach(() => {
  unsubscribe?.();
  unsubscribe = null;
});

describe("a payment also closes overdue rounds", () => {
  it("settles and pays out the overdue round after the payment, for exactly one contribution", async () => {
    const sim = overdue();
    const { service, signer } = serviceFor(sim, A);
    const before = { payer: sim.balance(D), recipient: sim.balance(A) };
    const asD = serviceFor(sim, D);
    const result = await asD.service.payContribution(VAULT, 2, D);
    expect(names(result.calls)).toEqual(["approve", "contribute(2)", "settle_round(1)", "release_payout(1)"]);
    expect(result.calls[0]).toEqual({ contractAddress: TOKEN, entrypoint: "approve", calldata: [VAULT, C.toString(), "0"] });
    expect(asD.signer.submitted).toHaveLength(1);
    expect(sim.balance(D)).toBe(before.payer - C);
    expect(sim.balance(A)).toBe(before.recipient + C);
    expect(sim.state.settled[0]).toBe(true);
    expect(sim.state.head).toBe(2);
    expect(result.contribution).toMatchObject({ round: 2, paid: true, late: false });

    // The next payer finds nothing to close and sends the plain payment.
    const next = await service.payContribution(VAULT, 2, A);
    expect(names(next.calls)).toEqual(["approve", "contribute(2)"]);
    expect(signer.submitted).toHaveLength(1);
  });

  it("sends the plain payment one second before the grace period ends", async () => {
    const sim = overdue();
    sim.at(sim.closesAt(1) - 1);
    const { service } = serviceFor(sim, D);
    expect(names((await service.payContribution(VAULT, 2, D)).calls)).toEqual(["approve", "contribute(2)"]);
    expect(sim.state.settled[0]).toBe(false);
  });

  it("also pays out the round this payment fills, once the overdue one is closed", async () => {
    const sim = overdue();
    sim.pay(A, 2);
    sim.pay(E, 2);
    const { service } = serviceFor(sim, D);
    const before = sim.balance(B);
    const result = await service.payContribution(VAULT, 2, D);
    expect(names(result.calls)).toEqual([
      "approve", "contribute(2)", "settle_round(1)", "release_payout(1)", "release_payout(2)",
    ]);
    expect(result).toMatchObject({ roundSettled: true, payoutReleased: true });
    expect(sim.balance(B)).toBe(before + C * BigInt(3));
    expect(sim.vaultHolds()).toBe(BigInt(0));
  });

  it("closes several overdue rounds in order and releases netted debts to the earlier recipients", async () => {
    const sim = new VaultSim([A, B, D, E]);
    sim.pay(D, 1);
    sim.pay(E, 1); // B still owes round 1
    sim.at(sim.opensAt(2)).pay(A, 2);
    sim.pay(D, 2);
    sim.at(sim.closesAt(2)); // rounds 1 and 2 overdue, round 3 open
    const { service, signer } = serviceFor(sim, B);
    const before = { a: sim.balance(A), b: sim.balance(B) };
    const result = await service.payContribution(VAULT, 3, B);
    expect(names(result.calls)).toEqual([
      "approve", "contribute(3)", "settle_round(1)", "settle_round(2)", "release_payout(1)", "release_payout(2)",
    ]);
    expect(signer.submitted).toHaveLength(1);
    // B's pot (2C) first covers B's own round 1 debt to A; B also paid exactly one contribution.
    expect(sim.balance(A)).toBe(before.a + C * BigInt(3));
    expect(sim.balance(B)).toBe(before.b - C + C);
  });

  it("releases nothing for a round that collected nothing", async () => {
    const sim = new VaultSim([A, B, D]);
    sim.at(sim.closesAt(1));
    const { service } = serviceFor(sim, D);
    expect(names((await service.payContribution(VAULT, 2, D)).calls)).toEqual(["approve", "contribute(2)", "settle_round(1)"]);
  });

  it("arrears payments close overdue rounds too, after the payment", async () => {
    const sim = overdue();
    sim.settle(1);
    sim.release(1);
    sim.pay(A, 2);
    sim.at(sim.closesAt(2)); // round 2 (pot to B) overdue; D owes round 1
    const { service } = serviceFor(sim, D);
    const before = { payer: sim.balance(D), a: sim.balance(A), b: sim.balance(B) };
    const result = await service.payArrears(VAULT, 1, D);
    expect(names(result.calls)).toEqual(["approve", "pay_arrears(1)", "settle_round(2)", "release_payout(2)"]);
    expect(sim.balance(D)).toBe(before.payer - C);
    expect(sim.balance(A)).toBe(before.a + C);
    expect(sim.balance(B)).toBe(before.b + C);
  });

  it("a member paying arrears just before their own overdue pot closes is not charged twice", async () => {
    const sim = overdue(); // D and E owe round 1
    sim.settle(1);
    sim.at(sim.closesAt(2));
    sim.settle(2);
    sim.pay(A, 3);
    sim.pay(B, 3);
    sim.at(sim.closesAt(3)); // D's own pot (2C) is overdue
    const { service } = serviceFor(sim, D);
    const before = sim.balance(D);
    const result = await service.payArrears(VAULT, 1, D);
    // Round 2 (owed by D) is still netted from the pot; round 1 was paid by hand first.
    expect(names(result.calls)).toEqual([
      "approve", "pay_arrears(1)", "settle_round(3)", "release_payout(2)", "release_payout(3)",
    ]);
    expect(sim.balance(D)).toBe(before - C + C);
  });

  it("stays inside the circle's existing session policies and approves one contribution only", async () => {
    const sim = overdue();
    const { service } = serviceFor(sim, D);
    const { calls } = await service.payContribution(VAULT, 2, D);
    const allowed = new Set(
      buildSessionPolicies(TEST_CONFIG, [VAULT], new Map([[VAULT, "rotating" as const]])).map(
        (p) => `${BigInt(p.target)}:${p.method}`
      )
    );
    const approves = calls.filter((c) => c.entrypoint === "approve");
    expect(approves).toHaveLength(1);
    for (const c of calls.slice(1)) {
      expect(c.contractAddress).toBe(VAULT);
      expect(allowed.has(`${BigInt(c.contractAddress)}:${c.entrypoint}`), c.entrypoint).toBe(true);
    }
  });
});

describe("races and failures never strand or repeat the payment", () => {
  it("rebuilds after somebody else closed the round first", async () => {
    const sim = overdue();
    const { service, signer } = serviceFor(sim, D);
    const before = sim.balance(D);
    signer.beforeSubmit = (attempt) => {
      if (attempt !== 1) return;
      sim.settle(1);
      sim.release(1);
    };
    const result = await service.payContribution(VAULT, 2, D);
    expect(signer.submitted.map(names)).toEqual([
      ["approve", "contribute(2)", "settle_round(1)", "release_payout(1)"],
      ["approve", "contribute(2)"],
    ]);
    expect(result.contribution).toMatchObject({ round: 2, paid: true });
    expect(sim.balance(D)).toBe(before - C);
  });

  it("recovers when the other settlement and this payment complete the circle (WRONG_PHASE)", async () => {
    const sim = new VaultSim([A, B]);
    sim.at(sim.closesAt(1)); // round 1 unpaid, round 2 open and only A pays it
    const { service, signer } = serviceFor(sim, A);
    signer.beforeSubmit = (attempt) => {
      if (attempt === 1) sim.settle(1);
    };
    const before = { a: sim.balance(A), b: sim.balance(B) };
    const result = await service.payContribution(VAULT, 2, A);
    // Rebuilt from the new state: A is now simply the last payer. B owed round 1, so B's pot goes
    // to A by netting and nothing is left to release for round 2.
    expect(signer.submitted.map(names)).toEqual([
      ["approve", "contribute(2)", "settle_round(1)", "release_payout(1)"],
      ["approve", "contribute(2)"],
    ]);
    expect(result.contribution.paid).toBe(true);
    expect(sim.state.phase).toBe(2);
    expect(sim.balance(A)).toBe(before.a - C);
    expect(sim.state.owed).toEqual([C, BigInt(0)]);
  });

  it("falls back to the payment alone when a recipient cannot receive", async () => {
    const sim = overdue();
    sim.blocked = A;
    const { service, signer } = serviceFor(sim, D);
    const result = await service.payContribution(VAULT, 2, D);
    expect(signer.submitted.map(names)).toEqual([
      ["approve", "contribute(2)", "settle_round(1)", "release_payout(1)"],
      ["approve", "contribute(2)"],
    ]);
    expect(result.contribution.paid).toBe(true);
    expect(sim.vaultHolds()).toBe(C * BigInt(2));
  });

  it("does not let a payout that is already stuck keep later rounds open", async () => {
    const sim = overdue();
    sim.settle(1); // A's payout stays in the vault: A cannot receive
    sim.blocked = A;
    sim.pay(D, 2);
    sim.at(sim.closesAt(2));
    const { service, signer } = serviceFor(sim, B);
    await service.payContribution(VAULT, 3, B);
    expect(signer.submitted.map(names)).toEqual([["approve", "contribute(3)", "settle_round(2)", "release_payout(2)"]]);
  });

  it("sends at most three bundles, the last one with the payment only", async () => {
    const sim = overdue();
    sim.pay(A, 2);
    sim.pay(E, 2);
    sim.blocked = B; // the pot of round 2 cannot be sent
    const { service, signer } = serviceFor(sim, D);
    signer.beforeSubmit = (attempt) => {
      if (attempt === 1) sim.settle(1);
    };
    const result = await service.payContribution(VAULT, 2, D);
    expect(signer.submitted.map(names)).toEqual([
      ["approve", "contribute(2)", "settle_round(1)", "release_payout(1)", "release_payout(2)"],
      ["approve", "contribute(2)", "release_payout(2)"],
      ["approve", "contribute(2)"],
    ]);
    expect(result).toMatchObject({ roundSettled: true, payoutReleased: false });
  });

  it("never sends again when the payment landed but its receipt was lost", async () => {
    const sim = overdue();
    const { service, signer } = serviceFor(sim, D);
    signer.loseReceipts = true;
    const before = sim.balance(D);
    const result = await service.payContribution(VAULT, 2, D);
    expect(result.alreadyOnChain).toBe(true);
    expect(signer.submitted).toHaveLength(1);
    expect(sim.balance(D)).toBe(before - C);
  });

  it("does not resend after a network error, a wallet rejection or a missing balance", async () => {
    for (const [message, key] of [
      ["fetch failed", "NETWORK"],
      ["User rejected request", "USER_REJECTED"],
      ["u256_sub Overflow", "INSUFFICIENT_BALANCE"],
    ]) {
      const sim = overdue();
      const { service, signer } = serviceFor(sim, D);
      signer.beforeSubmit = () => {
        throw new Error(message);
      };
      await expect(service.payContribution(VAULT, 2, D)).rejects.toMatchObject({ key });
      expect(signer.submitted).toHaveLength(1);
    }
  });

  it("never sends a second time while the outcome of the first transaction is unknown", async () => {
    for (const message of ["HTTP 502 Bad Gateway", "Load failed", "The operation was aborted."]) {
      const actions = {
        pay: (s: StarknetCircleService) => s.payContribution(VAULT, 2, D),
        arrears: (s: StarknetCircleService) => s.payArrears(VAULT, 1, D),
        close: (s: StarknetCircleService) => s.closeRound(VAULT, 1),
      };
      for (const [name, act] of Object.entries(actions)) {
        for (const afterHash of [true, false]) {
          const sim = overdue();
          if (name === "arrears") {
            sim.settle(1);
            sim.pay(A, 2);
            sim.at(sim.closesAt(2));
          }
          const { service, signer } = serviceFor(sim, D);
          signer.execute = async (calls) => {
            signer.submitted.push(calls);
            if (!afterHash) throw new Error(message);
            return { transactionHash: "0xbeef" }; // sent, not included yet
          };
          sim.chain.waitForTransaction = async () => {
            throw new Error(message);
          };
          await expect(act(service)).rejects.toMatchObject({ key: "UNKNOWN" });
          expect(signer.submitted, `${name}, ${message}`).toHaveLength(1);
        }
      }
    }
  });

  it("does not treat an unreadable has_paid as unpaid", async () => {
    const sim = overdue();
    sim.blocked = A;
    const { service, signer } = serviceFor(sim, D);
    signer.beforeSubmit = () => {
      sim.chain.setView(VAULT, "has_paid", () => {
        throw new Error("node hiccup");
      });
    };
    await expect(service.payContribution(VAULT, 2, D)).rejects.toBeTruthy();
    expect(signer.submitted).toHaveLength(1);
  });

  it("pays normally when the closing state cannot be read", async () => {
    const sim = overdue();
    sim.chain.setView(VAULT, "size", () => {
      throw new Error("node hiccup");
    });
    const { service } = serviceFor(sim, D);
    expect(names((await service.payContribution(VAULT, 2, D)).calls)).toEqual(["approve", "contribute(2)"]);
  });

  it("falls back for arrears as well", async () => {
    const sim = overdue();
    sim.settle(1);
    sim.pay(A, 2);
    sim.at(sim.closesAt(2));
    const { service, signer } = serviceFor(sim, D);
    signer.beforeSubmit = (attempt) => {
      if (attempt === 1) sim.settle(2);
    };
    const before = sim.balance(D);
    await service.payArrears(VAULT, 1, D);
    expect(signer.submitted.map(names)).toEqual([
      ["approve", "pay_arrears(1)", "settle_round(2)", "release_payout(2)"],
      ["approve", "pay_arrears(1)"],
    ]);
    expect(sim.balance(D)).toBe(before - C);
  });
});

describe("private identities (STRK20) never bundle closing calls", () => {
  const shadow: PrivateShadowInfo = {
    vault: VAULT,
    commitment: "0x1",
    collectToPrivate: async () => ({ transactionHash: "0x1" }),
  };

  it("sends only bundles the shadow guard accepts, for payment, arrears and closing", async () => {
    const sim = overdue();
    const { service, signer } = serviceFor(sim, D, shadow);
    await service.payContribution(VAULT, 2, D);
    await service.closeRound(VAULT, 1);
    await service.payArrears(VAULT, 1, D);
    expect(signer.submitted.map(names)).toEqual([
      ["approve", "contribute(2)"],
      ["settle_round(1)"],
      ["approve", "pay_arrears(1)"],
    ]);
    for (const calls of signer.submitted) {
      expect(() => assertShadowBundle(calls, { vault: VAULT, token: TOKEN })).not.toThrow();
    }
  });

  it("the guard still refuses the bundle a public account would send", async () => {
    const sim = overdue();
    const { calls } = await serviceFor(sim, D).service.buildContributionCalls(VAULT, 2);
    expect(names(calls)).toContain("settle_round(1)");
    expect(() => assertShadowBundle(calls, { vault: VAULT, token: TOKEN })).toThrow(/approve and one spend/);
  });
});

describe("closing a round with one tap", () => {
  it("anyone settles the round and sends its pot in one transaction", async () => {
    const sim = overdue();
    const { service, signer } = serviceFor(sim, "0x999"); // not even a member
    const before = sim.balance(A);
    const details = await service.closeRound(VAULT, 1);
    expect(signer.submitted.map(names)).toEqual([["settle_round(1)", "release_payout(1)"]]);
    expect(sim.balance(A)).toBe(before + C);
    expect(details.rounds[0]).toMatchObject({ settled: true, payoutOwed: "0" });
    expect(details.circle.currentRound).toBe(2);
  });

  it("closes the round even when its recipient cannot receive", async () => {
    const sim = overdue();
    sim.blocked = A;
    const { service, signer } = serviceFor(sim, D);
    const details = await service.closeRound(VAULT, 1);
    expect(signer.submitted.map(names)).toEqual([["settle_round(1)", "release_payout(1)"], ["settle_round(1)"]]);
    expect(details.rounds[0]).toMatchObject({ settled: true, payoutOwed: C.toString() });
  });

  it("is refused by the contract before the grace period ends", async () => {
    const sim = overdue();
    sim.at(sim.closesAt(1) - 1);
    const { service, signer } = serviceFor(sim, D);
    await expect(service.closeRound(VAULT, 1)).rejects.toMatchObject({ key: "TOO_EARLY" });
    expect(signer.submitted).toHaveLength(1);
  });

  it("sends nothing when the round is already closed, and treats a lost race as done", async () => {
    const closed = overdue();
    closed.settle(1);
    const first = serviceFor(closed, D);
    expect((await first.service.closeRound(VAULT, 1)).circle.currentRound).toBe(2);
    expect(first.signer.submitted).toHaveLength(0);

    const raced = overdue();
    const second = serviceFor(raced, D);
    second.signer.beforeSubmit = () => {
      raced.settle(1);
      raced.release(1);
    };
    const toasts = recordToasts();
    expect((await second.service.closeRound(VAULT, 1)).rounds[0].settled).toBe(true);
    expect(second.signer.submitted).toHaveLength(1);
    expect(toasts.at(-1)).toMatchObject({ label: "settleRound", status: "recorded" });
  });

  it("does not send again after a network error or a rejection", async () => {
    for (const message of ["fetch failed", "User rejected request"]) {
      const { service, signer } = serviceFor(overdue(), D);
      signer.beforeSubmit = () => {
        throw new Error(message);
      };
      await expect(service.closeRound(VAULT, 1)).rejects.toThrow();
      expect(signer.submitted).toHaveLength(1);
    }
  });

  it("a payout the keeper sent first is not an error", async () => {
    const sim = overdue();
    sim.settle(1);
    const { service, signer } = serviceFor(sim, D);
    signer.beforeSubmit = () => sim.release(1);
    expect((await service.releasePayout(VAULT, 1)).rounds[0].payoutOwed).toBe("0");
    // A round that is not settled still fails.
    signer.beforeSubmit = null;
    await expect(service.releasePayout(VAULT, 2)).rejects.toMatchObject({ key: "WRONG_ROUND" });
  });
});

describe("what the home screen offers", () => {
  it("a member with an open round can pay it while the overdue round waits", async () => {
    const sim = overdue();
    sim.pay(E, 2);
    const details = await serviceFor(sim, D).service.readDetails(VAULT, null);
    const offer = (address: string | null) => getHomeActions(details, { connected: address !== null, address });
    expect(offer(D)).toMatchObject({ payState: "closed", nextPayableRound: 2, canSettle: true });
    expect(offer(A).nextPayableRound).toBe(2);
    expect(offer(B).nextPayableRound).toBeNull(); // receives round 2
    expect(offer(E).nextPayableRound).toBeNull(); // already paid round 2
    expect(offer("0x999").nextPayableRound).toBeNull();
    expect(offer(null).nextPayableRound).toBeNull();
  });

  it("offers nothing extra while the current round is open, or to a member who left", async () => {
    const sim = overdue();
    sim.leave(E, 2);
    const closed = await serviceFor(sim, D).service.readDetails(VAULT, null);
    expect(getHomeActions(closed, { connected: true, address: E }).nextPayableRound).toBeNull();
    sim.at(sim.closesAt(1) - 1);
    const open = await serviceFor(sim, D).service.readDetails(VAULT, null);
    expect(getHomeActions(open, { connected: true, address: D })).toMatchObject({ payState: "pay", nextPayableRound: null });
  });
});

describe("texts", () => {
  it("name the recipient and the round in every language", () => {
    for (const [locale, messages] of Object.entries({ en: enMessages, tl: tlMessages, ur: urMessages })) {
      const t = createTranslator({ locale, messages: messages as typeof enMessages, namespace: "home" });
      expect(t.markup("closeRoundHint", { name: "Mona", isolate: (chunks) => `[${chunks}]` }), locale).toContain("[Mona]");
      expect(t("closeRoundButton", { round: 2 }), locale).toMatch(/2/);
      expect(t("payAlsoClosesHint", { round: 2 }), locale).toMatch(/2/);
    }
  });
});

describe("closing plan", () => {
  const round = (extra: Partial<ClosingRound> = {}): ClosingRound => ({
    opensAt: 1, closesAt: 10, requiredPayers: 2, payers: 1, total: C, settled: false, forfeited: false, payoutOwed: BigInt(0),
    ...extra,
  });

  it("never treats an unknown closing time as overdue", () => {
    expect(isPastGrace(round({ closesAt: 0 }), 100)).toBe(false);
    expect(isPastGrace(round(), 9)).toBe(false);
    expect(isPastGrace(round(), 10)).toBe(true);
    expect(isPastGrace(round({ settled: true }), 10)).toBe(false);
  });

  it("limits the settlements in one transaction and skips rounds the vault closes by itself", () => {
    expect(planRoundClosing({ head: 1, now: 100, rounds: Array.from({ length: 6 }, () => round()) }).settles).toEqual(
      Array.from({ length: MAX_SETTLES_PER_TX }, (_, i) => i + 1)
    );
    expect(
      planRoundClosing({ head: 1, now: 100, rounds: [round(), round({ forfeited: true }), round({ payers: 2 }), round()] })
    ).toEqual({ settles: [1, 4], closed: [1, 3, 4] });
    expect(planRoundClosing({ head: 0, now: 100, rounds: [round()] })).toEqual({ settles: [], closed: [] });
  });

  it("leaves out a payout that was already waiting", () => {
    const rounds = [round({ settled: true, payoutOwed: C }), round()];
    expect(payoutsAfterClosing({ closed: [2], rounds, contribution: C, owes: () => true })).toEqual([]);
    expect(payoutsAfterClosing({ closed: [2], rounds, contribution: C, owes: () => false })).toEqual([2]);
  });
});

describe("random circles", () => {
  it("the first bundle never reverts, costs one contribution and leaves the books balanced", async () => {
    // Small deterministic generator: a failure names its seed.
    const random = (seed: number) => () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    let bundled = 0;
    for (let seed = 1; seed <= 400; seed += 1) {
      const rnd = random(seed * 7919);
      const order = ["0x101", "0x102", "0x103", "0x104", "0x105"].slice(0, 2 + Math.floor(rnd() * 4));
      const sim = new VaultSim(order);
      if (order.length > 3 && rnd() < 0.3) sim.leave(order[order.length - 1], 2);
      const target = 1 + Math.floor(rnd() * order.length);
      const payRate = rnd();
      for (let r = 1; r <= target; r += 1) {
        sim.at(sim.opensAt(r));
        for (const m of order) {
          if (rnd() < payRate) {
            try {
              sim.pay(m, r);
            } catch {
              // not eligible, or the circle is complete
            }
          }
        }
        if (rnd() < 0.3) {
          sim.at(sim.closesAt(r));
          try {
            sim.settle(sim.state.head);
          } catch {
            // nothing to settle
          }
        }
      }
      sim.at(Math.min(sim.opensAt(target) + DAY + Math.floor(rnd() * 5 * DAY), sim.closesAt(target) - 1));
      for (const member of order) {
        const { service, signer } = serviceFor(sim, member);
        const before = sim.state;
        const settledBefore = before.settled.filter(Boolean).length;
        const info = await service.readRoundInfo(VAULT, target);
        if (before.phase !== 1 || info.settled || info.forfeited || !(await service.owes(VAULT, target, member))) continue;
        const result = await service.payContribution(VAULT, target, member);
        expect(signer.submitted, `seed ${seed}`).toHaveLength(1);
        if (result.calls.length > 2) bundled += 1;
        if (names(result.calls).some((n) => n.startsWith("settle_round"))) {
          expect(sim.state.settled.filter(Boolean).length, `seed ${seed}`).toBeGreaterThan(settledBefore);
        }
        // Everything the vault holds is owed to a recipient or collected for an open round.
        const owed = sim.state.owed.reduce((a, b) => a + b, BigInt(0));
        const open = sim.state.total.reduce((a, t, i) => (sim.state.settled[i] ? a : a + t), BigInt(0));
        expect(sim.vaultHolds(), `seed ${seed}`).toBe(owed + open);
        const approved = result.calls.filter((c) => c.entrypoint === "approve");
        expect(approved.map((c) => c.calldata), `seed ${seed}`).toEqual([[VAULT, C.toString(), "0"]]);
      }
    }
    expect(bundled).toBeGreaterThan(50);
  });
});
