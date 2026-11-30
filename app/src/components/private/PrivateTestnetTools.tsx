"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { formatUsdcAmount, parseUsdcAmount } from "@/lib/dates";
import {
  mintTestTokenToPrivateWallet,
  readPrivateBalances,
  shieldTestToken,
  type PrivateBalances,
} from "@/lib/strk20/privateTools";

/** STRK has 18 decimals; two decimals are enough for a fee check. */
export function formatStrk(baseUnits: bigint): string {
  const scale = BigInt(10) ** BigInt(16);
  const hundredths = baseUnits / scale;
  const whole = hundredths / BigInt(100);
  const frac = (hundredths % BigInt(100)).toString().padStart(2, "0");
  return `${whole}.${frac}`;
}

export type RunAction = (label: string, action: () => Promise<void>, fallback: string) => Promise<void>;

/**
 * Private mode (beta) testnet tools (split out of PrivateModePanel, PR1 review O3): public
 * actions of the member's own wallet on Sepolia and the explicit private-balance read.
 * A balance the wallet does not report readably shows "could not read", never 0 (S5).
 */
export function PrivateTestnetTools({
  busy,
  run,
  onNotice,
  onError,
}: {
  busy: string | null;
  run: RunAction;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const t = useTranslations("privateMode");
  const [shieldAmount, setShieldAmount] = useState("100");
  const [balances, setBalances] = useState<PrivateBalances | null>(null);
  const unreadable = t("balanceUnreadable");

  return (
    <details className="rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-700">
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
            onChange={(e) => setShieldAmount(e.target.value)}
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
              void run(
                "shield",
                async () => {
                  await shieldTestToken(amount);
                  onNotice(t("shieldDone"));
                },
                t("toolFailed")
              );
            }}
            className="flex-1 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 font-semibold text-violet-900 disabled:opacity-60"
          >
            {busy === "shield" ? t("working") : t("shieldButton")}
          </button>
        </div>
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() =>
            void run(
              "balances",
              async () => {
                setBalances(await readPrivateBalances());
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
