"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { sameFelt } from "@/lib/chain/config";
import { CircleTxError } from "@/lib/chain/errors";
import { formatUsdcAmount } from "@/lib/dates";
import { MetadataError } from "@/lib/metadata/types";
import { getChainCircleService, getCircleService } from "@/lib/services";
import {
  contributionOf,
  membershipOf,
  privateCircleActions,
  privateStep,
  releasableRoundsFor,
  resolveShadowBalanceView,
  shadowBalanceKey,
  shadowBalanceRequestKey,
  suggestPrivateNickname,
  type ShadowBalanceRecord,
  type ShadowBalanceView,
} from "@/lib/strk20/privateFlow";
import {
  acknowledgePrivateWarning,
  bindPrivateCircle,
  clearPrivateError,
  connectPrivateWalletById,
  disconnectPrivateWallet,
  refreshShadowDeployment,
} from "@/lib/strk20/privateSession";
import { usePrivateSession } from "@/lib/strk20/usePrivateSession";
import type { CircleDetails } from "@/lib/types";
import { CheckCode } from "../forming/CheckCode";
import { PrivateModeWarning } from "./PrivateModeWarning";
import { PrivateNameClaim } from "./PrivateNameClaim";
import { PrivateTestnetTools } from "./PrivateTestnetTools";
import { PrivateViewingKeyBackup } from "./PrivateViewingKeyBackup";
import { PrivateWalletChooser } from "./PrivateWalletChooser";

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

export interface PrivateModePanelProps {
  vault: string;
  /** "join": the invite page (offers Join privately). "home": the circle dashboard. */
  mode: "join" | "home";
  details: CircleDetails | null;
  /** Join page: the display name typed by the member. */
  joinName?: string;
  /** Join page: fills the name field (nickname suggestion, PR1 review A2). */
  onSuggestName?: (name: string) => void;
  onJoined?: () => void;
  onDetailsChanged?: (details: CircleDetails) => void;
}

export function ShadowBalanceStatus({
  view,
  onRetry,
  retryDisabled = false,
}: {
  view: ShadowBalanceView;
  onRetry: () => void;
  retryDisabled?: boolean;
}) {
  const t = useTranslations("privateMode");
  if (view.status === "error") {
    return (
      <div
        role="alert"
        data-testid="shadow-balance-error"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900"
      >
        <p className="break-words font-medium leading-relaxed">{t("shadowBalanceError")}</p>
        <button
          type="button"
          disabled={retryDisabled}
          onClick={onRetry}
          className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
        >
          {t("retry")}
        </button>
      </div>
    );
  }
  if (view.status === "loaded") {
    return (
      <p data-testid="shadow-balance" className="text-xs text-slate-700">
        {t("shadowBalance", { amount: formatUsdcAmount(view.balance) })}
      </p>
    );
  }
  return (
    <p role="status" data-testid="shadow-balance-loading" className="text-xs text-slate-700">
      {t("shadowBalance", { amount: "…" })}
    </p>
  );
}

/**
 * STRK20 private mode (beta) panel. Load it through LazyPrivateModePanel, which renders
 * nothing (and fetches no code) unless NEXT_PUBLIC_PRIVATE_MODE=1 on Sepolia. Every
 * on-chain action of the circle then runs as this circle's shadow account through the
 * member's privacy wallet (Ready / Xverse); the Cartridge passkey flow stays the default
 * and is unchanged.
 */
