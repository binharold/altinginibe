import { describe, expect, it } from "vitest";
import type { STRK20_ACTION } from "starknet";
import {
  buildContributeMulticall,
  buildConfirmOrderCall,
  buildContributeCall,
  buildLeaveCall,
  buildMockMintCall,
  buildPayArrearsCall,
  buildPayArrearsMulticall,
  buildReleasePayoutCall,
  buildRequestJoinCall,
  buildSettleRoundCall,
  buildApproveCall,
  buildApproveMemberCall,
  buildCancelCall,
  buildStartCall,
  MAX_U256,
  splitU256,
  type ContractCall,
} from "../contract/callBuilder";
import { buildClaimProofCall } from "../strk20/claimProof";
import {
  assertShadowCallsAllowed,
  buildReturnToPrivateActions,
  buildShadowInvokeActions,
  buildShieldActions,
  SHADOW_VAULT_ENTRYPOINTS,
  ShadowCallRejectedError,
  type ShadowBinding,
} from "../strk20/actions";
import { VAULT_WRITE_ENTRYPOINTS } from "../contract/names";

const VAULT = "0x7a017";
const OTHER_VAULT = "0x7a018";
const TOKEN = "0x70c3";
const SHADOW = "0x5ad0";
const MAIN = "0xa11ce";
const C = BigInt(1_000_000); // 1 mUSDC

const BINDING: ShadowBinding = {
  vault: VAULT,
  token: TOKEN,
  shadowAddress: SHADOW,
  nonce: "0x2a",
  dappName: "altinginibe",
};

type Invoke = Extract<STRK20_ACTION, { type: "shadow_account_invoke" }>;

function invokeOf(actions: STRK20_ACTION[]): Invoke {
  const found = actions.find((a): a is Invoke => a.type === "shadow_account_invoke");
  if (!found) throw new Error("no invoke");
  return found;
}

describe("join through the shadow account", () => {
  it("is one shadow_account_invoke with request_join and no funding", () => {
    const actions = buildShadowInvokeActions([buildRequestJoinCall(VAULT)], BINDING);
    expect(actions.map((a) => a.type)).toEqual(["shadow_account_invoke"]);
    const invoke = invokeOf(actions);
    expect(invoke).toMatchObject({
      dapp_name: "altinginibe",
      nonce: "0x2a",
      collect_policy: { type: "exact", amount: "0x0" },
    });
    expect(invoke.calls).toEqual([{ contractAddress: VAULT, entrypoint: "request_join", calldata: [] }]);
  });

  it("confirm_order also needs no funding", () => {
    const actions = buildShadowInvokeActions([buildConfirmOrderCall(VAULT, 3)], BINDING);
    expect(actions.map((a) => a.type)).toEqual(["shadow_account_invoke"]);
  });
});

describe("payment through the shadow account", () => {
  it("withdraws exactly one contribution to the shadow account, then approve + contribute", () => {
    const calls = buildContributeMulticall({
      tokenAddress: TOKEN,
      vaultAddress: VAULT,
      round: 2,
      contributionBaseUnits: C,
    });
    const actions = buildShadowInvokeActions(calls, BINDING);
    expect(actions.map((a) => a.type)).toEqual(["withdraw", "shadow_account_invoke"]);
    expect(actions[0]).toEqual({ type: "withdraw", token: TOKEN, amount: "0xf4240", recipient: SHADOW });
    expect(invokeOf(actions).calls.map((c) => c.entrypoint)).toEqual(["approve", "contribute"]);
    expect(invokeOf(actions).calls[0].calldata).toEqual([VAULT, ...splitU256(C)]);
  });

  it("keeps release_payout in the same bundle for the last payer", () => {
    const calls = buildContributeMulticall({
      tokenAddress: TOKEN,
      vaultAddress: VAULT,
      round: 1,
      contributionBaseUnits: C,
      includeReleasePayout: true,
    });
    const actions = buildShadowInvokeActions(calls, BINDING);
    expect(actions[0]).toMatchObject({ type: "withdraw", amount: "0xf4240" });
    expect(invokeOf(actions).calls.map((c) => c.entrypoint)).toEqual([
      "approve",
      "contribute",
      "release_payout",
    ]);
  });

  it("funds late payments the same way", () => {
    const calls = buildPayArrearsMulticall({
      tokenAddress: TOKEN,
      vaultAddress: VAULT,
      round: 1,
      contributionBaseUnits: C,
    });
    const actions = buildShadowInvokeActions(calls, BINDING);
    expect(actions[0]).toMatchObject({ type: "withdraw", amount: "0xf4240", recipient: SHADOW });
    expect(invokeOf(actions).calls.map((c) => c.entrypoint)).toEqual(["approve", "pay_arrears"]);
  });
});

