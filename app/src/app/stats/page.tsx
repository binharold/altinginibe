"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatLocalDateTime, intlLocale } from "@/lib/dates";
import { statsBadgeKey } from "@/lib/statsBadge";
import type { OnChainStatsOk, OnChainStatsResponse } from "@/lib/stats";

type LoadState =
  | { kind: "loading" }
  | { kind: "ok"; data: OnChainStatsOk }
  | { kind: "unavailable" }
  | { kind: "error" };

function formatCount(value: number, locale?: string): string {
  return new Intl.NumberFormat(intlLocale(locale)).format(value);
}

export default function StatsPage() {
  const locale = useLocale();
  const t = useTranslations("stats");
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    async function fetchStats() {
      try {
        const response = await fetch("/api/stats", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (cancelled) return;
        if (!response.ok) {
          setState({ kind: "error" });
          return;
        }
        const payload = (await response.json()) as OnChainStatsResponse;
        if (cancelled) return;
        if (payload.status === "unavailable") {
          setState({ kind: "unavailable" });
          return;
        }
        if (payload.status === "ok") {
          setState({ kind: "ok", data: payload });
          return;
        }
        setState({ kind: "error" });
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) {
          return;
        }
        setState({ kind: "error" });
      }
    }

    void fetchStats();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [reloadToken]);

  const handleRetry = () => {
    setState({ kind: "loading" });
    setReloadToken((n) => n + 1);
  };

  const formatMetric = (raw: string, partial: boolean) =>
    partial ? t("atLeast", { value: raw }) : raw;

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-3 inline-flex items-center rounded-full bg-teal-50 px-3 py-1 text-xs font-medium text-teal-800 ring-1 ring-teal-200">
          {t(statsBadgeKey(state))}
        </div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">
          {t("title")}
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
          {t("subtitle")}
        </p>
      </section>

      {state.kind === "loading" && (
        <section
          role="status"
          className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600 shadow-sm"
        >
          {t("loading")}
        </section>
      )}

      {state.kind === "unavailable" && (
        <section
          role="status"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-5 shadow-sm"
        >
          <h2 className="text-base font-semibold text-amber-950">
            {t("testnetOnlyTitle")}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-amber-900">
            {t("testnetOnlyBody")}
          </p>
        </section>
      )}

      {state.kind === "error" && (
        <section
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-5 shadow-sm"
        >
          <h2 className="text-base font-semibold text-rose-950">
            {t("errorTitle")}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-rose-900">
            {t("errorBody")}
          </p>
          <button
            type="button"
            onClick={handleRetry}
            className="mt-4 inline-flex items-center justify-center rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-rose-800"
          >
            {t("retryButton")}
          </button>
        </section>
      )}

      {state.kind === "ok" && (
        <>
          {state.data.partial && (
            <div
              role="status"
              className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900"
            >
              {t("partialNotice")}
            </div>
          )}

          <section className="grid grid-cols-2 gap-3" aria-label={t("title")}>
            <StatCard
              label={t("circlesCreatedLabel")}
              value={formatMetric(
                formatCount(state.data.circlesCreated, locale),
                state.data.partial
              )}
              detail={t("circlesLifecycleDetail", {
                started: formatMetric(
                  formatCount(state.data.circlesStarted, locale),
                  state.data.partial
                ),
                completed: formatMetric(
                  formatCount(state.data.circlesCompleted, locale),
                  state.data.partial
                ),
              })}
            />

            <StatCard
              label={t("paymentsMadeLabel")}
              value={formatMetric(
                formatCount(state.data.paymentsMade, locale),
                state.data.partial
              )}
              detail={t("paymentsBreakdownDetail", {
                contributions: formatMetric(
                  formatCount(state.data.contributionsCount, locale),
                  state.data.partial
                ),
                arrears: formatMetric(
                  formatCount(state.data.arrearsPaymentsCount, locale),
                  state.data.partial
                ),
              })}
            />

            <StatCard
              label={t("potsPaidOutLabel")}
              value={formatMetric(
                formatCount(state.data.potsPaidOut, locale),
                state.data.partial
              )}
            />

            <StatCard
              label={t("totalPaidOutLabel")}
              value={formatMetric(
                t("usdcValue", { amount: state.data.totalPaidOutUsdc }),
                state.data.partial
              )}
            />
          </section>

          <p className="px-1 text-center text-xs text-slate-500">
            {t("asOfLine", {
              block: formatCount(state.data.asOfBlock, locale),
              time: formatLocalDateTime(state.data.asOfTimestamp, locale),
            })}
          </p>
        </>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-900">
          {t("howComputedTitle")}
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
          {t("howComputedBody")}
        </p>
      </section>
    </div>
  );
}

function StatCard({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1.5 break-words text-xl font-bold tracking-tight text-slate-900">
        {value}
      </p>
      {detail && (
        <p className="mt-1 text-[11px] leading-snug text-slate-500">{detail}</p>
      )}
    </div>
  );
}
