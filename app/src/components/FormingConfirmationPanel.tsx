"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { formatLocalDateTime } from "@/lib/dates";
import { CircleTxError } from "@/lib/chain/errors";
import { canStartCircle } from "@/lib/mock";
import { generateDeadlinesFromStart, generateProposalDeadlines } from "@/lib/schedule";
import { getCircleService, isChainMode } from "@/lib/services";
import type { Address, CircleDetails, Member } from "@/lib/types";

function getCurrentUnixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

interface FormingConfirmationPanelProps {
  details: CircleDetails;
  currentUserAddress: Address;
  onUpdated: (next: CircleDetails) => void;
}

export function FormingConfirmationPanel({
  details,
  currentUserAddress,
  onUpdated,
}: FormingConfirmationPanelProps) {
  const t = useTranslations("forming");
  const tHome = useTranslations("home");
  const tErr = useTranslations("txErrors");

  const [actingAs, setActingAs] = useState<Address>(currentUserAddress);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const chainMode = isChainMode();

  const { circle, members } = details;
  const approvedMembers = members.filter((m) => m.status === "approved");
  // Chain mode: only requests matched to an issued invite claim are surfaced by
  // name; anything else collapses under "unknown address" (reject still works).
  const pendingAll = members.filter((m) => m.status === "pending");
  const pendingMembers = chainMode ? pendingAll.filter((m) => m.claimMatched) : pendingAll;
  const unknownPending = chainMode ? pendingAll.filter((m) => !m.claimMatched) : [];
  const nameLabel = (m: Member) =>
    chainMode && m.claimMatched && !m.nameVerified && m.nameSource !== "seed"
      ? t("unverifiedName", { name: m.displayName })
      : m.displayName;
  const readiness = canStartCircle(details);

  // The mock preview lets one screen act as any member; chain modes always act as
  // the connected account (switch persona in the wallet bar instead).
  const effectiveAddress =
    !chainMode &&
    approvedMembers.some((m) => m.address.toLowerCase() === actingAs.toLowerCase())
      ? actingAs
      : currentUserAddress;

  const sameAddr = (a: string, b: string) => {
    try {
      return BigInt(a) === BigInt(b);
    } catch {
      return a.toLowerCase() === b.toLowerCase();
    }
  };
  const isOrganizer = sameAddr(circle.organizer, effectiveAddress);

  const actingMember = approvedMembers.find((m) => sameAddr(m.address, effectiveAddress));
  const hasConfirmedCurrent =
    Boolean(actingMember) &&
    actingMember!.confirmedOrderVersion === circle.orderVersion;

  async function runAction(action: () => Promise<CircleDetails>) {
    if (busy) return;
    setBusy(true);
    setErrorKey(null);
    try {
      const updated = await action();
      onUpdated(updated);
    } catch (err) {
      setErrorKey(err instanceof CircleTxError ? err.key : "UNKNOWN");
    } finally {
      setBusy(false);
    }
  }
  const circleService = getCircleService();

  const hasProposedOrder =
    circle.payoutOrder.length === approvedMembers.length &&
    approvedMembers.length >= 2;

  async function handleProposeOrder() {
    const order = approvedMembers.map((m) => m.address);
    await runAction(async () => {
      // Chain mode uses the latest block time: the clock start() is checked against.
      const deadlines = chainMode
        ? generateProposalDeadlines(
            await circleService.getChainTime(),
            circle.periodKind,
            order.length,
            circle.homeTimezone,
            circle.localTime
          )
        : generateDeadlinesFromStart(
            circle.plannedStartAt || getCurrentUnixSeconds(),
            circle.periodKind,
            order.length,
            circle.homeTimezone,
            circle.localTime
          );
      return circleService.setPayoutOrder(circle.id, order, deadlines);
    });
  }

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">{t("title")}</h2>
          <p className="mt-0.5 text-xs text-slate-600">
            {t("subtitle", { version: circle.orderVersion })}
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
          {t("capacitySummary", {
            approved: approvedMembers.length,
            capacity: circle.memberCapacity,
          })}
        </span>
      </div>

      <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
        <p>
          {t("homeTimezoneNote", {
            timezone: circle.homeTimezone,
            time: circle.localTime,
          })}
        </p>
        <p className="mt-1 font-medium text-teal-800">
          {t("confirmationsProgress", {
            confirmed: readiness.confirmedCount,
            required: readiness.requiredCount,
          })}
        </p>
      </div>

      {errorKey && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900">
          {tErr(errorKey as "UNKNOWN")}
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
            className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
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
        <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <p>{t("orderInvalidatedNotice")}</p>
          {isOrganizer && approvedMembers.length >= 2 && (
            <button
              type="button"
              disabled={busy}
              onClick={handleProposeOrder}
              className="rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {t("proposeOrderButton")}
            </button>
          )}
        </div>
      )}

      <ul className="divide-y divide-slate-100">
        {(hasProposedOrder ? circle.payoutOrder : approvedMembers.map((m) => m.address)).map((addr, idx) => {
          const member = approvedMembers.find(
            (m) => m.address.toLowerCase() === addr.toLowerCase()
          );
          if (!member) return null;
          const deadline = circle.deadlines[idx];
          const confirmed = member.confirmedOrderVersion === circle.orderVersion;
          const isMemberOrganizer =
            circle.organizer.toLowerCase() === member.address.toLowerCase();

          return (
            <li
              key={addr}
              className="flex items-center justify-between gap-2 py-2.5 text-sm"
            >
              <div className="min-w-0">
                <p className="truncate font-medium text-slate-900">
                  #{idx + 1} · {nameLabel(member)}
                </p>
                {deadline && (
                  <p className="text-xs text-slate-500">
                    {tHome("deadlineLabel")}: {formatLocalDateTime(deadline, "en-US")}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <span
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                    confirmed
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-amber-100 text-amber-800"
                  }`}
                >
                  {confirmed
                    ? t("confirmedBadge", { version: circle.orderVersion })
                    : t("pendingConfirmBadge")}
                </span>
                {isOrganizer && !isMemberOrganizer && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(() =>
                        circleService.removeMember(circle.id, member.address)
                      )
                    }
                    className="rounded-lg border border-rose-200 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                  >
                    {t("removeButton")}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {hasProposedOrder && actingMember && !hasConfirmedCurrent && (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            runAction(() =>
              circleService.confirmOrder(
                circle.id,
                actingMember.address,
                circle.orderVersion
              )
            )
          }
          className="w-full rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60"
        >
          {t("confirmButton", { version: circle.orderVersion })}
        </button>
      )}

      {isOrganizer && circle.eventHistoryAvailable === false && (
        <p
          data-testid="pending-requests-unavailable"
          className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700"
        >
          {t("pendingRequestsUnavailable")}
        </p>
      )}

      {isOrganizer && pendingMembers.length > 0 && (
        <div className="border-t border-slate-100 pt-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {t("pendingRequestsTitle")}
          </h3>
          <ul className="mt-2 space-y-2">
            {pendingMembers.map((pending) => (
              <li
                key={pending.address}
                className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs"
              >
                <span className="truncate font-medium text-slate-800">
                  {nameLabel(pending)}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(() =>
                        circleService.approveMember(circle.id, pending.address)
                      )
                    }
                    className="rounded-lg bg-teal-700 px-2.5 py-1 font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {t("approveButton")}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(() =>
                        circleService.rejectRequest(circle.id, pending.address)
                      )
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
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
        </div>
      )}

      {isOrganizer && unknownPending.length > 0 && (
        <details className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-semibold text-slate-700">
            {t("unknownRequestsTitle", { count: unknownPending.length })}
          </summary>
          <p className="mt-1 text-[11px] text-slate-500">{t("unknownRequestsHint")}</p>
          <ul className="mt-2 space-y-1.5">
            {unknownPending.map((pending) => (
              <li key={pending.address} className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-[11px] text-slate-600">
                  {t("unknownAddress", { address: pending.address })}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    runAction(() => circleService.rejectRequest(circle.id, pending.address))
                  }
                  className="shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  {t("rejectButton")}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {isOrganizer && (
        <div className="border-t border-slate-100 pt-3">
          {chainMode && (
            <p className="mb-1.5 text-center text-[11px] text-slate-500">{t("proposeWindowHint")}</p>
          )}
          <button
            type="button"
            disabled={!readiness.canStart || busy}
            onClick={() =>
              runAction(() => circleService.startCircle(circle.id))
            }
            className="w-full rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
          >
            {t("startCircleButton")}
          </button>
          {!readiness.canStart && (
            <p className="mt-1.5 text-center text-xs text-slate-500">
              {t("startDisabledHint")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
