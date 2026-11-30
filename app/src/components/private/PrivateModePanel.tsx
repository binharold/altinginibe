"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { CircleTxError } from "@/lib/chain/errors";
import { formatUsdcAmount, parseUsdcAmount } from "@/lib/dates";
import { MetadataError } from "@/lib/metadata/types";
import { getChainCircleService, getCircleService } from "@/lib/services";
import {
  membershipOf,
  privateCircleActions,
  privateStep,
  releasableRoundsFor,
} from "@/lib/strk20/privateFlow";
import {
  acknowledgePrivateWarning,
  bindPrivateCircle,
  clearPrivateError,
  connectPrivateWalletByName,
  disconnectPrivateWallet,
  mintTestTokenToPrivateWallet,
  readPrivateBalances,
  refreshShadowDeployment,
  shieldTestToken,
} from "@/lib/strk20/privateSession";
import { usePrivateSession } from "@/lib/strk20/usePrivateSession";
import type { CircleDetails } from "@/lib/types";
import { PrivateModeWarning } from "./PrivateModeWarning";

/** Private-mode keys that are not transaction errors (wallet connection problems). */
const CONNECTION_ERROR_KEYS = new Set([
  "PRIVATE_WRONG_NETWORK",
  "PRIVATE_NO_ACCOUNT",
  "PRIVATE_WALLET_CHANGED",
]);

function shortAddress(address: string): string {
  const hex = address.toLowerCase();
  return hex.length <= 14 ? hex : `${hex.slice(0, 8)}…${hex.slice(-6)}`;
}

/** STRK has 18 decimals; two decimals are enough for a fee check. */
function formatStrk(baseUnits: bigint): string {
  const scale = BigInt(10) ** BigInt(16);
  const hundredths = baseUnits / scale;
  const whole = hundredths / BigInt(100);
  const frac = (hundredths % BigInt(100)).toString().padStart(2, "0");
  return `${whole}.${frac}`;
}

interface PrivateModePanelProps {
  vault: string;
  /** "join": the invite page (offers Join privately). "home": the circle dashboard. */
  mode: "join" | "home";
  details: CircleDetails | null;
  /** Join page: the display name typed by the member. */
  joinName?: string;
  onJoined?: () => void;
  onDetailsChanged?: (details: CircleDetails) => void;
}

/**
 * STRK20 private mode (beta) panel. Renders nothing unless NEXT_PUBLIC_PRIVATE_MODE=1 on
 * Sepolia. Every on-chain action of the circle then runs as this circle's shadow account
 * through the member's privacy wallet (Ready / Xverse); the Cartridge passkey flow stays
 * the default and is unchanged.
 */
