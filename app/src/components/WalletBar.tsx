"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { ChainConfig } from "@/lib/chain/config";
import { getChainCircleService } from "@/lib/services";
import {
  connectCartridge,
  disconnectWallet,
  getChainConfigOrNull,
  switchPersona,
  type WalletSnapshot,
} from "@/lib/wallets/session";
import { canMintTestUsdc } from "@/lib/wallets/starkzapWallet";
import { useWallet } from "@/lib/wallets/useWallet";

export function shouldShowTestUsdcButton(
  wallet: Pick<WalletSnapshot, "mode" | "status" | "kind" | "address">,
  config:
    | (Pick<ChainConfig, "network" | "tokenAddress"> & { chainId?: string | null })
    | { network?: string | null; tokenAddress?: string | null; chainId?: string | null }
    | null,
  targetTokenAddress?: string | null
): boolean {
  return (
    wallet.mode !== "mock" &&
    wallet.status === "connected" &&
    Boolean(wallet.address) &&
    (wallet.kind === "cartridge" || wallet.kind === "devnet") &&
    canMintTestUsdc(config, targetTokenAddress)
  );
}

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
  const [minting, setMinting] = useState(false);
  const [mintStatus, setMintStatus] = useState<"idle" | "done" | "error">("idle");

  if (wallet.mode === "mock") return null;

  const message = wallet.messageKey ? t(wallet.messageKey as "notConfigured") : null;
  const showTestUsdcButton = shouldShowTestUsdcButton(wallet, getChainConfigOrNull());

  async function handleMintTestUsdc() {
    if (minting || !showTestUsdcButton) return;
    setMinting(true);
    setMintStatus("idle");
    try {
      await getChainCircleService().mintTestUsdc();
      setMintStatus("done");
    } catch {
      setMintStatus("error");
    } finally {
      setMinting(false);
    }
  }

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
      ) : wallet.kind === "private" && wallet.address ? (
        // STRK20 private mode (beta): the address is this circle's shadow account.
        <div className="flex items-center justify-between gap-2">
          <span className="text-violet-900">
            {t("privateConnectedAs", { address: short(wallet.address) })}
          </span>
          <button
            type="button"
            // Ends private mode through the session hook (no private-mode code in this bundle).
            onClick={() => void disconnectWallet()}
            className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-semibold"
          >
            {t("signOut")}
          </button>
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
      {showTestUsdcButton && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-1.5">
          <button
            type="button"
            disabled={minting || busy}
            onClick={handleMintTestUsdc}
            className="rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60"
          >
            {minting ? t("gettingTestUsdc") : t("getTestUsdc")}
          </button>
          {mintStatus === "done" && (
            <span role="status" className="text-emerald-700">
              {t("gotTestUsdc")}
            </span>
          )}
          {mintStatus === "error" && (
            <span role="alert" className="text-rose-700">
              {t("testUsdcFailed")}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