describe("shadow call guard (a shadow identity only touches its own circle)", () => {
  const reject = (calls: ContractCall[]) =>
    expect(() => assertShadowCallsAllowed(calls, BINDING)).toThrow(ShadowCallRejectedError);

  it("refuses another circle's vault (would link the member's circles)", () => {
    reject([buildRequestJoinCall(OTHER_VAULT)]);
  });

  it("refuses an approve to any other spender", () => {
    reject([buildApproveCall(TOKEN, OTHER_VAULT, C)]);
  });

  it("refuses unbounded or zero approvals", () => {
    const [lo, hi] = splitU256(MAX_U256);
    reject([{ contractAddress: TOKEN, entrypoint: "approve", calldata: [VAULT, lo, hi] }]);
    reject([{ contractAddress: TOKEN, entrypoint: "approve", calldata: [VAULT, "0", "0"] }]);
  });

  it("refuses token transfers, mint and unknown contracts", () => {
    reject([{ contractAddress: TOKEN, entrypoint: "transfer", calldata: [MAIN, "1", "0"] }]);
    reject([buildMockMintCall(TOKEN, SHADOW)]);
    reject([{ contractAddress: "0xfac7", entrypoint: "create_circle", calldata: ["2", "1", "0"] }]);
  });

  it("allows only the member's own vault writes, never the organizer's (review A4)", () => {
    expect([...SHADOW_VAULT_ENTRYPOINTS].sort()).toEqual(
      [
        "request_join",
        "confirm_order",
        "leave",
        "contribute",
        "pay_arrears",
        "release_payout",
        "settle_round",
      ].sort()
    );
    const organizerOnly = Object.values(VAULT_WRITE_ENTRYPOINTS).filter((e) => !SHADOW_VAULT_ENTRYPOINTS.has(e));
    expect(organizerOnly).toEqual(
      expect.arrayContaining(["approve_member", "remove_member", "set_payout_order", "start", "cancel"])
    );
    for (const entrypoint of organizerOnly) {
      reject([{ contractAddress: VAULT, entrypoint, calldata: [] }]);
    }
    for (const entrypoint of SHADOW_VAULT_ENTRYPOINTS) {
      expect(() =>
        assertShadowCallsAllowed([{ contractAddress: VAULT, entrypoint, calldata: [] }], BINDING)
      ).not.toThrow();
    }
  });

  it("allows one zero-value claim-proof transfer and no other transfer (review A1)", () => {
    expect(
      assertShadowCallsAllowed(
        [buildRequestJoinCall(VAULT), { contractAddress: TOKEN, entrypoint: "transfer", calldata: ["0x77", "0", "0"] }],
        BINDING
      ).fundAmount
    ).toBe(BigInt(0));
    reject([{ contractAddress: TOKEN, entrypoint: "transfer", calldata: ["0x77", "0", "1"] }]);
    reject([{ contractAddress: TOKEN, entrypoint: "transfer", calldata: ["0x0", "0", "0"] }]);
    reject([{ contractAddress: TOKEN, entrypoint: "transfer", calldata: ["0x77", "0"] }]);
    reject([{ contractAddress: TOKEN, entrypoint: "transfer", calldata: ["0x77", "0", "0", "0"] }]);
    reject([{ contractAddress: TOKEN, entrypoint: "transfer", calldata: ["0x77", "", "0"] }]);
    reject([{ contractAddress: TOKEN, entrypoint: "transfer_from", calldata: [SHADOW, "0x77", "0", "0"] }]);
    reject([
      { contractAddress: TOKEN, entrypoint: "transfer", calldata: ["0x77", "0", "0"] },
      { contractAddress: TOKEN, entrypoint: "transfer", calldata: ["0x78", "0", "0"] },
    ]);
    // Another token cannot carry the marker either.
    reject([{ contractAddress: "0x70c4", entrypoint: "transfer", calldata: ["0x77", "0", "0"] }]);
  });

  it("refuses malformed approve amounts instead of guessing (review S6)", () => {
    reject([{ contractAddress: TOKEN, entrypoint: "approve", calldata: [VAULT, "1"] }]);
    reject([{ contractAddress: TOKEN, entrypoint: "approve", calldata: [VAULT, " ", "0"] }]);
    reject([{ contractAddress: TOKEN, entrypoint: "approve", calldata: [VAULT, "0x1", "0x1"] }]);
    reject([{ contractAddress: TOKEN, entrypoint: "approve", calldata: [VAULT, "nope", "0"] }]);
  });

  it("refuses vault views or unknown entrypoints, empty bundles and double approvals", () => {
    reject([{ contractAddress: VAULT, entrypoint: "config", calldata: [] }]);
    reject([]);
    reject([buildApproveCall(TOKEN, VAULT, C), buildApproveCall(TOKEN, VAULT, C)]);
  });

  it("returns the exact funding amount", () => {
    expect(assertShadowCallsAllowed([buildRequestJoinCall(VAULT)], BINDING).fundAmount).toBe(BigInt(0));
    expect(
      assertShadowCallsAllowed(
        buildContributeMulticall({ tokenAddress: TOKEN, vaultAddress: VAULT, round: 1, contributionBaseUnits: C }),
        BINDING
      ).fundAmount
    ).toBe(C);
  });
});

