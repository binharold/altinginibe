/**
 * STRK20 private mode (beta): Ready / Xverse compatibility and privacy details checked against
 * Wallet API 0.10.4 (2026-12-19 review). Synthetic addresses and amounts only.
 */
import fs from "node:fs";
import path from "node:path";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import enMessages from "../../../messages/en.json";
import tlMessages from "../../../messages/tl.json";
import urMessages from "../../../messages/ur.json";
import { PrivateViewingKeyBackup, VIEWING_KEY_GUIDE_URL } from "../../components/private/PrivateViewingKeyBackup";
import { PRIVATE_TX_ERROR_KEYS } from "../chain/errors";
import { contributionOf, shieldAmountMatchesContribution } from "../strk20/privateFlow";
import {
  BALANCE_READ_WINDOW_SECONDS,
  balanceReadRequest,
  STARKNET_JS_WALLET_PORT,
  withShortBalanceReads,
} from "../strk20/privateWallet";
import type { StarknetStandardWallet } from "../strk20/discovery";
import { JSON_RPC_METHOD_NOT_FOUND, strk20WalletErrorKey, toPrivateTxError } from "../strk20/walletErrors";
import type { CircleDetails } from "../types";
import { starknetWalletFeatures } from "./strk20Fixtures";

const SRC = path.join(__dirname, "..", "..");
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf8");
const MAIN = "0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcd";
const TOKEN = "0x0abc";
const STRK = "0x0def";
const NOW_MS = 1_800_000_000_123;
type BalanceRead = (tokens: string[]) => Promise<never[]>;

/** A Wallet Standard wallet whose Wallet API feature records every request it gets. */
function recordingWallet(answer: unknown = []) {
  const requests: unknown[] = [];
  const feature = {
    requests,
    // `this` must be the feature: starknet.js calls request as a method of it.
    async request(this: { requests: unknown[] }, req: unknown) {
      this.requests.push(req);
      return answer;
    },
  };
  const wallet = {
    version: "1.0.0",
    name: "Synthetic privacy wallet",
    icon: "data:image/svg+xml;base64,AAAA",
    chains: ["starknet:SN_SEPOLIA"],
    accounts: [],
    features: starknetWalletFeatures({
      "starknet:walletApi": feature as unknown as Record<string, unknown>,
      "standard:connect": {
        connect: async () => ({ accounts: [{ address: MAIN, chains: ["starknet:SN_SEPOLIA"], features: [] }] }),
      },
    }),
  } as unknown as StarknetStandardWallet;
  return { wallet, requests };
}

describe("Wallet API 0.10.4 error codes Ready and Xverse can return", () => {
  it.each([
    [{ code: 114, message: "An error occurred (INVALID_REQUEST_PAYLOAD)" }, "PRIVATE_WALLET_BAD_REQUEST"],
    [new Error("An error occurred (INVALID_REQUEST_PAYLOAD)"), "PRIVATE_WALLET_BAD_REQUEST"],
    [{ code: 111, message: "An error occurred (NOT_ERC20)" }, "PRIVATE_TOKEN_UNSUPPORTED"],
    [{ code: 112, message: "An error occurred (UNLISTED_NETWORK)" }, "PRIVATE_WRONG_NETWORK"],
    [{ code: 117, message: "An error occurred (CHAIN_ID_NOT_SUPPORTED)" }, "PRIVATE_WALLET_UNSUPPORTED"],
    [{ code: JSON_RPC_METHOD_NOT_FOUND, message: "Method not found" }, "PRIVATE_WALLET_UNSUPPORTED"],
    [{ data: { code: 114 }, message: "rejected" }, "PRIVATE_WALLET_BAD_REQUEST"],
    [{ cause: { code: 111 }, message: "rejected" }, "PRIVATE_TOKEN_UNSUPPORTED"],
  ])("maps %j to %s", (err, key) => {
    expect(strk20WalletErrorKey(err)).toBe(key);
    expect(toPrivateTxError(err).key).toBe(key);
  });

  it("matches the JSON-RPC 'method not found' by code only, never by its generic text", () => {
    expect(strk20WalletErrorKey(new Error("Method not found"))).toBeNull();
    expect(strk20WalletErrorKey({ code: -32600, message: "Invalid request" })).toBeNull();
  });

  it("leaves UNKNOWN_ERROR (163) to the contract and network mapping", () => {
    expect(strk20WalletErrorKey({ code: 163, message: "proof failed" })).toBeNull();
    expect(toPrivateTxError({ code: 163, message: "Proving failed: 'ALREADY_PAID'" }).key).toBe("ALREADY_PAID");
    expect(toPrivateTxError({ code: 163, message: "An error occurred (UNKNOWN_ERROR)" }).key).toBe("UNKNOWN");
  });

  it("does not take a contract revert that only mentions a wallet error name for that error", () => {
    expect(strk20WalletErrorKey(new Error("Execution failed: NOT_ERC20"))).toBeNull();
  });

  it("treats the new wallet refusals as private stops with a message in every language", () => {
    for (const key of ["PRIVATE_WALLET_BAD_REQUEST", "PRIVATE_TOKEN_UNSUPPORTED"] as const) {
      expect(PRIVATE_TX_ERROR_KEYS).toContain(key);
      for (const [locale, messages] of [
        ["en", enMessages],
        ["tl", tlMessages],
        ["ur", urMessages],
      ] as const) {
        expect((messages.txErrors as Record<string, string>)[key], `${locale} ${key}`).toBeTruthy();
      }
    }
  });
});

