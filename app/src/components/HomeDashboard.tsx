"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  computeActivePotBaseUnits,
  formatLocalDate,
  formatLocalDateWithZone,
  formatDeadlineForViewer,
  formatLocalMonth,
  formatUsdcAmount,
  getExplicitRoundDeadline,
} from "@/lib/dates";
import {
  contributionStatusKey,
  releaseUnknownRounds,
  type ContributionStatusKey,
} from "@/lib/chain/historyStatus";
import {
  confirmLeaveWithFreshCheck,
  estimateChainNowSeconds,
  getAllMembersArrears,
  getLeaveImpact,
  getMemberArrears,
  getMemberSlot,
  isRoundRecipient,
  eventHistoryNotice,
  eventHistoryNoticeBodyKey,
} from "@/lib/circleRules";
import { loadCircleForHome } from "@/lib/circleLoad";
import { getHomeActions, isRoundSettleable, sameAddress, withConfirmedContribution } from "@/lib/homeActions";
import { getCircleService } from "@/lib/services";
import { getNextDueRoundForMember } from "@/lib/reminders";
import { classifyActionError, type ActionErrorUi } from "@/lib/txErrorUi";
import type { CircleDetails } from "@/lib/types";
import {
  connectCartridge,
  ensureSessionCovers,
  SessionRefreshError,
} from "@/lib/wallets/session";
import { useWallet } from "@/lib/wallets/useWallet";
import { FormingConfirmationPanel } from "./FormingConfirmationPanel";
import { needsNameVerification, VerifyMyName } from "./forming/VerifyMyName";
import { PaymentReminderCard } from "./PaymentReminderCard";
import { LazyPrivateModePanel } from "./private/LazyPrivateModePanel";

const STATUS_CLASS: Record<ContributionStatusKey, string> = {
  statusLeft: "bg-slate-200 text-slate-600",
  statusRecipient: "bg-teal-100 text-teal-800",
  statusPaidLate: "bg-amber-100 text-amber-800",
  statusPaidLateUnknown: "bg-emerald-50 text-emerald-800",
  statusPaid: "bg-emerald-100 text-emerald-800",
  statusLate: "bg-rose-100 text-rose-800",
  statusUnpaid: "bg-slate-100 text-slate-700",
};

function getCurrentUnixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export function HomeDashboard() {
  const searchParams = useSearchParams();
  const requestedCircleId = searchParams.get("circle");
  const wallet = useWallet();
  return <CircleDashboard key={JSON.stringify([requestedCircleId, wallet.address])}
    requestedCircleId={requestedCircleId} wallet={wallet} />;
}