describe("return to private balance", () => {
  it("opens one note for the main account first, then collects the whole shadow balance", () => {
    const actions = buildReturnToPrivateActions({ binding: BINDING, recipient: MAIN });
    expect(actions[0]).toEqual({ type: "transfer", token: TOKEN, amount: "OPEN", recipient: MAIN });
    const invoke = invokeOf(actions);
    expect(invoke.collect_policy).toEqual({ type: "all" });
    // Nothing to release: a zero self-transfer satisfies "at least one call".
    expect(invoke.calls).toEqual([
      { contractAddress: TOKEN, entrypoint: "transfer", calldata: [SHADOW, "0x0", "0x0"] },
    ]);
  });

  it("releases owed payouts in the same transaction, in round order, without duplicates", () => {
    const actions = buildReturnToPrivateActions({
      binding: BINDING,
      recipient: MAIN,
      releaseRounds: [3, 1, 3],
    });
    expect(invokeOf(actions).calls).toEqual([
      { contractAddress: VAULT, entrypoint: "release_payout", calldata: ["1"] },
      { contractAddress: VAULT, entrypoint: "release_payout", calldata: ["3"] },
    ]);
  });

  it("refuses impossible rounds", () => {
    expect(() =>
      buildReturnToPrivateActions({ binding: BINDING, recipient: MAIN, releaseRounds: [0] })
    ).toThrow(ShadowCallRejectedError);
    expect(() =>
      buildReturnToPrivateActions({ binding: BINDING, recipient: MAIN, releaseRounds: [31] })
    ).toThrow(ShadowCallRejectedError);
  });
});