describe("private balance reads ask for a short authorization window", () => {
  it("sends valid_until = now + the window, in whole seconds", () => {
    const req = balanceReadRequest([TOKEN, STRK], NOW_MS);
    expect(req).toEqual({
      type: "wallet_strk20Balances",
      params: { tokens: [TOKEN, STRK], valid_until: 1_800_000_000 + BALANCE_READ_WINDOW_SECONDS },
    });
    expect(BALANCE_READ_WINDOW_SECONDS).toBeLessThanOrEqual(15 * 60);
    expect(BALANCE_READ_WINDOW_SECONDS).toBeGreaterThan(0);
  });

  it("routes the account's balance read to the wallet feature with the window and keeps the account object", async () => {
    const { wallet, requests } = recordingWallet([{ token: TOKEN, balance: "0x5" }]);
    const original = vi.fn<BalanceRead>(async () => []);
    const account: { address: string; strk20Balances: BalanceRead } = { address: MAIN, strk20Balances: original };
    const wrapped = withShortBalanceReads(account, wallet, () => NOW_MS);
    expect(wrapped).toBe(account);
    await expect(wrapped.strk20Balances([TOKEN])).resolves.toEqual([{ token: TOKEN, balance: "0x5" }]);
    expect(original).not.toHaveBeenCalled();
    expect(requests).toEqual([
      { type: "wallet_strk20Balances", params: { tokens: [TOKEN], valid_until: 1_800_000_000 + BALANCE_READ_WINDOW_SECONDS } },
    ]);
  });

  it("passes wallet refusals through unchanged (mapped later like any wallet error)", async () => {
    const { wallet } = recordingWallet();
    const feature = (wallet.features as unknown as Record<string, { request: unknown }>)["starknet:walletApi"];
    feature.request = async () => {
      throw { code: 113, message: "(USER_REFUSED_OP)" };
    };
    const reader: { strk20Balances: BalanceRead } = { strk20Balances: async () => [] };
    const account = withShortBalanceReads(reader, wallet, () => NOW_MS);
    const err = await account.strk20Balances([TOKEN]).catch((e: unknown) => e);
    expect(toPrivateTxError(err).key).toBe("USER_REJECTED");
  });

  it("is what the real starknet.js port connects with: the WalletAccountV6 balance read carries valid_until", async () => {
    const { wallet, requests } = recordingWallet([]);
    const account = await STARKNET_JS_WALLET_PORT.connect("http://127.0.0.1:1/rpc", wallet);
    expect(account.address).toBe(MAIN);
    await account.strk20Balances([TOKEN]);
    const read = requests.find((r) => (r as { type?: string }).type === "wallet_strk20Balances") as {
      params: { tokens: string[]; valid_until: number };
    };
    expect(read.params.tokens).toEqual([TOKEN]);
    const nowSeconds = Math.floor(Date.now() / 1000);
    expect(read.params.valid_until).toBeGreaterThan(nowSeconds);
    expect(read.params.valid_until).toBeLessThanOrEqual(nowSeconds + BALANCE_READ_WINDOW_SECONDS + 1);
  });
});

