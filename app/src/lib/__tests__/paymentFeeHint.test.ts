import fs from "node:fs";
import path from "node:path";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider, useTranslations } from "next-intl";
import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import tl from "../../../messages/tl.json";
import ur from "../../../messages/ur.json";
import { paymentFeeHint, type PaymentFeeHintKey } from "../paymentFeeHint";
import type { WalletSnapshot } from "../wallets/session";

const LOCALES = [
  { locale: "en", dir: "ltr", messages: en },
  { locale: "ur", dir: "rtl", messages: ur },
  { locale: "tl", dir: "ltr", messages: tl },
] as const;

const FEE_KEYS: readonly PaymentFeeHintKey[] = [
  "gaslessHelperSimulated",
  "privateFeeHelper",
  "gaslessHelper",
  "walletFeeHelper",
];

const HIDDEN_CONTROLS =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u061C\u00AD\uFE00-\uFE0F\u3164\u115F\u1160]/;

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
}

function SyntheticFeeBanner({
  wallet,
  dir,
}: {
  wallet: Pick<WalletSnapshot, "mode" | "kind" | "gasless">;
  dir: "ltr" | "rtl";
}) {
  const tHome = useTranslations("home");
  return createElement(
    "div",
    { dir, className: "max-w-[320px]" },
    createElement(
      "p",
      { className: "mt-2 break-words text-center text-[11px] leading-relaxed" },
      tHome(paymentFeeHint(wallet))
    )
  );
}

describe("payment fee information", () => {
  it("prioritizes private wallets and separates simulated, sponsored, and unsponsored sessions", () => {
    const cases: Array<{
      wallet: Pick<WalletSnapshot, "mode" | "kind" | "gasless">;
      expected: PaymentFeeHintKey;
    }> = [
      // Private wallet always shows privateFeeHelper, even if gasless=true or mode=mock.
      { wallet: { mode: "starkzap", kind: "private", gasless: false }, expected: "privateFeeHelper" },
      { wallet: { mode: "starkzap", kind: "private", gasless: true }, expected: "privateFeeHelper" },
      { wallet: { mode: "mock", kind: "private", gasless: true }, expected: "privateFeeHelper" },
      { wallet: { mode: "mock", kind: "private", gasless: false }, expected: "privateFeeHelper" },
      // Simulated local mock mode.
      { wallet: { mode: "mock", kind: "mock", gasless: true }, expected: "gaslessHelperSimulated" },
      { wallet: { mode: "mock", kind: "mock", gasless: false }, expected: "gaslessHelperSimulated" },
      // Sponsored vs unsponsored public wallets.
      { wallet: { mode: "starkzap", kind: "cartridge", gasless: true }, expected: "gaslessHelper" },
      { wallet: { mode: "starkzap", kind: "cartridge", gasless: false }, expected: "walletFeeHelper" },
      { wallet: { mode: "devnet", kind: "devnet", gasless: true }, expected: "gaslessHelper" },
      { wallet: { mode: "devnet", kind: "devnet", gasless: false }, expected: "walletFeeHelper" },
      { wallet: { mode: "starkzap", kind: null, gasless: false }, expected: "walletFeeHelper" },
    ];

    for (const c of cases) {
      expect(paymentFeeHint(c.wallet), JSON.stringify(c.wallet)).toBe(c.expected);
    }
  });

  it.each(LOCALES)(
    "defines distinct, placeholder-free, wrappable fee strings without stale 2 STRK estimate in $locale",
    ({ messages }) => {
      const home = messages.home as Record<string, string>;
      const values = FEE_KEYS.map((key) => home[key]);

      // All four fee keys exist, are non-empty, and are distinct from one another.
      for (const key of FEE_KEYS) {
        expect(typeof home[key], key).toBe("string");
        expect(home[key].trim().length, key).toBeGreaterThan(0);
        expect(placeholders(home[key]), key).toEqual([]);
        expect(home[key], key).not.toMatch(HIDDEN_CONTROLS);
        // No unbreakable long token that would cause horizontal overflow on narrow mobile screens.
        for (const token of home[key].split(/\s+/)) {
          expect(token.length, `${key}:${token}`).toBeLessThanOrEqual(24);
        }
      }
      expect(new Set(values).size).toBe(FEE_KEYS.length);

      // Private fee copy mentions shielded STRK and never promises sponsorship or live calculation.
      expect(home.privateFeeHelper).toContain("STRK");
      expect(home.privateFeeHelper).not.toBe(home.gaslessHelper);
      expect(home.privateFeeHelper).not.toMatch(/sponsor|free|real-time|live fee|اسپانسر|مفت/i);

      // joinFeeNote drops the stale "2 STRK" testnet measurement and keeps STRK context.
      expect(messages.privateMode.joinFeeNote).toContain("STRK");
      expect(messages.privateMode.joinFeeNote).not.toMatch(/2\s*STRK/i);
      expect(placeholders(messages.privateMode.joinFeeNote)).toEqual([]);
      expect(messages.privateMode.joinFeeNote).not.toMatch(HIDDEN_CONTROLS);
    }
  );

  it("keeps HomeDashboard wired to paymentFeeHint with wrapping classes and no hardcoded gaslessHelper", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../components/HomeDashboard.tsx"),
      "utf8"
    );
    expect(source).toContain('import { paymentFeeHint } from "@/lib/paymentFeeHint";');
    expect(source).toContain("tHome(paymentFeeHint(wallet))");
    expect(source).toMatch(/break-words[^>]*leading-relaxed[^>]*>\s*\{tHome\(paymentFeeHint\(wallet\)\)\}/);
    expect(source).not.toContain('tHome("gaslessHelper")');
  });

  it.each(LOCALES)(
    "renders synthetic fixture fee copy cleanly in $locale ($dir)",
    ({ locale, dir, messages }) => {
      const providerProps = {
        locale,
        messages,
        timeZone: "UTC",
      } as unknown as ComponentProps<typeof NextIntlClientProvider>;

      const samples: Array<{
        wallet: Pick<WalletSnapshot, "mode" | "kind" | "gasless">;
        expectedKey: PaymentFeeHintKey;
      }> = [
        { wallet: { mode: "starkzap", kind: "private", gasless: false }, expectedKey: "privateFeeHelper" },
        { wallet: { mode: "starkzap", kind: "cartridge", gasless: true }, expectedKey: "gaslessHelper" },
        { wallet: { mode: "starkzap", kind: "cartridge", gasless: false }, expectedKey: "walletFeeHelper" },
        { wallet: { mode: "mock", kind: "mock", gasless: true }, expectedKey: "gaslessHelperSimulated" },
      ];

      for (const sample of samples) {
        const html = renderToStaticMarkup(
          createElement(
            NextIntlClientProvider,
            providerProps,
            createElement(SyntheticFeeBanner, { wallet: sample.wallet, dir })
          )
        );
        expect(html).toContain(`dir="${dir}"`);
        expect(html).toContain("break-words");
        expect(html).toContain(messages.home[sample.expectedKey]);
        if (sample.expectedKey === "privateFeeHelper") {
          expect(html).not.toContain(messages.home.gaslessHelper);
        }
      }
    }
  );
});
