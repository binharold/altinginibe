"use client";

import { useTranslations } from "next-intl";
import type { PrivateWalletOption } from "@/lib/strk20/walletOptions";

/**
 * Private mode (beta): the list of discovered privacy wallets (PR1 review A3). Every
 * wallet is listed, also when two use the same name; then the UI warns and shows the
 * Wallet API id and version each one reports, so a look-alike extension cannot hide the
 * real wallet.
 */
export function PrivateWalletChooser({
  wallets,
  onConnect,
}: {
  wallets: readonly PrivateWalletOption[];
  onConnect: (id: string) => void;
}) {
  const t = useTranslations("privateMode");
  const hasDuplicates = wallets.some((w) => w.duplicateName);
  return (
    <div className="space-y-2" data-testid="private-wallet-chooser">
      <p className="text-xs text-slate-700">{t("chooseWallet")}</p>
      {hasDuplicates && (
        <p role="alert" className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
          {t("duplicateWalletWarning")}
        </p>
      )}
      {wallets.map((w) => (
        <button
          key={w.id}
          type="button"
          onClick={() => onConnect(w.id)}
          className="flex w-full items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2.5 text-left text-sm font-semibold text-violet-900 hover:bg-violet-100"
        >
          {w.icon && (
            // Wallet Standard icons are data: URIs supplied by the extension.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={w.icon} alt="" className="h-5 w-5 rounded" />
          )}
          <span className="flex flex-col">
            <span>{t("connectWith", { wallet: w.name })}</span>
            {w.duplicateName && (
              <span className="text-[11px] font-normal text-violet-800">
                {t("walletIdentity", {
                  id: w.walletApiId ?? t("walletIdUnknown"),
                  version: w.walletVersion ?? t("walletIdUnknown"),
                })}
              </span>
            )}
          </span>
        </button>
      ))}
    </div>
  );
}
