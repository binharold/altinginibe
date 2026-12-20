"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { formatUsdcAmount, parseUsdcAmount } from "@/lib/dates";
import { shieldAmountMatchesContribution } from "@/lib/strk20/privateFlow";
import {
  getPrivateBalanceSessionToken,
  mintTestTokenToPrivateWallet,
  readPrivateBalances,
  shieldTestToken,
  subscribePrivateBalanceSession,
} from "@/lib/strk20/privateTools";
import {
  attachBalanceVisibilityListeners,
  createBalanceVisibilityController,
} from "./balanceVisibility";

const STRK_DECIMALS = 18;

/** Exact 18-decimal STRK formatting without rounding or floating-point math. */
export function formatStrk(baseUnits: bigint): string {
  if (baseUnits < BigInt(0)) {
    throw new RangeError("STRK base units cannot be negative");
  }
  const padded = baseUnits.toString().padStart(STRK_DECIMALS + 1, "0");
  const whole = padded.slice(0, -STRK_DECIMALS);
  const frac = padded.slice(-STRK_DECIMALS).replace(/0+$/, "");
  return frac.length > 0 ? `${whole}.${frac}` : whole;
}

export type RunAction = (label: string, action: () => Promise<void>, fallback: string) => Promise<void>;

/**
 * Private mode (beta) testnet tools (split out of PrivateModePanel, PR1 review O3): public
 * actions of the member's own wallet on Sepolia and the explicit private-balance read.
 * A balance the wallet does not report readably shows "could not read", never 0 (S5).
 * A shield of exactly N contributions of this circle needs a second tap (privacy pattern).
 */
export function PrivateTestnetTools({
  busy,
  run,
  onNotice,
  onError,
  contribution = null,
}: {
  busy: string | null;
  run: RunAction;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
  /** This circle's contribution in base units, when known (shield-amount warning). */
  contribution?: bigint | null;
}) {
  const t = useTranslations("privateMode");
  const [shieldAmount, setShieldAmount] = useState("100");
  /** Base-unit amount whose pattern warning is showing; the next tap on it shields. */
  const [patternWarningFor, setPatternWarningFor] = useState<string | null>(null);
  const detailsRef = useRef<HTMLDetailsElement | null>(null);
  const [controller] = useState(() =>
    createBalanceVisibilityController({
      readBalances: readPrivateBalances,
      getSessionToken: getPrivateBalanceSessionToken,
    })
  );
  const { balances } = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState
  );
  const unreadable = t("balanceUnreadable");

  useEffect(() => {
    return attachBalanceVisibilityListeners(controller, {
      document: typeof document === "undefined" ? undefined : document,
      window: typeof window === "undefined" ? undefined : window,
      isPanelOpen: () => Boolean(detailsRef.current?.open),
      subscribeSession: subscribePrivateBalanceSession,
    });
  }, [controller]);

  return (
    <details
      ref={detailsRef}
      onToggle={(e) => controller.setPanelOpen(e.currentTarget.open)}
      className="rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-700"
    >
      <summary className="cursor-pointer font-semibold text-slate-800">{t("testnetTools")}</summary>
      <div className="mt-2 space-y-2">
        <p className="text-slate-500">{t("testnetToolsNote")}</p>
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() =>
            void run(
              "mint",
              async () => {
                await mintTestTokenToPrivateWallet();
                onNotice(t("mintDone"));
              },
              t("toolFailed")
            )
          }
          className="w-full rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 font-semibold text-violet-900 disabled:opacity-60"
        >
          {busy === "mint" ? t("working") : t("mintToWallet")}
        </button>
        <div className="flex items-center gap-2">
          <input
            type="text"
            inputMode="decimal"
            aria-label={t("shieldAmountLabel")}
            value={shieldAmount}
            onChange={(e) => {
              setShieldAmount(e.target.value);
              setPatternWarningFor(null);
            }}
            className="w-24 rounded-lg border border-slate-300 px-2 py-1.5"
          />
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => {
              let amount: bigint;
              try {
                amount = BigInt(parseUsdcAmount(shieldAmount));
              } catch {
                onError(t("shieldAmountInvalid"));
                return;
              }
              if (amount <= BigInt(0)) {
                onError(t("shieldAmountInvalid"));
                return;
              }
              const key = amount.toString();
              if (shieldAmountMatchesContribution(amount, contribution) && patternWarningFor !== key) {
                // First tap: explain the pattern; a second tap on the same amount shields.
                setPatternWarningFor(key);
                return;
              }
              setPatternWarningFor(null);
              void run(
                "shield",
                async () => {
                  controller.onShieldStarted();
                  await shieldTestToken(amount);
                  onNotice(t("shieldDone"));
                },
                t("toolFailed")
              );
            }}
            className="flex-1 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 font-semibold text-violet-900 disabled:opacity-60"
          >
            {busy === "shield" ? t("working") : patternWarningFor ? t("shieldAnyway") : t("shieldButton")}
          </button>
        </div>
        {patternWarningFor && (
          <p
            role="status"
            data-testid="shield-pattern-warning"
            className="rounded-lg bg-amber-50 px-2.5 py-2 text-amber-900"
          >
            {t("shieldPatternWarning")}
          </p>
        )}
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() =>
            void run(
              "balances",
              async () => {
                if (detailsRef.current?.open && !controller.getState().panelOpen) {
                  controller.setPanelOpen(true);
                }
                await controller.requestRead();
              },
              t("toolFailed")
            )
          }
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-800 disabled:opacity-60"
        >
          {busy === "balances" ? t("working") : t("readBalances")}
        </button>
        {balances && (
          <p role="status" className="text-slate-700">
            {t("balancesResult", {
              token: balances.token === null ? unreadable : formatUsdcAmount(balances.token),
              strk: balances.strk === null ? unreadable : formatStrk(balances.strk),
            })}
          </p>
        )}
      </div>
    </details>
  );
}