export function PrivateModePanel({
  vault,
  mode,
  details,
  joinName = "",
  onJoined,
  onDetailsChanged,
}: PrivateModePanelProps) {
  const t = useTranslations("privateMode");
  const tErr = useTranslations("txErrors");
  const tJoin = useTranslations("join");
  const snap = usePrivateSession();
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showWarning, setShowWarning] = useState(false);
  const [shadowBalance, setShadowBalance] = useState<bigint | null>(null);
  const [shieldAmount, setShieldAmount] = useState("100");
  const [privateBalances, setPrivateBalances] = useState<{ token: bigint; strk: bigint } | null>(null);

  const step = privateStep({
    availability: snap.availability,
    acknowledged: snap.acknowledged,
    walletCount: snap.wallets.length,
    connection: snap.connection,
    boundVault: snap.boundVault,
    viewedVault: vault,
    binding: snap.binding,
    errorKey: snap.errorKey,
  });
  const shadowAddress = step === "ready" ? snap.shadowAddress : null;

  useEffect(() => {
    if (mode !== "home" || !shadowAddress) return;
    let active = true;
    getChainCircleService()
      .readTokenBalance(shadowAddress)
      .then((balance) => {
        if (active) setShadowBalance(balance);
      })
      .catch(() => {
        if (active) setShadowBalance(null);
      });
    return () => {
      active = false;
    };
  }, [mode, shadowAddress, details]);

  if (step === "off") return null;

  function errorText(key: string): string {
    if (CONNECTION_ERROR_KEYS.has(key)) return t(`errors.${key}` as "errors.PRIVATE_WRONG_NETWORK");
    return tErr(key as "UNKNOWN");
  }

  function describe(err: unknown, fallback: string): string {
    if (err instanceof MetadataError && err.code === "NAME_TAKEN") return tJoin("nameTaken");
    if (err instanceof CircleTxError) return errorText(err.key);
    return fallback;
  }

  async function run(label: string, action: () => Promise<void>, fallback: string) {
    if (busy) return;
    setBusy(label);
    setActionError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setActionError(describe(err, fallback));
    } finally {
      setBusy(null);
    }
  }

  const membership = details ? membershipOf(details, shadowAddress) : "none";
  const releasable = details ? releasableRoundsFor(details, shadowAddress) : [];
  const actions = privateCircleActions({
    phase: details?.circle.phase ?? "Forming",
    membership,
    shadowBalance,
    releasableRounds: releasable,
  });
  const connected = snap.connection === "connected";

  return (
    <section
      className="rounded-2xl border border-violet-200 bg-white p-4 shadow-sm"
      data-testid="private-mode-panel"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-violet-900">{t("panelTitle")}</h2>
        <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-800">
          {t("betaBadge")}
        </span>
      </div>
      <p className="mt-1 text-xs text-slate-600">{t("panelIntro")}</p>

      <div className="mt-3 space-y-3">
        {step === "intro" && <PrivateModeWarning onAccept={acknowledgePrivateWarning} />}

        {step === "noWallet" && <p className="text-xs text-slate-700">{t("noWallet")}</p>}

        {step === "chooseWallet" && (
          <div className="space-y-2">
            <p className="text-xs text-slate-700">{t("chooseWallet")}</p>
            {snap.wallets.map((w) => (
              <button
                key={w.name}
                type="button"
                onClick={() => void connectPrivateWalletByName(w.name)}
                className="flex w-full items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2.5 text-sm font-semibold text-violet-900 hover:bg-violet-100"
              >
                {w.icon && (
                  // Wallet Standard icons are data: URIs supplied by the extension.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={w.icon} alt="" className="h-5 w-5 rounded" />
                )}
                <span>{t("connectWith", { wallet: w.name })}</span>
              </button>
            ))}
          </div>
        )}

        {step === "connecting" && <p role="status" className="text-xs text-slate-700">{t("connecting")}</p>}

        {step === "binding" && <p role="status" className="text-xs text-slate-700">{t("binding")}</p>}

        {step === "needsBinding" && (
          <div className="space-y-2">
            <p className="text-xs text-slate-700">{t("bindExplain", { wallet: snap.walletName ?? "" })}</p>
            <button
              type="button"
              onClick={() => void bindPrivateCircle(vault)}
              className="w-full rounded-xl bg-violet-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-800"
            >
              {t("bindButton")}
            </button>
          </div>
        )}

        {(step === "notRegistered" || step === "error") && (
          <div className="space-y-2">
            <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {step === "notRegistered" ? t("notRegistered") : errorText(snap.errorKey ?? "UNKNOWN")}
            </p>
            <button
              type="button"
              onClick={() => {
                clearPrivateError();
                if (connected) void bindPrivateCircle(vault);
              }}
              className="rounded-xl border border-violet-300 bg-white px-3 py-2 text-xs font-semibold text-violet-800"
            >
              {t("retry")}
            </button>
          </div>
        )}

        {step === "ready" && shadowAddress && (
          <div className="space-y-3">
            <div className="rounded-xl bg-violet-50 px-3 py-2 text-xs text-violet-900">
              <p>
                <span className="font-semibold">{t("shadowLabel")}</span>{" "}
                <span className="font-mono" title={shadowAddress}>
                  {shortAddress(shadowAddress)}
                </span>
              </p>
              <p className="mt-0.5 text-violet-800">
                {snap.shadowDeployed ? t("shadowDeployed") : t("shadowNotDeployed")}
              </p>
            </div>

            {mode === "join" && actions.canJoin && (
              <button
                type="button"
                disabled={Boolean(busy) || joinName.trim().length === 0}
                onClick={() =>
                  void run(
                    "join",
                    async () => {
                      await getCircleService().requestJoin(vault, {
                        address: shadowAddress,
                        displayName: joinName,
                      });
                      await refreshShadowDeployment();
                      onJoined?.();
                    },
                    tJoin("requestFailed")
                  )
                }
                className="w-full rounded-xl bg-violet-700 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-violet-800 disabled:opacity-60"
              >
                {busy === "join" ? t("joiningPrivately") : t("joinPrivately")}
              </button>
            )}
            {mode === "join" && actions.canJoin && (
              <p className="text-xs text-slate-500">{t("joinFeeNote")}</p>
            )}
            {membership === "pending" && <p className="text-xs text-slate-700">{t("pendingNote")}</p>}
            {membership === "member" && mode === "join" && (
              <p className="text-xs text-slate-700">{t("memberNote")}</p>
            )}
            {membership === "none" && mode === "home" && (
              <p className="text-xs text-slate-700">{t("notMemberNote")}</p>
            )}

            {mode === "home" && membership !== "none" && (
              <div className="space-y-2">
                <p className="text-xs text-slate-700">
                  {t("shadowBalance", {
                    amount: shadowBalance === null ? "…" : formatUsdcAmount(shadowBalance),
                  })}
                </p>
                {actions.canReturnToPrivate && (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() =>
                        void run(
                          "return",
                          async () => {
                            const updated = await getChainCircleService().returnPotToPrivate(vault);
                            onDetailsChanged?.(updated);
                            setNotice(t("returnDone"));
                          },
                          t("returnFailed")
                        )
                      }
                      className="w-full rounded-xl bg-violet-700 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-violet-800 disabled:opacity-60"
                    >
                      {busy === "return" ? t("returning") : t("returnToPrivate")}
                    </button>
                    <p className="text-xs text-slate-500">{t("returnNote")}</p>
                  </>
                )}
                <p className="text-xs text-slate-500">{t("payNote")}</p>
              </div>
            )}
          </div>
        )}

        {notice && (
          <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
            {notice}
          </p>
        )}
        {actionError && (
          <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {actionError}
          </p>
        )}

        {connected && (step === "ready" || step === "needsBinding") && (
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
                      setNotice(t("mintDone"));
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
                      setActionError(t("shieldAmountInvalid"));
                      return;
                    }
                    if (amount <= BigInt(0)) {
                      setActionError(t("shieldAmountInvalid"));
                      return;
                    }
                    void run(
                      "shield",
                      async () => {
                        await shieldTestToken(amount);
                        setNotice(t("shieldDone"));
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
                      setPrivateBalances(await readPrivateBalances());
                    },
                    t("toolFailed")
                  )
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-800 disabled:opacity-60"
              >
                {busy === "balances" ? t("working") : t("readBalances")}
              </button>
              {privateBalances && (
                <p role="status" className="text-slate-700">
                  {t("balancesResult", {
                    token: formatUsdcAmount(privateBalances.token),
                    strk: formatStrk(privateBalances.strk),
                  })}
                </p>
              )}
            </div>
          </details>
        )}

        {step !== "intro" && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
            <button
              type="button"
              onClick={() => setShowWarning((v) => !v)}
              className="text-xs font-semibold text-violet-800 underline underline-offset-2"
            >
              {showWarning ? t("hideWarning") : t("showWarning")}
            </button>
            {connected && (
              <button
                type="button"
                onClick={() => void disconnectPrivateWallet()}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700"
              >
                {t("disconnect")}
              </button>
            )}
          </div>
        )}
        {showWarning && step !== "intro" && <PrivateModeWarning readOnly />}
      </div>
    </section>
  );
}
