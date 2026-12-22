"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  computeActivePotBaseUnits,
  formatDeadlineForViewer,
  formatLocalDate,
  formatLocalDateWithZone,
  formatLocalMonth,
  formatMoney,
  getExplicitRoundDeadline,
} from "@/lib/dates";
import {
  contributionStatusKey,
  isMemberExemptFromRound,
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
import { loadCircleForHome, retryWhenBackOnline } from "@/lib/circleLoad";
import { paymentFeeHint } from "@/lib/paymentFeeHint";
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
import { CircleSwitcher } from "./CircleSwitcher";
import { MemberRecordCard } from "./disclosure/MemberRecordCard";
import { FormingConfirmationPanel } from "./FormingConfirmationPanel";
import { needsNameVerification, VerifyMyName } from "./forming/VerifyMyName";
import {
  BrandMark,
  IconAlertTriangle,
  IconCheckCircle,
  IconClock,
  IconCoins,
  IconRefresh,
  IconShare,
  IconShield,
  IconSpinner,
  IconWallet,
} from "./Icons";
import { PaymentReminderCard } from "./PaymentReminderCard";
import { LazyPrivateModePanel } from "./private/LazyPrivateModePanel";
import { HomeSkeleton } from "./Skeletons";
import { SavingsDashboard } from "./savings/SavingsDashboard";

const STATUS_STYLE: Record<
  ContributionStatusKey,
  { badge: string; dot: string; avatar: string }
> = {
  statusLeft: {
    badge: "bg-slate-100 text-slate-500 ring-1 ring-slate-200/80",
    dot: "bg-slate-400",
    avatar: "bg-slate-100 text-slate-400",
  },
  statusRecipient: {
    badge: "bg-teal-50 text-teal-800 ring-1 ring-teal-200/80",
    dot: "bg-teal-600",
    avatar: "bg-teal-100 text-teal-800",
  },
  statusPaidLate: {
    badge: "bg-amber-50 text-amber-800 ring-1 ring-amber-200/80",
    dot: "bg-amber-500",
    avatar: "bg-amber-100 text-amber-800",
  },
  statusPaidLateUnknown: {
    badge: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200/80",
    dot: "bg-emerald-500",
    avatar: "bg-emerald-100 text-emerald-800",
  },
  statusPaid: {
    badge: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200/80",
    dot: "bg-emerald-500",
    avatar: "bg-emerald-100 text-emerald-800",
  },
  statusLate: {
    badge: "bg-rose-50 text-rose-800 ring-1 ring-rose-200/80",
    dot: "bg-rose-500",
    avatar: "bg-rose-100 text-rose-800",
  },
  statusUnpaid: {
    badge: "bg-slate-100 text-slate-700 ring-1 ring-slate-200/80",
    dot: "bg-slate-400",
    avatar: "bg-slate-100 text-slate-600",
  },
};

function memberInitials(displayName: string): string {
  const parenMatch = /^you\s*\(([^)]+)\)/i.exec(displayName.trim());
  const source = (
    parenMatch ? parenMatch[1] : displayName.replace(/\([^)]*\)/g, "")
  ).trim();
  const words = source.split(/\s+/).filter(Boolean);
  if (words.length === 0) return "•";
  if (words.length === 1) {
    return Array.from(words[0]).slice(0, 2).join("").toUpperCase();
  }
  return `${Array.from(words[0])[0] ?? ""}${Array.from(words[1])[0] ?? ""}`.toUpperCase();
}

function getCurrentUnixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** The circle details last shown on the home screen, for the circle the link asks for. */
interface ShownCircle {
  requestedCircleId: string | null;
  details: CircleDetails;
  fetchedAt: number;
}

export function HomeDashboard() {
  const searchParams = useSearchParams();
  const requestedCircleId = searchParams.get("circle");
  const wallet = useWallet();
  // The dashboard remounts when the account changes, so nothing of the earlier account (an open
  // dialog, an error, a payment in progress) carries over. The circle details do not depend on
  // the account (they come from the chain and this device's invite codes), so signing in reuses
  // the details already on screen instead of reading the whole circle again.
  const [shown, setShown] = useState<ShownCircle | null>(null);
  const reusable = shown && shown.requestedCircleId === requestedCircleId ? shown : null;
  return <CircleDashboard key={JSON.stringify([requestedCircleId, wallet.address])}
    requestedCircleId={requestedCircleId} wallet={wallet} shown={reusable} onShown={setShown} />;
}

