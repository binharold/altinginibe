"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { formatMoney } from "@/lib/dates";
import { DEFAULT_CIRCLE_ID } from "@/lib/circleRules";
import { copyText } from "@/lib/clipboard";
import { CircleTxError } from "@/lib/chain/errors";
import { sameAddress } from "@/lib/homeActions";
import { getChainCircleService, getCircleService, isChainMode } from "@/lib/services";
import { stripHiddenFormatCharacters } from "@/lib/textSafety";
import { useWallet } from "@/lib/wallets/useWallet";
import {
  buildSmsShareUrl,
  buildTelegramShareUrl,
  buildWhatsAppShareUrl,
  canUseWebShare,
} from "@/lib/share";
import type { CircleDetails } from "@/lib/types";
import {
  IconAlertTriangle,
  IconCheck,
  IconCopy,
  IconMessage,
  IconShare,
  IconShield,
  IconTelegram,
  IconWhatsApp,
} from "./Icons";
import { CardSkeleton } from "./Skeletons";

export function InviteView({ circleId }: { circleId?: string }) {
  const t = useTranslations("invite");
  const tCommon = useTranslations("common");

  const [details, setDetails] = useState<CircleDetails | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [origin, setOrigin] = useState<string | undefined>(undefined);
  const [webShareAvailable, setWebShareAvailable] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const linkInputRef = useRef<HTMLInputElement>(null);
  const [applicant, setApplicant] = useState("");
  const [signedTicket, setSignedTicket] = useState<{ vault: string; code: string; ticket: string } | null>(null);
  const [signingTicket, setSigningTicket] = useState(false);
  const [ticketError, setTicketError] = useState(false);
  // Chain mode, organizer on a device without the invite code (device-bound invites).
  const [codelessCircle, setCodelessCircle] = useState<CircleDetails | null>(null);
  const [addingCode, setAddingCode] = useState(false);
  const [addCodeError, setAddCodeError] = useState<string | null>(null);
  const wallet = useWallet();
  const tErr = useTranslations("txErrors");

  useEffect(() => {
    let active = true;
    async function load() {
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
        // Chain mode: an invite can only be shared from the device that holds its code.
        if (!resolved || !resolved.circle.inviteCode) {
          if (active) {
            setCodelessCircle(chain && resolved ? resolved : null);
            setNotFound(true);
            setDetails(null);
          }
          return;
        }
        if (active) {
          setNotFound(false);
          setDetails(resolved);
        }
      } catch {
        if (active) {
          setCodelessCircle(null);
          setNotFound(true);
          setDetails(null);
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [circleId]);

  const isOrganizerHere =
    codelessCircle !== null &&
    wallet.address !== null &&
    sameAddress(wallet.address, codelessCircle.circle.organizer);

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

  if (notFound && isOrganizerHere) {
    return (
      <section className="surface-card border-amber-200 p-6 text-center">
        <div className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
          <IconAlertTriangle className="h-5 w-5" />
        </div>
        <h1 className="text-lg font-bold text-slate-900">{t("deviceCodeTitle")}</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">{t("deviceCodeBody")}</p>
        <button
          type="button"
          onClick={handleAddDeviceCode}
          disabled={addingCode}
          className="mt-5 inline-flex min-h-[46px] items-center justify-center rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-60"
        >
          {addingCode ? tCommon("loading") : t("addDeviceCodeButton")}
        </button>
        {addCodeError && (
          <p role="alert" className="mt-3 text-xs font-medium text-rose-700">
            {addCodeError}
          </p>
        )}
      </section>
    );
  }

  if (notFound) {
    return (
      <section className="surface-card border-amber-200 p-6 text-center">
        <div className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
          <IconAlertTriangle className="h-5 w-5" />
        </div>
        <h1 className="text-lg font-bold text-slate-900">
          {t("notFoundTitle")}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">{t("notFoundBody")}</p>
        <Link
          href="/"
          className="mt-5 inline-flex min-h-[46px] items-center justify-center rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800"
        >
          {t("backToHomeButton")}
        </Link>
      </section>
    );
  }

  if (!details) {
    return <CardSkeleton label={tCommon("loading")} rows={4} />;
  }

  const { circle } = details;
  const canReplaceLink = isChainMode() && wallet.address !== null && sameAddress(wallet.address, circle.organizer);
  const ticket = signedTicket?.vault === circle.vaultAddress && signedTicket.code === circle.inviteCode
    ? signedTicket.ticket
    : null;
  const sharedTicket = ticket && canReplaceLink ? `&ticket=${encodeURIComponent(ticket)}` : "";
  const inviteUrl = !circle.requiresInviteTicket || sharedTicket
    ? getCircleService().buildInviteUrl(circle.vaultAddress, circle.inviteCode, origin) + sharedTicket
    : "";
  const joinPath = `/join/${encodeURIComponent(circle.vaultAddress)}#t=${encodeURIComponent(circle.inviteCode)}${sharedTicket}`;
  const amountUsdc = formatMoney(circle.contribution);
  const periodLabel =
    circle.periodKind === "Weekly" ? tCommon("week") : tCommon("month");
  const safeCircleName = stripHiddenFormatCharacters(circle.name);

  const shareText = t("shareMessage", {
    circleName: safeCircleName,
    amount: amountUsdc,
    period: periodLabel,
    count: circle.size,
    url: inviteUrl,
  });

  const telegramText = t("telegramShareMessage", {
    circleName: safeCircleName,
    amount: amountUsdc,
    period: periodLabel,
    count: circle.size,
  });

  const whatsappHref = buildWhatsAppShareUrl(shareText);
  const telegramHref = buildTelegramShareUrl(inviteUrl, telegramText);
  const smsHref = buildSmsShareUrl(shareText);

  async function handleSignTicket() {
    if (signingTicket) return;
    setSigningTicket(true);
    setTicketError(false);
    setSignedTicket(null);
    try {
      const ticket = await getChainCircleService().signInviteTicket(circle.vaultAddress, applicant);
      setSignedTicket({ vault: circle.vaultAddress, code: circle.inviteCode, ticket });
      setCopied(false);
      setCopyFailed(false);
    } catch {
      setTicketError(true);
    } finally {
      setSigningTicket(false);
    }
  }

  async function handleReplaceLink() {
    if (addingCode) return;
    setAddingCode(true);
    setAddCodeError(null);
    try {
      setDetails(await getChainCircleService().rotateDeviceInviteCode(circle.vaultAddress));
      setSignedTicket(null);
      setCopied(false);
      setCopyFailed(false);
    } catch (err) {
      setAddCodeError(err instanceof CircleTxError ? tErr(err.key) : t("replaceCodeFailed"));
    } finally {
      setAddingCode(false);
    }
  }

  async function handleCopy() {
    if (await copyText(inviteUrl)) {
      setCopyFailed(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      return;
    }
    // No clipboard here (some in-app browsers, older phones): select the link so a long
    // press copies it, and say so instead of doing nothing.
    setCopied(false);
    setCopyFailed(true);
    linkInputRef.current?.focus();
    linkInputRef.current?.select();
  }

  async function handleWebShare() {
    if (!canUseWebShare()) return;
    try {
      await navigator.share({
        title: safeCircleName,
        text: telegramText,
        url: inviteUrl,
      });
    } catch {
      // User cancelled share sheet or platform rejected share; no-op.
    }
  }

  return (
    <div className="animate-fade-in space-y-4">
      <div className="px-0.5">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-800 ring-1 ring-teal-200/70">
          <bdi>{circle.name}</bdi>
          <span aria-hidden="true">·</span>
          <span dir="ltr" className="tabular-nums">
            {amountUsdc}/{periodLabel}
          </span>
        </span>
        <h1 className="mt-2.5 text-xl font-bold tracking-tight text-slate-900">{t("title")}</h1>
        <p className="mt-1 text-sm leading-relaxed text-slate-600">{t("subtitle")}</p>
      </div>

      <section className="surface-card space-y-4 p-4 sm:p-5">
        {circle.requiresInviteTicket && canReplaceLink && (
          <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void handleSignTicket(); }}>
            <label htmlFor="invite-applicant" className="block text-xs font-semibold text-slate-700">
              {t("ticketApplicant")}
            </label>
            <input
              id="invite-applicant"
              dir="ltr"
              required
              maxLength={66}
              value={applicant}
              disabled={signingTicket}
              onChange={(event) => { setApplicant(event.target.value); setSignedTicket(null); }}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 font-mono text-sm"
            />
            <button
              type="submit"
              disabled={signingTicket || addingCode}
              className="min-h-[44px] rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              {signingTicket ? tCommon("loading") : t("signTicket")}
            </button>
            {ticketError && <p role="alert" className="text-xs text-rose-700">{t("ticketError")}</p>}
          </form>
        )}
        {circle.requiresInviteTicket && !canReplaceLink && (
          <p className="text-sm text-slate-600">{t("ticketOrganizerOnly")}</p>
        )}
        {inviteUrl && (
          <div>
            <span className="block text-xs font-semibold text-slate-700">
              {t("linkLabel")}
            </span>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                ref={linkInputRef}
                type="text"
                readOnly
                value={inviteUrl}
                onFocus={(e) => e.currentTarget.select()}
                dir="ltr"
                aria-label={t("linkLabel")}
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-xs text-slate-800"
              />
              <button
                type="button"
                onClick={handleCopy}
                className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition active:scale-[0.98] ${
                  copied ? "bg-emerald-600 hover:bg-emerald-700" : "bg-teal-700 hover:bg-teal-800"
                }`}
              >
                {copied ? <IconCheck className="h-4 w-4" /> : <IconCopy className="h-4 w-4" />}
                <span>{copied ? t("copiedButton") : t("copyButton")}</span>
              </button>
            </div>
            {copyFailed && (
              <p role="status" className="mt-2 text-xs font-medium text-amber-800">
                {tCommon("copyFailedHint")}
              </p>
            )}
            <p className="mt-2.5 flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
              <IconShield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-700" />
              <span>{t("noDirectTransferNote")}</span>
            </p>
          </div>
        )}
        {canReplaceLink && (
          <div className="space-y-2">
            <button
              type="button"
              className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 disabled:opacity-60"
              onClick={handleReplaceLink}
              disabled={addingCode}
            >
              {addingCode ? tCommon("loading") : t("replaceCodeButton")}
            </button>
            <p className="text-xs text-slate-600">{t("replaceCodeHint")}</p>
            {addCodeError && <p role="alert" className="text-xs text-rose-700">{addCodeError}</p>}
          </div>
        )}

        {inviteUrl && (
          <div className="border-t border-slate-100 pt-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {t("shareTitle")}
            </h2>
            <div className="mt-3 grid grid-cols-1 gap-2.5">
              {webShareAvailable && (
                <button
                  type="button"
                  onClick={handleWebShare}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 active:scale-[0.985]"
                >
                  <IconShare className="h-4 w-4" />
                  <span>{t("webShareButton")}</span>
                </button>
              )}
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.985]"
              >
                <IconWhatsApp className="h-4 w-4" />
                <span>{t("whatsappButton")}</span>
              </a>
              <a
                href={telegramHref}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700 active:scale-[0.985]"
              >
                <IconTelegram className="h-4 w-4" />
                <span>{t("telegramButton")}</span>
              </a>
              <a
                href={smsHref}
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-800 shadow-xs transition hover:bg-slate-50 active:scale-[0.985]"
              >
                <IconMessage className="h-4 w-4 text-slate-600" />
                <span>{t("smsButton")}</span>
              </a>
            </div>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-2.5">
        {inviteUrl && (
          <Link
            href={joinPath}
            className="flex min-h-[46px] items-center justify-center rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-center text-sm font-semibold text-teal-800 transition hover:bg-teal-100"
          >
            {t("previewJoinButton")}
          </Link>
        )}
        <Link
          href={`/?circle=${encodeURIComponent(circle.id)}`}
          className="flex min-h-[46px] items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-3 text-center text-sm font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50"
        >
          {t("backToHomeButton")}
        </Link>
      </div>
    </div>
  );
}
