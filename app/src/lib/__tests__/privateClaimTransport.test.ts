import { afterEach, describe, expect, it, vi } from "vitest";
import type { STRK20_ACTION } from "starknet";
import { normalizeFelt } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import {
  MemoryDisplayNameStore,
  StarknetCircleService,
} from "../chain/starknetCircleService";
import {
  HttpMetadataClient,
  METADATA_HTTP_TIMEOUT_MS,
  SERVER_TIME_HEADER,
} from "../metadata/client";
import {
  handlePrivateClaim,
  handleRegister,
  handleView,
  type MetadataDeps,
} from "../metadata/handlers";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import {
  MetadataError,
  MetadataTransportError,
  type PrivateClaimBody,
} from "../metadata/types";
import { STRK20_SEPOLIA } from "../strk20/config";
import { MemoryPrivateClaimStore } from "../strk20/pendingClaims";
import { createShadowSigner, type Strk20WalletAccount } from "../strk20/shadowSigner";
import {
  CHAIN_ID,
  FakeChain,
  felt,
  installVault,
  selector,
  signTyped,
  TEST_CONFIG,
  TOKEN,
  VAULT as DEFAULT_VAULT,
} from "./fakeChain";
import { installAnonymizer, joinReceipt } from "./strk20Fixtures";

const SYNTH_VAULT = "0x7a017";
const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const MAIN = "0x3a1a";
const SHADOW = "0x5ad0";
const COMMITMENT = "0xc0ffee";
const CODE = "0123456789abcdef0123456789abcdef";
const NICKNAME = "Calm Otter 42";
const JOIN_TX = "0x7001";
const CLAIM_SECRET = "0x5ec2e7";
const NOW = 1_900_000_000;
const BASE_URL = "https://metadata.example.test";
const UNCONFIRMED_MESSAGE = "Private claim was not confirmed by the server.";

type Invoke = Extract<STRK20_ACTION, { type: "shadow_account_invoke" }>;

class MockPrivacyWallet implements Strk20WalletAccount {
  readonly address = MAIN;
  readonly submitted: STRK20_ACTION[][] = [];
  onSubmit: (actions: STRK20_ACTION[], hash: string) => void = () => undefined;

  async strk20InvokeTransaction(actions: STRK20_ACTION[]) {
    this.submitted.push(actions);
    const hash = felt(0x7000 + this.submitted.length);
    this.onSubmit(actions, hash);
    return { transaction_hash: hash };
  }

  async strk20ShadowAccountCommitment(): Promise<string> {
    return COMMITMENT;
  }
}

function markerTarget(actions: STRK20_ACTION[]): string | null {
  const invoke = actions.find((a): a is Invoke => a.type === "shadow_account_invoke");
  const marker = invoke?.calls.find((c) => c.entrypoint === "transfer");
  return marker ? String((marker.calldata as string[])[0]) : null;
}

