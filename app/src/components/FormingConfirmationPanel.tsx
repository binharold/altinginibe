"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { formatDeadlineForViewer } from "@/lib/dates";
import { canStartCircle, eventHistoryNotice } from "@/lib/circleRules";
import {
  formatCountdown,
  generateDeadlinesFromStart,
  generateProposalDeadlines,
  validateProposalDeadlines,
} from "@/lib/schedule";
import { getCircleService, isChainMode } from "@/lib/services";
import {
  estimateChainNowSeconds,
  evaluateStartGate,
  getStartWindowBanner,
} from "@/lib/startGate";
import { classifyActionError, type ActionErrorUi } from "@/lib/txErrorUi";
import type { Address, CircleDetails } from "@/lib/types";
import { ensureSessionCovers, SessionRefreshError } from "@/lib/wallets/session";
import { CancelCircleDialog } from "./forming/CancelCircleDialog";
import {
  buildInitialDraftDeadlines,
  buildInitialDraftOrder,
  canShowCancelCircle,
  getFormingWarnings,
  sameAddress,
} from "./forming/formingModel";
import { MemberIdentityBadge } from "./forming/MemberIdentityBadge";
import { OrderScheduleEditor } from "./forming/OrderScheduleEditor";
import { needsNameVerification, VerifyMyName } from "./forming/VerifyMyName";
import {
  IconAlertTriangle,
  IconCheckCircle,
  IconSpinner,
  IconUsers,
} from "./Icons";
import { useWallet } from "@/lib/wallets/useWallet";

function getCurrentUnixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

interface FormingConfirmationPanelProps {
  details: CircleDetails;
  currentUserAddress: Address;
  fetchedAtWallSeconds?: number;
  onUpdated: (next: CircleDetails) => void;
}

