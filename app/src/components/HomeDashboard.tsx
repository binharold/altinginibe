"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  computePotBaseUnits,
  formatLocalDateTime,
  formatLocalMonth,
  formatUsdcAmount,
  getPayoutTimestamp,
  getRoundDeadlineTimestamp,
} from "@/lib/dates";
import { circleService } from "@/lib/mock";
import type { CircleDetails } from "@/lib/types";
import { getCurrentUser } from "@/lib/wallet";

export function HomeDashboard() {
  const searchParams = useSearchParams();
  const requestedCircleId = searchParams.get("circle");
  const tHome = useTranslations("home");
  const tCommon = useTranslations("common");

  const [details, setDetails] = useState<CircleDetails | null>(null);
  const [paying, setPaying] = useState(false);

  const user = getCurrentUser();

  useEffect(() => {
    let active = true;
    async function load() {
      const loaded = requestedCircleId
        ? await circleService.getCircle(requestedCircleId)
        : null;
      const resolved = loaded ?? (await circleService.getDefaultCircle());
      if (active) {
        setDetails(resolved);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [requestedCircleId]);

  if (!details) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
        {tCommon("loading")}
      </div>
    );
  }

  const { circle, members, contributions } = details;
  const amountUsdc = formatUsdcAmount(circle.contribution);
  const potUsdc = formatUsdcAmount(
    computePotBaseUnits(circle.contribution, circle.memberCount)
  );

  const userPayoutIndex = circle.payoutOrder.findIndex(
    (addr) => addr.toLowerCase() === user.address.toLowerCase()
  );
  const scheduleStart =
    circle.startedAt > 0 ? circle.startedAt : (circle.plannedStartAt ?? 0);
  const userPayoutLabel =
    userPayoutIndex >= 0 && scheduleStart > 0
      ? formatLocalMonth(
          getPayoutTimestamp(scheduleStart, circle.periodKind, userPayoutIndex + 1)
        )
      : tHome("emptyPayout");

  const summaryLine = tHome("summaryLine", {
    circleName: circle.name,
    memberCount: circle.memberCount,
    membersLabel:
      circle.memberCount === 1 ? tCommon("member") : tCommon("members"),
    amount: amountUsdc,
    token: circle.tokenSymbol,
    period:
      circle.periodKind === "Weekly" ? tCommon("week") : tCommon("month"),
    payout: userPayoutLabel,
  });

  const isActiveRound = circle.phase === "Active" && circle.currentRound >= 1;
  const roundDeadline =
    isActiveRound && circle.startedAt > 0
      ? getRoundDeadlineTimestamp(
          circle.startedAt,
          circle.periodKind,
          circle.currentRound
        )
      : null;
  const formattedDeadline =
    roundDeadline !== null ? formatLocalDateTime(roundDeadline) : null;

  const roundRecipientAddress = isActiveRound
    ? circle.payoutOrder[circle.currentRound - 1]
    : undefined;
  const roundRecipient = members.find(
    (m) => m.address.toLowerCase() === roundRecipientAddress?.toLowerCase()
  );

  const currentRoundContributions = isActiveRound
    ? contributions.filter((c) => c.round === circle.currentRound)
    : [];
  const paidCount = currentRoundContributions.filter((c) => c.paid).length;
  const userContribution = currentRoundContributions.find(
    (c) => c.member.toLowerCase() === user.address.toLowerCase()
  );
  const userHasPaid = Boolean(userContribution?.paid);

  async function handlePayContribution() {
    if (!details || !isActiveRound || userHasPaid || paying) return;
    setPaying(true);
    try {
      await circleService.payContribution(
        details.circle.id,
        details.circle.currentRound,
        user.address
      );
      const refreshed = await circleService.getCircle(details.circle.id);
      if (refreshed) {
        setDetails(refreshed);
      }
    } finally {
      setPaying(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-teal-700 p-5 text-white shadow-sm">
        <p className="text-sm font-medium leading-snug text-teal-50">
          {summaryLine}
        </p>

        <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-teal-800/60 p-3">
          <div>
            <p className="text-xs text-teal-200">{tHome("potLabel")}</p>
            <p className="mt-0.5 text-lg font-semibold">
              {potUsdc} {circle.tokenSymbol}
            </p>
          </div>
          <div>
            <p className="text-xs text-teal-200">{tHome("recipientLabel")}</p>
            <p className="mt-0.5 truncate text-sm font-semibold">
              {roundRecipient?.displayName ?? tHome("emptyPayout")}
            </p>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between gap-2 text-xs text-teal-100">
          <span>
            {isActiveRound
              ? tHome("roundTitle", {
                  current: circle.currentRound,
                  total: circle.memberCount,
                })
              : circle.phase === "Forming"
                ? tHome("phaseForming")
                : circle.phase === "Completed"
                  ? tHome("phaseCompleted")
                  : tHome("phaseCancelled")}
          </span>
          {formattedDeadline && (
            <span className="text-right">
              {tHome("deadlineLabel")}: {formattedDeadline}
            </span>
          )}
        </div>

        {isActiveRound && (
          <div className="mt-4">
            {userHasPaid ? (
              <div className="rounded-xl bg-white/15 px-4 py-3 text-center text-sm font-medium text-white">
                {tHome("paidConfirmation")}
              </div>
            ) : (
              <button
                type="button"
                onClick={handlePayContribution}
                disabled={paying}
                className="w-full rounded-xl bg-white px-4 py-3 text-sm font-semibold text-teal-800 shadow-sm transition hover:bg-teal-50 disabled:opacity-60"
              >
                {paying
                  ? tHome("payingButton")
                  : tHome("payButton", {
                      amount: amountUsdc,
                      token: circle.tokenSymbol,
                    })}
              </button>
            )}
            <p className="mt-2 text-center text-xs text-teal-100">
              {tHome("gaslessHelper")}
            </p>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              {tHome("membersSectionTitle")}
            </h2>
            <p className="text-xs text-slate-500">
              {isActiveRound
                ? `${tHome("membersSectionSubtitle")} · ${tHome("paidProgress", {
                    paid: paidCount,
                    total: circle.memberCount,
                  })}`
                : tHome("membersSectionSubtitle")}
            </p>
          </div>
          <Link
            href={`/invite/${encodeURIComponent(circle.id)}`}
            className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100"
          >
            {tHome("inviteMembersButton")}
          </Link>
        </div>

        <ul className="mt-3 divide-y divide-slate-100">
          {circle.payoutOrder.map((addr, index) => {
            const member = members.find(
              (m) => m.address.toLowerCase() === addr.toLowerCase()
            );
            const contribution = currentRoundContributions.find(
              (c) => c.member.toLowerCase() === addr.toLowerCase()
            );
            const isCurrentUser =
              addr.toLowerCase() === user.address.toLowerCase();

            let statusText = tHome("statusUnpaid");
            let statusClass = "bg-slate-100 text-slate-700";

            if (contribution?.paid && contribution.late) {
              statusText = tHome("statusPaidLate");
              statusClass = "bg-amber-100 text-amber-800";
            } else if (contribution?.paid) {
              statusText = tHome("statusPaid");
              statusClass = "bg-emerald-100 text-emerald-800";
            } else if (contribution?.late) {
              statusText = tHome("statusLate");
              statusClass = "bg-rose-100 text-rose-800";
            }

            return (
              <li
                key={addr}
                className="flex items-center justify-between py-2.5 text-sm"
              >
                <div className="min-w-0 pr-2">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-slate-900">
                      {member?.displayName ?? addr.slice(0, 10)}
                    </span>
                    {isCurrentUser && (
                      <span className="rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">
                        {tHome("youTag")}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
                    {tHome("payoutSlot", { slot: index + 1 })}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass}`}
                >
                  {statusText}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      <footer className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
        <p className="font-medium text-slate-800">
          {tCommon("feeLabel")}: {tCommon("feeValue")}
        </p>
        <p className="mt-1">{tCommon("organizerCustodyNote")}</p>
      </footer>
    </div>
  );
}
