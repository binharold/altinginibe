import fs from "node:fs";
import path from "node:path";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import tl from "../../../messages/tl.json";
import ur from "../../../messages/ur.json";
import { ShadowBalanceStatus } from "../../components/private/PrivateModePanel";
import {
  privateCircleActions,
  resolveShadowBalanceView,
  shadowBalanceRequestKey,
  type ShadowBalanceRecord,
} from "../strk20/privateFlow";

const SHADOW_A = "0x5ad0a";
const SHADOW_B = "0x5ad0b";
const KEY_1 = "Active|member|1|1:0:0:0:0";
const KEY_2 = "Active|member|2|1:1:0:25000000:0";

const LOCALES = [
  { locale: "en", dir: "ltr", messages: en },
  { locale: "ur", dir: "rtl", messages: ur },
  { locale: "tl", dir: "ltr", messages: tl },
] as const;

const HIDDEN_CONTROLS =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u061C\u00AD\uFE00-\uFE0F\u3164\u115F\u1160]/;

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
}

describe("STRK20 shadow balance view model", () => {
  it("returns idle outside home mode or without a bound shadow address", () => {
    expect(shadowBalanceRequestKey("join", SHADOW_A, KEY_1, 0)).toBeNull();
    expect(shadowBalanceRequestKey("home", null, KEY_1, 0)).toBeNull();
    expect(resolveShadowBalanceView(null, null)).toEqual({ status: "idle", balance: null });
  });

  it("distinguishes loading, loaded (0 and positive), and error for the active request key", () => {
    const reqKey = shadowBalanceRequestKey("home", SHADOW_A, KEY_1, 0)!;
    expect(reqKey).toBe(shadowBalanceRequestKey("home", SHADOW_A.toUpperCase(), KEY_1, 0));

    // No record yet -> loading.
    expect(resolveShadowBalanceView(reqKey, null)).toEqual({ status: "loading", balance: null });

    // Error record for matching key -> error (never loading, never 0).
    const errorRecord: ShadowBalanceRecord = { key: reqKey, status: "error" };
    expect(resolveShadowBalanceView(reqKey, errorRecord)).toEqual({ status: "error", balance: null });

    // Explicit 0 balance -> loaded 0 (distinct from loading and error).
    const zeroRecord: ShadowBalanceRecord = { key: reqKey, status: "loaded", balance: BigInt(0) };
    expect(resolveShadowBalanceView(reqKey, zeroRecord)).toEqual({ status: "loaded", balance: BigInt(0) });

    // Positive balance -> loaded exact bigint.
    const potRecord: ShadowBalanceRecord = { key: reqKey, status: "loaded", balance: BigInt(25_000_000) };
    expect(resolveShadowBalanceView(reqKey, potRecord)).toEqual({ status: "loaded", balance: BigInt(25_000_000) });
  });

  it("discards stale loaded or error records when switching shadow address, balanceKey, or retry nonce", () => {
    const keyA = shadowBalanceRequestKey("home", SHADOW_A, KEY_1, 0)!;
    const loadedA: ShadowBalanceRecord = { key: keyA, status: "loaded", balance: BigInt(25_000_000) };
    const errorA: ShadowBalanceRecord = { key: keyA, status: "error" };

    // Switching circle / shadow address never carries Circle A's balance or error onto Circle B.
    const keyB = shadowBalanceRequestKey("home", SHADOW_B, KEY_1, 0)!;
    expect(resolveShadowBalanceView(keyB, loadedA)).toEqual({ status: "loading", balance: null });
    expect(resolveShadowBalanceView(keyB, errorA)).toEqual({ status: "loading", balance: null });

    // Circle state change invalidates the prior record.
    const keyUpdated = shadowBalanceRequestKey("home", SHADOW_A, KEY_2, 0)!;
    expect(resolveShadowBalanceView(keyUpdated, loadedA)).toEqual({ status: "loading", balance: null });

    // Retry increments balanceNonce, moving error -> loading until the new read completes.
    const keyRetry = shadowBalanceRequestKey("home", SHADOW_A, KEY_1, 1)!;
    expect(resolveShadowBalanceView(keyRetry, errorA)).toEqual({ status: "loading", balance: null });
    expect(
      resolveShadowBalanceView(keyRetry, { key: keyRetry, status: "loaded", balance: BigInt(10_000_000) })
    ).toEqual({ status: "loaded", balance: BigInt(10_000_000) });
  });

  it("keeps Return to private balance aligned with error vs loaded vs releasable rounds", () => {
    const reqKey = shadowBalanceRequestKey("home", SHADOW_A, KEY_1, 0)!;
    const errorView = resolveShadowBalanceView(reqKey, { key: reqKey, status: "error" });
    expect(
      privateCircleActions({
        phase: "Active",
        membership: "member",
        shadowBalance: errorView.balance,
        releasableRounds: [],
      }).canReturnToPrivate
    ).toBe(false);
    expect(
      privateCircleActions({
        phase: "Active",
        membership: "member",
        shadowBalance: errorView.balance,
        releasableRounds: [1],
      }).canReturnToPrivate
    ).toBe(true);

    const retryKey = shadowBalanceRequestKey("home", SHADOW_A, KEY_1, 1)!;
    const recoveredView = resolveShadowBalanceView(retryKey, {
      key: retryKey,
      status: "loaded",
      balance: BigInt(25_000_000),
    });
    expect(
      privateCircleActions({
        phase: "Active",
        membership: "member",
        shadowBalance: recoveredView.balance,
        releasableRounds: [],
      }).canReturnToPrivate
    ).toBe(true);
  });
});

