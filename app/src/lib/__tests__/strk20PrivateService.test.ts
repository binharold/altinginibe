import { beforeEach, describe, expect, it } from "vitest";
import type { STRK20_ACTION } from "starknet";
import { normalizeFelt } from "../chain/config";
import { CircleTxError } from "../chain/errors";
import { MemoryInviteKeyring } from "../chain/keyring";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { splitU256 } from "../contract/callBuilder";
import { handleClaim, handleRegister, type MetadataDeps } from "../metadata/handlers";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MetadataError } from "../metadata/types";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { STRK20_SEPOLIA } from "../strk20/config";
import { createShadowSigner, type Strk20WalletAccount } from "../strk20/shadowSigner";
import {
  CHAIN_ID,
  FakeChain,
  felt,
  installVault,
  roundInfoFelts,
  selector,
  signTyped,
  TEST_CONFIG,
  TOKEN,
  VAULT,
} from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const MAIN = "0x3a1a";
const SHADOW = "0x5ad0";
const COMMITMENT = "0xc0ffee";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;
const C = BigInt(1_000_000);

type Invoke = Extract<STRK20_ACTION, { type: "shadow_account_invoke" }>;

/** Stands in for Ready / Xverse: records every STRK20 action list it is asked to submit. */
class MockPrivacyWallet implements Strk20WalletAccount {
  readonly address = MAIN;
  readonly submitted: STRK20_ACTION[][] = [];
  readonly failures: unknown[] = [];
  onSubmit: (actions: STRK20_ACTION[]) => void = () => undefined;

  async strk20InvokeTransaction(actions: STRK20_ACTION[]) {
    const failure = this.failures.shift();
    if (failure) throw failure;
    this.submitted.push(actions);
    this.onSubmit(actions);
    return { transaction_hash: felt(0x7000 + this.submitted.length) };
  }

  async strk20ShadowAccountCommitment(): Promise<string> {
    return COMMITMENT;
  }
}

function invokeCalls(actions: STRK20_ACTION[]): string[] {
  const invoke = actions.find((a): a is Invoke => a.type === "shadow_account_invoke");
  return invoke ? invoke.calls.map((c) => c.entrypoint) : [];
}

