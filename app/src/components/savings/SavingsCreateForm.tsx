"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { CircleTxError } from "@/lib/chain/errors";
import { MAX_CIRCLE_NAME_LENGTH } from "@/lib/circleRules";
import { MAX_MEMBER_COUNT, MIN_MEMBER_COUNT, formatLocalDateTime, formatMoney, parseUsdcAmount } from "@/lib/dates";
import {
  generateSavingsSchedule,
  MAX_SAVINGS_ROUNDS,
  maxUnlockDelayDays,
  MIN_SAVINGS_ROUNDS,
  validateSavingsSchedule,
} from "@/lib/savings/schedule";
import { COMMON_TIMEZONES, getDeviceTimeZone } from "@/lib/schedule";
import { getCircleService } from "@/lib/services";
import type { PeriodKind } from "@/lib/types";
import { SessionRefreshError } from "@/lib/wallets/session";
import { IconShield, IconSpinner } from "@/components/Icons";

const INPUT_CLASS =
  "mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 transition placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20";
const LABEL_CLASS = "block text-xs font-semibold text-slate-700";

function defaultFirstDeadline(): string {
  return new Date(Date.now() + 14 * 86_400 * 1000).toISOString().slice(0, 10);
}

/**
 * Date-locked savings mode: name, amount, schedule and unlock date. The organizer joins and
 * agrees to the first plan in the same step; members join with the invite link afterwards.
 */
