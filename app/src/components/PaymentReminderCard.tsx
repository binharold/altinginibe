"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { formatDeadlineForViewer, formatMoney } from "@/lib/dates";
import {
  buildReminderFilename,
  buildReminderUid,
  buildRoundReminderIcs,
  buildWhatsAppReminderUrl,
  type NextDueRound,
} from "@/lib/reminders";
import { IconCalendar, IconCheckCircle, IconLock, IconWhatsApp } from "./Icons";

type ReminderDownloadIdentity = Pick<
  NextDueRound,
  "vaultAddress" | "circleId" | "round" | "deadline"
>;

/** Unique key tying the download confirmation banner to one vault, circle, round, and deadline. */
export function getReminderDownloadKey(
  nextDueRound: ReminderDownloadIdentity
): string {
  return `${buildReminderUid(nextDueRound.vaultAddress, nextDueRound.round)}:${nextDueRound.circleId}:${nextDueRound.deadline}`;
}

export function isReminderDownloaded(
  downloadedKey: string | null,
  nextDueRound: ReminderDownloadIdentity
): boolean {
  return (
    downloadedKey !== null &&
    downloadedKey === getReminderDownloadKey(nextDueRound)
  );
}

interface PaymentReminderCardProps {
  nextDueRound: NextDueRound;
}

export function PaymentReminderCard({
  nextDueRound,
}: PaymentReminderCardProps) {
  const t = useTranslations("reminders");
  const locale = useLocale();
  const reminderKey = getReminderDownloadKey(nextDueRound);
  const [downloadedKey, setDownloadedKey] = useState<string | null>(null);
  const downloaded = isReminderDownloaded(downloadedKey, nextDueRound);

  const amount = formatMoney(nextDueRound.contributionBaseUnits);
  const deadlineView = formatDeadlineForViewer(
    nextDueRound.deadline,
    nextDueRound.homeTimezone,
    undefined,
    locale
  );
  const appOrigin =
    typeof window !== "undefined" ? window.location.origin : null;

  const whatsappUrl = buildWhatsAppReminderUrl({
    ...nextDueRound,
    appOrigin,
  });

  function handleDownloadCalendar() {
    const ics = buildRoundReminderIcs({
      ...nextDueRound,
      appOrigin,
      dtstampSeconds: Math.floor(Date.now() / 1000),
    });
    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = buildReminderFilename(
      nextDueRound.circleName,
      nextDueRound.round
    );
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setDownloadedKey(reminderKey);
  }

  return (
    <section
      data-testid="payment-reminder-card"
      className="surface-card space-y-3 p-4"
    >
      <div className="flex items-start gap-3">
        <span
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200/70"
          aria-hidden="true"
        >
          <IconCalendar className="h-[18px] w-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-slate-900">{t("title")}</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600 tabular-nums">
            {t("nextDueSummary", {
              round: nextDueRound.round,
              total: nextDueRound.totalRounds,
              amount,
              date: deadlineView.local,
            })}
          </p>
          {deadlineView.home && (
            <p className="mt-0.5 text-[11px] text-slate-500">
              {t("circleHomeTime", {
                timezone: nextDueRound.homeTimezone,
                date: deadlineView.home,
              })}
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={handleDownloadCalendar}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs font-semibold text-teal-800 transition hover:bg-teal-100 active:scale-[0.985] focus:outline-none focus:ring-2 focus:ring-teal-500/30"
        >
          <IconCalendar className="h-4 w-4 shrink-0" />
          <span>{t("addToCalendarButton")}</span>
        </button>
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100 active:scale-[0.985] focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
        >
          <IconWhatsApp className="h-4 w-4 shrink-0" />
          <span>{t("whatsappReminderButton")}</span>
        </a>
      </div>

      {downloaded && (
        <p role="status" className="inline-flex items-center gap-1.5 text-[11px] font-medium text-teal-800">
          <IconCheckCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{t("calendarDownloaded")}</span>
        </p>
      )}

      <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-500">
        <IconLock className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
        <span>{t("privacyNote")}</span>
      </p>
    </section>
  );
}
