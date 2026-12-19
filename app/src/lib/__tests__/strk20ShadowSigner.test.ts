import { describe, expect, it } from "vitest";
import type { STRK20_ACTION } from "starknet";
import { CircleTxError } from "../chain/errors";
import {
  buildApproveCall,
  buildContributeCall,
  buildContributeMulticall,
  buildPayArrearsCall,
  buildPayArrearsMulticall,
  buildReleasePayoutCall,
  buildRequestJoinCall,
  type ContractCall,
} from "../contract/callBuilder";
import { buildClaimProofCall } from "../strk20/claimProof";
import { buildCircleActionTypedData } from "../metadata/typedData";
import {
  createShadowSigner,
  isShadowSigner,
  ShadowCannotSignError,
  type Strk20WalletAccount,
} from "../strk20/shadowSigner";
import { strk20WalletErrorKey, toPrivateTxError } from "../strk20/walletErrors";

const VAULT = "0x7a017";
const TOKEN = "0x70c3";
const SHADOW = "0x5ad0";
const MAIN = "0xa11ce";

class MockPrivacyAccount implements Strk20WalletAccount {
  readonly address = MAIN;
  readonly submitted: STRK20_ACTION[][] = [];
  /** Every strk20InvokeTransaction call, including ones that fail. */
  invokeCalls = 0;
  failWith: unknown = null;

  async strk20InvokeTransaction(actions: STRK20_ACTION[]) {
    this.invokeCalls += 1;
    if (this.failWith) throw this.failWith;
    this.submitted.push(actions);
    return { transaction_hash: `0x${(0xbeef00 + this.submitted.length).toString(16)}` };
  }

  async strk20ShadowAccountCommitment(): Promise<string> {
    return "0xc0ffee";
  }
}

function signerFor(account: MockPrivacyAccount, beforeFundsMove?: () => Promise<void>) {
  return createShadowSigner({
    account,
    binding: { vault: VAULT, token: TOKEN, shadowAddress: SHADOW, nonce: "0x2a", dappName: "altinginibe" },
    commitment: "0xc0ffee",
    beforeFundsMove,
  });
}

const CONTRIBUTE = buildContributeMulticall({
  tokenAddress: TOKEN,
  vaultAddress: VAULT,
  round: 1,
  contributionBaseUnits: BigInt(5),
});