export function PrivateModePanel({
  vault,
  mode,
  details,
  joinName = "",
  onSuggestName,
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
  const [balanceRecord, setBalanceRecord] = useState<ShadowBalanceRecord | null>(null);
  /** Bumped after an action or retry that refreshes the shadow balance. */
  const [balanceNonce, setBalanceNonce] = useState(0);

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
  // PR1 review O2: re-read the balance only when something that can change it changed,
  // not on every poll that hands over a new (equal) details object.
  const balanceKey = shadowBalanceKey(details, shadowAddress);
  const balanceRequestKey = shadowBalanceRequestKey(mode, shadowAddress, balanceKey, balanceNonce);
  const shadowBalanceView = resolveShadowBalanceView(balanceRequestKey, balanceRecord);

  useEffect(() => {
    const requestKey = shadowBalanceRequestKey(mode, shadowAddress, balanceKey, balanceNonce);
    if (!requestKey || !shadowAddress) return;
    let active = true;
    Promise.resolve()
      .then(() => getChainCircleService().readTokenBalance(shadowAddress))
      .then((balance) => {
        if (!active) return;
        if (typeof balance === "bigint" && balance >= BigInt(0)) {
          setBalanceRecord({ key: requestKey, status: "loaded", balance });
        } else {
          setBalanceRecord({ key: requestKey, status: "error" });
        }
      })
      .catch(() => {
        if (active) setBalanceRecord({ key: requestKey, status: "error" });
      });
    return () => {
      active = false;
    };
  }, [mode, shadowAddress, balanceKey, balanceNonce]);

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
    shadowBalance: shadowBalanceView.balance,
    releasableRounds: releasable,
  });
  const connected = snap.connection === "connected";
  const privateNameStored = Boolean(
    shadowAddress &&
      details?.members.some((m) => sameFelt(m.address, shadowAddress) && m.nameSource === "private")
  );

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
          <PrivateWalletChooser
            wallets={snap.wallets}
            onConnect={(id) => void connectPrivateWalletById(id)}
          />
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
                <span dir="ltr" className="font-mono" title={shadowAddress}>
                  {shortAddress(shadowAddress)}
                </span>
              </p>
              {/* The code the organizer sees and compares before approving; never the main wallet's. */}
              <p className="mt-0.5 font-medium">
                <CheckCode address={shadowAddress} />
              </p>
              <p className="mt-0.5 text-violet-800">
                {snap.shadowDeployed ? t("shadowDeployed") : t("shadowNotDeployed")}
              </p>
            </div>

            {mode === "join" && actions.canJoin && (
              <div className="space-y-2" data-testid="private-nickname-hint">
                <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">{t("nicknameHint")}</p>
                {onSuggestName && (
                  <button
                    type="button"
                    onClick={() => onSuggestName(suggestPrivateNickname())}
                    className="rounded-lg border border-violet-300 bg-white px-3 py-1.5 text-xs font-semibold text-violet-800"
                  >
                    {t("suggestNickname")}
                  </button>
                )}
              </div>
            )}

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

            {membership !== "none" && (
              <PrivateNameClaim
                vault={vault}
                shadowAddress={shadowAddress}
                nameStored={privateNameStored}
                busy={busy}
                run={run}
                onNotice={setNotice}
                onError={setActionError}
                onStored={() => {
                  if (!onDetailsChanged) return;
                  void getCircleService()
                    .getCircle(vault)
                    .then((fresh) => {
                      if (fresh) onDetailsChanged(fresh);
                    })
                    .catch(() => undefined);
                }}
              />
            )}

            {mode === "home" && membership !== "none" && (
              <div className="space-y-2">
                <ShadowBalanceStatus
                  view={shadowBalanceView}
                  onRetry={() => setBalanceNonce((n) => n + 1)}
                  retryDisabled={Boolean(busy)}
                />
                {actions.canReturnToPrivate && (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() =>
                        void run(
                          "return",
                          async () => {
                            const result = await getChainCircleService().returnPotToPrivate(vault);
                            setBalanceNonce((n) => n + 1);
                            onDetailsChanged?.(result.details);
                            setNotice(t(result.status === "collected" ? "returnDone" : "returnReleasedElsewhere"));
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

        {connected && (step === "ready" || step === "needsBinding") && <PrivateViewingKeyBackup />}

        {connected && (step === "ready" || step === "needsBinding") && (
          <PrivateTestnetTools
            busy={busy}
            run={run}
            onNotice={setNotice}
            onError={setActionError}
            contribution={contributionOf(details)}
          />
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