describe("private mode through the circle service", () => {
  let chain: FakeChain;
  let store: MemoryMetadataStore;
  let deps: MetadataDeps;
  let wallet: MockPrivacyWallet;
  let keyring: MemoryInviteKeyring;
  let warnings: string[];
  let pending: Set<bigint>;

  function service(vault = VAULT) {
    const signer = createShadowSigner({
      account: wallet,
      binding: { vault, token: TOKEN, shadowAddress: SHADOW, nonce: "0x2a", dappName: "altinginibe" },
      commitment: COMMITMENT,
    });
    return new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: new InProcessMetadataClient(deps),
      keyring,
      now: () => NOW,
      sleep: async () => undefined,
      warn: (m) => warnings.push(m),
    });
  }

  async function register() {
    const fields = {
      name: "Our susu",
      homeTimezone: "Europe/Istanbul",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizerName: "Ada",
    };
    const td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields, issuedAt: NOW });
    await handleRegister({ vault: VAULT, ...fields, address: ORG, issuedAt: NOW, signature: signTyped(td, ORG, ORG_KEY) }, deps);
  }

  beforeEach(async () => {
    chain = new FakeChain();
    chain.timestamp = NOW;
    installVault(chain, { organizer: ORG });
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    pending = new Set([BigInt(BOB)]);
    chain.setView(VAULT, "is_pending", (cd) => (pending.has(BigInt(cd[0])) ? ["0x1"] : ["0x0"]));
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", ["0x0"]);
    store = new MemoryMetadataStore();
    deps = { config: TEST_CONFIG, rpc: chain, store, strk20: STRK20_SEPOLIA, now: () => NOW };
    wallet = new MockPrivacyWallet();
    keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, CODE);
    warnings = [];
    await register();
  });

  describe("join", () => {
    beforeEach(() => {
      // Simulates the chain effect of the join transaction: the anonymizer deploys the
      // shadow account and the vault records it as pending.
      wallet.onSubmit = () => {
        pending.add(BigInt(SHADOW));
        chain.events.push({ fromAddress: VAULT, keys: [selector("JoinRequested"), SHADOW], data: [] });
        chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", (cd) =>
          BigInt(cd[0]) === BigInt(COMMITMENT) ? [SHADOW] : ["0x0"]
        );
      };
    });

    it("sends request_join as the shadow account and never asks for a signature", async () => {
      const svc = service();
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" });
      expect(wallet.submitted).toHaveLength(1);
      expect(wallet.submitted[0].map((a) => a.type)).toEqual(["shadow_account_invoke"]);
      expect(invokeCalls(wallet.submitted[0])).toEqual(["request_join"]);
      expect(await svc.pendingPrivateClaimForTests()).toEqual({ status: "stored", attempts: 1 });
    });

    it("shows the organizer a matched pending request with a Private member name", async () => {
      const svc = service();
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" });
      await svc.pendingPrivateClaimForTests();
      const details = await svc.getCircle(VAULT);
      const member = details?.members.find((m) => BigInt(m.address) === BigInt(SHADOW));
      expect(member).toMatchObject({
        status: "pending",
        displayName: "Zeynep",
        nameVerified: false,
        nameSource: "private",
        claimMatched: true,
      });
    });

    it("never sends the member's main wallet address to the metadata server", async () => {
      const svc = service();
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" });
      await svc.pendingPrivateClaimForTests();
      const record = await store.get(normalizeFelt(VAULT));
      expect(JSON.stringify(record)).not.toContain(MAIN.slice(2));
    });

    it("refuses a name another member already holds before anything is sent", async () => {
      const td = buildCircleActionTypedData({
        chainId: CHAIN_ID,
        action: "claim",
        vault: normalizeFelt(VAULT),
        fields: { displayName: "Bob", inviteCodeHash: await sha256Hex(CODE) },
        issuedAt: NOW,
      });
      await handleClaim(VAULT, { inviteCode: CODE, address: BOB, displayName: "Bob", issuedAt: NOW, signature: signTyped(td, BOB, BOB_KEY) }, deps);
      const err = await service()
        .requestJoin(VAULT, { address: SHADOW, displayName: "bob" })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(MetadataError);
      expect((err as MetadataError).code).toBe("NAME_TAKEN");
      expect(wallet.submitted).toHaveLength(0);
    });

    it("retries the claim while the server does not see the join yet, without failing the join", async () => {
      wallet.onSubmit = () => {
        chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", (cd) =>
          BigInt(cd[0]) === BigInt(COMMITMENT) ? [SHADOW] : ["0x0"]
        );
        // The vault shows the request only from the second claim attempt on.
        let reads = 0;
        chain.setView(VAULT, "is_pending", (cd) => {
          if (BigInt(cd[0]) !== BigInt(SHADOW)) return pending.has(BigInt(cd[0])) ? ["0x1"] : ["0x0"];
          reads += 1;
          return reads > 1 ? ["0x1"] : ["0x0"];
        });
      };
      const svc = service();
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" });
      expect(await svc.pendingPrivateClaimForTests()).toEqual({ status: "stored", attempts: 2 });
    });

    it("logs a failed claim without the name or the invite code", async () => {
      wallet.onSubmit = () => undefined; // the anonymizer never shows the account
      const svc = service();
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" });
      const outcome = await svc.pendingPrivateClaimForTests();
      expect(outcome).toMatchObject({ status: "failed", httpStatus: 403 });
      expect(warnings.join(" ")).not.toContain("Zeynep");
      expect(warnings.join(" ")).not.toContain(CODE);
    });

    it("refuses to join another circle with this circle's identity", async () => {
      await expect(
        service("0x7a018").requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" })
      ).rejects.toMatchObject({ key: "WRONG_ACCOUNT" });
      expect(wallet.submitted).toHaveLength(0);
    });
  });

  describe("contribution", () => {
    beforeEach(() => {
      installVault(chain, {
        organizer: ORG,
        phase: 1,
        contribution: C,
        roster: [ORG, SHADOW],
        size: 2,
        currentRound: 1,
      });
      chain.setView(
        VAULT,
        "round_info",
        roundInfoFelts({ recipient: ORG, requiredPayers: 1, payers: 0, total: BigInt(0) })
      );
    });

    it("funds exactly one contribution from the shielded balance and keeps the last payer's release", async () => {
      await service().payContribution(VAULT, 1, SHADOW);
      const [withdraw, invoke] = wallet.submitted[0];
      expect(withdraw).toEqual({ type: "withdraw", token: TOKEN, amount: felt(C), recipient: SHADOW });
      expect(invokeCalls([invoke])).toEqual(["approve", "contribute", "release_payout"]);
      expect((invoke as Invoke).calls[0].calldata).toEqual([VAULT, ...splitU256(C)]);
      expect((invoke as Invoke).collect_policy).toEqual({ type: "exact", amount: "0x0" });
    });

    it("retries without release_payout when the bundled release fails at proving", async () => {
      wallet.failures.push(new Error("Execution failed: 'TOKEN_FAILED'"));
      const result = await service().payContribution(VAULT, 1, SHADOW);
      expect(result.calls.map((c) => c.entrypoint)).toEqual(["approve", "contribute"]);
      expect(wallet.submitted).toHaveLength(1);
      expect(wallet.submitted[0][0]).toMatchObject({ type: "withdraw", amount: felt(C) });
      expect(invokeCalls(wallet.submitted[0])).toEqual(["approve", "contribute"]);
    });

    it("does not prompt again when the private balance is too low", async () => {
      wallet.failures.push({ code: 119, message: "An error occurred (INSUFFICIENT_PRIVATE_BALANCE)" });
      const err = await service()
        .payContribution(VAULT, 1, SHADOW)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CircleTxError);
      expect((err as CircleTxError).key).toBe("PRIVATE_INSUFFICIENT_BALANCE");
      expect(wallet.submitted).toHaveLength(0);
    });

    it("keeps a wallet rejection a rejection", async () => {
      wallet.failures.push({ code: 113, message: "An error occurred (USER_REFUSED_OP)" });
      await expect(service().payContribution(VAULT, 1, SHADOW)).rejects.toMatchObject({ key: "USER_REJECTED" });
      expect(wallet.submitted).toHaveLength(0);
    });

    it("confirms the order without moving any funds", async () => {
      installVault(chain, { organizer: ORG, roster: [ORG, SHADOW], orderVersion: 3 });
      await service().confirmOrder(VAULT, SHADOW, 3);
      expect(wallet.submitted[0].map((a) => a.type)).toEqual(["shadow_account_invoke"]);
      expect(invokeCalls(wallet.submitted[0])).toEqual(["confirm_order"]);
    });
  });

  describe("return the pot to the private balance", () => {
    beforeEach(() => {
      installVault(chain, {
        organizer: ORG,
        phase: 1,
        contribution: C,
        roster: [ORG, SHADOW],
        size: 2,
        currentRound: 2,
      });
      chain.setView(VAULT, "round_info", (cd) =>
        Number(cd[0]) === 1
          ? roundInfoFelts({ recipient: SHADOW, requiredPayers: 1, payers: 1, total: C, settled: true, payoutOwed: C })
          : roundInfoFelts({ recipient: ORG, requiredPayers: 1, payers: 0, total: BigInt(0) })
      );
      chain.setView(TOKEN, "balance_of", ["0x0", "0x0"]);
    });

    it("releases the owed pot and collects it into one open note for the member's own account", async () => {
      await service().returnPotToPrivate(VAULT);
      const [transfer, invoke] = wallet.submitted[0];
      expect(transfer).toEqual({ type: "transfer", token: TOKEN, amount: "OPEN", recipient: MAIN });
      expect(invokeCalls([invoke])).toEqual(["release_payout"]);
      expect((invoke as Invoke).calls[0].calldata).toEqual(["1"]);
      expect((invoke as Invoke).collect_policy).toEqual({ type: "all" });
    });

    it("collects a pot that was already released by the last payer", async () => {
      chain.setView(VAULT, "round_info", () =>
        roundInfoFelts({ recipient: SHADOW, requiredPayers: 1, payers: 1, total: C, settled: true, payoutOwed: BigInt(0) })
      );
      chain.setView(TOKEN, "balance_of", [felt(C), "0x0"]);
      await service().returnPotToPrivate(VAULT);
      expect(invokeCalls(wallet.submitted[0])).toEqual(["transfer"]);
    });

    it("refuses when there is nothing to collect, before asking the wallet", async () => {
      chain.setView(VAULT, "round_info", () =>
        roundInfoFelts({ recipient: ORG, requiredPayers: 1, payers: 0, total: BigInt(0) })
      );
      await expect(service().returnPotToPrivate(VAULT)).rejects.toMatchObject({ key: "NOTHING_OWED" });
      expect(wallet.submitted).toHaveLength(0);
    });

    it("needs this circle's private identity", async () => {
      await expect(service("0x7a018").returnPotToPrivate(VAULT)).rejects.toMatchObject({
        key: "WRONG_ACCOUNT",
      });
    });
  });
});
