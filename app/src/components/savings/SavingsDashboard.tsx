"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { toCircleTxError } from "@/lib/chain/errors";
import { sameAddr } from "@/lib/circleRules";
import { formatLocalDateTime, formatUsdcAmount } from "@/lib/dates";
import { savedOfMember } from "@/lib/savings/mockSavings";
import {
  generateSavingsSchedule,
  maxUnlockDelayDays,
  savingsCanLeaveActive,
  savingsEligible,
  savingsStartTimingOk,
  savingsUnpaidRounds,
} from "@/lib/savings/schedule";
import { getCircleService } from "@/lib/services";
import type { CircleDetails, Member } from "@/lib/types";
import { CancelCircleDialog } from "@/components/forming/CancelCircleDialog";
import { IconShield, IconSpinner } from "@/components/Icons";

const BUTTON =
  "flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-60";
const SECONDARY =
  "inline-flex min-h-[40px] items-center justify-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60";

function isoDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10);
}

/** The date-locked savings circle screen: plan and consent, payments, leaving and release. */
export function SavingsDashboard({
  details,
  viewerAddress,
  onUpdated,
}: {
  details: CircleDetails;
  viewerAddress: string | null;
  onUpdated: (next: CircleDetails) => void;
}) {
  const t = useTranslations("savings");
  const tCommon = useTranslations("common");
  const tErr = useTranslations("txErrors");
  const locale = useLocale();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [newFirstDate, setNewFirstDate] = useState(() => isoDate(Math.floor(Date.now() / 1000) + 14 * 86_400));
  const [mountedAt] = useState(() => Math.floor(Date.now() / 1000));

  const { circle, members, contributions, savings } = details;
  if (!savings) return null;
  const now = circle.chainTime ?? mountedAt;
  const me: Member | undefined = viewerAddress ? members.find((m) => sameAddr(m.address, viewerAddress)) : undefined;
  const isOrganizer = viewerAddress ? sameAddr(circle.organizer, viewerAddress) : false;
  const amount = formatUsdcAmount(circle.contribution);
  const dateOf = (s: number) => formatLocalDateTime(s, locale);
  const periodText = circle.periodKind === "Weekly" ? tCommon("weekly") : tCommon("monthly");
  const approved = members.filter((m) => m.status === "approved");
  const pending = members.filter((m) => m.status === "pending");
  const service = getCircleService();

  async function run(label: string, action: () => Promise<CircleDetails>) {
    if (busy) return;
    setBusy(label);
    setError(null);
    try {
      onUpdated(await action());
      setConfirmLeave(false);
    } catch (err) {
      const key = toCircleTxError(err).key;
      setError(tErr.has(key as "UNKNOWN") ? tErr(key as "UNKNOWN") : t("error"));
    } finally {
      setBusy(null);
    }
  }

  const phaseLabel = {
    Forming: t("phaseForming"),
    Active: t("phaseActive"),
    Completed: t("phaseCompleted"),
    Cancelled: t("phaseCancelled"),
  }[circle.phase];

  const mySaved = viewerAddress ? savedOfMember(details, viewerAddress) : BigInt(0);
  const agreedCount = approved.filter((m) => m.confirmedOrderVersion === savings.scheduleVersion).length;
  const canStart =
    approved.length >= 2 &&
    savings.roundCount > 0 &&
    agreedCount === approved.length &&
    circle.deadlines.length > 0 &&
    savingsStartTimingOk(circle.deadlines[0], now, circle.periodKind);
  const timingBad = circle.deadlines.length > 0 && !savingsStartTimingOk(circle.deadlines[0], now, circle.periodKind);

  const myPaid = new Set(
    contributions.filter((c) => viewerAddress && sameAddr(c.member, viewerAddress) && c.paid).map((c) => c.round)
  );
  const myUnpaid =
    circle.phase === "Active" && me && me.status === "approved"
      ? savingsUnpaidRounds(circle.currentRound, me.exitEffectiveRound, myPaid)
      : [];
  const canLeaveNow =
    me?.status === "approved" &&
    !isOrganizer &&
    (circle.phase === "Forming" ||
      (circle.phase === "Active" && me.exitEffectiveRound === 0 && savingsCanLeaveActive(circle.currentRound, savings.roundCount)));

  function proposeNewDates() {
    const delayDays = Math.min(
      maxUnlockDelayDays(circle.periodKind),
      Math.max(1, Math.round((savings!.unlockAt - circle.deadlines[circle.deadlines.length - 1]) / 86_400))
    );
    const schedule = generateSavingsSchedule({
      periodKind: circle.periodKind,
      roundCount: savings!.roundCount,
      homeTimezone: circle.homeTimezone,
      firstDeadlineDate: newFirstDate,
      localTime: circle.localTime,
      unlockDelayDays: delayDays,
    });
    return run("schedule", () => service.setSavingsSchedule(circle.id, schedule.deadlines, schedule.unlockAt));
  }

  return (
    <div className="space-y-4" data-testid="savings-dashboard">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-teal-700 via-teal-700 to-teal-900 p-5 text-white shadow-[0_12px_32px_-12px_rgba(15,118,110,0.45)]">
        <div className="flex items-center justify-between gap-2">
          <span className="rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold">{t("badge")}</span>
          <span className="text-[11px] font-semibold text-teal-50/90">{phaseLabel}</span>
        </div>
        <h1 className="mt-3 text-xl font-bold tracking-tight">
          <bdi>{circle.name}</bdi>
        </h1>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <p className="text-[11px] text-teal-50/80">{t("mySaved")}</p>
            <p dir="ltr" className="text-lg font-bold tabular-nums">{formatUsdcAmount(mySaved)} USDC</p>
          </div>
          <div>
            <p className="text-[11px] text-teal-50/80">{t("groupSaved")}</p>
            <p dir="ltr" className="text-lg font-bold tabular-nums">{formatUsdcAmount(savings.totalSavedBaseUnits)} USDC</p>
          </div>
        </div>
        {savings.unlockAt > 0 && (
          <p className="mt-3 text-xs text-teal-50/90">{t("unlockOn", { date: dateOf(savings.unlockAt) })}</p>
        )}
        {circle.phase === "Active" && (
          <p className="mt-1 text-xs text-teal-50/90">
            {t("progress", { current: circle.currentRound, total: savings.roundCount })}
          </p>
        )}
      </section>

      <p className="flex items-start gap-2 px-0.5 text-xs text-slate-600">
        <IconShield className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
        <span>{t("noEarlyExit")}</span>
      </p>

      {error && (
        <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
          {error}
        </p>
      )}

      {circle.phase === "Cancelled" && (
        <p className="surface-card p-4 text-sm text-slate-700">{t("cancelled")}</p>
      )}

      {circle.phase === "Forming" && (
        <>
          <section className="surface-card space-y-3 p-4" data-testid="savings-plan">
            <h2 className="text-sm font-semibold text-slate-900">{t("planTitle")}</h2>
            {savings.roundCount > 0 && (
              <>
                <p className="text-xs text-slate-700">
                  {t("previewPayments", { rounds: savings.roundCount, amount, period: periodText })}
                </p>
                <p className="text-xs text-slate-700">
                  {dateOf(circle.deadlines[0])} → {dateOf(circle.deadlines[circle.deadlines.length - 1])}
                </p>
                <p className="text-xs font-semibold text-slate-900">{t("previewUnlock", { date: dateOf(savings.unlockAt) })}</p>
                <p className="text-xs text-slate-600">{t("agreedCount", { agreed: agreedCount, total: approved.length })}</p>
              </>
            )}
            {me?.status === "approved" && savings.roundCount > 0 && me.confirmedOrderVersion !== savings.scheduleVersion && (
              <button
                type="button"
                className={BUTTON}
                disabled={busy !== null}
                onClick={() =>
                  run("agree", () => service.confirmSavingsSchedule(circle.id, me.address, savings.scheduleVersion))
                }
              >
                {busy === "agree" && <IconSpinner className="h-4 w-4 animate-spin" />}
                {t("agreeButton")}
              </button>
            )}
            <ul className="divide-y divide-slate-100">
              {approved.map((m) => (
                <li key={m.address} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <bdi className="truncate text-slate-900">{m.displayName}</bdi>
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                      m.confirmedOrderVersion === savings.scheduleVersion
                        ? "bg-emerald-50 text-emerald-800"
                        : "bg-amber-50 text-amber-800"
                    }`}
                  >
                    {m.confirmedOrderVersion === savings.scheduleVersion ? t("agreed") : t("notAgreed")}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          {isOrganizer && (
            <section className="surface-card space-y-3 p-4">
              <Link href={`/invite/${encodeURIComponent(circle.id)}`} className={SECONDARY}>
                {t("inviteButton")}
              </Link>
              {pending.length > 0 && (
                <div className="space-y-2">
                  <h2 className="text-sm font-semibold text-slate-900">{t("requestsTitle")}</h2>
                  {pending.map((m) => (
                    <div key={m.address} className="flex items-center justify-between gap-2">
                      <bdi className="truncate text-sm text-slate-900">{m.displayName}</bdi>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className={SECONDARY}
                          disabled={busy !== null}
                          onClick={() => run(`approve:${m.address}`, () => service.approveMember(circle.id, m.address))}
                        >
                          {t("approve")}
                        </button>
                        <button
                          type="button"
                          className={SECONDARY}
                          disabled={busy !== null}
                          onClick={() => run(`reject:${m.address}`, () => service.rejectRequest(circle.id, m.address))}
                        >
                          {t("reject")}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <button
                type="button"
                className={BUTTON}
                disabled={busy !== null || !canStart}
                onClick={() => run("start", () => service.startCircle(circle.id))}
              >
                {busy === "start" && <IconSpinner className="h-4 w-4 animate-spin" />}
                {t("startButton")}
              </button>
              {!canStart && <p className="text-xs text-slate-600">{timingBad ? t("startTiming") : t("startNeeds")}</p>}
              <div className="space-y-2 rounded-xl bg-slate-50 p-3">
                <p className="text-xs font-semibold text-slate-800">{t("newDatesTitle")}</p>
                <p className="text-[11px] text-slate-600">{t("newDatesHint")}</p>
                <input
                  type="date"
                  aria-label={t("firstDeadlineLabel")}
                  className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
                  value={newFirstDate}
                  onChange={(e) => setNewFirstDate(e.target.value)}
                />
                <button type="button" className={SECONDARY} disabled={busy !== null} onClick={() => void proposeNewDates()}>
                  {t("newDatesButton")}
                </button>
              </div>
              <CancelCircleDialog busy={busy !== null} onConfirmCancel={() => run("cancel", () => service.cancelCircle(circle.id))} />
            </section>
          )}
        </>
      )}

      {circle.phase === "Active" && (
        <section className="surface-card space-y-3 p-4" data-testid="savings-payments">
          <h2 className="text-sm font-semibold text-slate-900">{t("payTitle")}</h2>
          {!me || me.status === "pending" ? (
            <p className="text-xs text-slate-600">{t("notMember")}</p>
          ) : myUnpaid.length === 0 ? (
            <p className="text-xs text-emerald-800">{t("upToDate")}</p>
          ) : (
            myUnpaid.slice(0, 6).map((round) => (
              <button
                key={round}
                type="button"
                className={BUTTON}
                disabled={busy !== null}
                onClick={() => run(`pay:${round}`, () => service.contributeSavings(circle.id, round, me.address))}
              >
                {busy === `pay:${round}` && <IconSpinner className="h-4 w-4 animate-spin" />}
                {busy === `pay:${round}`
                  ? t("paying")
                  : round === circle.currentRound
                    ? t("payButton", { amount, round })
                    : t("payLate", { round })}
              </button>
            ))
          )}
          {circle.currentRound > 0 && (
            <div className="space-y-1.5 pt-1">
              <p className="text-xs font-semibold text-slate-800">{t("whoPaid", { round: circle.currentRound })}</p>
              <ul className="divide-y divide-slate-100">
                {members
                  .filter((m) => m.status === "approved" || m.status === "left")
                  .map((m) => {
                    const c = contributions.find((x) => x.round === circle.currentRound && sameAddr(x.member, m.address));
                    const eligible = savingsEligible(circle.currentRound, m.exitEffectiveRound);
                    const label = !eligible ? t("left") : c?.paid ? (c.late ? t("late") : t("paid")) : t("unpaid");
                    return (
                      <li key={m.address} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                        <bdi className="truncate text-slate-900">{m.displayName}</bdi>
                        <span className="text-[11px] font-semibold text-slate-600">{label}</span>
                      </li>
                    );
                  })}
              </ul>
            </div>
          )}
        </section>
      )}

      {circle.phase === "Completed" && (
        <section className="surface-card space-y-3 p-4" data-testid="savings-release">
          <h2 className="text-sm font-semibold text-slate-900">{t("releaseTitle")}</h2>
          {BigInt(savings.totalSavedBaseUnits) === BigInt(0) && <p className="text-xs text-emerald-800">{t("releasedAll")}</p>}
          {members
            .filter((m) => savedOfMember(details, m.address) > BigInt(0))
            .map((m) => {
              const mine = viewerAddress ? sameAddr(m.address, viewerAddress) : false;
              const value = formatUsdcAmount(savedOfMember(details, m.address));
              return (
                <button
                  key={m.address}
                  type="button"
                  className={mine ? BUTTON : SECONDARY}
                  disabled={busy !== null || !viewerAddress}
                  onClick={() => run(`release:${m.address}`, () => service.releaseSavings(circle.id, m.address))}
                >
                  {busy === `release:${m.address}` && <IconSpinner className="h-4 w-4 animate-spin" />}
                  {busy === `release:${m.address}`
                    ? t("releasing")
                    : mine
                      ? t("releaseButton", { amount: value })
                      : t("releaseFor", { name: m.displayName, amount: value })}
                </button>
              );
            })}
        </section>
      )}

      {(circle.phase === "Forming" || circle.phase === "Active") && me?.status === "approved" && !isOrganizer && (
        <section className="surface-card space-y-2 p-4">
          {canLeaveNow ? (
            <>
              <p className="text-xs text-slate-600">{t("leaveHint")}</p>
              {!confirmLeave ? (
                <button type="button" className={SECONDARY} onClick={() => setConfirmLeave(true)}>
                  {t("leaveButton")}
                </button>
              ) : (
                <button
                  type="button"
                  className={SECONDARY}
                  disabled={busy !== null}
                  onClick={() => run("leave", () => service.leaveCircle(circle.id, me.address))}
                >
                  {t("leaveConfirm")}
                </button>
              )}
            </>
          ) : (
            <p className="text-xs text-slate-600">{t("leaveLocked")}</p>
          )}
        </section>
      )}
    </div>
  );
}
