"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { toCircleTxError } from "@/lib/chain/errors";
import {
  eventHistoryNotice,
  eventHistoryNoticeBodyKey,
  sameAddr,
} from "@/lib/circleRules";
import { formatLocalDateTime, formatMoney } from "@/lib/dates";
import { savedOfMember } from "@/lib/savings/mockSavings";
import { releaseSavingsOrRefresh } from "@/lib/savings/release";
import {
  generateSavingsSchedule,
  maxUnlockDelayDays,
  savingsCanLeaveActive,
  savingsEligible,
  savingsStartTimingOk,
  savingsUnpaidRounds,
} from "@/lib/savings/schedule";
import { getCircleService, isChainMode } from "@/lib/services";
import type { ActionErrorUi } from "@/lib/txErrorUi";
import type { CircleDetails, Member } from "@/lib/types";
import { ensureSessionCovers, SessionRefreshError } from "@/lib/wallets/session";
import { useWallet } from "@/lib/wallets/useWallet";
import { CancelCircleDialog } from "@/components/forming/CancelCircleDialog";
import { MemberIdentityBadge } from "@/components/forming/MemberIdentityBadge";
import { needsNameVerification, VerifyMyName } from "@/components/forming/VerifyMyName";
import { IconAlertTriangle, IconCheckCircle, IconShield, IconSpinner } from "@/components/Icons";

const BUTTON =
  "flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-60";