function CircleDashboard({ requestedCircleId, wallet }: {
  requestedCircleId: string | null;
  wallet: ReturnType<typeof useWallet>;
}) {
  const tHome = useTranslations("home");
  const tCommon = useTranslations("common");
  // Bulgu 10: dates in the active language (Urdu, Tagalog), not always English.
  const locale = useLocale();

  const [details, setDetails] = useState<CircleDetails | null>(null);
  const [detailsFetchedAt, setDetailsFetchedAt] = useState<number>(
    getCurrentUnixSeconds
  );
  const [wallNowSeconds, setWallNowSeconds] = useState<number>(
    getCurrentUnixSeconds
  );
  const [payingRound, setPayingRound] = useState<number | null>(null);
  const [releasingRound, setReleasingRound] = useState<number | null>(null);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [leaveImpactChangedNotice, setLeaveImpactChangedNotice] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [settlingRound, setSettlingRound] = useState<number | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "refreshing" | "ready" | "config" | "network">("loading");
  const [refreshRequest, setRefreshRequest] = useState(0);
  const detailsRevision = useRef(0);
  const [actionError, setActionError] = useState<ActionErrorUi | null>(null);
  const [refreshingSession, setRefreshingSession] = useState(false);
  const [sessionRefreshed, setSessionRefreshed] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const tErr = useTranslations("txErrors");
  const tJoin = useTranslations("join");
  const tWallet = useTranslations("wallet");

  const applyDetails = useCallback((
    next: CircleDetails | null,
    fetchedAt: number = getCurrentUnixSeconds()
  ) => {
    detailsRevision.current += 1;
    setDetails(next);
    setDetailsFetchedAt(fetchedAt);
    setWallNowSeconds(fetchedAt);
  }, []);

  function refreshCircle() {
    setLoadState(details ? "refreshing" : "loading");
    setRefreshRequest((request) => request + 1);
  }

  const isMockMode = wallet.mode === "mock";
  const walletConnected = wallet.status === "connected" && Boolean(wallet.address);
  const user = { address: walletConnected && wallet.address ? wallet.address : "0x0" };

  useEffect(() => {
    let active = true;
    const revision = detailsRevision.current;
    async function load() {
      const result = await loadCircleForHome(getCircleService, requestedCircleId);
      if (!active) return;
      if (revision !== detailsRevision.current) {
        setLoadState("ready");
        return;
      }
      if (result.kind === "ok") {
        applyDetails(result.details);
        setShowLeaveConfirm(false);
        setLeaveImpactChangedNotice(false);
      }
      setLoadState(result.kind === "ok" ? "ready" : result.kind);
    }
    load();
    return () => {
      active = false;
    };
  }, [applyDetails, refreshRequest, requestedCircleId]);

  async function runTx(action: () => Promise<void>) {
    setActionError(null);
    setSessionRefreshed(false);
    try {
      await action();
    } catch (err) {
      setActionError(classifyActionError(err));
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

  if (loadState === "config") {
    return (
      <div role="alert" className="rounded-2xl border border-rose-200 bg-white p-6 text-center text-sm text-rose-800">
        {tHome("configError")}
      </div>
    );
  }

  if (loadState === "network" && !details) {
    return (
      <div role="alert" className="rounded-2xl border border-amber-200 bg-white p-6 text-center text-sm text-amber-900">
        <p>{tHome("loadError")}</p>
        <button
          type="button"
          onClick={refreshCircle}
          className="mt-4 rounded-xl bg-teal-700 px-4 py-2.5 font-semibold text-white"
        >
          {tCommon("retry")}
        </button>
      </div>
    );
  }

  if (loadState === "ready" && !details) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold text-slate-900">{tHome("noCircleTitle")}</h1>
        <p className="mt-2 text-sm text-slate-600">{tHome("noCircleBody")}</p>
        <Link
          href="/create"
          className="mt-4 inline-block rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white"
        >
          {tHome("createCta")}
        </Link>
      </section>
    );
  }

  if (!details) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
        {tCommon("loading")}
      </div>
    );
  }

  const { circle, members, contributions, rounds } = details;
  const actions = getHomeActions(details, {
    connected: walletConnected,
    address: walletConnected ? wallet.address : null,
  });
  const opensAtView =
    actions.opensAt !== null
      ? formatDeadlineForViewer(actions.opensAt, circle.homeTimezone, undefined, locale)
      : null;
  const activeMembersCount = members.filter(
    (m) => m.status === "approved"
  ).length;
  const amountUsdc = formatUsdcAmount(circle.contribution);
  // Contract instants are shown in the VIEWER's local zone (the label says "your
  // local time"); the circle's home-zone wall time is added when it differs (F2-REV).
  const homeTz = circle.homeTimezone;

  const userSlot = getMemberSlot(circle, user.address);
  const userPayoutDeadline =
    userSlot >= 1 ? getExplicitRoundDeadline(circle.deadlines, userSlot) : null;

  const userPayoutMonth =
    userPayoutDeadline !== null
      ? formatLocalMonth(userPayoutDeadline, locale)
      : tHome("emptyPayout");
  const userPayoutExactDate =
    userPayoutDeadline !== null
      ? formatLocalDateWithZone(userPayoutDeadline, locale)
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
  const deadlineView =
    roundDeadline !== null ? formatDeadlineForViewer(roundDeadline, homeTz, undefined, locale) : null;
  const formattedDeadline = deadlineView?.local ?? null;

  // Pot: before settlement the gross collectable amount (required payers x contribution,
  // which already excludes exited members, C-12); after settlement the contract's net
  // payout_owed after arrears netting (C-01).
  const potBaseUnits = currentRoundState
    ? currentRoundState.settled
      ? BigInt(currentRoundState.payoutOwed)
      : BigInt(circle.contribution) * BigInt(currentRoundState.expectedPayers)
    : computeActivePotBaseUnits(circle.contribution, activeMembersCount);
  const potUsdc = formatUsdcAmount(potBaseUnits);
  // Chain snapshot time (latest block); mock rounds have no closesAt, so no settle button.
  const nowSeconds = circle.chainTime ?? 0;
  const settleableRound = rounds.find((r) =>
    isRoundSettleable(r, circle, actions.canSettle, nowSeconds)
  );

  const roundRecipientAddress = isActiveRound
    ? circle.payoutOrder[circle.currentRound - 1]
    : undefined;
  const roundRecipient = members.find((m) =>
    sameAddress(m.address, roundRecipientAddress)
  );

  const currentRoundContributions = isActiveRound
    ? contributions.filter((c) => c.round === circle.currentRound)
    : [];
  const paidCount = currentRoundContributions.filter((c) => c.paid).length;
  const expectedPayers =
    currentRoundState?.expectedPayers ?? Math.max(0, activeMembersCount - 1);

  const currentUserMember = walletConnected
    ? members.find((m) => sameAddress(m.address, user.address))
    : undefined;
  // Bulgu 1: after start the forming panel is gone, so a member whose name is still missing or
  // unverified gets the same one-tap "Verify my name" here (private identities have their own).
  const ownNameToVerify =
    !isMockMode &&
    wallet.kind !== "private" &&
    (circle.phase === "Active" || circle.phase === "Completed") &&
    needsNameVerification(currentUserMember)
      ? currentUserMember
      : null;
  const userHasLeft = actions.hasLeft;

  const allArrears = getAllMembersArrears(details);
  const userArrears = getMemberArrears(details, user.address);
  const unreleasedRounds = rounds.filter(
    (r) => actions.canRelease && r.settled && !r.payoutReleased && BigInt(r.payoutOwed) > BigInt(0)
  );

  // R5-C-01: null means the release could not be confirmed without event history.
  const releaseUnknown = releaseUnknownRounds(rounds);
  const historyNotice = eventHistoryNotice(circle);

  const nextDueRound = walletConnected
    ? getNextDueRoundForMember(details, user.address)
    : null;

  const leaveNowSeconds = estimateChainNowSeconds({
    chainTime: circle.chainTime,
    fetchedAtWallSeconds: detailsFetchedAt,
    wallNowSeconds,
  });
  const leaveImpact = getLeaveImpact(details, user.address, leaveNowSeconds);
  const forfeitedPaidUsdc = formatUsdcAmount(leaveImpact.forfeitedPaidBaseUnits);
  const refundUsdc = formatUsdcAmount(leaveImpact.refundBaseUnits);
  const remainingDebtUsdc = formatUsdcAmount(leaveImpact.remainingDebtBaseUnits);

  async function handlePayRound(roundNumber: number, arrears = false) {
    if (!details || payingRound !== null || refreshingSession) return;
    setPayingRound(roundNumber);
    await runTx(async () => {
      const service = getCircleService();
      const circleId = details.circle.id;
      const result = arrears
        ? await service.payArrears(circleId, roundNumber, user.address)
        : await service.payContribution(circleId, roundNumber, user.address);

      // The payment has succeeded. A later read failure should only mark the view stale.
      const revision = ++detailsRevision.current;
      setDetails((current) => current && withConfirmedContribution(current, result.contribution));
      try {
        const refreshed = await service.getCircle(circleId);
        if (revision !== detailsRevision.current) return;
        if (refreshed) applyDetails(withConfirmedContribution(refreshed, result.contribution));
        setLoadState(refreshed ? "ready" : "network");
      } catch {
        if (revision === detailsRevision.current) setLoadState("network");
      }
    });
    setPayingRound(null);
  }

  async function handleReleasePayout(roundNumber: number) {
    if (!details || releasingRound !== null || refreshingSession) return;
    setReleasingRound(roundNumber);
    await runTx(async () => {
      applyDetails(
        await getCircleService().releasePayout(details.circle.id, roundNumber)
      );
    });
    setReleasingRound(null);
  }

  async function handleSettleRound(roundNumber: number) {
    if (!details || settlingRound !== null || refreshingSession) return;
    setSettlingRound(roundNumber);
    await runTx(async () => {
      applyDetails(
        await getCircleService().settleRound(details.circle.id, roundNumber)
      );
    });
    setSettlingRound(null);
  }

  async function handleSignIn() {
    if (signingIn) return;
    setSigningIn(true);
    try {
      await connectCartridge();
    } finally {
      setSigningIn(false);
    }
  }

  async function handleConfirmLeave() {
    if (!details || leaving || refreshingSession) return;
    const confirmedImpact = leaveImpact;
    setLeaving(true);
    setLeaveImpactChangedNotice(false);
    await runTx(async () => {
      const service = getCircleService();
      const result = await confirmLeaveWithFreshCheck({
        circleId: details.circle.id,
        memberAddress: user.address,
        confirmedImpact,
        getCircle: (id) => service.getCircle(id),
        leaveCircle: (id, addr) => service.leaveCircle(id, addr),
        getWallNowSeconds: getCurrentUnixSeconds,
      });
      if (result.status === "changed") {
        applyDetails(result.freshDetails, result.freshWallSeconds);
        setLeaveImpactChangedNotice(true);
        return;
      }
      if (result.status === "left") {
        applyDetails(result.updatedDetails);
        setShowLeaveConfirm(false);
        setLeaveImpactChangedNotice(false);
        return;
      }
      setShowLeaveConfirm(false);
    });
    setLeaving(false);
  }

  return (
    <div className="space-y-4">
      {loadState === "network" && (
        <p role="status" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {tHome("refreshFailed")}
        </p>
      )}
      <section className="rounded-2xl bg-teal-700 p-5 text-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="min-w-0 flex-1 text-sm font-medium leading-snug text-teal-50">
            {summaryLine}
          </p>
          <button
            type="button"
            onClick={refreshCircle}
            disabled={loadState === "refreshing"}
            className="rounded-lg border border-teal-200/60 px-3 py-2 text-xs font-semibold text-white hover:bg-white/15 disabled:opacity-60"
          >
            {loadState === "refreshing" ? tHome("refreshing") : tHome("refreshCircle")}
          </button>
        </div>
        {userPayoutExactDate && (
          <p className="mt-1 text-xs text-teal-200">
            {tHome("exactPayoutDate", { date: userPayoutExactDate })}
          </p>
        )}

        <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-teal-800/60 p-3">
          <div>
            <p className="text-xs text-teal-200">{tHome("potLabel")}</p>
            <p className="mt-0.5 text-lg font-semibold">
              <span dir="ltr">
                {potUsdc} {circle.tokenSymbol}
              </span>
            </p>
          </div>
          <div>
            <p className="text-xs text-teal-200">{tHome("recipientLabel")}</p>
            <p className="mt-0.5 truncate text-sm font-semibold">
              {roundRecipient ? <bdi>{roundRecipient.displayName}</bdi> : tHome("emptyPayout")}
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
        <div className="mt-1 text-[11px] text-teal-200">
          {deadlineView?.home
            ? tHome("circleTimeLabel", { date: deadlineView.home })
            : tHome("homeTimezoneLabel", { timezone: homeTz })}
        </div>

        {actions.payState === "notOpenYet" && opensAtView && (
          <div className="mt-4 rounded-xl bg-white/15 px-4 py-3 text-center text-sm font-medium text-white">
            <p>{tHome("paymentsOpen", { date: opensAtView.local })}</p>
            {opensAtView.home && (
              <p className="mt-1 text-[11px] font-normal text-teal-100">
                {tHome("circleTimeLabel", { date: opensAtView.home })}
              </p>
            )}
          </div>
        )}

        {actions.payState === "closed" && (
          <div className="mt-4 rounded-xl bg-white/15 px-4 py-3 text-center text-xs font-medium text-white">
            {tHome("roundClosedNotice")}
          </div>
        )}

        {actions.payState === "signIn" && (
          <div className="mt-4 rounded-xl bg-white/15 px-4 py-3 text-center text-sm text-white">
            {wallet.mode === "starkzap" ? (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                disabled={signingIn || wallet.status === "connecting"}
                className="w-full rounded-xl bg-white px-4 py-3 text-sm font-semibold text-teal-800 shadow-sm transition hover:bg-teal-50 disabled:opacity-60"
              >
                {tHome("signInToPay")}
              </button>
            ) : (
              <p className="font-medium">{tHome("signInToPay")}</p>
            )}
            <p className="mt-2 text-xs text-teal-100">{tHome("signInToPayHint")}</p>
          </div>
        )}

        {actions.payState === "notMember" && (
          <div className="mt-4 rounded-xl bg-white/15 px-4 py-3 text-center text-xs font-medium text-white">
            {tHome("notMemberNotice")}
          </div>
        )}

        {(actions.payState === "recipient" ||
          actions.payState === "paid" ||
          actions.payState === "pay") && (
          <div className="mt-4">
            {actions.payState === "recipient" ? (
              <div className="rounded-xl bg-white/15 px-4 py-3 text-center text-sm font-medium text-white">
                {tHome("recipientDoesNotPay")}
              </div>
            ) : actions.payState === "paid" ? (
              <div className="rounded-xl bg-white/15 px-4 py-3 text-center text-sm font-medium text-white">
                {isMockMode
                  ? tHome("paidConfirmationSimulated")
                  : tHome("paidConfirmation")}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => handlePayRound(circle.currentRound)}
                disabled={payingRound !== null || refreshingSession}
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

      {actionError && (
        <div
          role="alert"
          className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-900"
        >
          <p>
            {actionError.kind === "session"
              ? tJoin("sessionApprovalRequired")
              : tErr(actionError.key as "UNKNOWN")}
          </p>
          {actionError.kind === "session" && (
            <button
              type="button"
              disabled={refreshingSession}
              onClick={() => void handleRefreshSession()}
              className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {refreshingSession
                ? tWallet("refreshingSession")
                : tWallet("refreshSessionButton")}
            </button>
          )}
        </div>
      )}

      {sessionRefreshed && !actionError && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900"
        >
          {tWallet("sessionRefreshedNotice")}
        </div>
      )}

      {historyNotice !== null && (
        <section
          data-testid={historyNotice === "truncated" ? "history-truncated" : "history-unavailable"}
          className="space-y-1 rounded-2xl border border-slate-300 bg-slate-50 p-4 text-xs text-slate-700"
        >
          <p className="font-semibold">
            {historyNotice === "truncated"
              ? tHome("historyTruncatedTitle")
              : tHome("historyUnavailableTitle")}
          </p>
          <p>
            {tHome(eventHistoryNoticeBodyKey(historyNotice, circle.phase))}
          </p>
          {releaseUnknown.length > 0 && (
            <ul className="list-disc pl-4">
              {releaseUnknown.map((r) => (
                <li key={r.round}>{tHome("payoutReleaseUnknown", { round: r.round })}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {settleableRound && (
        <section className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          <p>{tHome("settleRoundHint")}</p>
          <button
            type="button"
            disabled={settlingRound !== null || refreshingSession}
            onClick={() => handleSettleRound(settleableRound.round)}
            className="rounded-lg bg-amber-700 px-3 py-1.5 font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
          >
            {tHome("settleRoundButton", { round: settleableRound.round })}
          </button>
        </section>
      )}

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
                disabled={releasingRound !== null || refreshingSession}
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

      {!isMockMode && (
        // STRK20 private mode (beta): renders nothing unless NEXT_PUBLIC_PRIVATE_MODE=1.
        <LazyPrivateModePanel
          vault={circle.vaultAddress}
          mode="home"
          details={details}
          onDetailsChanged={(next) => applyDetails(next)}
        />
      )}

      {circle.phase === "Forming" && (
        <>
          {actions.canInvite && (
            <div className="flex justify-end">
              <Link
                href={`/invite/${encodeURIComponent(circle.id)}`}
                className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100"
              >
                {tHome("inviteMembersButton")}
              </Link>
            </div>
          )}
          <FormingConfirmationPanel
            details={details}
            currentUserAddress={user.address}
            fetchedAtWallSeconds={detailsFetchedAt}
            onUpdated={applyDetails}
          />
        </>
      )}

      {ownNameToVerify && (
        <VerifyMyName vault={circle.vaultAddress} member={ownNameToVerify} onUpdated={(next) => applyDetails(next)} />
      )}

      {circle.phase === "Active" && nextDueRound && (
        <PaymentReminderCard nextDueRound={nextDueRound} />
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
            </div>

            <ul className="mt-3 divide-y divide-slate-100">
              {circle.payoutOrder.map((addr, index) => {
                const member = members.find((m) => sameAddress(m.address, addr));
                const contribution = currentRoundContributions.find((c) =>
                  sameAddress(c.member, addr)
                );
                const isCurrentUser =
                  walletConnected && sameAddress(addr, user.address);
                const isRecipient =
                  isActiveRound &&
                  isRoundRecipient(circle, circle.currentRound, addr);
                const memberLeft = member?.status === "left";

                // R5-C-01: an unknown late flag (null) is never shown as plain "Paid".
                const statusKey = contributionStatusKey(contribution, { memberLeft, isRecipient });
                const statusText = tHome(statusKey);
                const statusClass = STATUS_CLASS[statusKey];

                return (
                  <li
                    key={addr}
                    className="flex items-center justify-between py-2.5 text-sm"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium text-slate-900">
                          {member ? <bdi>{member.displayName}</bdi> : <span dir="ltr">{addr.slice(0, 10)}</span>}
                        </span>
                        {member && !isMockMode && member.nameSource === "seed" && (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                            {tHome("demoTag")}
                          </span>
                        )}
                        {member && !isMockMode && member.claimMatched && !member.nameVerified && member.nameSource !== "seed" && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            {tHome("unverifiedTag")}
                          </span>
                        )}
                        {isCurrentUser && (
                          <span className="rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">
                            {tHome("youTag")}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500">
                        {tHome("payoutSlot", { slot: index + 1 })}
                        {circle.deadlines[index]
                          ? ` · ${formatLocalDate(circle.deadlines[index], locale)}`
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
                  const member = members.find((m) =>
                    sameAddress(m.address, entry.member)
                  );
                  const isMe =
                    walletConnected && sameAddress(entry.member, user.address);
                  return (
                    <li
                      key={entry.member}
                      className="flex items-center justify-between gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-rose-900">
                          {member ? (
                            <bdi>{member.displayName}</bdi>
                          ) : (
                            <span dir="ltr">{entry.member.slice(0, 10)}</span>
                          )}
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
                          disabled={payingRound !== null || refreshingSession}
                          onClick={() =>
                            handlePayRound(userArrears.unpaidRounds[0], true)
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
        (currentUserMember?.status === "approved" ||
          currentUserMember?.status === "pending") && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            {!showLeaveConfirm ? (
              <div className="flex items-center justify-between gap-2">
                {leaveImpact.allowed ? (
                  <button
                    type="button"
                    disabled={refreshingSession}
                    onClick={() => {
                      setWallNowSeconds(getCurrentUnixSeconds());
                      setLeaveImpactChangedNotice(false);
                      setShowLeaveConfirm(true);
                    }}
                    className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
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
                {leaveImpactChangedNotice && (
                  <div
                    role="alert"
                    data-testid="leave-impact-changed-notice"
                    className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950"
                  >
                    {tHome("leaveImpactChangedNotice")}
                  </div>
                )}
                {!leaveImpact.allowed && (
                  <p className="text-xs font-medium text-rose-800">
                    {tHome("leaveBlockedPastSlot")}
                  </p>
                )}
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
                        <dd dir="ltr" className="font-semibold text-rose-800">
                          {forfeitedPaidUsdc} {circle.tokenSymbol}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-slate-600">
                          {tHome("leaveRefundLabel")}
                        </dt>
                        <dd dir="ltr" className="font-semibold text-slate-900">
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
                              ? ` · ${formatLocalDate(leaveImpact.forfeitedSlotDeadline, locale)}`
                              : ""}
                          </dd>
                        </div>
                      )}
                      {BigInt(leaveImpact.remainingDebtBaseUnits) > BigInt(0) && (
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-slate-600">
                            {tHome("leaveRemainingDebtLabel")}
                          </dt>
                          <dd dir="ltr" className="font-semibold text-rose-800">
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
                    disabled={leaving || refreshingSession || !leaveImpact.allowed}
                    onClick={handleConfirmLeave}
                    className="rounded-xl bg-rose-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
                  >
                    {tHome("leaveConfirmButton")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowLeaveConfirm(false);
                      setLeaveImpactChangedNotice(false);
                    }}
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