describe("testnet shield helper", () => {
  it("is a single Wallet API deposit of the exact amount", () => {
    expect(buildShieldActions(TOKEN, BigInt(100_000_000))).toEqual([
      { type: "deposit", token: TOKEN, amount: "0x5f5e100" },
    ]);
  });

  it("refuses zero and amounts above u128", () => {
    expect(() => buildShieldActions(TOKEN, BigInt(0))).toThrow();
    expect(() => buildShieldActions(TOKEN, BigInt(1) << BigInt(128))).toThrow();
  });
});

describe("complete member bundles (sequence, round and meaning)", () => {
  const OTHER_TOKEN = "0x70c4";
  const MARKER = buildClaimProofCall(TOKEN, "0x77");
  const approve = (amount: bigint = C) => buildApproveCall(TOKEN, VAULT, amount);
  const contribute = (round: number) => buildContributeCall(VAULT, round);
  const arrears = (round: number) => buildPayArrearsCall(VAULT, round);
  const release = (round: number) => buildReleasePayoutCall(VAULT, round);
  const raw = (entrypoint: string, calldata: string[], contractAddress = VAULT): ContractCall => ({
    contractAddress,
    entrypoint,
    calldata,
  });

  const accepted: Array<[string, ContractCall[], bigint]> = [
    ["approve -> contribute(r)", buildContributeMulticall({ tokenAddress: TOKEN, vaultAddress: VAULT, round: 2, contributionBaseUnits: C }), C],
    [
      "approve -> contribute(r) -> release_payout(r) (last payer)",
      buildContributeMulticall({ tokenAddress: TOKEN, vaultAddress: VAULT, round: 3, contributionBaseUnits: C, includeReleasePayout: true }),
      C,
    ],
    ["approve -> pay_arrears(r)", buildPayArrearsMulticall({ tokenAddress: TOKEN, vaultAddress: VAULT, round: 1, contributionBaseUnits: C }), C],
    ["request_join", [buildRequestJoinCall(VAULT)], BigInt(0)],
    ["request_join -> zero-value claim marker", [buildRequestJoinCall(VAULT), MARKER], BigInt(0)],
    ["confirm_order(version)", [buildConfirmOrderCall(VAULT, 7)], BigInt(0)],
    ["leave", [buildLeaveCall(VAULT)], BigInt(0)],
    ["release_payout(r) (retry, own transaction)", [release(30)], BigInt(0)],
    ["settle_round(r)", [buildSettleRoundCall(VAULT, 1)], BigInt(0)],
    ["hex calldata and padded addresses", [approve(), raw("contribute", ["0x2"], "0x0007a017")], C],
  ];

  it.each(accepted)("accepts %s", (_name, calls, fund) => {
    const actions = buildShadowInvokeActions(calls, BINDING);
    const withdraws = actions.filter((a) => a.type === "withdraw");
    if (fund > BigInt(0)) {
      expect(actions.map((a) => a.type)).toEqual(["withdraw", "shadow_account_invoke"]);
      expect(withdraws).toEqual([{ type: "withdraw", token: TOKEN, amount: `0x${fund.toString(16)}`, recipient: SHADOW }]);
    } else {
      expect(actions.map((a) => a.type)).toEqual(["shadow_account_invoke"]);
    }
    const invoke = invokeOf(actions);
    expect(invoke.collect_policy).toEqual({ type: "exact", amount: "0x0" });
    expect(invoke.calls.map((c) => [c.entrypoint, c.calldata])).toEqual(calls.map((c) => [c.entrypoint, c.calldata]));
  });

  const rejected: Array<[string, ContractCall[]]> = [
    ["approve alone (would fund the shadow account for nothing)", [approve()]],
    ["contribute without approve", [contribute(1)]],
    ["pay_arrears without approve", [arrears(1)]],
    ["contribute before approve", [contribute(1), approve()]],
    ["pay_arrears before approve", [arrears(1), approve()]],
    ["release before contribute", [approve(), release(1), contribute(1)]],
    ["release of another round", [approve(), contribute(1), release(2)]],
    ["release after pay_arrears", [approve(), arrears(1), release(1)]],
    ["two contributions for one approve", [approve(), contribute(1), contribute(2)]],
    ["contribute and pay_arrears together", [approve(), contribute(2), arrears(1)]],
    ["release twice", [approve(), contribute(1), release(1), release(1)]],
    ["approve twice", [approve(), approve(), contribute(1)]],
    ["round 0", [approve(), raw("contribute", ["0"])]],
    ["round above the 30-member limit", [approve(), raw("contribute", ["31"])]],
    ["round not a number", [approve(), raw("contribute", ["one"])]],
    ["negative round", [approve(), raw("pay_arrears", ["-1"])]],
    ["round missing", [approve(), raw("contribute", [])]],
    ["extra contribute argument", [approve(), raw("contribute", ["1", "0"])]],
    ["release_payout round 0", [raw("release_payout", ["0"])]],
    ["settle_round extra argument", [raw("settle_round", ["1", "1"])]],
    ["confirm_order version 0", [raw("confirm_order", ["0"])]],
    ["confirm_order version above u32", [raw("confirm_order", [(BigInt(1) << BigInt(32)).toString()])]],
    ["confirm_order without version", [raw("confirm_order", [])]],
    ["request_join with an argument", [raw("request_join", ["0x1"])]],
    ["leave with an argument", [raw("leave", ["1"])]],
    ["claim marker alone", [MARKER]],
    ["claim marker before request_join", [MARKER, buildRequestJoinCall(VAULT)]],
    ["two claim markers", [buildRequestJoinCall(VAULT), MARKER, buildClaimProofCall(TOKEN, "0x78")]],
    ["claim marker with a payment", [approve(), contribute(1), MARKER]],
    ["claim marker with confirm_order", [buildConfirmOrderCall(VAULT, 1), MARKER]],
    ["request_join twice", [buildRequestJoinCall(VAULT), buildRequestJoinCall(VAULT)]],
    ["join and leave together", [buildRequestJoinCall(VAULT), buildLeaveCall(VAULT)]],
    ["confirm_order and settle_round together", [buildConfirmOrderCall(VAULT, 1), buildSettleRoundCall(VAULT, 1)]],
    ["approve with settle_round", [approve(), buildSettleRoundCall(VAULT, 1)]],
    ["organizer start", [buildStartCall(VAULT)]],
    ["organizer cancel", [buildCancelCall(VAULT)]],
    ["organizer approve_member", [buildApproveMemberCall(VAULT, "0x5ad1")]],
    ["another vault", [buildApproveCall(TOKEN, OTHER_VAULT, C), buildContributeCall(OTHER_VAULT, 1)]],
    ["another token", [buildApproveCall(OTHER_TOKEN, VAULT, C), contribute(1)]],
    ["another vault's release", [approve(), contribute(1), buildReleasePayoutCall(OTHER_VAULT, 1)]],
    ["empty bundle", []],
  ];

  it.each(rejected)("refuses %s before any withdraw is built", (_name, calls) => {
    expect(() => buildShadowInvokeActions(calls, BINDING)).toThrow(ShadowCallRejectedError);
  });

  it("keeps the low-level call guard separate: it still checks single calls only", () => {
    // The per-call allowlist accepts these single calls; only the bundle check refuses them.
    expect(assertShadowCallsAllowed([approve()], BINDING).fundAmount).toBe(C);
    expect(assertShadowCallsAllowed([MARKER], BINDING).fundAmount).toBe(BigInt(0));
    expect(() => buildShadowInvokeActions([approve()], BINDING)).toThrow(ShadowCallRejectedError);
    expect(() => buildShadowInvokeActions([MARKER], BINDING)).toThrow(ShadowCallRejectedError);
  });
});
