"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatLocalDateTime } from "@/lib/dates";
import { statsBadgeKey } from "@/lib/statsBadge";
import type { OnChainStatsOk, OnChainStatsResponse } from "@/lib/stats";
import {
  IconAlertTriangle,
  IconBarChart,
  IconCheckCircle,
  IconCoins,
  IconShield,
  IconUsers,
} from "@/components/Icons";
import { StatsSkeleton } from "@/components/Skeletons";

type LoadState =
  | { kind: "loading" }
  | { kind: "ok"; data: OnChainStatsOk }
  | { kind: "unavailable" }
  | { kind: "error" };

function formatLocalizedCount(value: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(value);
}

export default function StatsPage() {
  const t = useTranslations("stats");
  const locale = useLocale();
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
    <div className="animate-fade-in space-y-4">
      <section className="surface-card p-5">
        <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-800 ring-1 ring-teal-200/80">
          <span className="h-1.5 w-1.5 rounded-full bg-teal-600" aria-hidden="true" />
          <span>{t(statsBadgeKey(state))}</span>
        </div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">
          {t("title")}
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
          {t("subtitle")}
        </p>
      </section>

      {state.kind === "loading" && <StatsSkeleton label={t("loading")} />}

      {state.kind === "unavailable" && (
        <section
          role="status"
          className="surface-card border-amber-200 bg-amber-50/80 p-5"
        >
          <div className="flex items-start gap-3">
            <span
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800"
              aria-hidden="true"
            >
              <IconBarChart className="h-[18px] w-[18px]" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-amber-950">
                {t("testnetOnlyTitle")}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-amber-900">
                {t("testnetOnlyBody")}
              </p>
            </div>
          </div>
        </section>
      )}

      {state.kind === "error" && (
        <section
          role="alert"
          className="surface-card border-rose-200 bg-rose-50/80 p-5"
        >
          <div className="flex items-start gap-3">
            <span
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-700"
              aria-hidden="true"
            >
              <IconAlertTriangle className="h-[18px] w-[18px]" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-rose-950">
                {t("errorTitle")}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-rose-900">
                {t("errorBody")}
              </p>
              <button
                type="button"
                onClick={handleRetry}
                className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-rose-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600 focus-visible:ring-offset-2"
              >
                {t("retryButton")}
              </button>
            </div>
          </div>
        </section>
      )}

      {state.kind === "ok" && (
        <>
          {state.data.partial && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-950"
            >
              <IconAlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span>{t("partialNotice")}</span>
            </div>
          )}

          <dl className="grid grid-cols-2 gap-3" aria-label={t("title")}>
            <StatCard
              icon={<IconUsers className="h-4 w-4" />}
              label={t("circlesCreatedLabel")}
              value={formatMetric(
                formatLocalizedCount(state.data.circlesCreated, locale),
                state.data.partialCircles
              )}
              detail={t("circlesLifecycleDetail", {
                started: formatMetric(
                  formatLocalizedCount(state.data.circlesStarted, locale),
                  state.data.partialActivity
                ),
                completed: formatMetric(
                  formatLocalizedCount(state.data.circlesCompleted, locale),
                  state.data.partialActivity
                ),
              })}
            />

            <StatCard
              icon={<IconCheckCircle className="h-4 w-4" />}
              label={t("paymentsMadeLabel")}
              value={formatMetric(
                formatLocalizedCount(state.data.paymentsMade, locale),
                state.data.partialActivity
              )}
              detail={t("paymentsBreakdownDetail", {
                contributions: formatMetric(
                  formatLocalizedCount(state.data.contributionsCount, locale),
                  state.data.partialActivity
                ),
                arrears: formatMetric(
                  formatLocalizedCount(state.data.arrearsPaymentsCount, locale),
                  state.data.partialActivity
                ),
              })}
            />

            <StatCard
              icon={<IconCoins className="h-4 w-4" />}
              label={t("potsPaidOutLabel")}
              value={formatMetric(
                formatLocalizedCount(state.data.potsPaidOut, locale),
                state.data.partialActivity
              )}
            />

            <StatCard
              icon={<IconBarChart className="h-4 w-4" />}
              label={t("totalPaidOutLabel")}
              value={formatMetric(
                t("usdcValue", { amount: state.data.totalPaidOutUsdc }),
                state.data.partialActivity
              )}
            />
          </dl>

          <p className="px-1 text-center text-xs text-slate-500 tabular-nums">
            <time dateTime={new Date(state.data.asOfTimestamp * 1000).toISOString()}>
              {t("asOfLine", {
                block: formatLocalizedCount(state.data.asOfBlock, locale),
                time: formatLocalDateTime(state.data.asOfTimestamp, locale),
              })}
            </time>
          </p>
        </>
      )}

      <section className="surface-card p-5">
        <div className="flex items-center gap-2">
          <IconShield className="h-4 w-4 shrink-0 text-teal-700" />
          <h2 className="text-sm font-semibold text-slate-900">
            {t("howComputedTitle")}
          </h2>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-slate-600">
          {t("howComputedBody")}
        </p>
      </section>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  detail,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <div className="surface-card p-4">
      <div className="flex items-center justify-between gap-2">
        <dt className="text-xs font-medium text-slate-500">{label}</dt>
        <span
          aria-hidden="true"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700"
        >
          {icon}
        </span>
      </div>
      <dd className="mt-2 break-words text-xl font-bold tracking-tight text-slate-900 tabular-nums">
        {value}
      </dd>
      {detail && (
        <dd className="mt-1 text-[11px] leading-snug text-slate-500 tabular-nums">{detail}</dd>
      )}
    </div>
  );
}