const SECONDARY =
  "inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60";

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
  const tForming = useTranslations("forming");
  const tHome = useTranslations("home");
  const tJoin = useTranslations("join");
  const tWallet = useTranslations("wallet");
  const locale = useLocale();
  const wallet = useWallet();
  const chainMode = isChainMode();

  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<ActionErrorUi | null>(null);
  const [refreshingSession, setRefreshingSession] = useState(false);
  const [sessionRefreshed, setSessionRefreshed] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const restoreLeaveFocus = useRef(false);
  const [mountedAt] = useState(() => Math.floor(Date.now() / 1000));
  const [newFirstDate, setNewFirstDate] = useState(() => {
    const defaultDays = details.circle.periodKind === "Weekly" ? 3 : 14;
    return isoDate(Math.floor(Date.now() / 1000) + defaultDays * 86_400);
  });

  const { circle, members, contributions, savings } = details;
  if (!savings) return null;
  const now = circle.chainTime ?? mountedAt;
  const me: Member | undefined = viewerAddress ? members.find((m) => sameAddr(m.address, viewerAddress)) : undefined;
  const isOrganizer = viewerAddress ? sameAddr(circle.organizer, viewerAddress) : false;
  const amount = formatMoney(circle.contribution);
  const dateOf = (s: number) => formatLocalDateTime(s, locale);
  const periodText = circle.periodKind === "Weekly" ? tCommon("weekly") : tCommon("monthly");
  const approved = members.filter((m) => m.status === "approved");
  // Red Line 4 (invite-only): in chain mode only requests matched to an issued invite claim
  // are surfaced with Approve; unmatched addresses collapse under Reject-only.
  const pendingAll = members.filter((m) => m.status === "pending");
  const pendingMembers = chainMode ? pendingAll.filter((m) => m.claimMatched) : pendingAll;
  const unknownPending = chainMode ? pendingAll.filter((m) => !m.claimMatched) : [];
  const ownNameToVerify =
    chainMode && wallet.kind !== "private" && needsNameVerification(me) ? me : null;
  const historyNotice = eventHistoryNotice(circle);
  const actionBusy = busy !== null || refreshingSession;
  const service = getCircleService();

  async function run(label: string, action: () => Promise<CircleDetails>) {
    if (busy || refreshingSession) return;
    setBusy(label);
    setActionError(null);
    setSessionRefreshed(false);
    try {
      onUpdated(await action());
      setConfirmLeave(false);
    } catch (err) {
      if (err instanceof SessionRefreshError) {
        setActionError({ kind: "session", vault: err.vault });
      } else {
        setActionError({ kind: "tx", key: toCircleTxError(err).key });
      }
    } finally {
      setBusy(null);
    }
  }

  async function handleRefreshSession() {
    if (actionError?.kind !== "session" || refreshingSession) return;
    const vault = actionError.vault;
    setRefreshingSession(true);
    setSessionRefreshed(false);
    try {
      await ensureSessionCovers(vault);
      setActionError(null);
      setSessionRefreshed(true);
    } catch (err) {
      setActionError({
        kind: "session",
        vault: err instanceof SessionRefreshError ? err.vault : vault,
      });
    } finally {
      setRefreshingSession(false);
    }
  }

  const phaseLabel = {
    Forming: t("phaseForming"),
    Active: t("phaseActive"),
    Completed: t("phaseCompleted"),
    Cancelled: t("phaseCancelled"),
  }[circle.phase];

  const mySaved = viewerAddress ? savedOfMember(details, viewerAddress) : BigInt(0);
  const hasSchedule = savings.scheduleVersion > 0 && savings.roundCount > 0 && circle.deadlines.length > 0;
  const agreedCount = hasSchedule
    ? approved.filter((m) => m.confirmedOrderVersion === savings.scheduleVersion).length
    : 0;
  const canStart =
    approved.length >= 2 &&
    hasSchedule &&
    agreedCount === approved.length &&
    savingsStartTimingOk(circle.deadlines[0], now, circle.periodKind);
  const timingBad = hasSchedule && !savingsStartTimingOk(circle.deadlines[0], now, circle.periodKind);

  const myPaid = new Set(
    contributions.filter((c) => viewerAddress && sameAddr(c.member, viewerAddress) && c.paid).map((c) => c.round)
  );
  // Active-phase leavers (exitEffectiveRound > 0) can still catch up on earlier eligible rounds
  // (< exitEffectiveRound) until unlock; forming leavers (exitEffectiveRound === 0) cannot pay.
  const canPaySavings =
    Boolean(me) && (me!.status === "approved" || (me!.status === "left" && me!.exitEffectiveRound > 0));
  const myUnpaid =
    circle.phase === "Active" && canPaySavings && me
      ? savingsUnpaidRounds(circle.currentRound, me.exitEffectiveRound, myPaid)
      : [];
  const isFormingPending = circle.phase === "Forming" && me?.status === "pending";
  const showLeaveCard =
    !isOrganizer &&
    Boolean(me) &&
    (isFormingPending ||
      (me!.status === "approved" && (circle.phase === "Forming" || circle.phase === "Active")));
  const canLeaveNow =
    !isOrganizer &&
    (isFormingPending ||
      (me?.status === "approved" &&
        (circle.phase === "Forming" ||
          (circle.phase === "Active" &&
            me.exitEffectiveRound === 0 &&
            savingsCanLeaveActive(circle.currentRound, savings.roundCount)))));

  function proposeNewDates() {
    if (!hasSchedule) {
      setActionError({ kind: "tx", key: "BAD_SCHEDULE" });
      return;
    }
    try {
      const lastDeadline = circle.deadlines[circle.deadlines.length - 1];
      const delayDays = Math.min(
        maxUnlockDelayDays(circle.periodKind),
        Math.max(1, Math.round((savings!.unlockAt - lastDeadline) / 86_400))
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
    } catch {
      setActionError({ kind: "tx", key: "BAD_SCHEDULE" });
      return;
    }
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
            <p dir="ltr" className="text-lg font-bold tabular-nums">{formatMoney(mySaved)}</p>
          </div>
          <div>
            <p className="text-[11px] text-teal-50/80">{t("groupSaved")}</p>
            <p dir="ltr" className="text-lg font-bold tabular-nums">{formatMoney(savings.totalSavedBaseUnits)}</p>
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

      {ownNameToVerify && (
        <VerifyMyName vault={circle.vaultAddress} member={ownNameToVerify} onUpdated={onUpdated} />
      )}

      {historyNotice && (
        <div
          role="status"
          data-testid={`event-history-${historyNotice}`}
          className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950"
        >
          <p className="font-semibold">
            {historyNotice === "unavailable"
              ? tHome("historyUnavailableTitle")
              : tHome("historyTruncatedTitle")}
          </p>
          <p className="mt-1 leading-relaxed text-amber-900">
            {tHome(eventHistoryNoticeBodyKey(historyNotice, circle.phase))}
          </p>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="space-y-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
        >
          <p className="flex items-start gap-2">
            <IconAlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>
              {actionError.kind === "session"
                ? tJoin("sessionApprovalRequired")
                : tErr.has(actionError.key as "UNKNOWN")
                  ? tErr(actionError.key as "UNKNOWN")
                  : t("error")}
            </span>
          </p>
          {actionError.kind === "session" && (
            <button
              type="button"
              disabled={refreshingSession}
              onClick={() => void handleRefreshSession()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {refreshingSession && <IconSpinner className="h-3.5 w-3.5" />}
              <span>
                {refreshingSession
                  ? tWallet("refreshingSession")
                  : tWallet("refreshSessionButton")}
              </span>
            </button>
          )}
        </div>
      )}

      {sessionRefreshed && !actionError && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
        >
          <IconCheckCircle className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{tWallet("sessionRefreshedNotice")}</span>
        </div>
      )}

      {circle.phase === "Cancelled" && (
        <p className="surface-card p-4 text-sm text-slate-700">{t("cancelled")}</p>
      )}

      {circle.phase === "Forming" && (
        <>
          <section className="surface-card space-y-3 p-4" data-testid="savings-plan">
            <h2 className="text-sm font-semibold text-slate-900">{t("planTitle")}</h2>
            {hasSchedule && (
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
            {me?.status === "approved" && hasSchedule && me.confirmedOrderVersion !== savings.scheduleVersion && (
              <button
                type="button"
                className={BUTTON}
                disabled={actionBusy}
                onClick={() =>
                  run("agree", () => service.confirmSavingsSchedule(circle.id, me.address, savings.scheduleVersion))
                }
              >
                {busy === "agree" && <IconSpinner className="h-4 w-4 animate-spin" />}
                {t("agreeButton")}
              </button>
            )}
            <ul className="divide-y divide-slate-100">
              {approved.map((m) => {
                const agreed = hasSchedule && m.confirmedOrderVersion === savings.scheduleVersion;
                const canRemove = isOrganizer && !sameAddr(m.address, circle.organizer);
                return (
                  <li key={m.address} className="flex items-start justify-between gap-2 py-2 text-sm">
                    <MemberIdentityBadge member={m} />
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          agreed
                            ? "bg-emerald-50 text-emerald-800"
                            : "bg-amber-50 text-amber-800"
                        }`}
                      >
                        {agreed ? t("agreed") : t("notAgreed")}
                      </span>
                      {canRemove && (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => run(`remove:${m.address}`, () => service.removeMember(circle.id, m.address))}
                          className="inline-flex min-h-[44px] items-center rounded-xl border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
                        >
                          {tForming("removeButton")}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {isOrganizer && (
            <section className="surface-card space-y-3 p-4">
              <Link href={`/invite/${encodeURIComponent(circle.id)}`} className={SECONDARY}>
                {t("inviteButton")}
              </Link>
              {historyNotice === "unavailable" && (
                <p
                  data-testid="pending-requests-unavailable"
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700"
                >
                  {tForming("pendingRequestsUnavailable")}
                </p>
              )}
              {historyNotice === "truncated" && (
                <p
                  data-testid="pending-requests-truncated"
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700"
                >
                  {tForming("pendingRequestsTruncated")}
                </p>
              )}
              {pendingMembers.length > 0 && (
                <div className="space-y-2">
                  <h2 className="text-sm font-semibold text-slate-900">{t("requestsTitle")}</h2>
                  <p
                    role="note"
                    data-testid="approval-identity-warning"
                    className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950"
                  >
                    {tForming("approvalIdentityWarning")}
                  </p>
                  {pendingMembers.map((m) => (
                    <div key={m.address} className="flex items-start justify-between gap-2 rounded-xl border border-slate-200/70 bg-slate-50/70 p-2.5">
                      <MemberIdentityBadge member={m} showCheckCode />
                      <div className="flex shrink-0 flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          className={SECONDARY}
                          disabled={actionBusy}
                          onClick={() => run(`approve:${m.address}`, () => service.approveMember(circle.id, m.address))}
                        >
                          {t("approve")}
                        </button>
                        <button
                          type="button"
                          className={SECONDARY}
                          disabled={actionBusy}
                          onClick={() => run(`reject:${m.address}`, () => service.rejectRequest(circle.id, m.address))}
                        >
                          {t("reject")}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {unknownPending.length > 0 && (
                <details className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-3.5 py-2.5 text-xs">
                  <summary className="cursor-pointer font-semibold text-slate-700">
                    {tForming("unknownRequestsTitle", { count: unknownPending.length })}
                  </summary>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {tForming("unknownRequestsHint")}
                  </p>
                  <ul className="mt-2 space-y-1.5">
                    {unknownPending.map((pending) => (
                      <li key={pending.address} className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[11px] text-slate-600">
                          {tForming("unknownAddress", { address: pending.address })}
                        </span>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => run(`reject:${pending.address}`, () => service.rejectRequest(circle.id, pending.address))}
                          className={SECONDARY}
                        >
                          {t("reject")}
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <button
                type="button"
                className={BUTTON}
                disabled={actionBusy || !canStart}
                onClick={() => run("start", () => service.startCircle(circle.id))}
              >
                {busy === "start" && <IconSpinner className="h-4 w-4 animate-spin" />}
                {t("startButton")}
              </button>
              {!canStart && <p className="text-xs text-slate-600">{timingBad ? t("startTiming") : t("startNeeds")}</p>}
              {hasSchedule && (
                <div className="space-y-2 rounded-xl bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-800">{t("newDatesTitle")}</p>
                  <p className="text-[11px] text-slate-600">{t("newDatesHint")}</p>
                  <input
                    type="date"
                    aria-label={t("firstDeadlineLabel")}
                    className="min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
                    value={newFirstDate}
                    onChange={(e) => setNewFirstDate(e.target.value)}
                  />
                  <button type="button" className={SECONDARY} disabled={actionBusy} onClick={() => void proposeNewDates()}>
                    {t("newDatesButton")}
                  </button>
                </div>
              )}
              <CancelCircleDialog busy={actionBusy} onConfirmCancel={() => run("cancel", () => service.cancelCircle(circle.id))} />
            </section>
          )}
        </>
      )}

      {circle.phase === "Active" && (
        <section className="surface-card space-y-3 p-4" data-testid="savings-payments">
          <h2 className="text-sm font-semibold text-slate-900">{t("payTitle")}</h2>
          {!canPaySavings || !me ? (
            <p className="text-xs text-slate-600">{t("notMember")}</p>
          ) : myUnpaid.length === 0 ? (
            <p className="text-xs text-emerald-800">{t("upToDate")}</p>
          ) : (
            myUnpaid.slice(0, 6).map((round) => (
              <button
                key={round}
                type="button"
                className={BUTTON}
                disabled={actionBusy}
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
                  .filter(
                    (m) =>
                      m.status === "approved" ||
                      (m.status === "left" && m.exitEffectiveRound > 0)
                  )
                  .map((m) => {
                    const c = contributions.find((x) => x.round === circle.currentRound && sameAddr(x.member, m.address));
                    const eligible = savingsEligible(circle.currentRound, m.exitEffectiveRound);
                    const label = !eligible
                      ? t("left")
                      : c?.paid
                        ? c.late === true
                          ? t("late")
                          : c.late === false
                            ? t("paid")
                            : tHome("statusPaidLateUnknown")
                        : t("unpaid");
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
              const value = formatMoney(savedOfMember(details, m.address));
              return (
                <button
                  key={m.address}
                  type="button"
                  className={mine ? BUTTON : SECONDARY}
                  disabled={actionBusy || !viewerAddress}
                  onClick={() => run(`release:${m.address}`, () => releaseSavingsOrRefresh(service, circle.id, m.address))}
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

      {showLeaveCard && me && (
        <section className="surface-card space-y-2 p-4">
          {canLeaveNow ? (
            <>
              <p className="text-xs text-slate-600">{t("leaveHint")}</p>
              {!confirmLeave ? (
                <button
                  type="button"
                  className={SECONDARY}
                  ref={(el) => {
                    // Back from "Stay in circle": keyboard focus returns to this button.
                    if (el && restoreLeaveFocus.current) {
                      restoreLeaveFocus.current = false;
                      el.focus();
                    }
                  }}
                  onClick={() => setConfirmLeave(true)}
                >
                  {t("leaveButton")}
                </button>
              ) : (
                // "Stay" takes the place of the first button, so a double tap cannot confirm.
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={SECONDARY}
                    autoFocus
                    onClick={() => {
                      restoreLeaveFocus.current = true;
                      setConfirmLeave(false);
                    }}
                  >
                    {tHome("leaveCancelButton")}
                  </button>
                  <button
                    type="button"
                    className={SECONDARY}
                    disabled={actionBusy}
                    onClick={() => run("leave", () => service.leaveCircle(circle.id, me.address))}
                  >
                    {t("leaveConfirm")}
                  </button>
                </div>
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
