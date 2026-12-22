import { beforeEach, describe, expect, it } from "vitest";
import type { STRK20_ACTION } from "starknet";
import { normalizeFelt } from "../chain/config";
import { CircleTxError } from "../chain/errors";
import { MemoryInviteKeyring } from "../chain/keyring";
import {
  MemoryDisplayNameStore,
  PRIVATE_CLAIM_DELAYS_MS,
  StarknetCircleService,
} from "../chain/starknetCircleService";
import { splitU256 } from "../contract/callBuilder";
import { handleClaim, handleRegister, type MetadataDeps } from "../metadata/handlers";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MetadataError, type CircleMetadataClient } from "../metadata/types";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { claimProofTarget } from "../strk20/claimProof";
import { STRK20_SEPOLIA } from "../strk20/config";
import { MemoryPrivateClaimStore } from "../strk20/pendingClaims";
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
import { installAnonymizer, joinReceipt } from "./strk20Fixtures";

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
  onSubmit: (actions: STRK20_ACTION[], hash: string) => void = () => undefined;

  async strk20InvokeTransaction(actions: STRK20_ACTION[]) {
    const failure = this.failures.shift();
    if (failure) throw failure;
    this.submitted.push(actions);
    const hash = felt(0x7000 + this.submitted.length);
    this.onSubmit(actions, hash);
    return { transaction_hash: hash };
  }

  async strk20ShadowAccountCommitment(): Promise<string> {
    return COMMITMENT;
  }
}

function invokeCalls(actions: STRK20_ACTION[]): string[] {
  const invoke = actions.find((a): a is Invoke => a.type === "shadow_account_invoke");
  return invoke ? invoke.calls.map((c) => c.entrypoint) : [];
}

/** Target of the zero-value claim-proof marker in a join bundle, or null. */
function markerTarget(actions: STRK20_ACTION[]): string | null {
  const invoke = actions.find((a): a is Invoke => a.type === "shadow_account_invoke");
  const marker = invoke?.calls.find((c) => c.entrypoint === "transfer");
  return marker ? String((marker.calldata as string[])[0]) : null;
}