function baseClaimBody(): PrivateClaimBody {
  return {
    address: SHADOW,
    commitment: COMMITMENT,
    inviteCode: CODE,
    displayName: NICKNAME,
    joinTx: JOIN_TX,
    claimSecret: CLAIM_SECRET,
  };
}

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function handlerResponse(result: { status: number; body: unknown; headers?: Record<string, string> }): Response {
  return jsonResponse(result.status, result.body, {
    [SERVER_TIME_HEADER]: String(NOW),
    ...(result.headers ?? {}),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("HttpMetadataClient.privateClaim response acknowledgement matrix", () => {
  it("resolves only for HTTP 200 with JSON object { ok: true }", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new HttpMetadataClient(BASE_URL);

    // Initial submission and idempotent repeat both succeed on { ok: true }.
    await expect(client.privateClaim(SYNTH_VAULT, baseClaimBody())).resolves.toBeUndefined();
    await expect(client.privateClaim(SYNTH_VAULT, baseClaimBody())).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects non-explicit HTTP 200 bodies with a fixed MetadataError without copying response text", async () => {
    const cases: Array<{ label: string; makeResponse: () => Response; forbidden?: string }> = [
      {
        label: "HTML page",
        makeResponse: () =>
          new Response("<!DOCTYPE html><html><body>SENSITIVE_HTML_MARKER</body></html>", {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
        forbidden: "SENSITIVE_HTML_MARKER",
      },
      {
        label: "malformed JSON",
        makeResponse: () =>
          new Response('{"ok":BROKEN_JSON_MARKER', {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        forbidden: "BROKEN_JSON_MARKER",
      },
      { label: "null", makeResponse: () => jsonResponse(200, null) },
      { label: "empty array", makeResponse: () => jsonResponse(200, []) },
      { label: "array containing ok:true", makeResponse: () => jsonResponse(200, [{ ok: true }]) },
      { label: "empty object", makeResponse: () => jsonResponse(200, {}) },
      { label: "ok:false", makeResponse: () => jsonResponse(200, { ok: false }) },
      {
        label: "ok:false with error text",
        makeResponse: () => jsonResponse(200, { ok: false, error: "DO_NOT_COPY_BODY" }),
        forbidden: "DO_NOT_COPY_BODY",
      },
      { label: "ok:1", makeResponse: () => jsonResponse(200, { ok: 1 }) },
      { label: 'ok:"true"', makeResponse: () => jsonResponse(200, { ok: "true" }) },
      { label: "primitive true", makeResponse: () => jsonResponse(200, true) },
      { label: "primitive 1", makeResponse: () => jsonResponse(200, 1) },
      { label: 'primitive "true"', makeResponse: () => jsonResponse(200, "true") },
    ];

    const client = new HttpMetadataClient(BASE_URL);
    for (const testCase of cases) {
      vi.stubGlobal("fetch", vi.fn(async () => testCase.makeResponse()));
      const err = await client.privateClaim(SYNTH_VAULT, baseClaimBody()).catch((e: unknown) => e);
      expect(err, testCase.label).toBeInstanceOf(MetadataError);
      const metaErr = err as MetadataError;
      expect(metaErr.status, testCase.label).toBe(200);
      expect(metaErr.code, testCase.label).toBeUndefined();
      expect(metaErr.message, testCase.label).toBe(UNCONFIRMED_MESSAGE);
      expect(metaErr.message, testCase.label).not.toContain(CODE);
      expect(metaErr.message, testCase.label).not.toContain(NICKNAME);
      expect(metaErr.message, testCase.label).not.toContain(CLAIM_SECRET);
      if (testCase.forbidden) {
        expect(metaErr.message, testCase.label).not.toContain(testCase.forbidden);
      }
    }
  });

  it("rejects non-200 status even when body contains { ok: true }", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(201, { ok: true })));
    const client = new HttpMetadataClient(BASE_URL);
    const err = await client.privateClaim(SYNTH_VAULT, baseClaimBody()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MetadataError);
    expect((err as MetadataError).status).toBe(201);
  });
});

describe("HttpMetadataClient.privateClaim transport constraints and error preservation", () => {
  it("constrains fetch options and sends only the exact 6 PrivateClaimBody fields", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, { ok: true }, { [SERVER_TIME_HEADER]: String(NOW) })
    );
    vi.stubGlobal("fetch", fetchMock);
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const client = new HttpMetadataClient(BASE_URL, () => NOW - 5);

    const vaultWithSpecialChar = `${SYNTH_VAULT}/segment`;
    const bodyWithExtras = {
      ...baseClaimBody(),
      mainAddress: MAIN,
      signature: ["0xdead", "0xbeef"],
      extraField: "should-be-stripped",
    } as PrivateClaimBody;

    await client.privateClaim(vaultWithSpecialChar, bodyWithExtras);

    expect(timeoutSpy).toHaveBeenCalledWith(METADATA_HTTP_TIMEOUT_MS);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE_URL}/api/circles/${encodeURIComponent(vaultWithSpecialChar)}/private-claims`);
    expect(url).not.toContain(CODE);
    expect(url).not.toContain(encodeURIComponent(NICKNAME));
    expect(url).not.toContain(CLAIM_SECRET);
    expect(init.method).toBe("POST");
    expect(init.cache).toBe("no-store");
    expect(init.redirect).toBe("error");
    expect(init.referrerPolicy).toBe("no-referrer");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({ "content-type": "application/json" });
    const headerText = JSON.stringify(init.headers);
    expect(headerText).not.toContain(CODE);
    expect(headerText).not.toContain(NICKNAME);
    expect(headerText).not.toContain(CLAIM_SECRET);

    const wireBody = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(Object.keys(wireBody).sort()).toEqual([
      "address",
      "claimSecret",
      "commitment",
      "displayName",
      "inviteCode",
      "joinTx",
    ]);
    expect(wireBody).toEqual(baseClaimBody());
    expect(String(init.body)).not.toContain(MAIN);
    expect(String(init.body)).not.toContain("signature");
    expect(client.serverOffsetSeconds()).toBe(5);
  });

  it("models a browser-rejected redirect as MetadataTransportError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch: redirect mode is error");
      })
    );
    const client = new HttpMetadataClient(BASE_URL);
    await expect(client.privateClaim(SYNTH_VAULT, baseClaimBody())).rejects.toBeInstanceOf(
      MetadataTransportError
    );
  });

  it("preserves HTTP 403, 404, 409 NAME_TAKEN, 422, 429 Retry-After, 451, 503, and X-Server-Time", async () => {
    const cases: Array<{
      status: number;
      body: unknown;
      headers?: Record<string, string>;
      expectedCode?: string;
      expectedRetryAfter?: number;
      expectedMessage?: string;
      expectedOffset: number;
    }> = [
      { status: 403, body: { error: "Join tx not found." }, headers: { [SERVER_TIME_HEADER]: String(NOW + 1) }, expectedOffset: 1 },
      { status: 404, body: {}, headers: { [SERVER_TIME_HEADER]: String(NOW + 2) }, expectedMessage: "Not found.", expectedOffset: 2 },
      {
        status: 409,
        body: { error: "Name already taken in this circle.", code: "NAME_TAKEN" },
        headers: { [SERVER_TIME_HEADER]: String(NOW + 3) },
        expectedCode: "NAME_TAKEN",
        expectedOffset: 3,
      },
      { status: 422, body: { error: "Proof mismatch." }, headers: { [SERVER_TIME_HEADER]: String(NOW + 4) }, expectedOffset: 4 },
      {
        status: 429,
        body: { error: "Too many requests." },
        headers: { "retry-after": "22", [SERVER_TIME_HEADER]: String(NOW + 5) },
        expectedRetryAfter: 22,
        expectedOffset: 5,
      },
      { status: 451, body: null, headers: { [SERVER_TIME_HEADER]: String(NOW + 6) }, expectedMessage: "Service unavailable in your region.", expectedOffset: 6 },
      { status: 503, body: {}, headers: { [SERVER_TIME_HEADER]: String(NOW + 7) }, expectedMessage: "Circle metadata is temporarily unavailable.", expectedOffset: 7 },
    ];

    const client = new HttpMetadataClient(BASE_URL, () => NOW);
    for (const c of cases) {
      vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(c.status, c.body, c.headers)));
      const err = await client.privateClaim(SYNTH_VAULT, baseClaimBody()).catch((e: unknown) => e);
      expect(err, `status ${c.status}`).toBeInstanceOf(MetadataError);
      const metaErr = err as MetadataError;
      expect(metaErr.status).toBe(c.status);
      expect(metaErr.code).toBe(c.expectedCode);
      expect(metaErr.retryAfterSeconds).toBe(c.expectedRetryAfter);
      if (c.expectedMessage) expect(metaErr.message).toBe(c.expectedMessage);
      expect(client.serverOffsetSeconds()).toBe(c.expectedOffset);
    }
  });
});

describe("private claim HTTP transport integration with StarknetCircleService", () => {
  async function setupHarness() {
    const chain = new FakeChain();
    chain.timestamp = NOW;
    installVault(chain, { organizer: ORG });
    chain.addAccount(ORG, ORG_KEY);
    const pending = new Set<bigint>();
    chain.setView(DEFAULT_VAULT, "is_pending", (cd) => (pending.has(BigInt(cd[0])) ? ["0x1"] : ["0x0"]));
    installAnonymizer(chain);
    chain.setView(STRK20_SEPOLIA.anonymizer, "get_shadow_account", ["0x0"]);

    const store = new MemoryMetadataStore();
    const deps: MetadataDeps = {
      config: TEST_CONFIG,
      rpc: chain,
      store,
      strk20: STRK20_SEPOLIA,
      now: () => NOW,
    };

    const fields = {
      name: "Synthetic Circle",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizerName: "Organizer",
    };
    const td = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "register",
      vault: normalizeFelt(DEFAULT_VAULT),
      fields,
      issuedAt: NOW,
    });
    await handleRegister(
      { vault: DEFAULT_VAULT, ...fields, address: ORG, issuedAt: NOW, signature: signTyped(td, ORG, ORG_KEY) },
      deps
    );

    const wallet = new MockPrivacyWallet();
    wallet.onSubmit = (actions, hash) => {
      pending.add(BigInt(SHADOW));
      chain.events.push({
        fromAddress: DEFAULT_VAULT,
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
        joinReceipt({
          hash,
          vault: DEFAULT_VAULT,
          token: TOKEN,
          member: SHADOW,
          markers: target ? [{ to: target }] : [],
        })
      );
    };

    const keyring = new MemoryInviteKeyring();
    keyring.set(DEFAULT_VAULT, CODE);
    const claims = new MemoryPrivateClaimStore();
    const names = new MemoryDisplayNameStore();
    const warnings: string[] = [];
    const client = new HttpMetadataClient(BASE_URL, () => NOW);
    const signer = createShadowSigner({
      account: wallet,
      binding: {
        vault: DEFAULT_VAULT,
        token: TOKEN,
        shadowAddress: SHADOW,
        nonce: "0x2a",
        dappName: "altinginibe",
      },
      commitment: COMMITMENT,
    });
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: client,
      keyring,
      now: () => NOW,
      sleep: async () => undefined,
      warn: (m) => warnings.push(m),
      privateClaims: claims,
      displayNames: names,
    });

    return { chain, store, deps, wallet, claims, warnings, client, service };
  }

  it("keeps pending claim on invalid 200 HTML response, clears on valid retry, and avoids a second chain tx", async () => {
    const { store, deps, wallet, claims, warnings, client, service } = await setupHarness();
    let privateClaimCalls = 0;
    const recordedInits: Array<RequestInit | undefined> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      if (url.endsWith("/view")) {
        return handlerResponse(await handleView(DEFAULT_VAULT, parsedBody, deps));
      }
      if (url.endsWith("/private-claims")) {
        privateClaimCalls += 1;
        recordedInits.push(init);
        if (privateClaimCalls === 1) {
          return new Response("<html><body>HTML_SENTINEL_200</body></html>", {
            status: 200,
            headers: { "content-type": "text/html" },
          });
        }
        return handlerResponse(await handlePrivateClaim(DEFAULT_VAULT, parsedBody, deps));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await service.requestJoin(DEFAULT_VAULT, { address: SHADOW, displayName: NICKNAME });
    const firstOutcome = await service.pendingPrivateClaimForTests();
    expect(firstOutcome).toMatchObject({
      status: "failed",
      attempts: 1,
      reason: "http",
      httpStatus: 200,
    });
    expect(recordedInits[0]).toMatchObject({
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    });
    expect(wallet.submitted).toHaveLength(1);

    // Pending claim must survive with original joinTx and claimSecret for retry.
    const kept = claims.get(DEFAULT_VAULT, SHADOW);
    expect(kept).not.toBeNull();
    expect(kept).toMatchObject({ displayName: NICKNAME, joinTx: felt(0x7001) });
    expect(service.pendingPrivateClaim(DEFAULT_VAULT, SHADOW)).toEqual({
      displayName: NICKNAME,
      inFlight: false,
    });
    const log = warnings.join(" ");
    expect(log).not.toContain(NICKNAME);
    expect(log).not.toContain(CODE);
    expect(log).not.toContain(kept!.claimSecret.slice(2));
    expect(log).not.toContain(MAIN.slice(2));
    expect(log).not.toContain("HTML_SENTINEL_200");

    // Retry with the same join succeeds on real handler's { ok: true } and clears pending storage.
    const retryOutcome = await service.retryPrivateClaim(DEFAULT_VAULT);
    expect(retryOutcome).toEqual({ status: "stored", attempts: 1 });
    expect(claims.get(DEFAULT_VAULT, SHADOW)).toBeNull();
    expect(wallet.submitted).toHaveLength(1);

    const storedRecord = await store.get(normalizeFelt(DEFAULT_VAULT));
    expect(storedRecord?.claims[normalizeFelt(SHADOW)]).toMatchObject({
      displayName: NICKNAME,
      source: "private",
      verified: false,
    });
    expect(JSON.stringify(storedRecord)).not.toContain(MAIN.slice(2));

    // Re-sending the exact same proven claim returns HTTP 200 { ok: true } and stays idempotent.
    await expect(
      client.privateClaim(DEFAULT_VAULT, {
        address: normalizeFelt(SHADOW),
        commitment: normalizeFelt(COMMITMENT),
        inviteCode: CODE,
        displayName: NICKNAME,
        joinTx: kept!.joinTx!,
        claimSecret: kept!.claimSecret,
      })
    ).resolves.toBeUndefined();
    expect(wallet.submitted).toHaveLength(1);
  });

  it("keeps pending claim on rejected redirect fetch and clears on valid retry without a second tx", async () => {
    const { deps, wallet, claims, service } = await setupHarness();
    let privateClaimCalls = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      if (url.endsWith("/view")) {
        return handlerResponse(await handleView(DEFAULT_VAULT, parsedBody, deps));
      }
      if (url.endsWith("/private-claims")) {
        privateClaimCalls += 1;
        if (privateClaimCalls <= 5) {
          throw new TypeError("Redirect not allowed");
        }
        return handlerResponse(await handlePrivateClaim(DEFAULT_VAULT, parsedBody, deps));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await service.requestJoin(DEFAULT_VAULT, { address: SHADOW, displayName: NICKNAME });
    const firstOutcome = await service.pendingPrivateClaimForTests();
    expect(firstOutcome).toMatchObject({ status: "failed", reason: "network" });
    expect(claims.get(DEFAULT_VAULT, SHADOW)).not.toBeNull();
    expect(wallet.submitted).toHaveLength(1);

    const retryOutcome = await service.retryPrivateClaim(DEFAULT_VAULT);
    expect(retryOutcome).toEqual({ status: "stored", attempts: 1 });
    expect(claims.get(DEFAULT_VAULT, SHADOW)).toBeNull();
    expect(wallet.submitted).toHaveLength(1);
  });
});