describe("shield amount pattern (distinctive amounts link the main wallet)", () => {
  const C = BigInt(100_000_000); // 100 test USDC
  it.each([
    [C, true],
    [C * BigInt(3), true],
    [C * BigInt(30), true],
    [C * BigInt(31), false],
    [C + BigInt(1), false],
    [BigInt(123_450_000), false],
    [BigInt(0), false],
  ])("amount %s -> %s", (amount, warn) => {
    expect(shieldAmountMatchesContribution(amount, C)).toBe(warn);
  });

  it("never warns without a known positive contribution", () => {
    expect(shieldAmountMatchesContribution(C, null)).toBe(false);
    expect(shieldAmountMatchesContribution(C, BigInt(0))).toBe(false);
  });

  it("reads the contribution from circle details strictly", () => {
    const details = (contribution: unknown) => ({ circle: { contribution } }) as unknown as CircleDetails;
    expect(contributionOf(details("100000000"))).toBe(C);
    expect(contributionOf(details("0"))).toBeNull();
    expect(contributionOf(details("1e8"))).toBeNull();
    expect(contributionOf(details(100))).toBeNull();
    expect(contributionOf(null)).toBeNull();
  });

  it("is wired into the testnet shield tool as a second tap, with texts in every language", () => {
    const tools = read("components/private/PrivateTestnetTools.tsx");
    expect(tools).toMatch(/shieldAmountMatchesContribution\(amount, contribution\) && patternWarningFor !== key/);
    expect(tools).toContain('data-testid="shield-pattern-warning"');
    expect(read("components/private/PrivateModePanel.tsx")).toMatch(/contribution=\{contributionOf\(details\)\}/);
    for (const messages of [enMessages, tlMessages, urMessages]) {
      expect(messages.privateMode.shieldPatternWarning).toBeTruthy();
      expect(messages.privateMode.shieldAnyway).toBeTruthy();
    }
  });
});

describe("viewing-key backup guidance stays reachable after the warning", () => {
  function render(): string {
    const providerProps = { locale: "en", messages: enMessages, timeZone: "UTC" } as unknown as ComponentProps<
      typeof NextIntlClientProvider
    >;
    return renderToStaticMarkup(
      createElement(NextIntlClientProvider, providerProps, createElement(PrivateViewingKeyBackup))
    );
  }

  it("shows both wallets' export paths and links StarkWare's guide, without asking for the key", () => {
    const html = render();
    expect(html).toContain("Export viewing key");
    expect(html).toContain("Export private viewing key");
    expect(html).toContain(`href="${VIEWING_KEY_GUIDE_URL}"`);
    expect(VIEWING_KEY_GUIDE_URL).toBe("https://strk20.starknet.io/docs/viewing-keys");
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toMatch(/<input|<textarea|<form/);
  });

  it("is on the panel whenever a privacy wallet is connected", () => {
    expect(read("components/private/PrivateModePanel.tsx")).toMatch(
      /connected && \(step === "ready" \|\| step === "needsBinding"\) && <PrivateViewingKeyBackup \/>/
    );
    for (const messages of [enMessages, tlMessages, urMessages]) {
      expect(messages.privateMode.viewingKeyGuideLink).toBeTruthy();
    }
  });
});

describe("multi-account wallets", () => {
  it("tells a member who sees 'not a member' that each wallet account has its own private identity", () => {
    expect(enMessages.privateMode.notMemberNote).toMatch(/Each wallet account has its own private identity/);
    expect(enMessages.privateMode.notMemberNote).toMatch(/connect the account you joined with/);
  });
});