describe("private mode through the circle service", () => {
  let chain: FakeChain;
  let store: MemoryMetadataStore;
  let deps: MetadataDeps;
  let wallet: MockPrivacyWallet;
  let keyring: MemoryInviteKeyring;
  let warnings: string[];
  let pending: Set<bigint>;
  let claims: MemoryPrivateClaimStore;
  let names: MemoryDisplayNameStore;
  let sleeps: number[];

  function service(
    vault = VAULT,
    beforeFundsMove?: () => Promise<void>,
    metadata: CircleMetadataClient = new InProcessMetadataClient(deps)
  ) {
    const signer = createShadowSigner({
      account: wallet,
      binding: { vault, token: TOKEN, shadowAddress: SHADOW, nonce: "0x2a", dappName: "altinginibe" },
      commitment: COMMITMENT,
      beforeFundsMove,
    });
    // This test's own list: a detached claim from an earlier test that is still retrying (slow
    // WebCrypto under CI load) must never write into a later test's list (CI saw [12000, 25000]
    // leak into "retries the claim while the server does not see the join yet").
    const ownSleeps = sleeps;
    return new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata,
      keyring,
      now: () => NOW,
      sleep: async (ms) => {
        ownSleeps.push(ms);
      },
      warn: (m) => warnings.push(m),
      privateClaims: claims,
      displayNames: names,
    });
  }

  /**
   * The chain effect of a private join transaction: the anonymizer deploys the shadow
   * account, the vault records it as pending, and the receipt carries JoinRequested plus
   * whatever zero-value marker the bundle contained.
   */
  function applyJoin(actions: STRK20_ACTION[], hash: string, opts: { visible?: boolean } = {}) {
    if (opts.visible !== false) pending.add(BigInt(SHADOW));
    chain.events.push({
      fromAddress: VAULT,
      keys: [selector("JoinRequested"), SHADOW],
      data: [],
      transactionHash: hash,
    });
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", (cd) =>
      BigInt(cd[0]) === BigInt(COMMITMENT) ? [SHADOW] : ["0x0"]
    );
    const target = markerTarget(actions);
    chain.receipts.set(
      hash,
      joinReceipt({ hash, vault: VAULT, token: TOKEN, member: SHADOW, markers: target ? [{ to: target }] : [] })
    );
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
    installAnonymizer(chain);
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", ["0x0"]);
    store = new MemoryMetadataStore();
    deps = { config: TEST_CONFIG, rpc: chain, store, strk20: STRK20_SEPOLIA, now: () => NOW };
    wallet = new MockPrivacyWallet();
    keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, CODE);
    warnings = [];
    claims = new MemoryPrivateClaimStore();
    names = new MemoryDisplayNameStore();
    sleeps = [];
    await register();
  });

  describe("revision checks for concurrent pending claims", () => {
    it.each(["stored", "proof", "conflict", "retry"])(
      "keeps a replacement claim after a delayed %s result",
      async (result) => {
        const sent = Promise.withResolvers<void>();
        const ack = Promise.withResolvers<void>();
        const client = new InProcessMetadataClient(deps);
        let requests = 0;
        client.privateClaim = async () => {
          requests++;
          sent.resolve();
          await ack.promise;
          if (result !== "stored") {
            throw new MetadataError(result === "conflict" ? 409 : result === "proof" ? 422 : 503, "Test");
          }
        };
        const svc = service(VAULT, undefined, client);
        const entry = {
          vault: VAULT,
          address: SHADOW,
          displayName: "Example",
          claimSecret: "0x111",
          joinTx: "0x1a",
          createdAt: NOW,
        };
        const replacement = {
          ...entry,
          displayName: "Replacement",
          claimSecret: "0x222",
          joinTx: "0x2b",
          createdAt: NOW + 1,
        };
        claims.put(entry);
        const prior = svc.submitPendingPrivateClaim(VAULT, SHADOW, COMMITMENT, [0, 5_000]);
        await sent.promise;
        claims.put(replacement);
        ack.resolve();
        expect(await prior).toEqual({ status: "failed", attempts: 1, reason: "noPending" });
        expect(claims.get(VAULT, SHADOW)).toEqual(replacement);
        expect(requests).toBe(1);
        expect(sleeps).toEqual([]);
        expect(wallet.submitted).toHaveLength(0);
        expect(warnings).toHaveLength(0);
      }
    );

    it("preserves #41-style unconfirmed HTTP 200 handling when unchanged and when replaced", async () => {
      const client = new InProcessMetadataClient(deps);
      let requests = 0;
      client.privateClaim = async () => {
        requests++;
        throw new MetadataError(200, "Private claim was not confirmed by the server.");
      };
      const svc = service(VAULT, undefined, client);
      const entry = {
        vault: VAULT,
        address: SHADOW,
        displayName: "Example",
        claimSecret: "0x111",
        joinTx: "0x1a",
        createdAt: NOW,
      };
      claims.put(entry);
      expect(await svc.submitPendingPrivateClaim(VAULT, SHADOW, COMMITMENT, [0, 5_000])).toEqual({
        status: "failed",
        attempts: 1,
        reason: "http",
        httpStatus: 200,
      });
      expect(claims.get(VAULT, SHADOW)).toEqual(entry);
      expect(requests).toBe(1);
      expect(wallet.submitted).toHaveLength(0);

      warnings = [];
      const sent = Promise.withResolvers<void>();
      const ack = Promise.withResolvers<void>();
      requests = 0;
      client.privateClaim = async () => {
        requests++;
        sent.resolve();
        await ack.promise;
        throw new MetadataError(200, "Private claim was not confirmed by the server.");
      };
      const replacement = {
        ...entry,
        displayName: "Replacement",
        claimSecret: "0x222",
        joinTx: "0x2b",
        createdAt: NOW + 1,
      };
      const prior = svc.submitPendingPrivateClaim(VAULT, SHADOW, COMMITMENT, [0, 5_000]);
      await sent.promise;
      claims.put(replacement);
      ack.resolve();
      expect(await prior).toEqual({ status: "failed", attempts: 1, reason: "noPending" });
      expect(claims.get(VAULT, SHADOW)).toEqual(replacement);
      expect(requests).toBe(1);
      expect(wallet.submitted).toHaveLength(0);
      expect(warnings).toHaveLength(0);
    });

    it("keeps a replacement claim when the slot changes during receipt lookup", async () => {
      const receiptStarted = Promise.withResolvers<void>();
      const releaseReceipt = Promise.withResolvers<void>();
      const client = new InProcessMetadataClient(deps);
      let requests = 0;
      client.privateClaim = async () => {
        requests++;
      };
      const entry = {
        vault: VAULT,
        address: SHADOW,
        displayName: "Example",
        claimSecret: "0x111",
        joinTx: null,
        createdAt: NOW,
      };
      const replacement = {
        ...entry,
        displayName: "Replacement",
        claimSecret: "0x222",
        joinTx: null,
        createdAt: NOW + 1,
      };
      claims.put(entry);
      applyJoin(
        [
          {
            type: "shadow_account_invoke",
            dapp_name: "altinginibe",
            nonce: "0x2a",
            calls: [
              { contractAddress: VAULT, entrypoint: "request_join", calldata: [] },
              { contractAddress: TOKEN, entrypoint: "transfer", calldata: [claimProofTarget("0x999"), "0", "0"] },
            ],
            collect_policy: { type: "exact", amount: "0x0" },
          },
        ],
        "0x5150"
      );
      applyJoin(
        [
          {
            type: "shadow_account_invoke",
            dapp_name: "altinginibe",
            nonce: "0x2a",
            calls: [
              { contractAddress: VAULT, entrypoint: "request_join", calldata: [] },
              { contractAddress: TOKEN, entrypoint: "transfer", calldata: [claimProofTarget(entry.claimSecret), "0", "0"] },
            ],
            collect_policy: { type: "exact", amount: "0x0" },
          },
        ],
        "0x5151"
      );
      let receiptReads = 0;
      const getReceipt = chain.getTransactionReceipt.bind(chain);
      chain.getTransactionReceipt = async (hash) => {
        receiptReads++;
        receiptStarted.resolve();
        await releaseReceipt.promise;
        return getReceipt(hash);
      };
      const svc = service(VAULT, undefined, client);
      const prior = svc.submitPendingPrivateClaim(VAULT, SHADOW, COMMITMENT, [0, 0]);
      await receiptStarted.promise;
      claims.put(replacement);
      releaseReceipt.resolve();
      expect(await prior).toEqual({ status: "failed", attempts: 0, reason: "noPending" });
      expect(claims.get(VAULT, SHADOW)).toEqual(replacement);
      expect(requests).toBe(0);
      expect(receiptReads).toBe(1);
      expect(wallet.submitted).toHaveLength(0);
      expect(warnings).toHaveLength(0);
    });

    it("returns noPending without warning when receipt lookup throws after slot replacement", async () => {
      const receiptStarted = Promise.withResolvers<void>();
      const releaseReceipt = Promise.withResolvers<void>();
      const client = new InProcessMetadataClient(deps);
      let requests = 0;
      client.privateClaim = async () => {
        requests++;
      };
      const entry = {
        vault: VAULT,
        address: SHADOW,
        displayName: "Example",
        claimSecret: "0x111",
        joinTx: null,
        createdAt: NOW,
      };
      const replacement = {
        ...entry,
        displayName: "Replacement",
        claimSecret: "0x222",
        joinTx: null,
        createdAt: NOW + 1,
      };
      claims.put(entry);
      chain.events.push({
        fromAddress: VAULT,
        keys: [selector("JoinRequested"), SHADOW],
        data: [],
        transactionHash: "0x5151",
      });
      let receiptReads = 0;
      chain.getTransactionReceipt = async () => {
        receiptReads++;
        receiptStarted.resolve();
        await releaseReceipt.promise;
        throw new Error("RPC unavailable");
      };
      const svc = service(VAULT, undefined, client);
      const prior = svc.submitPendingPrivateClaim(VAULT, SHADOW, COMMITMENT, [0, 0]);
      await receiptStarted.promise;
      claims.put(replacement);
      releaseReceipt.resolve();
      expect(await prior).toEqual({ status: "failed", attempts: 0, reason: "noPending" });
      expect(claims.get(VAULT, SHADOW)).toEqual(replacement);
      expect(requests).toBe(0);
      expect(receiptReads).toBe(1);
      expect(wallet.submitted).toHaveLength(0);
      expect(warnings).toHaveLength(0);
    });

    it("stops a superseded retry during backoff sleep when the member renames the claim", async () => {
      const sleepStarted = Promise.withResolvers<void>();
      const releaseSleep = Promise.withResolvers<void>();
      const client = new InProcessMetadataClient(deps);
      let requests = 0;
      const seenNames: string[] = [];
      client.privateClaim = async (vault, body) => {
        requests++;
        seenNames.push(body.displayName);
        if (body.displayName === "OldName") {
          throw new MetadataError(503, "Temporary outage");
        }
        await store.update(normalizeFelt(vault), (current) => {
          if (!current) return { record: null, result: undefined };
          return {
            record: {
              ...current,
              claims: {
                ...current.claims,
                [normalizeFelt(body.address)]: {
                  address: normalizeFelt(body.address),
                  displayName: body.displayName,
                  verified: false,
                  source: "private",
                  claimedAt: NOW,
                },
              },
            },
            result: undefined,
          };
        });
      };
      const signer = createShadowSigner({
        account: wallet,
        binding: { vault: VAULT, token: TOKEN, shadowAddress: SHADOW, nonce: "0x2a", dappName: "altinginibe" },
        commitment: COMMITMENT,
      });
      const svc = new StarknetCircleService({
        config: TEST_CONFIG,
        rpc: chain,
        getSigner: () => signer,
        metadata: client,
        keyring,
        now: () => NOW,
        sleep: async (ms) => {
          sleeps.push(ms);
          sleepStarted.resolve();
          await releaseSleep.promise;
        },
        warn: (m) => warnings.push(m),
        privateClaims: claims,
        displayNames: names,
      });
      claims.put({
        vault: VAULT,
        address: SHADOW,
        displayName: "OldName",
        claimSecret: "0x111",
        joinTx: "0x1a",
        createdAt: NOW,
      });
      const prior = svc.submitPendingPrivateClaim(VAULT, SHADOW, COMMITMENT, [0, 5_000]);
      await sleepStarted.promise;
      expect(await svc.retryPrivateClaim(VAULT, "NewName", [0])).toEqual({ status: "stored", attempts: 1 });
      releaseSleep.resolve();
      expect(await prior).toEqual({ status: "failed", attempts: 1, reason: "noPending" });
      expect(requests).toBe(2);
      expect(seenNames).toEqual(["OldName", "NewName"]);
      expect(claims.get(VAULT, SHADOW)).toBeNull();
      expect((await store.get(normalizeFelt(VAULT)))?.claims[normalizeFelt(SHADOW)]?.displayName).toBe("NewName");
      expect(wallet.submitted).toHaveLength(0);
    });

    it("keeps the replacement claim when the member refuses a join in the wallet", async () => {
      const promptOpen = Promise.withResolvers<void>();
      const releasePrompt = Promise.withResolvers<void>();
      const replacement = {
        vault: VAULT,
        address: SHADOW,
        displayName: "Replacement",
        claimSecret: "0x222",
        joinTx: "0x2b",
        createdAt: NOW + 1,
      };
      wallet.strk20InvokeTransaction = async () => {
        promptOpen.resolve();
        await releasePrompt.promise;
        throw { code: 113, message: "An error occurred (USER_REFUSED_OP)" };
      };
      const svc = service();
      const attempt = svc.requestJoin(VAULT, { address: SHADOW, displayName: "Example" });
      await promptOpen.promise;
      claims.put(replacement);
      releasePrompt.resolve();
      await expect(attempt).rejects.toMatchObject({ key: "USER_REJECTED" });
      expect(claims.get(VAULT, SHADOW)).toEqual(replacement);
      expect(wallet.submitted).toHaveLength(0);
    });

    it("does not overwrite a replacement claim or start a stale claim when a join succeeds", async () => {
      const promptOpen = Promise.withResolvers<void>();
      const releasePrompt = Promise.withResolvers<void>();
      const replacement = {
        vault: VAULT,
        address: SHADOW,
        displayName: "Replacement",
        claimSecret: "0x222",
        joinTx: "0x2b",
        createdAt: NOW + 1,
      };
      const origSubmit = wallet.strk20InvokeTransaction.bind(wallet);
      wallet.onSubmit = (actions, hash) => applyJoin(actions, hash);
      wallet.strk20InvokeTransaction = async (actions) => {
        promptOpen.resolve();
        await releasePrompt.promise;
        return origSubmit(actions);
      };
      const svc = service();
      const attempt = svc.requestJoin(VAULT, { address: SHADOW, displayName: "Example" });
      await promptOpen.promise;
      claims.put(replacement);
      releasePrompt.resolve();
      await attempt;
      expect(claims.get(VAULT, SHADOW)).toEqual(replacement);
      expect(svc.pendingPrivateClaimForTests()).toBeNull();
      expect(wallet.submitted).toHaveLength(1);
    });

    it("rejects privateRequestJoin when a pending claim appears during the name check", async () => {
      const viewStarted = Promise.withResolvers<void>();
      const releaseView = Promise.withResolvers<void>();
      const client = new InProcessMetadataClient(deps);
      const origView = client.view.bind(client);
      client.view = async (vault, code) => {
        viewStarted.resolve();
        await releaseView.promise;
        return origView(vault, code);
      };
      const replacement = {
        vault: VAULT,
        address: SHADOW,
        displayName: "Replacement",
        claimSecret: "0x222",
        joinTx: "0x2b",
        createdAt: NOW + 1,
      };
      const svc = service(VAULT, undefined, client);
      const attempt = svc.requestJoin(VAULT, { address: SHADOW, displayName: "Example" });
      await viewStarted.promise;
      claims.put(replacement);
      releaseView.resolve();
      await expect(attempt).rejects.toMatchObject({ key: "PRIVATE_CALL_REJECTED" });
      expect(claims.get(VAULT, SHADOW)).toEqual(replacement);
      expect(wallet.submitted).toHaveLength(0);
    });

    it("leaves a replacement claim untouched when alreadyJoined check finishes after slot change", async () => {
      const checkStarted = Promise.withResolvers<void>();
      const releaseCheck = Promise.withResolvers<void>();
      pending.add(BigInt(SHADOW));
      claims.put({
        vault: VAULT,
        address: SHADOW,
        displayName: "Example",
        claimSecret: "0x111",
        joinTx: null,
        createdAt: NOW,
      });
      const replacement = {
        vault: VAULT,
        address: SHADOW,
        displayName: "Replacement",
        claimSecret: "0x222",
        joinTx: "0x2b",
        createdAt: NOW + 1,
      };
      const origCall = chain.callContract.bind(chain);
      chain.callContract = async (call) => {
        if (call.entrypoint === "is_pending") {
          checkStarted.resolve();
          await releaseCheck.promise;
        }
        return origCall(call);
      };
      const svc = service();
      const attempt = svc.requestJoin(VAULT, { address: SHADOW, displayName: "Updated" });
      await checkStarted.promise;
      claims.put(replacement);
      releaseCheck.resolve();
      await attempt;
      expect(claims.get(VAULT, SHADOW)).toEqual(replacement);
      expect(svc.pendingPrivateClaimForTests()).toBeNull();
      expect(wallet.submitted).toHaveLength(0);
    });

    it("still deletes a matching pending claim on definitive 409 exists", async () => {
      const client = new InProcessMetadataClient(deps);
      client.privateClaim = async () => {
        throw new MetadataError(409, "Already stored");
      };
      claims.put({
        vault: VAULT,
        address: SHADOW,
        displayName: "Example",
        claimSecret: "0x111",
        joinTx: "0x1a",
        createdAt: NOW,
      });
      const svc = service(VAULT, undefined, client);
      expect(await svc.submitPendingPrivateClaim(VAULT, SHADOW, COMMITMENT, [0, 0])).toEqual({
        status: "failed",
        attempts: 1,
        reason: "exists",
        httpStatus: 409,
      });
      expect(claims.get(VAULT, SHADOW)).toBeNull();
      expect(wallet.submitted).toHaveLength(0);
    });
  });

  describe("join", () => {
    beforeEach(() => {
      wallet.onSubmit = (actions, hash) => applyJoin(actions, hash);
    });

    it("sends request_join plus a zero-value claim proof as the shadow account, never a signature", async () => {
      const svc = service();
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" });
      expect(wallet.submitted).toHaveLength(1);
      expect(wallet.submitted[0].map((a) => a.type)).toEqual(["shadow_account_invoke"]);
      expect(invokeCalls(wallet.submitted[0])).toEqual(["request_join", "transfer"]);
      const invoke = wallet.submitted[0][0] as Invoke;
      expect(invoke.calls[1]).toMatchObject({ contractAddress: TOKEN, calldata: [markerTarget(wallet.submitted[0]), "0", "0"] });
      // O4: the first claim attempt goes out at once, right after the join receipt.
      expect(await svc.pendingPrivateClaimForTests()).toEqual({ status: "stored", attempts: 1 });
      expect(sleeps).toEqual([]);
      // Stored: nothing about the claim stays on the device.
      expect(claims.get(VAULT, SHADOW)).toBeNull();
      expect(svc.pendingPrivateClaim(VAULT, SHADOW)).toBeNull();
    });

    it("never writes the private name next to the shadow address in the device name store", async () => {
      const svc = service();
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" });
      await svc.pendingPrivateClaimForTests();
      expect(names.get(VAULT, SHADOW)).toBeNull();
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
      expect(claims.get(VAULT, SHADOW)).toBeNull();
    });

    it("Bulgu 3: a rejected applicant's stale name does not block the private join; the server releases it", async () => {
      const td = buildCircleActionTypedData({
        chainId: CHAIN_ID,
        action: "claim",
        vault: normalizeFelt(VAULT),
        fields: { displayName: "Bob", inviteCodeHash: await sha256Hex(CODE) },
        issuedAt: NOW,
      });
      const bob = { inviteCode: CODE, address: BOB, displayName: "Bob", issuedAt: NOW, signature: signTyped(td, BOB, BOB_KEY) };
      expect(await handleClaim(VAULT, bob, deps)).toEqual({ status: 200, body: { verified: true } });
      pending.delete(BigInt(BOB)); // the organizer rejected Bob
      const svc = service();
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "bob" });
      expect(wallet.submitted).toHaveLength(1);
      expect(await svc.pendingPrivateClaimForTests()).toEqual({ status: "stored", attempts: 1 });
      const record = await store.get(normalizeFelt(VAULT));
      expect(record?.claims[normalizeFelt(BOB)]).toBeUndefined();
      expect(record?.claims[normalizeFelt(SHADOW)]).toMatchObject({ displayName: "bob", source: "private" });
    });

    it("leave, navigate, join again: the identity's earlier name is released before the new join", async () => {
      const first = service();
      await first.requestJoin(VAULT, { address: SHADOW, displayName: "Quiet Heron" });
      expect(await first.pendingPrivateClaimForTests()).toEqual({ status: "stored", attempts: 1 });
      const firstJoin = normalizeFelt(felt(0x7001));
      // The member leaves while Forming and leaves the page at once: the detached release
      // after the leave never runs, so the earlier name is still stored.
      pending.delete(BigInt(SHADOW));
      expect((await store.get(normalizeFelt(VAULT)))?.claims[normalizeFelt(SHADOW)]).toMatchObject({
        displayName: "Quiet Heron",
      });

      const second = service(); // a new page, same private identity
      await second.requestJoin(VAULT, { address: SHADOW, displayName: "Gentle Lynx" });
      expect(wallet.submitted).toHaveLength(2);
      expect(await second.pendingPrivateClaimForTests()).toEqual({ status: "stored", attempts: 1 });
      const record = await store.get(normalizeFelt(VAULT));
      expect(record?.claims[normalizeFelt(SHADOW)]).toMatchObject({ displayName: "Gentle Lynx", source: "private" });
      // The earlier join's proof stays spent: it can never bring the first name back.
      expect(Object.keys(record?.spentPrivateProofTxs ?? {})).toContain(firstJoin);
      expect(warnings).toEqual([]);
    });

    it("does not release the earlier name of an identity the chain still links", async () => {
      const first = service();
      await first.requestJoin(VAULT, { address: SHADOW, displayName: "Quiet Heron" });
      expect(await first.pendingPrivateClaimForTests()).toEqual({ status: "stored", attempts: 1 });
      // Still pending (joined from another device meanwhile): the server keeps the name.
      const before = await store.get(normalizeFelt(VAULT));
      const second = service();
      await second.requestJoin(VAULT, { address: SHADOW, displayName: "Gentle Lynx" }).catch(() => null);
      const record = await store.get(normalizeFelt(VAULT));
      expect(record?.claims[normalizeFelt(SHADOW)]).toEqual(before?.claims[normalizeFelt(SHADOW)]);
    });

    it("Bulgu 3: the organizer's name still blocks before anything is sent", async () => {
      const err = await service()
        .requestJoin(VAULT, { address: SHADOW, displayName: "ada" })
        .catch((e: unknown) => e);
      expect((err as MetadataError).code).toBe("NAME_TAKEN");
      expect(wallet.submitted).toHaveLength(0);
    });

    it("retries the claim while the server does not see the join yet, without failing the join", async () => {
      // The metadata server's node finds the join receipt only from the second attempt on.
      let receiptReads = 0;
      const receiptOf = chain.getTransactionReceipt.bind(chain);
      chain.getTransactionReceipt = async (hash) => {
        receiptReads += 1;
        return receiptReads > 1 ? receiptOf(hash) : null;
      };
      const svc = service();
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" });
      expect(await svc.pendingPrivateClaimForTests()).toEqual({ status: "stored", attempts: 2 });
      expect(sleeps).toEqual([PRIVATE_CLAIM_DELAYS_MS[1]]);
    });

    it("waits for the Retry-After window before retrying a private claim", async () => {
      const client = new InProcessMetadataClient(deps);
      const privateClaim = client.privateClaim.bind(client);
      let attempts = 0;
      client.privateClaim = (vault, body) => {
        if (++attempts === 1) return Promise.reject(new MetadataError(429, "Rate limited", undefined, 45));
        return privateClaim(vault, body);
      };
      const svc = service(VAULT, undefined, client);
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" });
      expect(await svc.pendingPrivateClaimForTests()).toEqual({ status: "stored", attempts: 2 });
      expect(sleeps).toHaveLength(1);
      expect(sleeps[0]).toBeGreaterThanOrEqual(45000);
      expect(sleeps[0]).toBeLessThan(46000);
    });

    it("logs a failed claim without the name, the secret or the invite code, and keeps it for Save my name", async () => {
      wallet.onSubmit = () => undefined; // the anonymizer never shows the account
      const svc = service();
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" });
      const outcome = await svc.pendingPrivateClaimForTests();
      expect(outcome).toMatchObject({ status: "failed", httpStatus: 403, attempts: PRIVATE_CLAIM_DELAYS_MS.length });
      const entry = claims.get(VAULT, SHADOW);
      expect(entry).toMatchObject({ displayName: "Zeynep", joinTx: felt(0x7001) });
      const log = warnings.join(" ");
      expect(log).not.toContain("Zeynep");
      expect(log).not.toContain(CODE);
      expect(log).not.toContain(entry!.claimSecret.slice(2));
      expect(svc.pendingPrivateClaim(VAULT, SHADOW)).toEqual({ displayName: "Zeynep", inFlight: false });
    });

    it("Save my name stores the pending claim later, without a new transaction or wallet prompt", async () => {
      wallet.onSubmit = (actions, hash) => applyJoin(actions, hash, { visible: false });
      const svc = service();
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" });
      expect(await svc.pendingPrivateClaimForTests()).toMatchObject({ status: "failed", httpStatus: 403 });
      pending.add(BigInt(SHADOW)); // the join became visible
      expect(await svc.retryPrivateClaim(VAULT)).toEqual({ status: "stored", attempts: 1 });
      expect(wallet.submitted).toHaveLength(1);
      expect(claims.get(VAULT, SHADOW)).toBeNull();
      expect((await store.get(normalizeFelt(VAULT)))?.claims[normalizeFelt(SHADOW)]).toMatchObject({
        displayName: "Zeynep",
        source: "private",
      });
    });

    it("keeps the claim on NAME_TAKEN so the member can save another name", async () => {
      // Bob's verified "Zeynep" exists, but the member's device read the list before it
      // (stale view), so the join goes ahead and the claim then meets NAME_TAKEN.
      const td = buildCircleActionTypedData({
        chainId: CHAIN_ID,
        action: "claim",
        vault: normalizeFelt(VAULT),
        fields: { displayName: "Zeynep", inviteCodeHash: await sha256Hex(CODE) },
        issuedAt: NOW,
      });
      await handleClaim(
        VAULT,
        { inviteCode: CODE, address: BOB, displayName: "Zeynep", issuedAt: NOW, signature: signTyped(td, BOB, BOB_KEY) },
        deps
      );
      const client = new InProcessMetadataClient(deps);
      const staleList: CircleMetadataClient = {
        register: (body) => client.register(body),
        claim: (vault, body) => client.claim(vault, body),
        addInviteCode: (vault, body) => client.addInviteCode(vault, body),
        privateClaim: (vault, body) => client.privateClaim(vault, body),
        view: async (vault, code) => {
          const view = await client.view(vault, code);
          return view ? { ...view, claims: [] } : view;
        },
      };
      const svc = service(VAULT, undefined, staleList);
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" });
      expect(await svc.pendingPrivateClaimForTests()).toMatchObject({ status: "failed", reason: "nameTaken", attempts: 1 });
      expect(claims.get(VAULT, SHADOW)).toMatchObject({ displayName: "Zeynep" });
      expect(await svc.retryPrivateClaim(VAULT, "Zeynep K.")).toEqual({ status: "stored", attempts: 1 });
      expect(claims.get(VAULT, SHADOW)).toBeNull();
      expect(wallet.submitted).toHaveLength(1);
    });

    it("deletes the pending claim when the server refuses the proof for good", async () => {
      const svc = service();
      claims.put({
        vault: VAULT,
        address: SHADOW,
        displayName: "Zeynep",
        claimSecret: "0x1234",
        joinTx: "0x99",
        createdAt: NOW,
      });
      pending.add(BigInt(SHADOW));
      chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", (cd) =>
        BigInt(cd[0]) === BigInt(COMMITMENT) ? [SHADOW] : ["0x0"]
      );
      chain.receipts.set("0x99", joinReceipt({ hash: "0x99", vault: VAULT, token: TOKEN, member: SHADOW, markers: [{ to: "0x77" }] }));
      expect(await svc.retryPrivateClaim(VAULT)).toMatchObject({ status: "failed", reason: "proof", httpStatus: 422 });
      expect(claims.get(VAULT, SHADOW)).toBeNull();
    });

    it("does not join twice: after a closed page it finds the join by its proof and only sends the claim", async () => {
      // First visit: the join lands, but the page closes before the receipt was stored.
      const svc = service();
      const secret = "0xabc123";
      claims.put({ vault: VAULT, address: SHADOW, displayName: "Zeynep", claimSecret: secret, joinTx: null, createdAt: NOW });
      applyJoin(
        [
          {
            type: "shadow_account_invoke",
            dapp_name: "altinginibe",
            nonce: "0x2a",
            calls: [
              { contractAddress: VAULT, entrypoint: "request_join", calldata: [] },
              { contractAddress: TOKEN, entrypoint: "transfer", calldata: [claimProofTarget(secret), "0", "0"] },
            ],
            collect_policy: { type: "exact", amount: "0x0" },
          },
        ],
        "0x5151"
      );
      // Second visit: the member presses Join privately again.
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" });
      expect(wallet.submitted).toHaveLength(0);
      expect(await svc.pendingPrivateClaimForTests()).toEqual({ status: "stored", attempts: 1 });
      expect((await store.get(normalizeFelt(VAULT)))?.claims[normalizeFelt(SHADOW)]).toMatchObject({
        proofTx: "0x5151",
      });
    });

    it("reuses the earlier secret when a join is tried again, so whichever join lands can be proven", async () => {
      claims.put({ vault: VAULT, address: SHADOW, displayName: "Old", claimSecret: "0xabc123", joinTx: null, createdAt: NOW });
      const svc = service();
      await svc.requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" });
      expect(markerTarget(wallet.submitted[0])).toBe(claimProofTarget("0xabc123"));
      expect(await svc.pendingPrivateClaimForTests()).toEqual({ status: "stored", attempts: 1 });
      expect((await store.get(normalizeFelt(VAULT)))?.claims[normalizeFelt(SHADOW)]).toMatchObject({
        displayName: "Zeynep",
      });
    });

    it("forgets a fresh secret when the member refuses the join in the wallet", async () => {
      wallet.failures.push({ code: 113, message: "An error occurred (USER_REFUSED_OP)" });
      await expect(service().requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" })).rejects.toMatchObject({
        key: "USER_REJECTED",
      });
      expect(claims.get(VAULT, SHADOW)).toBeNull();
    });

    it("keeps the claim secret when the join reverted on-chain (an earlier join may still land)", async () => {
      wallet.onSubmit = (_actions, hash) => {
        chain.receipts.set(hash, { transactionHash: hash, executionStatus: "REVERTED", revertReason: "ALREADY_PENDING", events: [] });
      };
      await expect(service().requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" })).rejects.toBeInstanceOf(
        CircleTxError
      );
      expect(claims.get(VAULT, SHADOW)).toMatchObject({ joinTx: null });
    });

    it("refuses to join another circle with this circle's identity", async () => {
      await expect(
        service("0x7a018").requestJoin(VAULT, { address: SHADOW, displayName: "Zeynep" })
      ).rejects.toMatchObject({ key: "WRONG_ACCOUNT" });
      expect(wallet.submitted).toHaveLength(0);
    });

    it("Save my name needs this circle's private identity", async () => {
      await expect(service("0x7a018").retryPrivateClaim(VAULT)).rejects.toMatchObject({ key: "WRONG_ACCOUNT" });
      expect(await service().retryPrivateClaim(VAULT)).toEqual({ status: "failed", attempts: 0, reason: "noPending" });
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

    it("stops a payment before the wallet when the funds guard fails (review A5/S4)", async () => {
      const svc = service(VAULT, async () => {
        throw new CircleTxError("PRIVATE_IDENTITY_MISMATCH");
      });
      await expect(svc.payContribution(VAULT, 1, SHADOW)).rejects.toMatchObject({ key: "PRIVATE_IDENTITY_MISMATCH" });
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
        order: [SHADOW, ORG],
        deadlines: [NOW + 100, NOW + 200],
      });
      chain.setView(VAULT, "round_info", (cd) =>
        Number(cd[0]) === 1
          ? roundInfoFelts({ recipient: SHADOW, requiredPayers: 1, payers: 1, total: C, settled: true, payoutOwed: C })
          : roundInfoFelts({ recipient: ORG, requiredPayers: 1, payers: 0, total: BigInt(0) })
      );
      chain.setView(TOKEN, "balance_of", ["0x0", "0x0"]);
    });

    it("reads only this member's own round from the fixed payout order (review O1)", async () => {
      let roundReads: unknown[] = [];
      wallet.onSubmit = () => {
        // Reads before the wallet is asked; the page refresh afterwards reads every round.
        roundReads = chain.reads.filter((r) => r.entrypoint === "round_info").map((r) => r.calldata?.[0]);
      };
      await service().returnPotToPrivate(VAULT);
      expect(roundReads).toEqual(["1"]);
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

    it("refreshes an already released payout and waits for another user action to collect it", async () => {
      const circle = service();
      wallet.onSubmit = (_actions, hash) => {
        chain.setView(VAULT, "round_info", () =>
          roundInfoFelts({ recipient: SHADOW, requiredPayers: 1, payers: 1, total: C, settled: true, payoutOwed: BigInt(0) })
        );
        chain.setView(TOKEN, "balance_of", [felt(C), "0x0"]);
        chain.receipts.set(hash, {
          transactionHash: hash,
          executionStatus: "REVERTED",
          revertReason: "NOTHING_OWED",
          events: [],
        });
      };
      const result = await circle.returnPotToPrivate(VAULT);
      expect(result.status).toBe("releasedElsewhere");
      expect(result.details.rounds[0].payoutOwed).toBe("0");
      expect(wallet.submitted).toHaveLength(1);

      wallet.onSubmit = () => undefined;
      await expect(circle.returnPotToPrivate(VAULT)).resolves.toMatchObject({ status: "collected" });
      expect(invokeCalls(wallet.submitted[1])).toEqual(["transfer"]);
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