describe("STRK20 shadow balance locales and panel wiring", () => {
  it.each(LOCALES)("defines a clean shadowBalanceError and retry label in $locale", ({ messages }) => {
    const { shadowBalanceError, retry } = messages.privateMode;
    expect(typeof shadowBalanceError).toBe("string");
    expect(shadowBalanceError.trim().length).toBeGreaterThan(0);
    expect(placeholders(shadowBalanceError)).toEqual([]);
    expect(shadowBalanceError).not.toMatch(HIDDEN_CONTROLS);
    expect(shadowBalanceError).not.toMatch(/\b(yield|interest|auction|bid|lottery)\b/i);
    expect(typeof retry).toBe("string");
    expect(retry.trim().length).toBeGreaterThan(0);
  });

  it("keeps review O2 dependency array and removes silent setShadowBalance(null) in PrivateModePanel", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../components/private/PrivateModePanel.tsx"),
      "utf8"
    );
    expect(source).toContain("[mode, shadowAddress, balanceKey, balanceNonce]");
    expect(source).toContain("shadowBalanceRequestKey(");
    expect(source).toContain("resolveShadowBalanceView(");
    expect(source).toContain("Promise.resolve()");
    expect(source).toContain('status: "error"');
    expect(source).not.toContain("setShadowBalance(null)");
    expect(source).not.toContain('shadowBalance === null ? "…"');
  });

  it.each(LOCALES)("renders loading, 0, positive, and error states distinctly in $locale ($dir)", ({ locale, dir, messages }) => {
    const providerProps = {
      locale,
      messages,
      timeZone: "UTC",
    } as unknown as ComponentProps<typeof NextIntlClientProvider>;
    const pm = messages.privateMode;
    const render = (view: Parameters<typeof ShadowBalanceStatus>[0]["view"]) =>
      renderToStaticMarkup(
        createElement(
          NextIntlClientProvider,
          providerProps,
          createElement(
            "div",
            { dir },
            createElement(ShadowBalanceStatus, {
              view,
              onRetry: () => undefined,
              retryDisabled: false,
            })
          )
        )
      );

    const loadingHtml = render({ status: "loading", balance: null });
    expect(loadingHtml).toContain(`dir="${dir}"`);
    expect(loadingHtml).toContain('role="status"');
    expect(loadingHtml).toContain("…");
    expect(loadingHtml).not.toContain('role="alert"');
    expect(loadingHtml).not.toContain(pm.shadowBalanceError);

    const zeroHtml = render({ status: "loaded", balance: BigInt(0) });
    expect(zeroHtml).toContain(pm.shadowBalance.replace("{amount}", "0"));
    expect(zeroHtml).not.toContain("…");
    expect(zeroHtml).not.toContain('role="alert"');

    const loadedHtml = render({ status: "loaded", balance: BigInt(25_000_000) });
    expect(loadedHtml).toContain(pm.shadowBalance.replace("{amount}", "25"));
    expect(loadedHtml).not.toContain("…");
    expect(loadedHtml).not.toContain('role="alert"');

    const errorHtml = render({ status: "error", balance: null });
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain(pm.shadowBalanceError);
    expect(errorHtml).toContain("<button");
    expect(errorHtml).toContain(pm.retry);
    expect(errorHtml).not.toContain("…");
    expect(errorHtml).not.toContain(pm.shadowBalance.replace("{amount}", "0"));
  });
});
