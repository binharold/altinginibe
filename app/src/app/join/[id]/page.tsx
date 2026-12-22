"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CircleTxError } from "@/lib/chain/errors";
import { copyText } from "@/lib/clipboard";
import type { InviteLookupResult } from "@/lib/circleService";
import { formatLocalDateWithZone, formatMoney } from "@/lib/dates";
import { sameAddress } from "@/lib/homeActions";
import { MetadataError } from "@/lib/metadata/types";
import { inviteTicketFromHash, type InviteTicketState } from "@/lib/contract/inviteTicket";
import { extractInviteCodeFromHash } from "@/lib/circleRules";
import { currentInAppBrowser } from "@/lib/inAppBrowser";
import { getChainCircleService, getCircleService } from "@/lib/services";
import { signInWithEmail, signInWithPasskey } from "@/lib/wallet";
import {
  connectCartridge,
  disconnectWallet,
  ensureSessionCovers,
  getActiveSigner,
  SessionRefreshError,
} from "@/lib/wallets/session";
import { useWallet } from "@/lib/wallets/useWallet";
import {
  BrandMark,
  IconAlertTriangle,
  IconCalendar,
  IconCoins,
  IconShield,
  IconSpinner,
  IconUsers,
} from "@/components/Icons";
import { LazyPrivateModePanel, resolveJoinPrivateUi } from "@/components/private/LazyPrivateModePanel";
import { CardSkeleton } from "@/components/Skeletons";

/** The user agent does not change while the page is open. */
const noSubscription = () => () => {};

export default function JoinCirclePage() {
  const params = useParams<{ id: string }>();
  const vault = params?.id ?? "";
  return <JoinCircle key={vault} vaultParam={vault} />;
}

