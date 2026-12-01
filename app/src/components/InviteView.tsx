"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { formatUsdcAmount } from "@/lib/dates";
import { DEFAULT_CIRCLE_ID } from "@/lib/circleRules";
import { CircleTxError } from "@/lib/chain/errors";
import { sameFelt } from "@/lib/chain/config";
import { getChainCircleService, getCircleService, isChainMode } from "@/lib/services";
import { useWallet } from "@/lib/wallets/useWallet";
import {
  buildSmsShareUrl,
  buildTelegramShareUrl,
  buildWhatsAppShareUrl,
  canUseWebShare,
} from "@/lib/share";
import type { CircleDetails } from "@/lib/types";

export function InviteView({ circleId }: { circleId?: string }) {
  const t = useTranslations("invite");
  const tCommon = useTranslations("common");
  const tHome = useTranslations("home");

  const [details, setDetails] = useState<CircleDetails | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [origin, setOrigin] = useState<string | undefined>(undefined);
  const [webShareAvailable, setWebShareAvailable] = useState(false);
  const [copied, setCopied] = useState(false);
  // Chain mode, organizer on a device without the invite code (device-bound invites).
  const [codelessCircle, setCodelessCircle] = useState<CircleDetails | null>(null);
  const [addingCode, setAddingCode] = useState(false);
  const [addCodeError, setAddCodeError] = useState<string | null>(null);
  const wallet = useWallet();
  const tErr = useTranslations("txErrors");

  useEffect(() => {
    let active = true;
    async function load() {
      setLoadError(false);
      try {
        const circleService = getCircleService();
        const chain = isChainMode();
        const targetId = circleId || (chain ? null : DEFAULT_CIRCLE_ID);
        const found = targetId ? await circleService.getCircle(targetId) : null;
        if (!active) return;

        setOrigin(window.location.origin);
        setWebShareAvailable(canUseWebShare());

        if (!found && circleId) {
          // Unknown explicit circle ID shows not-found instead of falling back to default circle (A-12).
          setNotFound(true);
          setDetails(null);
          return;
        }

        const resolved = found ?? (await circleService.getDefaultCircle());
        if (!active) return;
        // Chain mode: an invite can only be shared from the device that holds its code.
        if (!resolved || !resolved.circle.inviteCode) {
          setCodelessCircle(chain && resolved ? resolved : null);
          setNotFound(true);
          setDetails(null);
          return;
        }
        setNotFound(false);
        setDetails(resolved);
      } catch {
        if (active) {
          setLoadError(true);
          setDetails(null);
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [circleId, reloadKey]);

  const isOrganizerHere =
    codelessCircle !== null &&
    codelessCircle.circle.phase === "Forming" &&
    wallet.address !== null &&
    sameFelt(wallet.address, codelessCircle.circle.organizer);

  async function handleAddDeviceCode() {
    if (!codelessCircle || addingCode) return;
    setAddingCode(true);
    setAddCodeError(null);
    try {
      const updated = await getChainCircleService().addDeviceInviteCode(codelessCircle.circle.vaultAddress);
      setCodelessCircle(null);
      setNotFound(false);
      setDetails(updated);
    } catch (err) {
      setAddCodeError(err instanceof CircleTxError ? tErr(err.key) : t("addDeviceCodeFailed"));
    } finally {
      setAddingCode(false);
    }
  }

  if (loadError) {
    return (
      <section role="alert" className="rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
        <p className="text-sm text-rose-700">{tHome("loadError")}</p>
        <button
          type="button"
          onClick={() => setReloadKey((n) => n + 1)}
          className="mt-4 inline-block rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white"
        >
          {tCommon("retry")}
        </button>
      </section>
    );
  }

  if (notFound && isOrganizerHere) {
    return (
      <section className="rounded-2xl border border-amber-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold text-slate-900">{t("deviceCodeTitle")}</h1>
        <p className="mt-2 text-sm text-slate-600">{t("deviceCodeBody")}</p>
        <button
          type="button"
          onClick={handleAddDeviceCode}
          disabled={addingCode}
          className="mt-4 inline-block rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
        >
          {addingCode ? tCommon("loading") : t("addDeviceCodeButton")}
        </button>
        {addCodeError && (
          <p role="alert" className="mt-3 text-sm text-rose-700">
            {addCodeError}
          </p>
        )}
      </section>
    );
  }

  if (notFound) {
    return (
      <section className="rounded-2xl border border-amber-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold text-slate-900">
          {t("notFoundTitle")}
        </h1>
        <p className="mt-2 text-sm text-slate-600">{t("notFoundBody")}</p>
        <Link
          href="/"
          className="mt-4 inline-block rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white"
        >
          {t("backToHomeButton")}
        </Link>
      </section>
    );
  }

  if (!details) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
        {tCommon("loading")}
      </div>
    );
  }

  const { circle } = details;
  const inviteUrl = getCircleService().buildInviteUrl(
    circle.vaultAddress,
    circle.inviteCode,
    origin
  );
  const joinPath = `/join/${encodeURIComponent(circle.vaultAddress)}#t=${encodeURIComponent(circle.inviteCode)}`;
  const amountUsdc = formatUsdcAmount(circle.contribution);
  const periodLabel =
    circle.periodKind === "Weekly" ? tCommon("week") : tCommon("month");

  const shareText = t("shareMessage", {
    circleName: circle.name,
    amount: amountUsdc,
    token: circle.tokenSymbol,
    period: periodLabel,
    count: circle.size,
    url: inviteUrl,
  });

  const telegramText = t("telegramShareMessage", {
    circleName: circle.name,
    amount: amountUsdc,
    token: circle.tokenSymbol,
    period: periodLabel,
    count: circle.size,
  });

  const whatsappHref = buildWhatsAppShareUrl(shareText);
  const telegramHref = buildTelegramShareUrl(inviteUrl, telegramText);
  const smsHref = buildSmsShareUrl(shareText);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  async function handleWebShare() {
    if (!canUseWebShare()) return;
    try {
      await navigator.share({
        title: circle.name,
        text: telegramText,
        url: inviteUrl,
      });
    } catch {
      // User cancelled share sheet or platform rejected share; no-op.
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{t("title")}</h1>
        <p className="mt-1 text-sm text-slate-600">{t("subtitle")}</p>
      </div>

      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <span className="block text-xs font-semibold text-slate-700">
            {t("linkLabel")}
          </span>
          <div className="mt-1.5 flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={inviteUrl}
              aria-label={t("linkLabel")}
              className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-xs text-slate-800"
            />
            <button
              type="button"
              onClick={handleCopy}
              className="shrink-0 rounded-xl bg-teal-700 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-teal-800"
            >
              {copied ? t("copiedButton") : t("copyButton")}
            </button>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            {t("noDirectTransferNote")}
          </p>
        </div>

        <div className="border-t border-slate-100 pt-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {t("shareTitle")}
          </h2>
          <div className="mt-2.5 grid grid-cols-1 gap-2">
            {webShareAvailable && (
              <button
                type="button"
                onClick={handleWebShare}
                className="flex items-center justify-center rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white hover:bg-teal-800"
              >
                {t("webShareButton")}
              </button>
            )}
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              {t("whatsappButton")}
            </a>
            <a
              href={telegramHref}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center rounded-xl bg-sky-600 px-4 py-3 text-sm font-semibold text-white hover:bg-sky-700"
            >
              {t("telegramButton")}
            </a>
            <a
              href={smsHref}
              className="flex items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              {t("smsButton")}
            </a>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-2">
        <Link
          href={joinPath}
          className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-center text-sm font-semibold text-teal-800 hover:bg-teal-100"
        >
          {t("previewJoinButton")}
        </Link>
        <Link
          href={`/?circle=${encodeURIComponent(circle.id)}`}
          className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-center text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          {t("backToHomeButton")}
        </Link>
      </div>
    </div>
  );
}