function CircleDashboard({ requestedCircleId, wallet, shown, onShown }: {
  requestedCircleId: string | null;
  wallet: ReturnType<typeof useWallet>;
  /** Details the previous dashboard (another account, same circle) already had on screen. */
  shown: ShownCircle | null;
  onShown: (next: ShownCircle) => void;
}) {
  const tHome = useTranslations("home");
  const tCommon = useTranslations("common");
  // Bulgu 10: dates in the active language (Urdu, Tagalog), not always English.
  const locale = useLocale();

  // Read once at mount: later updates of `shown` come from this dashboard itself.
  const [reusedDetails] = useState(() => shown !== null);
  const [details, setDetails] = useState<CircleDetails | null>(() => shown?.details ?? null);
  const [detailsFetchedAt, setDetailsFetchedAt] = useState<number>(
    () => shown?.fetchedAt ?? getCurrentUnixSeconds()
  );
  const [wallNowSeconds, setWallNowSeconds] = useState<number>(
    getCurrentUnixSeconds
  );
  const [payingRound, setPayingRound] = useState<number | null>(null);
  const [releasingRound, setReleasingRound] = useState<number | null>(null);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const restoreLeaveFocus = useRef(false);
  // Stable, so the element is focused once when it appears and not again on every render.
  const focusOnMount = useCallback((el: HTMLElement | null) => el?.focus(), []);
  const [leaveImpactChangedNotice, setLeaveImpactChangedNotice] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [settlingRound, setSettlingRound] = useState<number | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "refreshing" | "ready" | "config" | "network" | "notFound">(
    () => (shown ? "ready" : "loading")
  );
  const [refreshRequest, setRefreshRequest] = useState(0);
  const detailsRevision = useRef(0);
  const [actionError, setActionError] = useState<ActionErrorUi | null>(null);
  const [refreshingSession, setRefreshingSession] = useState(false);
  const [sessionRefreshed, setSessionRefreshed] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const tErr = useTranslations("txErrors");
  const tJoin = useTranslations("join");
  const tInvite = useTranslations("invite");
  const tWallet = useTranslations("wallet");
  const tForming = useTranslations("forming");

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

  // Hand the details on screen to the next dashboard (after an account change).
  useEffect(() => {
    if (details) onShown({ requestedCircleId, details, fetchedAt: detailsFetchedAt });
  }, [details, detailsFetchedAt, onShown, requestedCircleId]);

  useEffect(() => {
    // Details reused from the previous account's dashboard: no first read. "Refresh circle",
    // the back-online retry and every action still read the chain as before.
    if (reusedDetails && refreshRequest === 0) return;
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
  }, [applyDetails, refreshRequest, requestedCircleId, reusedDetails]);

  // A load that failed (e.g. no signal) is retried by itself once the phone is back online.
  const hasDetails = details !== null;
  useEffect(() => {
    if (loadState !== "network") return;
    return retryWhenBackOnline(typeof window === "undefined" ? undefined : window, () => {
      setLoadState(hasDetails ? "refreshing" : "loading");
      setRefreshRequest((request) => request + 1);
    });
  }, [loadState, hasDetails]);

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
      <div role="alert" className="surface-card border-rose-200 p-6 text-center text-sm text-rose-800">
        <div className="mx-auto mb-3 inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
          <IconAlertTriangle className="h-5 w-5" />
        </div>
        <p className="font-medium">{tHome("configError")}</p>
      </div>
    );
  }

  if (loadState === "notFound") {
    return (
      <div role="alert" className="surface-card border-amber-200 p-6 text-center text-sm text-amber-900">
        <div className="mx-auto mb-3 inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
          <IconAlertTriangle className="h-5 w-5" />
        </div>
        <p className="font-semibold">{tInvite("notFoundTitle")}</p>
        <p className="mt-1 leading-relaxed">{tInvite("notFoundBody")}</p>
        <Link
          href="/create"
          className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-teal-700 px-5 py-2.5 font-semibold text-white shadow-sm transition hover:bg-teal-800 active:scale-[0.985]"
        >
          {tHome("createCta")}
        </Link>
      </div>
    );
  }

  if (loadState === "network" && !details) {
    return (
      <div role="alert" className="surface-card border-amber-200 p-6 text-center text-sm text-amber-900">
        <div className="mx-auto mb-3 inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
          <IconAlertTriangle className="h-5 w-5" />
        </div>
        <p className="font-medium">{tHome("loadError")}</p>
        <button
          type="button"
          onClick={refreshCircle}
          className="mt-4 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 font-semibold text-white shadow-sm transition hover:bg-teal-800 active:scale-[0.985]"
        >
          <IconRefresh className="h-4 w-4" />
          <span>{tCommon("retry")}</span>
        </button>
      </div>
    );
  }

  if (loadState === "ready" && !details) {
    return (
      <section className="surface-card animate-fade-in p-6">
        <div className="text-center">
          <div
            className="mx-auto mb-4 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-600 to-teal-800 text-white shadow-sm"
            aria-hidden="true"
          >
            <BrandMark className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            {tHome("noCircleTitle")}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
            {tHome("noCircleBody")}
          </p>
        </div>

        <ol className="mt-5 space-y-2.5 rounded-2xl bg-slate-50/90 p-3.5 text-xs text-slate-700">
          {[tHome("onboardingStep1"), tHome("onboardingStep2"), tHome("onboardingStep3")].map(
            (step, idx) => (
              <li key={idx} className="flex items-start gap-2.5">
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-teal-100 text-[11px] font-bold text-teal-800 tabular-nums">
                  {idx + 1}
                </span>
                <span className="leading-snug pt-0.5">{step}</span>
              </li>
            )
          )}
        </ol>

        <Link
          href="/create"
          className="mt-5 flex min-h-[48px] w-full items-center justify-center rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 active:scale-[0.985]"
        >
          {tHome("createCta")}
        </Link>
      </section>
    );
  }

  if (!details) {
    return <HomeSkeleton label={tCommon("loading")} />;
  }

  // Date-locked savings circles (SavingsVault) have their own screen.
  if (details.circle.mode === "savings") {
    return (
      <div className="animate-fade-in space-y-4">
        <CircleSwitcher activeCircleId={details.circle.id} activeCircleName={details.circle.name} />
        {loadState === "network" && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900"
          >
            <IconAlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>{tHome("refreshFailed")}</span>
          </p>
        )}
        <SavingsDashboard
          details={details}
          viewerAddress={walletConnected && wallet.address ? wallet.address : isMockMode ? user.address : null}
          onUpdated={(next) => applyDetails(next)}
        />
        <MemberRecordCard details={details} wallet={wallet} />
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
  const amountUsdc = formatMoney(circle.contribution);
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
  const potUsdc = formatMoney(potBaseUnits);
  // Chain snapshot time (latest block); mock rounds have no closesAt, so no settle button.
  const nowSeconds = circle.chainTime ?? 0;
  const settleableRound = rounds.find((r) =>
    isRoundSettleable(r, circle, actions.canSettle, nowSeconds)
  );

  // One tap closes the round and sends the pot. A private identity settles first and releases
  // with a second tap, so its button does not promise the payout.
  const closeSendsPot = wallet.kind !== "private" && (settleableRound?.paidCount ?? 0) > 0;
  const settleableRecipient = settleableRound
    ? members.find((m) => sameAddress(m.address, settleableRound.recipient))?.displayName ??
      settleableRound.recipient.slice(0, 10)
    : "";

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
  const paidProgressRatio =
    expectedPayers > 0 ? Math.min(1, Math.max(0, paidCount / expectedPayers)) : 0;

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
  const forfeitedPaidUsdc = formatMoney(leaveImpact.forfeitedPaidBaseUnits);
  const refundUsdc = formatMoney(leaveImpact.refundBaseUnits);
  const remainingDebtUsdc = formatMoney(leaveImpact.remainingDebtBaseUnits);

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
        await getCircleService().closeRound(details.circle.id, roundNumber)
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
    <div className="animate-fade-in space-y-4">
      <CircleSwitcher activeCircleId={circle.id} activeCircleName={circle.name} />

      {loadState === "network" && (
        <p
          role="status"
          className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900"
        >
          <IconAlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <span>{tHome("refreshFailed")}</span>
        </p>
      )}

      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-teal-700 via-teal-700 to-teal-900 p-5 text-white shadow-[0_12px_32px_-12px_rgba(15,118,110,0.45)] ring-1 ring-teal-900/15">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -end-12 -top-12 h-40 w-40 rounded-full bg-white/10 blur-2xl"
        />

        <div className="relative flex items-start justify-between gap-2.5">
          <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold leading-snug tracking-wide text-teal-50 ring-1 ring-white/15">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                isActiveRound
                  ? "bg-emerald-300"
                  : circle.phase === "Forming"
                    ? "bg-amber-300"
                    : "bg-teal-200"
              }`}
              aria-hidden="true"
            />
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
          </span>
          <button
            type="button"
            onClick={refreshCircle}
            disabled={loadState === "refreshing"}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-xl bg-white/12 px-2.5 py-1.5 text-[11px] font-semibold text-white ring-1 ring-white/20 backdrop-blur-xs transition hover:bg-white/20 active:scale-95 disabled:opacity-60"
          >
            <IconRefresh
              className={`h-3.5 w-3.5 ${loadState === "refreshing" ? "animate-spin" : ""}`}
            />
            <span>
              {loadState === "refreshing" ? tHome("refreshing") : tHome("refreshCircle")}
            </span>
          </button>
        </div>

        <div className="relative mt-3">
          <h1 className="text-xl font-bold leading-tight tracking-tight text-white">
            <bdi>{circle.name}</bdi>
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-teal-100/90">
            {summaryLine}
          </p>
          {userPayoutExactDate && (
            <p className="mt-1 text-[11px] font-medium text-teal-200">
              {tHome("exactPayoutDate", { date: userPayoutExactDate })}
            </p>
          )}
        </div>

        <div className="relative mt-4 grid grid-cols-2 gap-3 rounded-2xl bg-teal-950/30 p-3.5 ring-1 ring-white/10">
          <div>
            <p className="text-[11px] font-medium text-teal-200">{tHome("potLabel")}</p>
            <p className="mt-1 text-xl font-bold tracking-tight text-white tabular-nums">
              <span dir="ltr">
                {potUsdc}
              </span>
            </p>
          </div>
          <div className="min-w-0 border-s border-white/10 ps-3">
            <p className="text-[11px] font-medium text-teal-200">{tHome("recipientLabel")}</p>
            <div className="mt-1 flex items-center gap-2">
              {roundRecipient && (
                <span
                  aria-hidden="true"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/20 text-[10px] font-bold text-white"
                >
                  {memberInitials(roundRecipient.displayName)}
                </span>
              )}
              <p className="truncate text-sm font-semibold text-white">
                {roundRecipient ? <bdi>{roundRecipient.displayName}</bdi> : tHome("emptyPayout")}
              </p>
            </div>
          </div>
        </div>

        {isActiveRound && expectedPayers > 0 && (
          <div className="relative mt-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs text-teal-50">
              <span className="font-semibold tabular-nums">
                {tHome("paidProgress", {
                  paid: paidCount,
                  total: expectedPayers,
                })}
              </span>
              <span dir="ltr" className="shrink-0 font-bold text-teal-100 tabular-nums">
                {paidCount}/{expectedPayers}
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuenow={paidCount}
              aria-valuemin={0}
              aria-valuemax={expectedPayers}
              aria-label={tHome("paidProgress", {
                paid: paidCount,
                total: expectedPayers,
              })}
              className="h-2 w-full overflow-hidden rounded-full bg-teal-950/40"
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-teal-200 to-white transition-all duration-500 ease-out"
                style={{ width: `${Math.round(paidProgressRatio * 100)}%` }}
              />
            </div>
          </div>
        )}

        <div className="relative mt-3 space-y-0.5 text-[11px] text-teal-100/90">
          {formattedDeadline && (
            <p className="flex items-center gap-1.5 font-medium text-teal-50">
              <IconClock className="h-3.5 w-3.5 shrink-0 text-teal-200" />
              <span>
                {tHome("deadlineLabel")}: {formattedDeadline}
              </span>
            </p>
          )}
          <p className="text-teal-200/90">
            {deadlineView?.home
              ? tHome("circleTimeLabel", { date: deadlineView.home })
              : tHome("homeTimezoneLabel", { timezone: homeTz })}
          </p>
        </div>

        {actions.payState === "notOpenYet" && opensAtView && (
          <div className="relative mt-4 rounded-2xl bg-white/12 px-4 py-3 text-center text-sm font-medium text-white ring-1 ring-white/15">
            <p className="inline-flex items-center justify-center gap-1.5">
              <IconClock className="h-4 w-4 shrink-0 text-teal-100" />
              <span>{tHome("paymentsOpen", { date: opensAtView.local })}</span>
            </p>
            {opensAtView.home && (
              <p className="mt-1 text-[11px] font-normal text-teal-100">
                {tHome("circleTimeLabel", { date: opensAtView.home })}
              </p>
            )}
          </div>
        )}

        {actions.payState === "closed" && (
          <div className="relative mt-4 rounded-2xl bg-white/12 px-4 py-3 text-center text-xs font-medium text-white ring-1 ring-white/15">
            <p>{tHome("roundClosedNotice")}</p>
            {actions.nextPayableRound !== null && (
              <div className="mt-3">
                <button
                  type="button"
                  onClick={() => handlePayRound(actions.nextPayableRound!)}
                  disabled={payingRound !== null || settlingRound !== null || refreshingSession}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-bold text-teal-900 shadow-sm transition hover:bg-teal-50 active:scale-[0.985] disabled:opacity-60"
                >
                  {payingRound === actions.nextPayableRound ? (
                    <IconSpinner className="h-4 w-4 text-teal-700" />
                  ) : (
                    <IconCoins className="h-4 w-4 text-teal-700" />
                  )}
                  <span>
                    {payingRound === actions.nextPayableRound
                      ? tHome("payingButton")
                      : tHome("payArrearsButton", {
                          round: actions.nextPayableRound,
                          amount: amountUsdc,
                        })}
                  </span>
                </button>
                {wallet.kind !== "private" && (
                  <p className="mt-2 text-[11px] font-normal leading-relaxed text-teal-100/90">
                    {tHome("payAlsoClosesHint", { round: circle.currentRound })}
                  </p>
                )}
                <p className="mt-1 break-words text-[11px] font-normal leading-relaxed text-teal-100/90">
                  {tHome(paymentFeeHint(wallet))}
                </p>
              </div>
            )}
          </div>
        )}

        {(actions.payState === "signIn" || (actions.payState === "closed" && !walletConnected)) && (
          <div className="relative mt-4 rounded-2xl bg-white/12 px-4 py-3.5 text-center text-sm text-white ring-1 ring-white/15">
            {wallet.mode === "starkzap" ? (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                disabled={signingIn || wallet.status === "connecting"}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-semibold text-teal-900 shadow-sm transition hover:bg-teal-50 active:scale-[0.985] disabled:opacity-60"
              >
                <IconWallet className="h-4 w-4" />
                <span>{tHome(actions.payState === "closed" ? "signInToClose" : "signInToPay")}</span>
              </button>
            ) : (
              <p className="font-semibold">
                {tHome(actions.payState === "closed" ? "signInToClose" : "signInToPay")}
              </p>
            )}
            {actions.payState !== "closed" && (
              <p className="mt-2 text-xs text-teal-100">{tHome("signInToPayHint")}</p>
            )}
          </div>
        )}

        {actions.payState === "notMember" && (
          <div className="relative mt-4 rounded-2xl bg-white/12 px-4 py-3 text-center text-xs font-medium text-white ring-1 ring-white/15">
            {tHome("notMemberNotice")}
          </div>
        )}

        {(actions.payState === "recipient" ||
          actions.payState === "paid" ||
          actions.payState === "pay") && (
          <div className="relative mt-4">
            {actions.payState === "recipient" ? (
              <div className="flex items-center justify-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-center text-sm font-medium text-white ring-1 ring-white/20">
                <IconCoins className="h-4 w-4 shrink-0 text-teal-100" />
                <span>{tHome("recipientDoesNotPay")}</span>
              </div>
            ) : actions.payState === "paid" ? (
              <div className="flex items-center justify-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-center text-sm font-medium text-white ring-1 ring-white/20">
                <IconCheckCircle className="h-4 w-4 shrink-0 text-emerald-300" />
                <span>
                  {isMockMode
                    ? tHome("paidConfirmationSimulated")
                    : tHome("paidConfirmation")}
                </span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => handlePayRound(circle.currentRound)}
                disabled={payingRound !== null || refreshingSession}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-bold text-teal-900 shadow-sm transition hover:bg-teal-50 active:scale-[0.985] disabled:opacity-60"
              >
                {payingRound === circle.currentRound ? (
                  <IconSpinner className="h-4 w-4 text-teal-700" />
                ) : (
                  <IconCoins className="h-4 w-4 text-teal-700" />
                )}
                <span>
                  {payingRound === circle.currentRound
                    ? tHome("payingButton")
                    : tHome(isMockMode ? "payButtonSimulated" : "payButton", {
                        amount: amountUsdc,
                      })}
                </span>
              </button>
            )}
            <p className="mt-2 break-words text-center text-[11px] leading-relaxed text-teal-100/90">
              {tHome(paymentFeeHint(wallet))}
            </p>
          </div>
        )}

        {userHasLeft && (
          <div className="relative mt-4 rounded-2xl bg-white/12 px-4 py-3 text-center text-xs font-medium text-white ring-1 ring-white/15">
            {tHome("leftNotice")}
          </div>
        )}
      </section>

      {actionError && (
        <div
          role="alert"
          className="space-y-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-xs font-medium text-rose-900"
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
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-teal-800 disabled:opacity-60"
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
          className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900"
        >
          <IconCheckCircle className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{tWallet("sessionRefreshedNotice")}</span>
        </div>
      )}

      {historyNotice !== null && (
        <section
          data-testid={historyNotice === "truncated" ? "history-truncated" : "history-unavailable"}
          className="space-y-1.5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700"
        >
          <p className="font-semibold text-slate-900">
            {historyNotice === "truncated"
              ? tHome("historyTruncatedTitle")
              : tHome("historyUnavailableTitle")}
          </p>
          <p className="leading-relaxed">
            {tHome(eventHistoryNoticeBodyKey(historyNotice, circle.phase))}
          </p>
          {releaseUnknown.length > 0 && (
            <ul className="list-disc ps-4">
              {releaseUnknown.map((r) => (
                <li key={r.round}>{tHome("payoutReleaseUnknown", { round: r.round })}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {settleableRound && (
        <section
          data-testid="close-round"
          className="space-y-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
        >
          <p className="leading-relaxed">
            {closeSendsPot
              ? tHome.rich("closeRoundHint", {
                  name: settleableRecipient,
                  isolate: (chunks) => <bdi>{chunks}</bdi>,
                })
              : tHome("settleRoundHint")}
          </p>
          {/* A payment closes the round too, so this waits while one is being sent. */}
          <fieldset disabled={payingRound !== null} className="contents">
            <button
              type="button"
              disabled={settlingRound !== null || refreshingSession}
              onClick={() => handleSettleRound(settleableRound.round)}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-700 px-4 py-3 font-semibold text-white shadow-xs transition hover:bg-amber-800 disabled:opacity-60"
            >
              {settlingRound !== null && <IconSpinner className="h-4 w-4" />}
              <span>
                {settlingRound !== null
                  ? tHome("payingButton")
                  : tHome(closeSendsPot ? "closeRoundButton" : "settleRoundButton", {
                      round: settleableRound.round,
                    })}
              </span>
            </button>
          </fieldset>
        </section>
      )}

      {unreleasedRounds.length > 0 && (
        <section className="space-y-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
          {unreleasedRounds.map((r) => (
            <div
              key={r.round}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <span className="text-xs font-semibold text-emerald-950">
                {tHome("roundTitle", { current: r.round, total: circle.size })}{" "}
                · {tHome("payoutPendingTag")}
              </span>
              <button
                type="button"
                disabled={releasingRound !== null || refreshingSession}
                onClick={() => handleReleasePayout(r.round)}
                className="inline-flex min-h-[40px] items-center rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-800 disabled:opacity-60"
              >
                {tHome("releasePayoutButton", {
                  amount: formatMoney(r.payoutOwed),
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
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 py-2 text-xs font-semibold text-teal-800 shadow-xs transition hover:bg-teal-100"
              >
                <IconShare className="h-3.5 w-3.5" />
                <span>{tHome("inviteMembersButton")}</span>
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
          <section className="surface-card p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900">
                  {tHome("membersSectionTitle")}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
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
              {isActiveRound && expectedPayers > 0 && (
                <span
                  dir="ltr"
                  className="shrink-0 rounded-full bg-teal-50 px-2.5 py-1 text-[11px] font-bold text-teal-800 ring-1 ring-teal-200/70 tabular-nums"
                >
                  {paidCount}/{expectedPayers}
                </span>
              )}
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
                // Per CONTRACT_INTERFACE.md predicates 3-4: an exited member still owes the
                // current round when currentRound < exitEffectiveRound, so show their real
                // Paid/Unpaid status instead of marking them Left prematurely.
                const memberLeft = isMemberExemptFromRound(
                  member,
                  isActiveRound ? circle.currentRound : 0
                );

                // R5-C-01: an unknown late flag (null) is never shown as plain "Paid".
                const statusKey = contributionStatusKey(contribution, { memberLeft, isRecipient });
                const statusText = tHome(statusKey);
                const style = STATUS_STYLE[statusKey];

                return (
                  <li
                    key={addr}
                    className="flex items-center justify-between gap-3 py-3 text-sm"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3 pe-1">
                      <span
                        aria-hidden="true"
                        className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                          isCurrentUser
                            ? "bg-teal-700 text-white shadow-xs"
                            : style.avatar
                        }`}
                      >
                        {member ? memberInitials(member.displayName) : `#${index + 1}`}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-semibold text-slate-900">
                            {member ? <bdi>{member.displayName}</bdi> : <span dir="ltr">{addr.slice(0, 10)}</span>}
                          </span>
                          {member && !isMockMode && member.nameSource === "seed" && (
                            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                              {tHome("demoTag")}
                            </span>
                          )}
                          {member && !isMockMode && member.nameSource === "private" && (
                            <span
                              title={tForming("privateMemberTitle")}
                              className="rounded-md bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-800"
                            >
                              {tForming("privateMemberBadge")}
                            </span>
                          )}
                          {member &&
                            !isMockMode &&
                            member.claimMatched &&
                            !member.nameVerified &&
                            member.nameSource !== "seed" &&
                            member.nameSource !== "private" && (
                              <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                {tHome("unverifiedTag")}
                              </span>
                            )}
                          {isCurrentUser && (
                            <span className="rounded-md bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold text-teal-800 ring-1 ring-teal-200/70">
                              {tHome("youTag")}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                          {tHome("payoutSlot", { slot: index + 1 })}
                          {circle.deadlines[index]
                            ? ` · ${formatLocalDate(circle.deadlines[index], locale)}`
                            : ""}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${style.badge}`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${style.dot}`}
                        aria-hidden="true"
                      />
                      <span>{statusText}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="surface-card p-4">
            <h2 className="text-sm font-semibold text-slate-900">
              {tHome("arrearsSectionTitle")}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {tHome("arrearsSectionSubtitle")}
            </p>

            {allArrears.length === 0 ? (
              <div className="mt-3 flex items-center gap-2 rounded-xl bg-emerald-50/70 px-3 py-2.5 text-xs font-medium text-emerald-800">
                <IconCheckCircle className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>{tHome("arrearsNone")}</span>
              </div>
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
                      className="flex items-center justify-between gap-2 rounded-xl border border-rose-200/70 bg-rose-50/80 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-rose-950">
                          {member ? (
                            <bdi>{member.displayName}</bdi>
                          ) : (
                            <span dir="ltr">{entry.member.slice(0, 10)}</span>
                          )}
                        </p>
                        <p className="mt-0.5 text-rose-800 tabular-nums">
                          {tHome("arrearsMemberSummary", {
                            amount: formatMoney(entry.totalOwedBaseUnits),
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
                          className="inline-flex min-h-[38px] shrink-0 items-center rounded-xl bg-rose-700 px-3 py-1.5 font-semibold text-white shadow-xs transition hover:bg-rose-800 disabled:opacity-60"
                        >
                          {tHome("payArrearsButton", {
                            round: userArrears.unpaidRounds[0],
                            amount: amountUsdc,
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
          currentUserMember?.status === "pending") &&
        leaveImpact.reason !== "organizer" && (
          <section className="surface-card p-4">
            {!showLeaveConfirm ? (
              <div className="flex items-center justify-between gap-2">
                {leaveImpact.allowed ? (
                  <button
                    type="button"
                    disabled={refreshingSession}
                    ref={(el) => {
                      // Back from "Stay in circle": keyboard focus returns to this button.
                      if (el && restoreLeaveFocus.current) {
                        restoreLeaveFocus.current = false;
                        el.focus();
                      }
                    }}
                    onClick={() => {
                      setWallNowSeconds(getCurrentUnixSeconds());
                      setLeaveImpactChangedNotice(false);
                      setShowLeaveConfirm(true);
                    }}
                    className="inline-flex min-h-[42px] items-center rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-60"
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
                {/* Focus moves here when the confirmation opens, so it is read out and the
                    keyboard continues from here (the button that opened it is gone). */}
                <h3
                  tabIndex={-1}
                  ref={focusOnMount}
                  className="flex items-center gap-2 text-sm font-semibold text-rose-800 focus:outline-none"
                >
                  <IconAlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{tHome("leaveConfirmTitle")}</span>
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
                  <p className="text-xs leading-relaxed text-slate-700">
                    {tHome("leaveFormingSummary")}
                  </p>
                ) : (
                  <>
                    <dl className="space-y-2 rounded-xl border border-rose-200/70 bg-rose-50/70 p-3.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-slate-600">
                          {tHome("leaveForfeitLabel")}
                        </dt>
                        <dd dir="ltr" className="font-semibold text-rose-800 tabular-nums">
                          {forfeitedPaidUsdc}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-slate-600">
                          {tHome("leaveRefundLabel")}
                        </dt>
                        <dd dir="ltr" className="font-semibold text-slate-900 tabular-nums">
                          {refundUsdc}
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
                          <dd dir="ltr" className="font-semibold text-rose-800 tabular-nums">
                            {remainingDebtUsdc}
                          </dd>
                        </div>
                      )}
                    </dl>
                    <p className="text-xs leading-relaxed text-slate-700">
                      {tHome("leaveConfirmNoRefund", {
                        amount: forfeitedPaidUsdc,
                      })}
                    </p>
                    <p className="text-xs text-slate-500">
                      {tHome("leaveConfirmDebtsRemain")}
                    </p>
                  </>
                )}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={leaving || refreshingSession || !leaveImpact.allowed}
                    onClick={handleConfirmLeave}
                    className="inline-flex min-h-[42px] items-center rounded-xl bg-rose-700 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-rose-800 disabled:opacity-60"
                  >
                    {tHome("leaveConfirmButton")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      restoreLeaveFocus.current = true;
                      setShowLeaveConfirm(false);
                      setLeaveImpactChangedNotice(false);
                    }}
                    className="inline-flex min-h-[42px] items-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    {tHome("leaveCancelButton")}
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

      <MemberRecordCard details={details} wallet={wallet} />

      <footer className="surface-card flex items-start gap-3 px-4 py-3.5 text-xs text-slate-600">
        <span
          className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700"
          aria-hidden="true"
        >
          <IconShield className="h-4 w-4" />
        </span>
        <div>
          <p className="font-semibold text-slate-800">
            {tCommon("feeLabel")}: <span className="text-teal-700">{tCommon("feeValue")}</span>
          </p>
          <p className="mt-0.5 leading-relaxed">{tCommon("organizerCustodyNote")}</p>
        </div>
      </footer>
    </div>
  );
}
