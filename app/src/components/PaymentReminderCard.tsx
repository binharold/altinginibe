"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { formatDeadlineForViewer, formatUsdcAmount } from "@/lib/dates";
import {
  buildReminderFilename,
  buildRoundReminderIcs,
  buildWhatsAppReminderUrl,
  type NextDueRound,
} from "@/lib/reminders";

interface PaymentReminderCardProps {
  nextDueRound: NextDueRound;
}

export function PaymentReminderCard({
  nextDueRound,
}: PaymentReminderCardProps) {
  const t = useTranslations("reminders");
  const locale = useLocale();
  const [downloaded, setDownloaded] = useState(false);

  const amount = formatUsdcAmount(nextDueRound.contributionBaseUnits);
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
    setDownloaded(true);
  }

  return (
    <section
      data-testid="payment-reminder-card"
      className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <div>
        <h2 className="text-sm font-semibold text-slate-900">{t("title")}</h2>
        <p className="mt-0.5 text-xs text-slate-600">
          {t("nextDueSummary", {
            round: nextDueRound.round,
            total: nextDueRound.totalRounds,
            amount,
            token: nextDueRound.tokenSymbol,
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

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={handleDownloadCalendar}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
        >
          {t("addToCalendarButton")}
        </button>
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
        >
          {t("whatsappReminderButton")}
        </a>
      </div>

      {downloaded && (
        <p role="status" className="text-[11px] font-medium text-teal-800">
          {t("calendarDownloaded")}
        </p>
      )}

      <p className="text-[11px] text-slate-500">{t("privacyNote")}</p>
    </section>
  );
}
