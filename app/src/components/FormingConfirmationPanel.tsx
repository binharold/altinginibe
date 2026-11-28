"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { formatLocalDateTime } from "@/lib/dates";
import { canStartCircle, circleService } from "@/lib/mock";
import { generateDeadlinesFromStart } from "@/lib/schedule";
import type { Address, CircleDetails } from "@/lib/types";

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

  const [actingAs, setActingAs] = useState<Address>(currentUserAddress);
  const [busy, setBusy] = useState(false);

  const { circle, members } = details;
  const approvedMembers = members.filter((m) => m.status === "approved");
  const pendingMembers = members.filter((m) => m.status === "pending");
  const readiness = canStartCircle(details);

  const effectiveAddress = approvedMembers.some(
    (m) => m.address.toLowerCase() === actingAs.toLowerCase()
  )
    ? actingAs
    : currentUserAddress;

  const isOrganizer =
    circle.organizer.toLowerCase() === effectiveAddress.toLowerCase();

  const actingMember = approvedMembers.find(
    (m) => m.address.toLowerCase() === effectiveAddress.toLowerCase()
  );
  const hasConfirmedCurrent =
    Boolean(actingMember) &&
    actingMember!.confirmedOrderVersion === circle.orderVersion;

  async function runAction(action: () => Promise<CircleDetails>) {
    if (busy) return;
    setBusy(true);
    try {
      const updated = await action();
      onUpdated(updated);
    } finally {
      setBusy(false);
    }
  }

  const hasProposedOrder =
    circle.payoutOrder.length === approvedMembers.length &&
    approvedMembers.length >= 2;

  async function handleProposeOrder() {
    const order = approvedMembers.map((m) => m.address);
    const baseStart = circle.plannedStartAt || getCurrentUnixSeconds();
    const deadlines = generateDeadlinesFromStart(
      baseStart,
      circle.periodKind,
      order.length,
      circle.homeTimezone,
      circle.localTime
    );
    await runAction(() =>
      circleService.setPayoutOrder(circle.id, order, deadlines)
    );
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

      {approvedMembers.length > 1 && (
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
                  #{idx + 1} · {member.displayName}
                </p>
                {deadline && (
                  <p className="text-xs text-slate-500">
                    {tHome("deadlineLabel")}: {formatLocalDateTime(deadline)}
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
                  {pending.displayName}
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

      {isOrganizer && (
        <div className="border-t border-slate-100 pt-3">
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