describe("shadow signer", () => {
  it("acts as the shadow account, never as the main wallet", () => {
    const signer = signerFor(new MockPrivacyAccount());
    expect(signer.address).toBe(SHADOW);
    expect(isShadowSigner(signer)).toBe(true);
    expect(signer.privateShadow).toMatchObject({ vault: VAULT, commitment: "0xc0ffee" });
  });

  it("submits circle calls as STRK20 actions and returns the wallet's transaction hash", async () => {
    const account = new MockPrivacyAccount();
    const { transactionHash } = await signerFor(account).execute(CONTRIBUTE);
    expect(transactionHash).toBe("0xbeef01");
    expect(account.submitted[0].map((a) => a.type)).toEqual(["withdraw", "shadow_account_invoke"]);
  });

  it("cannot sign SNIP-12 messages (it has no keys)", async () => {
    const td = buildCircleActionTypedData({
      chainId: "0x534e5f5345504f4c4941",
      action: "claim",
      vault: VAULT,
      fields: { displayName: "Ayşe" },
      issuedAt: 1,
    });
    await expect(signerFor(new MockPrivacyAccount()).signTypedData(td)).rejects.toBeInstanceOf(
      ShadowCannotSignError
    );
  });

  it("refuses a call outside its circle before the wallet is asked", async () => {
    const account = new MockPrivacyAccount();
    await expect(signerFor(account).execute([buildRequestJoinCall("0x7a018")])).rejects.toMatchObject({
      key: "PRIVATE_CALL_REJECTED",
    });
    expect(account.submitted).toHaveLength(0);
  });

  it("runs the funds guard before a payment and before collecting the pot, never for a join (review A5/S4)", async () => {
    const account = new MockPrivacyAccount();
    let guards = 0;
    const signer = signerFor(account, async () => {
      guards += 1;
    });
    await signer.execute([buildRequestJoinCall(VAULT)]);
    expect(guards).toBe(0);
    await signer.execute(CONTRIBUTE);
    expect(guards).toBe(1);
    await signer.privateShadow.collectToPrivate([]);
    expect(guards).toBe(2);
    expect(account.submitted).toHaveLength(3);
  });

  it("sends nothing when the funds guard fails, and keeps its error key", async () => {
    const account = new MockPrivacyAccount();
    const infra = signerFor(account, async () => {
      throw new CircleTxError("PRIVATE_INFRA_CHANGED");
    });
    await expect(infra.execute(CONTRIBUTE)).rejects.toMatchObject({ key: "PRIVATE_INFRA_CHANGED" });
    const unknown = signerFor(account, async () => {
      throw new Error("registry says otherwise");
    });
    await expect(unknown.privateShadow.collectToPrivate([1])).rejects.toMatchObject({
      key: "PRIVATE_IDENTITY_MISMATCH",
    });
    expect(account.submitted).toHaveLength(0);
  });

  it("refuses a disallowed call before the funds guard or the wallet runs", async () => {
    const account = new MockPrivacyAccount();
    let guards = 0;
    const signer = signerFor(account, async () => {
      guards += 1;
    });
    await expect(
      signer.execute([{ contractAddress: VAULT, entrypoint: "start", calldata: [] }])
    ).rejects.toMatchObject({ key: "PRIVATE_CALL_REJECTED" });
    expect(guards).toBe(0);
    expect(account.submitted).toHaveLength(0);
  });

  describe("whole-bundle check on the signing path", () => {
    const approve = buildApproveCall(TOKEN, VAULT, BigInt(5));
    const invalid: Array<[string, ContractCall[]]> = [
      ["approve alone", [approve]],
      ["zero-value marker alone", [buildClaimProofCall(TOKEN, "0x77")]],
      ["contribute without approve", [buildContributeCall(VAULT, 1)]],
      ["pay_arrears before approve", [buildPayArrearsCall(VAULT, 1), approve]],
      ["release of another round", [approve, buildContributeCall(VAULT, 1), buildReleasePayoutCall(VAULT, 2)]],
      ["two spends for one approve", [approve, buildContributeCall(VAULT, 1), buildPayArrearsCall(VAULT, 1)]],
      ["marker with a payment", [approve, buildContributeCall(VAULT, 1), buildClaimProofCall(TOKEN, "0x77")]],
      ["organizer call", [{ contractAddress: VAULT, entrypoint: "set_payout_order", calldata: [] }]],
    ];

    it.each(invalid)("refuses %s with PRIVATE_CALL_REJECTED, no funds guard and no wallet call", async (_n, calls) => {
      const account = new MockPrivacyAccount();
      let guards = 0;
      const signer = signerFor(account, async () => {
        guards += 1;
      });
      await expect(signer.execute(calls)).rejects.toMatchObject({ key: "PRIVATE_CALL_REJECTED" });
      expect(guards).toBe(0);
      expect(account.invokeCalls).toBe(0);
    });

    it("sends valid bundles unchanged: order, amount, recipient and collect policy", async () => {
      const account = new MockPrivacyAccount();
      let guards = 0;
      const signer = signerFor(account, async () => {
        guards += 1;
      });
      const bundles = [
        buildContributeMulticall({ tokenAddress: TOKEN, vaultAddress: VAULT, round: 2, contributionBaseUnits: BigInt(5), includeReleasePayout: true }),
        // The last payer's retry without release_payout, then the release in its own transaction.
        buildContributeMulticall({ tokenAddress: TOKEN, vaultAddress: VAULT, round: 2, contributionBaseUnits: BigInt(5) }),
        [buildReleasePayoutCall(VAULT, 2)],
        buildPayArrearsMulticall({ tokenAddress: TOKEN, vaultAddress: VAULT, round: 1, contributionBaseUnits: BigInt(5) }),
        [buildRequestJoinCall(VAULT), buildClaimProofCall(TOKEN, "0x77")],
      ];
      for (const calls of bundles) await signer.execute(calls);
      expect(guards).toBe(3);
      expect(account.invokeCalls).toBe(5);
      const withdraw = { type: "withdraw", token: TOKEN, amount: "0x5", recipient: SHADOW };
      expect(account.submitted.map((a) => a.map((x) => x.type))).toEqual([
        ["withdraw", "shadow_account_invoke"],
        ["withdraw", "shadow_account_invoke"],
        ["shadow_account_invoke"],
        ["withdraw", "shadow_account_invoke"],
        ["shadow_account_invoke"],
      ]);
      for (const i of [0, 1, 3]) expect(account.submitted[i][0]).toEqual(withdraw);
      account.submitted.forEach((actions, i) => {
        const invoke = actions[actions.length - 1] as Extract<STRK20_ACTION, { type: "shadow_account_invoke" }>;
        expect(invoke).toMatchObject({ dapp_name: "altinginibe", nonce: "0x2a", collect_policy: { type: "exact", amount: "0x0" } });
        expect(invoke.calls.map((c) => c.entrypoint)).toEqual(bundles[i].map((c) => c.entrypoint));
      });
    });
  });

  it("collects the pot to an open note owned by the member's own account", async () => {
    const account = new MockPrivacyAccount();
    await signerFor(account).privateShadow.collectToPrivate([2]);
    const [transfer, invoke] = account.submitted[0];
    expect(transfer).toEqual({ type: "transfer", token: TOKEN, amount: "OPEN", recipient: MAIN });
    expect(invoke).toMatchObject({ type: "shadow_account_invoke", collect_policy: { type: "all" } });
  });
});

