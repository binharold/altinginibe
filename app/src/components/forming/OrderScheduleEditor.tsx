"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { formatLocalDateTime } from "@/lib/dates";
import {
  formatCountdown,
  generateDeadlines,
  unixSecondsToZonedDateTimeStrings,
  validateProposalDeadlines,
  zonedDateTimeStringsToUnixSeconds,
  type ProposalScheduleIssue,
} from "@/lib/schedule";
import type { Address, Circle, Member } from "@/lib/types";
import {
  isOrganizerInFirstSlot,
  isSlotOneUnverified,
  reorderList,
  sameAddress,
} from "./formingModel";
import { IconArrowDown, IconArrowUp } from "../Icons";
import { MemberIdentityBadge } from "./MemberIdentityBadge";

export interface DraftRoundInput {
  date: string;
  time: string;
  unixSeconds: number | null;
}

export function buildDraftRoundsFromTimestamps(
  deadlines: readonly number[],
  timeZone: string
): DraftRoundInput[] {
  return deadlines.map((ts) => {
    const { date, time } = unixSecondsToZonedDateTimeStrings(ts, timeZone);
    return { date, time, unixSeconds: ts };
  });
}

interface OrderScheduleEditorProps {
  circle: Circle;
  approvedMembers: Member[];
  initialOrder: Address[];
  initialDeadlines: number[];
  nowSeconds: number;
  busy: boolean;
  isReproposing: boolean;
  onFetchSuggestedDeadlines: () => Promise<{ deadlines: number[]; nowSeconds: number }>;
  onResetError?: (err: unknown) => void;
  onSubmit: (order: Address[], deadlines: number[]) => void;
  onCancelEdit?: () => void;
  onRemoveMember?: (memberAddress: Address) => void;
}

