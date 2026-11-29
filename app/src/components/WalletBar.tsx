"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  connectCartridge,
  disconnectWallet,
  switchPersona,
} from "@/lib/wallets/session";
import { useWallet } from "@/lib/wallets/useWallet";

function short(address: string): string {
  const hex = address.toLowerCase();
  return `${hex.slice(0, 6)}…${hex.slice(-4)}`;
}

/**
 * Header strip for chain modes: the devnet persona switcher, the passkey sign-in
 * button (Starkzap + Cartridge Controller) or the read-only explanation.
 * Mock mode keeps the existing "Simulated" badge in AppShell instead.
 */
export function WalletBar() {
  const t = useTranslations("wallet");
  const wallet = useWallet();
  const [busy, setBusy] = useState(false);

  if (wallet.mode === "mock") return null;

  const message = wallet.messageKey ? t(wallet.messageKey as "notConfigured") : null;

  return (
    <div className="border-t border-slate-200 bg-slate-50 px-4 py-2 text-[11px] text-slate-700">
      {wallet.kind === "devnet" ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">{t("devnetLabel")}</span>
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800 ring-1 ring-emerald-200">
              {t("gaslessBadge")}
            </span>
          </div>
          <label className="flex items-center justify-between gap-2">
            <span>{t("personaLabel")}</span>
            <select
              aria-label={t("personaLabel")}
              value={wallet.personaIndex ?? 0}
              disabled={busy}
              onChange={async (e) => {
                setBusy(true);
                try {
                  await switchPersona(Number(e.target.value));
                } finally {
                  setBusy(false);
                }
              }}
              className="max-w-[70%] rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px]"
            >
              {wallet.personas.map((p) => (
                <option key={p.index} value={p.index}>
                  {t("personaOption", { index: p.index, address: short(p.address) })}
                </option>
              ))}
            </select>
          </label>
          <p className="text-slate-500">{t("devnetHint")}</p>
        </div>
      ) : wallet.kind === "cartridge" && wallet.address ? (
        <div className="flex items-center justify-between gap-2">
          <span>{t("connectedAs", { address: short(wallet.address) })}</span>
          <button
            type="button"
            onClick={() => void disconnectWallet()}
            className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-semibold"
          >
            {t("signOut")}
          </button>
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy || wallet.status === "connecting"}
              onClick={async () => {
                setBusy(true);
                try {
                  await connectCartridge();
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white disabled:opacity-60"
            >
              {wallet.status === "connecting" ? t("signingIn") : t("signInPasskey")}
            </button>
            <button
              type="button"
              disabled
              title={t("emailComingSoonHint")}
              className="cursor-not-allowed rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-400"
            >
              {t("emailComingSoon")}
            </button>
          </div>
          {wallet.status === "readOnly" && (
            <p role="status" className="text-amber-800">
              <span className="font-semibold">{t("readOnly")}: </span>
              {message}
            </p>
          )}
        </div>
      )}
      {wallet.kind === "devnet" && message && <p className="mt-1 text-amber-800">{message}</p>}
    </div>
  );
}