export function SavingsCreateForm({
  chainMode,
  organizerAddress,
  privateWallet,
  onCreated,
}: {
  chainMode: boolean;
  /** Connected account (chain mode) or the simulated user (mock mode); null when signed out. */
  organizerAddress: string | null;
  privateWallet: boolean;
  onCreated: (circleId: string) => void;
}) {
  const t = useTranslations("savings");
  const tCreate = useTranslations("create");
  const tCommon = useTranslations("common");
  const tErr = useTranslations("txErrors");
  const locale = useLocale();
  const deviceTimezone = useMemo(() => getDeviceTimeZone(), []);
  const timezones = useMemo(() => Array.from(new Set([deviceTimezone, ...COMMON_TIMEZONES])), [deviceTimezone]);

  const [name, setName] = useState("");
  const [organizerName, setOrganizerName] = useState("");
  const [memberCapacity, setMemberCapacity] = useState(10);
  const [contributionUsdc, setContributionUsdc] = useState("50");
  const [periodKind, setPeriodKind] = useState<PeriodKind>("Monthly");
  const [homeTimezone, setHomeTimezone] = useState(deviceTimezone);
  const [firstDeadlineDate, setFirstDeadlineDate] = useState(defaultFirstDeadline);
  const [localTime, setLocalTime] = useState("12:00");
  const [roundCount, setRoundCount] = useState(6);
  const [unlockDelayDays, setUnlockDelayDays] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const maxDelay = maxUnlockDelayDays(periodKind);
  const delay = Math.min(Math.max(1, unlockDelayDays), maxDelay);

  const plan = useMemo(() => {
    try {
      const schedule = generateSavingsSchedule({
        periodKind,
        roundCount,
        homeTimezone,
        firstDeadlineDate,
        localTime,
        unlockDelayDays: delay,
      });
      if (validateSavingsSchedule(schedule, periodKind)) return null;
      const perMember = BigInt(parseUsdcAmount(contributionUsdc)) * BigInt(roundCount);
      return { schedule, perMember };
    } catch {
      return null;
    }
  }, [periodKind, roundCount, homeTimezone, firstDeadlineDate, localTime, delay, contributionUsdc]);

  const available = getCircleService().savingsAvailable();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    if (chainMode && !organizerAddress) {
      setError(tCreate("signInFirst"));
      return;
    }
    if (privateWallet) {
      setError(tCreate("privateModeOrganizerNotSupported"));
      return;
    }
    if (
      !plan ||
      name.trim().length === 0 ||
      organizerName.trim().length === 0 ||
      memberCapacity < MIN_MEMBER_COUNT ||
      memberCapacity > MAX_MEMBER_COUNT
    ) {
      setError(tCreate("validationError"));
      return;
    }
    setSubmitting(true);
    try {
      const created = await getCircleService().createSavingsCircle(
        {
          name,
          memberCapacity,
          contributionUsdc,
          periodKind,
          homeTimezone,
          localTime,
          firstDeadlineDate,
          roundCount,
          unlockDelayDays: delay,
          organizerDisplayName: organizerName.trim(),
        },
        organizerAddress ?? ""
      );
      onCreated(created.circle.id);
    } catch (err) {
      setError(
        err instanceof SessionRefreshError
          ? tCreate("sessionApprovalRequired")
          : err instanceof CircleTxError
            ? tErr(err.key as "UNKNOWN")
            : t("error")
      );
      setSubmitting(false);
    }
  }

  if (!available) {
    return (
      <p role="status" className="surface-card p-4 text-sm text-slate-700">
        {t("unavailable")}
      </p>
    );
  }

  const periodText = periodKind === "Weekly" ? tCommon("weekly") : tCommon("monthly");

  return (
    <form onSubmit={submit} className="surface-card space-y-4 p-4 sm:p-5" data-testid="savings-create-form">
      <div>
        <label htmlFor="savings-name" className={LABEL_CLASS}>{tCreate("nameLabel")}</label>
        <input
          id="savings-name"
          className={INPUT_CLASS}
          value={name}
          maxLength={MAX_CIRCLE_NAME_LENGTH}
          onChange={(e) => setName(e.target.value)}
          placeholder={tCreate("namePlaceholder")}
          required
        />
      </div>
      <div>
        <label htmlFor="savings-organizer" className={LABEL_CLASS}>{tCreate("organizerNameLabel")}</label>
        <input
          id="savings-organizer"
          className={INPUT_CLASS}
          value={organizerName}
          maxLength={40}
          onChange={(e) => setOrganizerName(e.target.value)}
          required
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="savings-capacity" className={LABEL_CLASS}>{tCreate("capacityLabel")}</label>
          <input
            id="savings-capacity"
            type="number"
            inputMode="numeric"
            min={MIN_MEMBER_COUNT}
            max={MAX_MEMBER_COUNT}
            className={INPUT_CLASS}
            value={memberCapacity}
            onChange={(e) => setMemberCapacity(Number(e.target.value))}
          />
        </div>
        <div>
          <label htmlFor="savings-amount" className={LABEL_CLASS}>{tCreate("contributionLabel")}</label>
          <input
            id="savings-amount"
            inputMode="decimal"
            dir="ltr"
            className={INPUT_CLASS}
            value={contributionUsdc}
            onChange={(e) => setContributionUsdc(e.target.value)}
          />
          <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
            {tCommon("moneyNote")} {tCommon("testMoneyNote")}
          </p>
        </div>
      </div>
      <div>
        <span className={LABEL_CLASS}>{tCreate("periodLabel")}</span>
        <div className="mt-1.5 grid min-h-[44px] grid-cols-2 rounded-xl bg-slate-100 p-1">
          {(["Weekly", "Monthly"] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              onClick={() => setPeriodKind(kind)}
              className={`rounded-lg py-2 text-xs font-semibold transition-all ${
                periodKind === kind ? "bg-teal-700 text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {kind === "Weekly" ? tCommon("weekly") : tCommon("monthly")}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="savings-rounds" className={LABEL_CLASS}>{t("roundsLabel")}</label>
          <input
            id="savings-rounds"
            type="number"
            inputMode="numeric"
            min={MIN_SAVINGS_ROUNDS}
            max={MAX_SAVINGS_ROUNDS}
            className={INPUT_CLASS}
            value={roundCount}
            onChange={(e) => setRoundCount(Number(e.target.value))}
          />
        </div>
        <div>
          <label htmlFor="savings-unlock-delay" className={LABEL_CLASS}>{t("unlockDelayLabel")}</label>
          <input
            id="savings-unlock-delay"
            type="number"
            inputMode="numeric"
            min={1}
            max={maxDelay}
            className={INPUT_CLASS}
            value={delay}
            onChange={(e) => setUnlockDelayDays(Number(e.target.value))}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="savings-first-date" className={LABEL_CLASS}>{t("firstDeadlineLabel")}</label>
          <input
            id="savings-first-date"
            type="date"
            className={INPUT_CLASS}
            value={firstDeadlineDate}
            onChange={(e) => setFirstDeadlineDate(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="savings-time" className={LABEL_CLASS}>{tCreate("localTimeLabel")}</label>
          <input
            id="savings-time"
            type="time"
            className={INPUT_CLASS}
            value={localTime}
            onChange={(e) => setLocalTime(e.target.value)}
          />
        </div>
      </div>
      <div>
        <label htmlFor="savings-timezone" className={LABEL_CLASS}>{tCreate("homeTimezoneLabel")}</label>
        <select
          id="savings-timezone"
          className={INPUT_CLASS}
          value={homeTimezone}
          onChange={(e) => setHomeTimezone(e.target.value)}
        >
          {timezones.map((tz) => (
            <option key={tz} value={tz}>{tz}</option>
          ))}
        </select>
      </div>

      {plan && (
        <section className="space-y-1 rounded-2xl border border-teal-200/80 bg-teal-50/75 p-3.5" data-testid="savings-plan-preview">
          <p className="text-xs font-semibold text-teal-950">{t("previewTitle")}</p>
          <p className="text-xs text-teal-900">
            {t("previewPayments", { rounds: roundCount, amount: formatMoney(parseUsdcAmount(contributionUsdc)), period: periodText })}
          </p>
          <p className="text-xs text-teal-900">{t("previewTotal", { amount: formatMoney(plan.perMember) })}</p>
          <p className="text-xs font-semibold text-teal-950">
            {t("previewUnlock", { date: formatLocalDateTime(plan.schedule.unlockAt, locale, homeTimezone) })}
          </p>
        </section>
      )}

      <p className="flex items-start gap-2 text-xs text-slate-600">
        <IconShield className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
        <span>{t("noEarlyExit")}</span>
      </p>

      {error && (
        <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting || !plan}
        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-60"
      >
        {submitting && <IconSpinner className="h-4 w-4 animate-spin" />}
        {submitting ? t("creating") : t("createButton")}
      </button>
    </form>
  );
}
