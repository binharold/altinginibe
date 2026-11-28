"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  computeActivePotBaseUnits,
  formatLocalDate,
  formatLocalDateTime,
  formatLocalDateWithZone,
  formatLocalMonth,
  formatUsdcAmount,
  getExplicitRoundDeadline,
} from "@/lib/dates";
import {
  circleService,
  getAllMembersArrears,
  getLeaveImpact,
  getMemberArrears,
  getMemberSlot,
  isRoundRecipient,
} from "@/lib/mock";
import type { CircleDetails } from "@/lib/types";
import { getCurrentUser, getWalletConfig } from "@/lib/wallet";
import { FormingConfirmationPanel } from "./FormingConfirmationPanel";

export function HomeDashboard() {
  const searchParams = useSearchParams();
  const requestedCircleId = searchParams.get("circle");
  const tHome = useTranslations("home");
  const tCommon = useTranslations("common");

  const [details, setDetails] = useState<CircleDetails | null>(null);
  const [payingRound, setPayingRound] = useState<number | null>(null);
  const [releasingRound, setReleasingRound] = useState<number | null>(null);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const user = getCurrentUser();
  const isMockMode = getWalletConfig().isMockMode;

  useEffect(() => {
    let active = true;
    async function load() {
      const loaded = requestedCircleId
        ? await circleService.getCircle(requestedCircleId)
        : null;
      const resolved = loaded ?? (await circleService.getDefaultCircle());
      if (active) {
        setDetails(resolved);
        setShowLeaveConfirm(false);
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

  const { circle, members, contributions, rounds } = details;
  const activeMembersCount = members.filter(
    (m) => m.status === "approved"
  ).length;
  const amountUsdc = formatUsdcAmount(circle.contribution);
  // Recipient does not pay their own round: pot = (active members - 1) * contribution.
  const potUsdc = formatUsdcAmount(
    computeActivePotBaseUnits(circle.contribution, activeMembersCount)
  );

  const userSlot = getMemberSlot(circle, user.address);
  const userPayoutDeadline =
    userSlot >= 1 ? getExplicitRoundDeadline(circle.deadlines, userSlot) : null;

  const userPayoutMonth =
    userPayoutDeadline !== null
      ? formatLocalMonth(userPayoutDeadline)
      : tHome("emptyPayout");
  const userPayoutExactDate =
    userPayoutDeadline !== null
      ? formatLocalDateWithZone(userPayoutDeadline)
      : null;

  const summaryLine = tHome("summaryLine", {
    circleName: circle.name,
    memberCount: circle.size,
    membersLabel: circle.size === 1 ? tCommon("member") : tCommon("members"),
    amount: amountUsdc,
    token: circle.tokenSymbol,
    period:
      circle.periodKind === "Weekly" ? tCommon("week") : tCommon("month"),
    payout: userPayoutMonth,
  });

  const isActiveRound = circle.phase === "Active" && circle.currentRound >= 1;
  const currentRoundState = isActiveRound
    ? rounds.find((r) => r.round === circle.currentRound)
    : undefined;
  const roundDeadline =
    currentRoundState?.deadline ??
    (isActiveRound
      ? getExplicitRoundDeadline(circle.deadlines, circle.currentRound)
      : null);
  const formattedDeadline =
    roundDeadline !== null ? formatLocalDateTime(roundDeadline) : null;

  const roundRecipientAddress = isActiveRound
    ? circle.payoutOrder[circle.currentRound - 1]
    : undefined;
  const roundRecipient = members.find(
    (m) => m.address.toLowerCase() === roundRecipientAddress?.toLowerCase()
  );

  const userIsCurrentRecipient =
    isActiveRound &&
    isRoundRecipient(circle, circle.currentRound, user.address);

  const currentRoundContributions = isActiveRound
    ? contributions.filter((c) => c.round === circle.currentRound)
    : [];
  const paidCount = currentRoundContributions.filter((c) => c.paid).length;
  const expectedPayers =
    currentRoundState?.expectedPayers ?? Math.max(0, activeMembersCount - 1);

  const userContribution = currentRoundContributions.find(
    (c) => c.member.toLowerCase() === user.address.toLowerCase()
  );
  const userHasPaid = Boolean(userContribution?.paid);

  const currentUserMember = members.find(
    (m) => m.address.toLowerCase() === user.address.toLowerCase()
  );
  const userHasLeft = currentUserMember?.status === "left";

  const allArrears = getAllMembersArrears(details);
  const userArrears = getMemberArrears(details, user.address);
  const unreleasedRounds = rounds.filter(
    (r) => r.settled && !r.payoutReleased && BigInt(r.payoutOwed) > BigInt(0)
  );

  const leaveImpact = getLeaveImpact(details, user.address);
  const forfeitedPaidUsdc = formatUsdcAmount(leaveImpact.forfeitedPaidBaseUnits);
  const refundUsdc = formatUsdcAmount(leaveImpact.refundBaseUnits);
  const remainingDebtUsdc = formatUsdcAmount(leaveImpact.remainingDebtBaseUnits);

  async function handlePayRound(roundNumber: number) {
    if (!details || payingRound !== null) return;
    setPayingRound(roundNumber);
    try {
      await circleService.payContribution(
        details.circle.id,
        roundNumber,
        user.address
      );
      const refreshed = await circleService.getCircle(details.circle.id);
      if (refreshed) {
        setDetails(refreshed);
      }
    } finally {
      setPayingRound(null);
    }
  }

  async function handleReleasePayout(roundNumber: number) {
    if (!details || releasingRound !== null) return;
    setReleasingRound(roundNumber);
    try {
      const refreshed = await circleService.releasePayout(
        details.circle.id,
        roundNumber
      );
      setDetails(refreshed);
    } finally {
      setReleasingRound(null);
    }
  }

  async function handleConfirmLeave() {
    if (!details || leaving) return;
    setLeaving(true);
    try {
      const refreshed = await circleService.leaveCircle(
        details.circle.id,
        user.address
      );
      setDetails(refreshed);
      setShowLeaveConfirm(false);
    } finally {
      setLeaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-teal-700 p-5 text-white shadow-sm">
        <p className="text-sm font-medium leading-snug text-teal-50">
          {summaryLine}
        </p>
        {userPayoutExactDate && (
          <p className="mt-1 text-xs text-teal-200">
            {tHome("exactPayoutDate", { date: userPayoutExactDate })}
          </p>
        )}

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
                  total: circle.size,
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

        {isActiveRound && !userHasLeft && (
          <div className="mt-4">
            {userIsCurrentRecipient ? (
              <div className="rounded-xl bg-white/15 px-4 py-3 text-center text-sm font-medium text-white">
                {tHome("recipientDoesNotPay")}
              </div>
            ) : userHasPaid ? (
              <div className="rounded-xl bg-white/15 px-4 py-3 text-center text-sm font-medium text-white">
                {isMockMode
                  ? tHome("paidConfirmationSimulated")
                  : tHome("paidConfirmation")}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => handlePayRound(circle.currentRound)}
                disabled={payingRound !== null}
                className="w-full rounded-xl bg-white px-4 py-3 text-sm font-semibold text-teal-800 shadow-sm transition hover:bg-teal-50 disabled:opacity-60"
              >
                {payingRound === circle.currentRound
                  ? tHome("payingButton")
                  : tHome(isMockMode ? "payButtonSimulated" : "payButton", {
                      amount: amountUsdc,
                      token: circle.tokenSymbol,
                    })}
              </button>
            )}
            <p className="mt-2 text-center text-xs text-teal-100">
              {isMockMode
                ? tHome("gaslessHelperSimulated")
                : tHome("gaslessHelper")}
            </p>
          </div>
        )}

        {userHasLeft && (
          <div className="mt-4 rounded-xl bg-white/15 px-4 py-3 text-center text-xs font-medium text-white">
            {tHome("leftNotice")}
          </div>
        )}
      </section>

      {unreleasedRounds.length > 0 && (
        <section className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
          {unreleasedRounds.map((r) => (
            <div
              key={r.round}
              className="flex items-center justify-between gap-2"
            >
              <span className="text-xs font-semibold text-emerald-900">
                {tHome("roundTitle", { current: r.round, total: circle.size })}{" "}
                · {tHome("payoutPendingTag")}
              </span>
              <button
                type="button"
                disabled={releasingRound !== null}
                onClick={() => handleReleasePayout(r.round)}
                className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
              >
                {tHome("releasePayoutButton", {
                  amount: formatUsdcAmount(r.payoutOwed),
                  token: circle.tokenSymbol,
                })}
              </button>
            </div>
          ))}
        </section>
      )}

      {circle.phase === "Forming" && (
        <FormingConfirmationPanel
          details={details}
          currentUserAddress={user.address}
          onUpdated={setDetails}
        />
      )}

      {circle.phase !== "Forming" && (
        <>
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {tHome("membersSectionTitle")}
                </h2>
                <p className="text-xs text-slate-500">
                  {isActiveRound
                    ? `${tHome("membersSectionSubtitle")} · ${tHome(
                        "paidProgress",
                        {
                          paid: paidCount,
                          total: expectedPayers,
                        }
                      )}`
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
                const isRecipient =
                  isActiveRound &&
                  isRoundRecipient(circle, circle.currentRound, addr);
                const memberLeft = member?.status === "left";

                let statusText = tHome("statusUnpaid");
                let statusClass = "bg-slate-100 text-slate-700";

                if (memberLeft) {
                  statusText = tHome("statusLeft");
                  statusClass = "bg-slate-200 text-slate-600";
                } else if (isRecipient) {
                  statusText = tHome("statusRecipient");
                  statusClass = "bg-teal-100 text-teal-800";
                } else if (contribution?.paid && contribution.late) {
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
                        {circle.deadlines[index]
                          ? ` · ${formatLocalDate(circle.deadlines[index])}`
                          : ""}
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

          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="text-sm font-semibold text-slate-900">
              {tHome("arrearsSectionTitle")}
            </h2>
            <p className="text-xs text-slate-500">
              {tHome("arrearsSectionSubtitle")}
            </p>

            {allArrears.length === 0 ? (
              <p className="mt-3 text-xs text-slate-600">
                {tHome("arrearsNone")}
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {allArrears.map((entry) => {
                  const member = members.find(
                    (m) =>
                      m.address.toLowerCase() === entry.member.toLowerCase()
                  );
                  const isMe =
                    entry.member.toLowerCase() === user.address.toLowerCase();
                  return (
                    <li
                      key={entry.member}
                      className="flex items-center justify-between gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-rose-900">
                          {member?.displayName ?? entry.member.slice(0, 10)}
                        </p>
                        <p className="text-rose-700">
                          {tHome("arrearsMemberSummary", {
                            amount: formatUsdcAmount(entry.totalOwedBaseUnits),
                            token: circle.tokenSymbol,
                            rounds: entry.unpaidRounds.join(", "),
                          })}
                        </p>
                      </div>
                      {isMe && userArrears.unpaidRounds.length > 0 && (
                        <button
                          type="button"
                          disabled={payingRound !== null}
                          onClick={() =>
                            handlePayRound(userArrears.unpaidRounds[0])
                          }
                          className="shrink-0 rounded-lg bg-rose-700 px-2.5 py-1.5 font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
                        >
                          {tHome("payArrearsButton", {
                            round: userArrears.unpaidRounds[0],
                            amount: amountUsdc,
                            token: circle.tokenSymbol,
                          })}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}

      {(circle.phase === "Active" || circle.phase === "Forming") &&
        !userHasLeft && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            {!showLeaveConfirm ? (
              <div className="flex items-center justify-between gap-2">
                {leaveImpact.allowed ? (
                  <button
                    type="button"
                    onClick={() => setShowLeaveConfirm(true)}
                    className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    {tHome("leaveButton")}
                  </button>
                ) : (
                  <p className="text-xs text-slate-500">
                    {tHome("leaveBlockedPastSlot")}
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-rose-800">
                  {tHome("leaveConfirmTitle")}
                </h3>
                {circle.phase === "Forming" ? (
                  <p className="text-xs text-slate-700">
                    {tHome("leaveFormingSummary", {
                      token: circle.tokenSymbol,
                    })}
                  </p>
                ) : (
                  <>
                    <dl className="space-y-1.5 rounded-xl bg-rose-50/70 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-slate-600">
                          {tHome("leaveForfeitLabel")}
                        </dt>
                        <dd className="font-semibold text-rose-800">
                          {forfeitedPaidUsdc} {circle.tokenSymbol}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-slate-600">
                          {tHome("leaveRefundLabel")}
                        </dt>
                        <dd className="font-semibold text-slate-900">
                          {refundUsdc} {circle.tokenSymbol}
                        </dd>
                      </div>
                      {leaveImpact.forfeitedSlot > 0 && (
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-slate-600">
                            {tHome("leaveSlotLostLabel")}
                          </dt>
                          <dd className="font-semibold text-rose-800">
                            {tHome("payoutSlot", {
                              slot: leaveImpact.forfeitedSlot,
                            })}
                            {leaveImpact.forfeitedSlotDeadline
                              ? ` · ${formatLocalDate(leaveImpact.forfeitedSlotDeadline)}`
                              : ""}
                          </dd>
                        </div>
                      )}
                      {BigInt(leaveImpact.remainingDebtBaseUnits) > BigInt(0) && (
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-slate-600">
                            {tHome("leaveRemainingDebtLabel")}
                          </dt>
                          <dd className="font-semibold text-rose-800">
                            {remainingDebtUsdc} {circle.tokenSymbol}
                          </dd>
                        </div>
                      )}
                    </dl>
                    <p className="text-xs text-slate-700">
                      {tHome("leaveConfirmNoRefund", {
                        amount: forfeitedPaidUsdc,
                        token: circle.tokenSymbol,
                      })}
                    </p>
                    <p className="text-xs text-slate-500">
                      {tHome("leaveConfirmDebtsRemain")}
                    </p>
                  </>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={leaving}
                    onClick={handleConfirmLeave}
                    className="rounded-xl bg-rose-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
                  >
                    {tHome("leaveConfirmButton")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowLeaveConfirm(false)}
                    className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    {tHome("leaveCancelButton")}
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

      <footer className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
        <p className="font-medium text-slate-800">
          {tCommon("feeLabel")}: {tCommon("feeValue")}
        </p>
        <p className="mt-1">{tCommon("organizerCustodyNote")}</p>
      </footer>
    </div>
  );
}