export function FormingConfirmationPanel({
  details,
  currentUserAddress,
  fetchedAtWallSeconds,
  onUpdated,
}: FormingConfirmationPanelProps) {
  const t = useTranslations("forming");
  // Bulgu 10: dates in the active language (Urdu, Tagalog), not always English.
  const locale = useLocale();
  const tHome = useTranslations("home");
  const tErr = useTranslations("txErrors");
  const tJoin = useTranslations("join");
  const tWallet = useTranslations("wallet");

  const [actingAs, setActingAs] = useState<Address>(currentUserAddress);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<ActionErrorUi | null>(null);
  const [refreshingSession, setRefreshingSession] = useState(false);
  const [sessionRefreshed, setSessionRefreshed] = useState(false);
  const [localFetchedAt, setLocalFetchedAt] = useState<number>(
    getCurrentUnixSeconds
  );
  const [wallNowSeconds, setWallNowSeconds] = useState<number>(
    getCurrentUnixSeconds
  );
  const [editingOrder, setEditingOrder] = useState(false);
  const [reproposedBanner, setReproposedBanner] = useState<{
    circleId: string;
    version: number;
  } | null>(null);
  const chainMode = isChainMode();
  const wallet = useWallet();
  const actionBusy = busy || refreshingSession;
  const snapshotFetchedAt = fetchedAtWallSeconds ?? localFetchedAt;

  useEffect(() => {
    const timer = window.setInterval(() => {
      setWallNowSeconds(getCurrentUnixSeconds());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const { circle, members } = details;
  const approvedMembers = members.filter((m) => m.status === "approved");
  // Chain mode: only requests matched to an issued invite claim are surfaced by
  // name; anything else collapses under "unknown address" (reject still works).
  const pendingAll = members.filter((m) => m.status === "pending");
  const pendingMembers = chainMode ? pendingAll.filter((m) => m.claimMatched) : pendingAll;
  const unknownPending = chainMode ? pendingAll.filter((m) => !m.claimMatched) : [];
  const readiness = canStartCircle(details);
  const confirmProgressRatio =
    readiness.requiredCount > 0
      ? Math.min(1, Math.max(0, readiness.confirmedCount / readiness.requiredCount))
      : 0;

  // The mock preview lets one screen act as any member; chain modes always act as
  // the connected account (switch persona in the wallet bar instead).
  const effectiveAddress =
    !chainMode &&
    approvedMembers.some((m) => sameAddress(m.address, actingAs))
      ? actingAs
      : currentUserAddress;

  const isOrganizer = sameAddress(circle.organizer, effectiveAddress);
  // Bulgu 1: the connected member's own name, when it still needs a verified claim. Private
  // identities have their own "Save my name" (they cannot sign).
  const ownEntry = members.find((m) => sameAddress(m.address, currentUserAddress));
  const ownNameToVerify =
    chainMode && wallet.kind !== "private" && needsNameVerification(ownEntry) ? ownEntry : null;

  const actingMember = approvedMembers.find((m) =>
    sameAddress(m.address, effectiveAddress)
  );
  const hasConfirmedCurrent =
    Boolean(actingMember) &&
    actingMember!.confirmedOrderVersion === circle.orderVersion;

  async function runAction(action: () => Promise<CircleDetails>) {
    if (busy || refreshingSession) return;
    setBusy(true);
    setActionError(null);
    setSessionRefreshed(false);
    try {
      const updated = await action();
      const nowWall = getCurrentUnixSeconds();
      setLocalFetchedAt(nowWall);
      setWallNowSeconds(nowWall);
      onUpdated(updated);
    } catch (err) {
      setActionError(classifyActionError(err));
    } finally {
      setBusy(false);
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
  const circleService = getCircleService();

  const hasProposedOrder =
    circle.payoutOrder.length === approvedMembers.length &&
    circle.deadlines.length === approvedMembers.length &&
    approvedMembers.length >= 2;

  const startNowSeconds = estimateChainNowSeconds({
    chainTime: circle.chainTime,
    fetchedAtWallSeconds: snapshotFetchedAt,
    wallNowSeconds,
  });
  const referenceNowSeconds = chainMode ? startNowSeconds : wallNowSeconds;

  const initialDraftOrder = buildInitialDraftOrder(circle, approvedMembers);
  const initialDraftDeadlines = buildInitialDraftDeadlines(
    circle,
    approvedMembers.length,
    referenceNowSeconds,
    chainMode
  );

  const showEditor =
    isOrganizer &&
    approvedMembers.length >= 2 &&
    (!hasProposedOrder || editingOrder);

  const editorKey = `${circle.id}:${circle.orderVersion}:${approvedMembers
    .map((m) => m.address)
    .join(",")}:${circle.deadlines.join(",")}:${editingOrder ? "edit" : "new"}`;

  const proposedValidation = hasProposedOrder
    ? validateProposalDeadlines(circle.deadlines, {
        expectedCount: approvedMembers.length,
        periodKind: circle.periodKind,
        nowSeconds: referenceNowSeconds,
      })
    : null;

  const startGate = evaluateStartGate({
    canStart: readiness.canStart,
    enforceSchedule: chainMode,
    deadlines: circle.deadlines,
    expectedCount: approvedMembers.length,
    periodKind: circle.periodKind,
    nowSeconds: startNowSeconds,
  });
  const startWindowBanner = getStartWindowBanner(chainMode, proposedValidation);

  const warnings = getFormingWarnings({
    isOrganizer,
    hasProposedOrder,
    actingMember,
    hasConfirmedCurrent,
    pendingMembersCount: pendingMembers.length,
    approvedMembersCount: approvedMembers.length,
    draftOrder: initialDraftOrder,
    proposedOrder: circle.payoutOrder,
    members: approvedMembers,
    organizer: circle.organizer,
  });

  async function handleFetchSuggestedDeadlines(): Promise<{
    deadlines: number[];
    nowSeconds: number;
  }> {
    const now = chainMode
      ? await circleService.getChainTime()
      : getCurrentUnixSeconds();
    const deadlines = chainMode
      ? generateProposalDeadlines(
          now,
          circle.periodKind,
          approvedMembers.length,
          circle.homeTimezone,
          circle.localTime
        )
      : generateDeadlinesFromStart(
          circle.plannedStartAt || now,
          circle.periodKind,
          approvedMembers.length,
          circle.homeTimezone,
          circle.localTime
        );
    return { deadlines, nowSeconds: now };
  }

  async function handleSubmitOrder(order: Address[], deadlines: number[]) {
    const wasReproposing = hasProposedOrder;
    await runAction(async () => {
      const updated = await circleService.setPayoutOrder(
        circle.id,
        order,
        deadlines
      );
      setEditingOrder(false);
      setReproposedBanner(
        wasReproposing
          ? { circleId: updated.circle.id, version: updated.circle.orderVersion }
          : null
      );
      return updated;
    });
  }

  const showReproposedNotice =
    !editingOrder &&
    hasProposedOrder &&
    reproposedBanner !== null &&
    reproposedBanner.circleId === circle.id &&
    reproposedBanner.version === circle.orderVersion;

  return (
    <section className="surface-card space-y-4 p-4 sm:p-5">
      {ownNameToVerify && (
        <VerifyMyName vault={circle.vaultAddress} member={ownNameToVerify} onUpdated={onUpdated} />
      )}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-slate-900">{t("title")}</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
            {t("subtitle", { version: circle.orderVersion })}
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 tabular-nums">
          <IconUsers className="h-3 w-3 text-slate-500" />
          <span>
            {t("capacitySummary", {
              approved: approvedMembers.length,
              capacity: circle.memberCapacity,
            })}
          </span>
        </span>
      </div>

      <div className="space-y-2 rounded-2xl border border-slate-200/70 bg-slate-50/80 px-3.5 py-3 text-xs text-slate-600">
        <p>
          {t("homeTimezoneNote", {
            timezone: circle.homeTimezone,
            time: circle.localTime,
          })}
        </p>
        <div className="space-y-1.5">
          <p className="font-semibold text-teal-800 tabular-nums">
            {t("confirmationsProgress", {
              confirmed: readiness.confirmedCount,
              required: readiness.requiredCount,
            })}
          </p>
          {readiness.requiredCount > 0 && (
            <div
              role="progressbar"
              aria-valuenow={readiness.confirmedCount}
              aria-valuemin={0}
              aria-valuemax={readiness.requiredCount}
              className="h-2 w-full overflow-hidden rounded-full bg-slate-200/80"
            >
              <div
                className="h-full rounded-full bg-teal-600 transition-all duration-500 ease-out"
                style={{ width: `${Math.round(confirmProgressRatio * 100)}%` }}
              />
            </div>
          )}
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="space-y-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs font-medium text-rose-900"
        >
          <p className="flex items-start gap-2">
            <IconAlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>
              {actionError.kind === "session"
                ? tJoin("sessionApprovalRequired")
                : tErr(actionError.key as "UNKNOWN")}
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

      {!chainMode && approvedMembers.length > 1 && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-3 py-2">
          <label
            htmlFor="mock-persona-select"
            className="text-[11px] font-semibold text-slate-600"
          >
            {t("mockPersonaLabel")}
          </label>
          <select
            id="mock-persona-select"
            value={effectiveAddress}
            onChange={(e) => setActingAs(e.target.value)}
            className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-800"
          >
            {approvedMembers.map((m) => (
              <option key={m.address} value={m.address}>
                {m.displayName}
              </option>
            ))}
          </select>
        </div>
      )}

      {!hasProposedOrder && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
          <p>{t("orderInvalidatedNotice")}</p>
        </div>
      )}

      {showEditor ? (
        <OrderScheduleEditor
          key={editorKey}
          circle={circle}
          approvedMembers={approvedMembers}
          initialOrder={initialDraftOrder}
          initialDeadlines={initialDraftDeadlines}
          nowSeconds={referenceNowSeconds}
          busy={actionBusy}
          isReproposing={hasProposedOrder}
          onFetchSuggestedDeadlines={handleFetchSuggestedDeadlines}
          onResetError={(err) =>
            setActionError(classifyActionError(err, "NETWORK"))
          }
          onSubmit={handleSubmitOrder}
          onCancelEdit={hasProposedOrder ? () => setEditingOrder(false) : undefined}
          onRemoveMember={(addr) =>
            runAction(() => circleService.removeMember(circle.id, addr))
          }
        />
      ) : (
        <>
          {showReproposedNotice && (
            <div
              role="status"
              data-testid="repropose-confirm-again-notice"
              className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs font-medium text-amber-950"
            >
              {t("reproposeSuccessNotice", { version: circle.orderVersion })}
            </div>
          )}

          {startWindowBanner === "expired" && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-900"
            >
              {t("firstDeadlineExpiredWarning")}
            </div>
          )}

          {startWindowBanner === "close" &&
            proposedValidation?.startWindowRemainingSeconds !== null &&
            proposedValidation?.startWindowRemainingSeconds !== undefined && (
              <div
                role="status"
                className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs font-medium text-amber-950"
              >
                {t("firstDeadlineCloseWarning", {
                  countdown: formatCountdown(
                    proposedValidation.startWindowRemainingSeconds
                  ),
                })}
              </div>
            )}

          {isOrganizer && hasProposedOrder && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => {
                  setReproposedBanner(null);
                  setEditingOrder(true);
                }}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-800 transition hover:bg-teal-100 disabled:opacity-50"
              >
                {t("editOrderButton")}
              </button>
            </div>
          )}

          <ul className="divide-y divide-slate-100">
            {(hasProposedOrder
              ? circle.payoutOrder
              : approvedMembers.map((m) => m.address)
            ).map((addr, idx) => {
              const member = approvedMembers.find((m) =>
                sameAddress(m.address, addr)
              );
              if (!member) return null;
              const deadline = circle.deadlines[idx];
              const formattedDeadline = deadline
                ? formatDeadlineForViewer(deadline, circle.homeTimezone, undefined, locale)
                : null;
              const confirmed =
                member.confirmedOrderVersion === circle.orderVersion;
              const isMemberOrganizer = sameAddress(
                circle.organizer,
                member.address
              );

              return (
                <li
                  key={addr}
                  className="flex items-start justify-between gap-2 py-3 text-sm"
                >
                  <div className="min-w-0 space-y-1">
                    <MemberIdentityBadge
                      member={member}
                      prefix={`#${idx + 1} · `}
                    />
                    {formattedDeadline && (
                      <div className="space-y-0.5 text-xs text-slate-500 tabular-nums">
                        <p>
                          {tHome("deadlineLabel")}: {formattedDeadline.local}
                        </p>
                        {formattedDeadline.home && (
                          <p>
                            {t("circleHomeTime", {
                              timezone: circle.homeTimezone,
                              date: formattedDeadline.home,
                            })}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${
                        confirmed
                          ? "bg-emerald-50 text-emerald-800 ring-emerald-200/80"
                          : "bg-amber-50 text-amber-800 ring-amber-200/80"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          confirmed ? "bg-emerald-500" : "bg-amber-500"
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        {confirmed
                          ? t("confirmedBadge", { version: circle.orderVersion })
                          : t("pendingConfirmBadge")}
                      </span>
                    </span>
                    {isOrganizer && !isMemberOrganizer && (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          runAction(() =>
                            circleService.removeMember(
                              circle.id,
                              member.address
                            )
                          )
                        }
                        className="inline-flex min-h-[44px] items-center rounded-xl border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
                      >
                        {t("removeButton")}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {!editingOrder && warnings.showConfirmIdentityWarning && actingMember && (
        <div className="space-y-2.5">
          <div
            role="note"
            data-testid="confirm-identity-warning"
            className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950"
          >
            {t("confirmIdentityWarning")}
          </div>
          {warnings.showSlotOneUnverifiedOnConfirm && (
            <div
              role="alert"
              data-testid="slot-one-unverified-confirm-warning"
              className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950"
            >
              {t("slotOneUnverifiedConfirmWarning")}
            </div>
          )}
          <button
            type="button"
            disabled={actionBusy}
            onClick={() =>
              runAction(() =>
                circleService.confirmOrder(
                  circle.id,
                  actingMember.address,
                  circle.orderVersion
                )
              )
            }
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 active:scale-[0.985] disabled:opacity-60"
          >
            <IconCheckCircle className="h-4 w-4" />
            <span>{t("confirmButton", { version: circle.orderVersion })}</span>
          </button>
        </div>
      )}

      {isOrganizer && eventHistoryNotice(circle) === "unavailable" && (
        <p
          data-testid="pending-requests-unavailable"
          className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700"
        >
          {t("pendingRequestsUnavailable")}
        </p>
      )}

      {isOrganizer && eventHistoryNotice(circle) === "truncated" && (
        <p
          data-testid="pending-requests-truncated"
          className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700"
        >
          {t("pendingRequestsTruncated")}
        </p>
      )}

      {isOrganizer && pendingMembers.length > 0 && (
        <div className="border-t border-slate-100 pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            {t("pendingRequestsTitle")}
          </h3>
          {warnings.showApprovalIdentityWarning && (
            <p
              role="note"
              data-testid="approval-identity-warning"
              className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950"
            >
              {t("approvalIdentityWarning")}
            </p>
          )}
          <ul className="mt-2.5 space-y-2">
            {pendingMembers.map((pending) => (
              <li
                key={pending.address}
                className="flex items-start justify-between gap-2 rounded-2xl border border-slate-200/70 bg-slate-50/80 px-3.5 py-3 text-xs"
              >
                <MemberIdentityBadge member={pending} showCheckCode />
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() =>
                      runAction(() =>
                        circleService.approveMember(circle.id, pending.address)
                      )
                    }
                    className="inline-flex min-h-[44px] items-center rounded-xl bg-teal-700 px-3 py-2 font-semibold text-white shadow-xs transition hover:bg-teal-800 disabled:opacity-50"
                  >
                    {t("approveButton")}
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() =>
                      runAction(() =>
                        circleService.rejectRequest(circle.id, pending.address)
                      )
                    }
                    className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-200 bg-white px-3 py-2 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                  >
                    {t("rejectButton")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-slate-500">
            {t("membershipResetNote")}
          </p>
          {circle.requiresInviteTicket && (
            <p className="mt-1 text-[11px] text-slate-500">{t("rejectPermanentNote")}</p>
          )}
        </div>
      )}

      {isOrganizer && unknownPending.length > 0 && (
        <details className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-3.5 py-2.5 text-xs">
          <summary className="cursor-pointer font-semibold text-slate-700">
            {t("unknownRequestsTitle", { count: unknownPending.length })}
          </summary>
          <p className="mt-1 text-[11px] text-slate-500">
            {t("unknownRequestsHint")}
          </p>
          <ul className="mt-2 space-y-1.5">
            {unknownPending.map((pending) => (
              <li
                key={pending.address}
                className="flex items-center justify-between gap-2"
              >
                <span className="truncate font-mono text-[11px] text-slate-600">
                  {t("unknownAddress", { address: pending.address })}
                </span>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() =>
                    runAction(() =>
                      circleService.rejectRequest(circle.id, pending.address)
                    )
                  }
                  className="inline-flex min-h-[44px] shrink-0 items-center rounded-xl border border-slate-200 bg-white px-3 py-2 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  {t("rejectButton")}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {isOrganizer && (
        <div className="space-y-2.5 border-t border-slate-100 pt-4">
          {chainMode && (
            <p className="text-center text-[11px] text-slate-500">
              {t("proposeWindowHint")}
            </p>
          )}
          <button
            type="button"
            disabled={!startGate.canClickStart || actionBusy}
            onClick={() =>
              runAction(() => circleService.startCircle(circle.id))
            }
            className="min-h-[48px] w-full rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 active:scale-[0.985] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none"
          >
            {t("startCircleButton")}
          </button>
          {startGate.reason === "notReady" && (
            <p className="text-center text-xs text-slate-500">
              {t("startDisabledHint")}
            </p>
          )}
          {startGate.reason === "firstTooSoon" && (
            <p
              data-testid="start-disabled-schedule-hint"
              className="text-center text-xs text-rose-700"
            >
              {t("firstDeadlineExpiredWarning")}
            </p>
          )}
          {startGate.reason === "firstTooFar" && (
            <p
              data-testid="start-disabled-schedule-hint"
              className="text-center text-xs text-rose-700"
            >
              {t("startDisabledTooFarHint")}
            </p>
          )}
          {startGate.reason === "invalidSchedule" && (
            <p
              data-testid="start-disabled-schedule-hint"
              className="text-center text-xs text-rose-700"
            >
              {t("startDisabledScheduleHint")}
            </p>
          )}
          {canShowCancelCircle(circle.phase, isOrganizer) && (
            <CancelCircleDialog
              busy={actionBusy}
              onConfirmCancel={() =>
                runAction(() => circleService.cancelCircle(circle.id))
              }
            />
          )}
        </div>
      )}
    </section>
  );
}