describe("Wallet API error mapping", () => {
  it.each([
    [{ code: 113, message: "An error occurred (USER_REFUSED_OP)" }, "USER_REJECTED"],
    [{ code: 118, message: "An error occurred (NOT_REGISTERED)" }, "PRIVATE_NOT_REGISTERED"],
    [{ code: 119, message: "An error occurred (INSUFFICIENT_PRIVATE_BALANCE)" }, "PRIVATE_INSUFFICIENT_BALANCE"],
    [{ code: 120, message: "An error occurred (PRIVACY_LEAK)" }, "PRIVATE_PRIVACY_LEAK"],
    [{ code: 162, message: "An error occurred (API_VERSION_NOT_SUPPORTED)" }, "PRIVATE_WALLET_UNSUPPORTED"],
    [new Error("An error occurred (NOT_REGISTERED)"), "PRIVATE_NOT_REGISTERED"],
  ])("maps %j to %s", (err, key) => {
    expect(strk20WalletErrorKey(err)).toBe(key);
    expect(toPrivateTxError(err).key).toBe(key);
  });

  it("does not mistake other errors that merely mention a name", () => {
    expect(strk20WalletErrorKey(new Error("New vault failed the pin check: NOT_REGISTERED"))).toBeNull();
  });

  it("falls back to the contract and network mapping (proof generation runs the calls)", () => {
    expect(toPrivateTxError(new Error("Execution failed: 'ALREADY_PAID'")).key).toBe("ALREADY_PAID");
    expect(toPrivateTxError({ message: "fetch failed" }).key).toBe("NETWORK");
    expect(toPrivateTxError("???").key).toBe("UNKNOWN");
  });

  it("surfaces wallet failures from execute as CircleTxError", async () => {
    const account = new MockPrivacyAccount();
    account.failWith = { code: 119, message: "An error occurred (INSUFFICIENT_PRIVATE_BALANCE)" };
    const err = await signerFor(account)
      .execute([buildRequestJoinCall(VAULT)])
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CircleTxError);
    expect((err as CircleTxError).key).toBe("PRIVATE_INSUFFICIENT_BALANCE");
  });
});