function JoinCircle({ vaultParam }: { vaultParam: string }) {
  const router = useRouter();
  const t = useTranslations("join");
  const locale = useLocale();
  const tCommon = useTranslations("common");
  const tSavings = useTranslations("savings");
  const tNav = useTranslations("nav");
  const tErr = useTranslations("txErrors");
  const tInvite = useTranslations("invite");
  const wallet = useWallet();
  const chainMode = wallet.mode !== "mock";
  const [joinName, setJoinName] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);

  const [lookup, setLookup] = useState<InviteLookupResult | "unavailable" | null>(null);
  const [lookupAttempt, setLookupAttempt] = useState(0);
  const [email, setEmail] = useState("");
  const [joining, setJoining] = useState(false);
  const [signingOutPrivate, setSigningOutPrivate] = useState(false);
  // False during server rendering and hydration, then read from the user agent.
  const inAppBrowser = useSyncExternalStore(
    noSubscription,
    () => currentInAppBrowser() !== null,
    () => false
  );
  const [inviteCopy, setInviteCopy] = useState<"idle" | "copied" | "failed">("idle");
  // V2 invite tickets: what the link's ticket means for the signed-in account (null: not a
  // ticket circle, or not checked yet; "unchecked": the check failed, the vault still decides).
  const [ticketRead, setTicketRead] = useState<
    { circle: string; account: string | null; hashVersion: number; state: InviteTicketState | "unchecked" } | null
  >(null);
  const [addressCopy, setAddressCopy] = useState<"idle" | "copied" | "failed">("idle");
  // A new ticket link opened in the same tab only changes the fragment: check it again.
  const [hashVersion, setHashVersion] = useState(0);
  useEffect(() => {
    const onHashChange = () => setHashVersion((version) => version + 1);
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    async function verifyAndLoad() {
      // Off-chain invite token is read from URL fragment (#t=...) so it is never sent to servers (A-05).
      const inviteCode = extractInviteCodeFromHash(window.location.hash);
      // Verify factory.is_circle(vaultAddress) and invite token before rendering circle details.
      let result: InviteLookupResult | "unavailable";
      try {
        result = await getCircleService().getCircleByInvite(vaultParam, inviteCode);
      } catch {
        result = "unavailable";
      }
      if (active) {
        setLookup(result);
      }
    }
    verifyAndLoad();
    return () => {
      active = false;
    };
  }, [vaultParam, lookupAttempt]);

  const ticketCircle =
    chainMode &&
    wallet.kind !== "private" &&
    lookup !== null &&
    lookup !== "unavailable" &&
    lookup.verifiedVault &&
    lookup.validInviteCode &&
    lookup.details?.circle.requiresInviteTicket === true &&
    lookup.details.circle.phase === "Forming"
      ? lookup.details.circle.id
      : null;
  const ticketAccount = wallet.status === "connected" ? wallet.address : null;

  useEffect(() => {
    if (!ticketCircle) return;
    let active = true;
    const ticket = inviteTicketFromHash(window.location.hash);
    const done = (state: InviteTicketState | "unchecked") => {
      if (active) setTicketRead({ circle: ticketCircle, account: ticketAccount, hashVersion, state });
    };
    getChainCircleService()
      .inviteTicketStateFor(ticketCircle, ticket, ticketAccount)
      .then(done, () => done("unchecked"));
    return () => {
      active = false;
    };
  }, [ticketCircle, ticketAccount, hashVersion]);
  // Only the check for this circle and the account signed in now counts.
  const ticketCheck =
    ticketCircle !== null &&
    ticketRead?.circle === ticketCircle &&
    ticketRead.hashVersion === hashVersion &&
    (ticketRead.account === null ? ticketAccount === null : ticketAccount !== null && sameAddress(ticketRead.account, ticketAccount))
      ? ticketRead
      : null;

  if (!lookup) {
    return <CardSkeleton label={tCommon("loading")} rows={3} />;
  }

  if (lookup === "unavailable") {
    return (
      <section role="alert" className="surface-card border-amber-200 p-6 text-center">
        <div className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
          <IconAlertTriangle className="h-5 w-5" />
        </div>
        <p className="text-sm font-medium text-amber-950">{t("lookupUnavailable")}</p>
        <button
          type="button"
          className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800"
          onClick={() => {
            setLookup(null);
            setLookupAttempt((attempt) => attempt + 1);
          }}
        >
          {tCommon("retry")}
        </button>
      </section>
    );
  }

  if (!lookup.verifiedVault) {
    return (
      <section className="surface-card border-rose-200 p-6 text-center">
        <div className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
          <IconAlertTriangle className="h-5 w-5" />
        </div>
        <h1 className="text-lg font-bold text-rose-800">
          {t("unverifiedVaultTitle")}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          {t("unverifiedVaultBody", { brand: tNav("brand") })}
        </p>
        <Link
          href="/"
          className="mt-5 inline-flex min-h-[46px] items-center justify-center rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800"
        >
          {t("backHome")}
        </Link>
      </section>
    );
  }

  if (!lookup.validInviteCode || !lookup.details) {
    return (
      <section className="surface-card border-amber-200 p-6 text-center">
        <div className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
          <IconAlertTriangle className="h-5 w-5" />
        </div>
        <h1 className="text-lg font-bold text-slate-900">
          {t("invalidCodeTitle")}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">{t("invalidCodeBody")}</p>
        <Link
          href="/"
          className="mt-5 inline-flex min-h-[46px] items-center justify-center rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800"
        >
          {t("backHome")}
        </Link>
      </section>
    );
  }

  const { circle, members } = lookup.details;
  const privateJoinUi = resolveJoinPrivateUi({
    isPrivateWallet: wallet.kind === "private",
    circle,
  });
  const approvedCount = members.filter((m) => m.status === "approved").length;
  const amountUsdc = formatMoney(circle.contribution);
  const periodLabel =
    circle.periodKind === "Weekly" ? tCommon("week") : tCommon("month");
  const startOrFirstDeadline =
    circle.startedAt > 0
      ? circle.startedAt
      : (circle.deadlines[0] ?? circle.plannedStartAt ?? 0);
  const startDateFormatted =
    startOrFirstDeadline > 0
      ? formatLocalDateWithZone(startOrFirstDeadline, locale)
      : null;

  const isListedMember = (address: string) =>
    members.some(
      (m) => (m.status === "approved" || m.status === "pending") && sameAddress(m.address, address)
    );
  // A member who opens the invite link again goes straight to the circle: no name needed.
  const signedInMember =
    wallet.status === "connected" &&
    wallet.kind !== "private" &&
    wallet.address !== null &&
    isListedMember(wallet.address);
  // V2: a ticket that cannot work for this account stops the join before anything is signed.
  const ticketState = ticketCheck?.state ?? null;
  const ticketBlocksJoin =
    ticketState === "rejected" ||
    ticketState === "revoked" ||
    ticketState === "expired" ||
    ((ticketState === "missing" || ticketState === "otherAccount") && ticketCheck?.account != null);
  const ticketNotice =
    ticketState === "missing" ? t("ticketMissing")
      : ticketState === "otherAccount" ? t("ticketOtherAccount")
        : ticketState === "revoked" ? t("ticketRevoked")
          : ticketState === "expired" ? t("ticketExpired")
            : ticketState === "rejected" ? tErr("REJECTED")
              : null;
  const showOwnAddress =
    (ticketState === "missing" || ticketState === "otherAccount") && ticketCheck?.account != null;

  async function handleCopyOwnAddress() {
    if (!ticketCheck?.account) return;
    setAddressCopy((await copyText(ticketCheck.account)) ? "copied" : "failed");
  }

  // Passkey sign-in often fails inside chat and social apps' built-in browsers (lib/inAppBrowser).
  const showInAppBrowserHint =
    wallet.mode === "starkzap" && inAppBrowser && wallet.kind !== "cartridge" && wallet.kind !== "private";

  function askForName() {
    setJoinError(t("nameRequired"));
    nameInputRef.current?.focus();
  }

  async function handleCopyInviteLink() {
    const ok = await copyText(window.location.href);
    setInviteCopy(ok ? "copied" : "failed");
  }

  async function handleSignOutPrivate() {
    if (signingOutPrivate) return;
    setSigningOutPrivate(true);
    try {
      await disconnectWallet();
    } finally {
      setSigningOutPrivate(false);
    }
  }

  async function handleJoin(method: "email" | "passkey") {
    if (joining) return;
    setJoining(true);
    // After a successful request the button stays busy until the home screen replaces this page:
    // a second tap during a slow navigation would send the join request again.
    let navigating = false;
    try {
      const session =
        method === "email"
          ? await signInWithEmail(email)
          : await signInWithPasskey();

      if (circle.phase === "Forming") {
        await getCircleService().requestJoin(circle.id, {
          address: session.address,
          displayName: session.displayName,
        });
      }

      navigating = true;
      router.push(`/?circle=${encodeURIComponent(circle.id)}`);
    } finally {
      if (!navigating) setJoining(false);
    }
  }

  /** Chain modes: sign in (passkey) if needed, refresh session policies for this vault, claim name, then request_join on-chain. */
  async function handleChainJoin() {
    if (joining || wallet.kind === "private") return;
    const nameMissing = joinName.trim().length === 0;
    const current = getActiveSigner();
    // Signed in and not yet in the circle: the name is needed before anything is signed.
    if (nameMissing && current && !isListedMember(current.address) && circle.phase === "Forming") {
      askForName();
      return;
    }
    setJoining(true);
    setJoinError(null);
    // Stays busy after a successful request until the home screen replaces this page (see handleJoin).
    let navigating = false;
    try {
      if (!getActiveSigner()) {
        await connectCartridge([circle.id]);
      } else {
        await ensureSessionCovers(circle.id);
      }
      const signer = getActiveSigner();
      if (!signer) {
        setJoinError(t("signInFirst"));
        return;
      }
      const alreadyIn = isListedMember(signer.address);
      if (!alreadyIn && circle.phase === "Forming" && circle.requiresInviteTicket) {
        // Signed in just now: check the ticket for this account before asking for a name.
        const state = await getChainCircleService().inviteTicketStateFor(
          circle.id,
          inviteTicketFromHash(window.location.hash),
          signer.address
        );
        setTicketRead({ circle: circle.id, account: signer.address, hashVersion, state });
        if (state !== "valid" && state !== "notNeeded") return;
      }
      if (!alreadyIn && circle.phase === "Forming") {
        if (nameMissing) {
          // Signed in just now: a returning member went through above; a new member names
          // themselves first (the passkey is not asked again).
          askForName();
          return;
        }
        await getCircleService().requestJoin(circle.id, {
          address: signer.address,
          displayName: joinName,
          ticket: inviteTicketFromHash(window.location.hash) ?? undefined,
        });
      }
      navigating = true;
      router.push(`/?circle=${encodeURIComponent(circle.id)}`);
    } catch (err) {
      if (err instanceof MetadataError && err.code === "NAME_TAKEN") {
        setJoinError(t("nameTaken"));
      } else if (err instanceof SessionRefreshError) {
        setJoinError(t("sessionApprovalRequired"));
      } else {
        setJoinError(
          err instanceof CircleTxError ? tErr(err.key as "UNKNOWN") : t("requestFailed")
        );
      }
    } finally {
      if (!navigating) setJoining(false);
    }
  }

  return (
    <div className="animate-fade-in space-y-4">
      <section className="surface-card overflow-hidden">
        <div className="h-1.5 bg-gradient-to-r from-teal-600 to-teal-800" aria-hidden="true" />
        <div className="p-5">
          <div className="flex items-start gap-3">
            <span
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 ring-1 ring-teal-200/70"
              aria-hidden="true"
            >
              <BrandMark className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-xl font-bold tracking-tight text-slate-900">
                {t("invitedTitle", { circleName: circle.name })}
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                {lookup.details.savings && lookup.details.savings.roundCount > 0
                  ? tSavings("joinSummary", {
                      amount: amountUsdc,
                      period:
                        circle.periodKind === "Weekly" ? tCommon("weekly") : tCommon("monthly"),
                      rounds: lookup.details.savings.roundCount,
                      date: formatLocalDateWithZone(lookup.details.savings.unlockAt, locale),
                    })
                  : t("invitedSubtitle")}
              </p>
            </div>
          </div>

          {/* Pre-sign-in view intentionally shows ONLY circle name, member count, amount, period, and start date (A-05).
              No member names, no payout order, and no vault deposit address. */}
          <dl className="mt-4 grid grid-cols-1 gap-2.5 rounded-2xl border border-slate-200/70 bg-slate-50/80 p-3.5 text-sm text-slate-700">
            <div className="flex items-center justify-between gap-2">
              <dt className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <IconUsers className="h-4 w-4 text-teal-700" />
                <span>
                  {t("summaryMembers", {
                    approved: approvedCount,
                    capacity: circle.memberCapacity,
                  })}
                </span>
              </dt>
              <dd className="inline-flex items-center gap-1.5 font-bold text-slate-900 tabular-nums">
                <IconCoins className="h-4 w-4 text-teal-700" />
                <span>
                  {t("summaryContribution", {
                    amount: amountUsdc,
                    period: periodLabel,
                  })}
                </span>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-slate-200/60 pt-2 text-xs text-slate-500">
              <dt className="inline-flex items-center gap-1.5">
                <IconCalendar className="h-3.5 w-3.5 text-slate-400" />
                <span>
                  {startDateFormatted
                    ? t("summaryStart", { date: startDateFormatted })
                    : t("summaryStartPending")}
                </span>
              </dt>
              <dd className="shrink-0 rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800 ring-1 ring-teal-200/70">
                {tCommon("feeValue")}
              </dd>
            </div>
          </dl>

          <p className="mt-3 text-xs leading-relaxed text-slate-500">{t("privacyNote")}</p>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            {tCommon("moneyNote")} {tCommon("testMoneyNote")}
          </p>
          <p className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-medium text-amber-950">
            <IconAlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>{t("noDirectTransferWarning")}</span>
          </p>

          {chainMode ? (
            <div className="mt-5 space-y-3 border-t border-slate-100 pt-4">
              {showInAppBrowserHint && (
                <div
                  role="note"
                  data-testid="in-app-browser-hint"
                  className="space-y-2 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-3 text-xs text-sky-950"
                >
                  <p className="font-semibold">{t("inAppTitle")}</p>
                  <p className="leading-relaxed">{t("inAppBody")}</p>
                  <button
                    type="button"
                    onClick={() => void handleCopyInviteLink()}
                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-sky-300 bg-white px-4 py-2 text-xs font-semibold text-sky-950 shadow-xs transition hover:bg-sky-100/60"
                  >
                    {inviteCopy === "copied" ? t("copiedInviteLink") : t("copyInviteLink")}
                  </button>
                  {inviteCopy === "failed" && (
                    <>
                      <p role="status">{tCommon("copyFailedHint")}</p>
                      <input
                        type="text"
                        readOnly
                        dir="ltr"
                        aria-label={t("copyInviteLink")}
                        value={typeof window === "undefined" ? "" : window.location.href}
                        onFocus={(e) => e.currentTarget.select()}
                        className="min-h-[44px] w-full rounded-xl border border-sky-200 bg-white px-3 py-2 font-mono text-[11px] text-slate-800"
                      />
                    </>
                  )}
                </div>
              )}
              {!signedInMember && ticketNotice && (
                <div
                  role="alert"
                  data-testid="invite-ticket-notice"
                  data-state={ticketState ?? undefined}
                  className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-950"
                >
                  <p className="font-medium leading-relaxed">{ticketNotice}</p>
                  {showOwnAddress && (
                    <>
                      <p className="leading-relaxed">{t("ticketYourAddress")}</p>
                      <input
                        type="text"
                        readOnly
                        dir="ltr"
                        aria-label={t("ticketAddressLabel")}
                        value={ticketCheck?.account ?? ""}
                        onFocus={(e) => e.currentTarget.select()}
                        className="min-h-[40px] w-full rounded-lg border border-amber-200 bg-white px-2.5 font-mono text-[11px] text-slate-800"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopyOwnAddress()}
                        className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl border border-amber-300 bg-white px-4 py-2 text-xs font-semibold text-amber-950"
                      >
                        {addressCopy === "copied" ? t("ticketAddressCopied") : t("ticketCopyAddress")}
                      </button>
                      {addressCopy === "failed" && <p role="status">{tCommon("copyFailedHint")}</p>}
                    </>
                  )}
                </div>
              )}
              {signedInMember ? (
                // Opened the invite again after joining: no name and no second request.
                <div role="status" className="space-y-2.5">
                  <p className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs font-medium text-teal-900">
                    {t("alreadyMember")}
                  </p>
                  <Link
                    href={`/?circle=${encodeURIComponent(circle.id)}`}
                    className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800"
                  >
                    {tInvite("backToHomeButton")}
                  </Link>
                </div>
              ) : ticketBlocksJoin ? null : (
                <form
                  className="space-y-3"
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleChainJoin();
                  }}
                >
                  <div>
                    <label htmlFor="join-name" className="block text-xs font-semibold text-slate-700">
                      {t("nameLabel")}
                    </label>
                    <input
                      id="join-name"
                      ref={nameInputRef}
                      type="text"
                      maxLength={40}
                      autoComplete="nickname"
                      autoCapitalize="words"
                      enterKeyHint="go"
                      value={joinName}
                      onChange={(e) => {
                        setJoinName(e.target.value);
                        if (joinError === t("nameRequired")) setJoinError(null);
                      }}
                      aria-invalid={joinError === t("nameRequired") ? true : undefined}
                      placeholder={t("namePlaceholder")}
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-base text-slate-900 transition focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 sm:text-sm"
                    />
                  </div>
                  {wallet.kind === "private" ? (
                    // Private mode (beta) is active: direct to the panel below only when it will actually render.
                    // Savings and V2 invite-ticket circles do not support STRK20 shadow accounts yet, so offer an
                    // explicit sign-out without automatically switching to a passkey.
                    privateJoinUi.kind === "privatePanelBelow" ? (
                      <p
                        data-testid="private-join-active-note"
                        className="rounded-xl border border-violet-200 bg-violet-50 px-3.5 py-2.5 text-xs text-violet-900"
                      >
                        {t("privateModeActiveNote")}
                      </p>
                    ) : (
                      <div
                        role="status"
                        data-testid="private-join-unsupported"
                        className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-950"
                      >
                        <p className="leading-relaxed">
                          {t(
                            privateJoinUi.kind === "privateUnsupported"
                              ? privateJoinUi.noticeKey
                              : "privateModeUnsupportedNote"
                          )}
                        </p>
                        <button
                          type="button"
                          disabled={signingOutPrivate}
                          onClick={() => void handleSignOutPrivate()}
                          className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl border border-amber-300 bg-white px-4 py-2 text-xs font-semibold text-amber-950 shadow-xs transition hover:bg-amber-100/60 disabled:opacity-60"
                        >
                          {t("signOutPrivateMode")}
                        </button>
                      </div>
                    )
                  ) : (
                    <button
                      type="submit"
                      disabled={joining}
                      className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 active:scale-[0.985] disabled:opacity-60"
                    >
                      {joining && <IconSpinner className="h-4 w-4" />}
                      <span>
                        {joining
                          ? t("joining")
                          : wallet.kind === "devnet"
                            ? t("continueDevnet")
                            : t("continuePasskey")}
                      </span>
                    </button>
                  )}
                  {joinError && (
                    <p
                      role="alert"
                      className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
                    >
                      <IconAlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                      <span>{joinError}</span>
                    </p>
                  )}
                </form>
              )}
              <p className="text-center text-xs text-slate-500">{t("passkeyNote")}</p>
              {privateJoinUi.showPrivatePanel && (
                <LazyPrivateModePanel
                  vault={circle.id}
                  mode="join"
                  details={lookup.details}
                  joinName={joinName}
                  onSuggestName={setJoinName}
                  onJoined={() => router.push(`/?circle=${encodeURIComponent(circle.id)}`)}
                />
              )}
            </div>
          ) : (
            <div className="mt-5 space-y-3 border-t border-slate-100 pt-4">
              <div>
                <label
                  htmlFor="join-email"
                  className="block text-xs font-semibold text-slate-700"
                >
                  {t("emailLabel")}
                </label>
                <input
                  id="join-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t("emailPlaceholder")}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 transition focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                />
              </div>

              <button
                type="button"
                disabled={joining}
                onClick={() => handleJoin("email")}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 active:scale-[0.985] disabled:opacity-60"
              >
                {joining && <IconSpinner className="h-4 w-4" />}
                <span>{joining ? t("joining") : t("continueEmail")}</span>
              </button>

              <button
                type="button"
                disabled={joining}
                onClick={() => handleJoin("passkey")}
                className="inline-flex min-h-[46px] w-full items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-800 shadow-xs transition hover:bg-slate-50 disabled:opacity-60"
              >
                {joining ? t("joining") : t("continuePasskey")}
              </button>

              <p className="text-center text-xs text-slate-500">
                {t("noSeedNote")}
              </p>
            </div>
          )}
        </div>
      </section>

      <p className="flex items-start justify-center gap-1.5 px-2 text-center text-xs text-slate-500">
        <IconShield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-700" />
        <span>{tCommon("organizerCustodyNote")}</span>
      </p>
    </div>
  );
}