export function OrderScheduleEditor({
  circle,
  approvedMembers,
  initialOrder,
  initialDeadlines,
  nowSeconds: initialNowSeconds,
  busy,
  isReproposing,
  onFetchSuggestedDeadlines,
  onResetError,
  onSubmit,
  onCancelEdit,
  onRemoveMember,
}: OrderScheduleEditorProps) {
  const t = useTranslations("forming");
  const tCommon = useTranslations("common");
  const locale = useLocale();

  const [draftOrder, setDraftOrder] = useState<Address[]>(initialOrder);
  const [draftRounds, setDraftRounds] = useState<DraftRoundInput[]>(() =>
    buildDraftRoundsFromTimestamps(initialDeadlines, circle.homeTimezone)
  );
  const [nowSeconds, setNowSeconds] = useState<number>(initialNowSeconds);
  const [resettingDates, setResettingDates] = useState(false);

  const parsedDeadlines = draftRounds.map((r) => r.unixSeconds ?? 0);
  const validation = validateProposalDeadlines(parsedDeadlines, {
    expectedCount: approvedMembers.length,
    periodKind: circle.periodKind,
    nowSeconds,
  });

  const periodLabel =
    circle.periodKind === "Weekly"
      ? tCommon("weekly").toLowerCase()
      : tCommon("monthly").toLowerCase();

  const slotOneUnverified = isSlotOneUnverified(draftOrder, approvedMembers);
  const organizerFirst = isOrganizerInFirstSlot(draftOrder, circle.organizer);

  function renderIssue(issue: ProposalScheduleIssue): string {
    switch (issue.code) {
      case "count":
        return t("validationCountError");
      case "invalidTimestamp":
        return t("validationInvalidDateError", { round: issue.round ?? 1 });
      case "notIncreasing":
        return t("validationNotIncreasingError", {
          round: issue.round ?? 2,
          prev: (issue.round ?? 2) - 1,
        });
      case "firstTooSoon":
        return t("validationFirstTooSoonError");
      case "firstTooFar":
        return t("validationFirstTooFarError", { period: periodLabel });
      case "spacing":
        return t("validationSpacingError", {
          round: issue.round ?? 2,
          prev: (issue.round ?? 2) - 1,
          period: periodLabel,
        });
    }
  }

  function handleRoundFieldChange(
    idx: number,
    field: "date" | "time",
    value: string
  ) {
    setDraftRounds((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const date = field === "date" ? value : item.date;
        const time = field === "time" ? value : item.time;
        return {
          date,
          time,
          unixSeconds: zonedDateTimeStringsToUnixSeconds(
            date,
            time,
            circle.homeTimezone
          ),
        };
      })
    );
  }

  function handleAutofillFromFirst() {
    const first = draftRounds[0];
    if (!first || !first.date || !first.time) return;
    try {
      const nextDeadlines = generateDeadlines({
        periodKind: circle.periodKind,
        roundCount: draftOrder.length,
        homeTimezone: circle.homeTimezone,
        firstDeadlineDate: first.date,
        localTime: first.time,
      });
      setDraftRounds(
        buildDraftRoundsFromTimestamps(nextDeadlines, circle.homeTimezone)
      );
    } catch {
      // Keep current inputs when round #1 is incomplete or invalid.
    }
  }

  async function handleResetDates() {
    if (busy || resettingDates) return;
    setResettingDates(true);
    try {
      const result = await onFetchSuggestedDeadlines();
      setNowSeconds(result.nowSeconds);
      setDraftRounds(
        buildDraftRoundsFromTimestamps(result.deadlines, circle.homeTimezone)
      );
    } catch (err) {
      onResetError?.(err);
    } finally {
      setResettingDates(false);
    }
  }

  function handleSubmit() {
    if (!validation.valid || busy) return;
    onSubmit(draftOrder, parsedDeadlines);
  }

  return (
    <div className="space-y-3 rounded-xl border border-teal-200 bg-teal-50/40 p-3">
      {isReproposing && (
        <p
          role="note"
          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
        >
          {t("reproposeResetNote")}
        </p>
      )}

      {slotOneUnverified && (
        <div
          role="alert"
          data-testid="slot-one-unverified-propose-warning"
          className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950"
        >
          {t("slotOneUnverifiedProposeWarning")}
        </div>
      )}

      {organizerFirst && (
        <p className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
          {t("organizerLateSlotHint")}
        </p>
      )}

      <p className="text-[11px] font-medium text-teal-900">
        {t("editorTimezoneHint", { timezone: circle.homeTimezone })}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={busy || resettingDates || !draftRounds[0]?.unixSeconds}
          onClick={handleAutofillFromFirst}
          className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {t("autofillDatesButton")}
        </button>
        <button
          type="button"
          disabled={busy || resettingDates}
          onClick={handleResetDates}
          className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {t("resetDatesButton")}
        </button>
      </div>

      <ul className="space-y-2.5">
        {draftOrder.map((addr, idx) => {
          const member = approvedMembers.find((m) => sameAddress(m.address, addr));
          if (!member) return null;
          const roundInput = draftRounds[idx] ?? {
            date: "",
            time: circle.localTime || "12:00",
            unixSeconds: null,
          };
          const isMemberOrganizer = sameAddress(circle.organizer, member.address);

          return (
            <li
              key={addr}
              className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 text-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <MemberIdentityBadge member={member} prefix={`#${idx + 1} · `} />
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={busy || idx === 0}
                    aria-label={t("moveUpAria", { name: member.displayName })}
                    onClick={() =>
                      setDraftOrder((prev) => reorderList(prev, idx, "up"))
                    }
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 shadow-xs transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-teal-500/30 disabled:opacity-35"
                  >
                    <IconArrowUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={busy || idx === draftOrder.length - 1}
                    aria-label={t("moveDownAria", { name: member.displayName })}
                    onClick={() =>
                      setDraftOrder((prev) => reorderList(prev, idx, "down"))
                    }
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 shadow-xs transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-teal-500/30 disabled:opacity-35"
                  >
                    <IconArrowDown className="h-4 w-4" />
                  </button>
                  {onRemoveMember && !isMemberOrganizer && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onRemoveMember(member.address)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-rose-200 bg-white px-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
                    >
                      {t("removeButton")}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    aria-label={t("roundDateLabel", {
                      round: idx + 1,
                      timezone: circle.homeTimezone,
                    })}
                    value={roundInput.date}
                    disabled={busy}
                    onChange={(e) =>
                      handleRoundFieldChange(idx, "date", e.target.value)
                    }
                    className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                  <input
                    type="time"
                    aria-label={t("roundTimeLabel", {
                      round: idx + 1,
                      timezone: circle.homeTimezone,
                    })}
                    value={roundInput.time}
                    disabled={busy}
                    onChange={(e) =>
                      handleRoundFieldChange(idx, "time", e.target.value)
                    }
                    className="min-h-[44px] w-28 shrink-0 rounded-lg border border-slate-300 px-2.5 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div className="flex items-center text-xs text-slate-600">
                  {roundInput.unixSeconds ? (
                    <span>
                      {t("viewerLocalTime", {
                        date: formatLocalDateTime(roundInput.unixSeconds, locale),
                      })}
                    </span>
                  ) : (
                    <span className="text-rose-700">
                      {t("validationInvalidDateError", { round: idx + 1 })}
                    </span>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {validation.firstDeadlineClose &&
        validation.startWindowRemainingSeconds !== null && (
          <div
            role="status"
            data-testid="first-deadline-close-warning"
            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950"
          >
            {t("firstDeadlineCloseWarning", {
              countdown: formatCountdown(validation.startWindowRemainingSeconds),
            })}
          </div>
        )}

      {!validation.valid && (
        <ul
          role="alert"
          data-testid="schedule-validation-errors"
          className="list-disc space-y-1 rounded-lg border border-rose-200 bg-rose-50 px-6 py-2 text-xs font-medium text-rose-900"
        >
          {validation.issues.map((issue, i) => (
            <li key={`${issue.code}-${issue.round ?? "all"}-${i}`}>
              {renderIssue(issue)}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          disabled={busy || !validation.valid}
          onClick={handleSubmit}
          className="inline-flex min-h-[44px] items-center rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isReproposing ? t("reproposeOrderButton") : t("proposeOrderButton")}
        </button>
        {isReproposing && onCancelEdit && (
          <button
            type="button"
            disabled={busy}
            onClick={onCancelEdit}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {t("cancelEditButton")}
          </button>
        )}
      </div>
    </div>
  );
}
