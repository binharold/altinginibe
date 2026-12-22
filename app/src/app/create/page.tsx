"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState, useSyncExternalStore } from "react";
import {
  MAX_MEMBER_COUNT,
  MIN_MEMBER_COUNT,
  computePotBaseUnits,
  formatLocalDateTime,
  formatMoney,
  parseUsdcAmount,
} from "@/lib/dates";
import { CircleTxError } from "@/lib/chain/errors";
import { RegistrationPendingError } from "@/lib/chain/starknetCircleService";
import { MAX_CIRCLE_NAME_LENGTH } from "@/lib/circleRules";
import { getChainCircleService, getCircleService } from "@/lib/services";
import {
  COMMON_TIMEZONES,
  generateDeadlines,
  getDeviceTimeZone,
} from "@/lib/schedule";
import type { PeriodKind } from "@/lib/types";
import { getCurrentUser } from "@/lib/wallet";
import { ensureSessionCovers, SessionRefreshError } from "@/lib/wallets/session";
import { useWallet } from "@/lib/wallets/useWallet";
import { SavingsCreateForm } from "@/components/savings/SavingsCreateForm";
import {
  IconAlertTriangle,
  IconArrowDown,
  IconArrowUp,
  IconCalendar,
  IconCoins,
  IconShield,
  IconSpinner,
  IconX,
} from "@/components/Icons";

const subscribeNever = () => () => {};
const serverTimeZone = () => "UTC";

function defaultFirstDeadlineIso(): string {
  const nextMonth = new Date(Date.now() + 30 * 86_400 * 1000);
  return nextMonth.toISOString().slice(0, 10);
}

interface MemberRow {
  name: string;
  isOrganizer: boolean;
}

const INPUT_CLASS =
  "mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 transition placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20";

export default function CreateCirclePage() {
  const router = useRouter();
  const t = useTranslations("create");
  const locale = useLocale();
  const tCommon = useTranslations("common");

  const wallet = useWallet();
  const chainMode = wallet.mode !== "mock";
  const tWallet = useTranslations("wallet");
  const tErr = useTranslations("txErrors");
  const tSavings = useTranslations("savings");
  const [circleType, setCircleType] = useState<"rotating" | "savings">("rotating");
  const user = chainMode
    ? { address: wallet.address ?? "", displayName: "" }
    : getCurrentUser();
  const [organizerName, setOrganizerName] = useState("");
  const [organizerIsMember, setOrganizerIsMember] = useState(true);
  // The server renders in its own zone (UTC). Hydrate with that same value, then switch to the
  // device's zone, so a phone elsewhere gets no server/client text mismatch.
  const deviceTimezone = useSyncExternalStore(subscribeNever, getDeviceTimeZone, serverTimeZone);
  const timezoneOptions = useMemo(() => {
    const list = [deviceTimezone, ...COMMON_TIMEZONES];
    return Array.from(new Set(list));
  }, [deviceTimezone]);

  const [name, setName] = useState("");
  const [memberCapacity, setMemberCapacity] = useState(10);
  const [contributionUsdc, setContributionUsdc] = useState("100");
  const [periodKind, setPeriodKind] = useState<PeriodKind>("Monthly");
  const [chosenTimezone, setHomeTimezone] = useState<string | null>(null);
  const homeTimezone = chosenTimezone ?? deviceTimezone;
  const [firstDeadlineDate, setFirstDeadlineDate] = useState(
    defaultFirstDeadlineIso
  );
  const [localTime, setLocalTime] = useState("12:00");
  const [members, setMembers] = useState<MemberRow[]>([
    { name: user.displayName, isOrganizer: true },
    { name: "Marisol", isOrganizer: false },
    { name: "Bilal", isOrganizer: false },
    { name: "Grace", isOrganizer: false },
  ]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pendingSessionVault, setPendingSessionVault] = useState<string | null>(null);
  const [approvingSession, setApprovingSession] = useState(false);
  // 2026-12-04 audit F-B: the vault exists but its register write failed; finish from here.
  const [pendingSetupVault, setPendingSetupVault] = useState<string | null>(null);
  const [finishingSetup, setFinishingSetup] = useState(false);

  function handleCapacityChange(nextCapacity: number) {
    if (!Number.isFinite(nextCapacity)) return;
    const clamped = Math.max(
      MIN_MEMBER_COUNT,
      Math.min(MAX_MEMBER_COUNT, Math.trunc(nextCapacity))
    );
    setMemberCapacity(clamped);
    setMembers((prev) =>
      prev.length > clamped ? prev.slice(0, clamped) : prev
    );
  }

  function updateMemberName(index: number, value: string) {
    setMembers((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, name: value } : item))
    );
  }

  function moveMember(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= members.length) return;
    setMembers((prev) => {
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[target];
      copy[target] = temp;
      return copy;
    });
  }

  function addMemberRow() {
    if (members.length >= memberCapacity) return;
    setMembers((prev) => [...prev, { name: "", isOrganizer: false }]);
  }

  function removeMemberRow(index: number) {
    if (members.length <= MIN_MEMBER_COUNT) return;
    setMembers((prev) => {
      if (prev[index]?.isOrganizer) return prev;
      return prev.filter((_, idx) => idx !== index);
    });
  }

  const previewDeadlines = useMemo(() => {
    const roundCount = Math.max(
      MIN_MEMBER_COUNT,
      Math.min(MAX_MEMBER_COUNT, members.length)
    );
    try {
      return generateDeadlines({
        periodKind,
        roundCount,
        homeTimezone,
        firstDeadlineDate,
        localTime,
      });
    } catch {
      return [];
    }
  }, [periodKind, members.length, homeTimezone, firstDeadlineDate, localTime]);

  const estimatedPot = useMemo(() => {
    const activeCount = chainMode
      ? memberCapacity
      : Math.max(
          MIN_MEMBER_COUNT,
          members.filter((m) => m.name.trim().length > 0).length
        );
    const payers = Math.max(1, activeCount - 1);
    try {
      const baseUnits = parseUsdcAmount(contributionUsdc);
      if (BigInt(baseUnits) <= BigInt(0)) return null;
      const pot = computePotBaseUnits(baseUnits, payers);
      return { amount: formatMoney(pot), payers };
    } catch {
      return null;
    }
  }, [chainMode, contributionUsdc, memberCapacity, members]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || pendingSessionVault || pendingSetupVault) return;
    setError(null);

    const cleanedRows = members
      .map((item) => ({ ...item, name: item.name.trim() }))
      .filter((item) => item.name.length > 0);
    const cleanedNames = cleanedRows.map((r) => r.name);
    const organizerSlotIndex = Math.max(
      0,
      cleanedRows.findIndex((r) => r.isOrganizer)
    );

    let contributionBaseUnits: bigint;
    try {
      contributionBaseUnits = BigInt(parseUsdcAmount(contributionUsdc));
    } catch {
      setError(t("validationError"));
      return;
    }

    if (chainMode && !wallet.address) {
      setError(t("signInFirst"));
      return;
    }
    if (wallet.kind === "private") {
      // STRK20 private mode (beta) is member-only: organizing needs a signing account.
      setError(t("privateModeOrganizerNotSupported"));
      return;
    }
    const membersValid = chainMode
      ? organizerName.trim().length > 0
      : cleanedNames.length >= MIN_MEMBER_COUNT &&
        cleanedNames.length <= memberCapacity &&
        previewDeadlines.length >= MIN_MEMBER_COUNT;
    if (
      name.trim().length === 0 ||
      memberCapacity < MIN_MEMBER_COUNT ||
      memberCapacity > MAX_MEMBER_COUNT ||
      contributionBaseUnits <= BigInt(0) ||
      !membersValid
    ) {
      setError(t("validationError"));
      return;
    }

    setSubmitting(true);
    try {
      const created = await getCircleService().createCircle(
        {
          name,
          memberCapacity,
          contributionUsdc,
          periodKind,
          homeTimezone,
          firstDeadlineDate,
          localTime,
          plannedStartAt: Math.floor(Date.now() / 1000),
          memberNames: chainMode ? [organizerName.trim()] : cleanedNames,
          organizerSlotIndex: chainMode ? 0 : organizerSlotIndex,
          organizerDisplayName: chainMode ? organizerName.trim() : undefined,
          organizerIsMember: chainMode ? organizerIsMember : undefined,
        },
        user.address
      );
      router.push(`/invite/${encodeURIComponent(created.circle.id)}`);
    } catch (err) {
      if (err instanceof RegistrationPendingError) {
        setPendingSetupVault(err.vault);
        setError(tErr("METADATA_PENDING"));
      } else if (err instanceof SessionRefreshError) {
        setPendingSessionVault(err.vault);
        setError(t("sessionApprovalRequired"));
      } else {
        setError(
          err instanceof CircleTxError ? tErr(err.key as "UNKNOWN") : t("validationError")
        );
      }
      setSubmitting(false);
    }
  }

  async function handleFinishSetup() {
    if (!pendingSetupVault || finishingSetup) return;
    const vault = pendingSetupVault;
    setFinishingSetup(true);
    setError(null);
    try {
      await getChainCircleService().finishPendingSetup(vault);
      router.push(`/invite/${encodeURIComponent(vault)}`);
    } catch (err) {
      if (err instanceof RegistrationPendingError) {
        setError(tErr("METADATA_PENDING"));
      } else if (err instanceof SessionRefreshError) {
        // Details are saved; only the organizer's own join still needs the session.
        setPendingSetupVault(null);
        setPendingSessionVault(err.vault);
        setError(t("sessionApprovalRequired"));
      } else {
        setError(
          err instanceof CircleTxError ? tErr(err.key as "UNKNOWN") : t("validationError")
        );
      }
      setFinishingSetup(false);
    }
  }

  async function handleApproveSessionAndJoin() {
    if (!pendingSessionVault || approvingSession) return;
    setApprovingSession(true);
    setError(null);
    try {
      await ensureSessionCovers(pendingSessionVault);
      // Bulgu 5: safe to press again after a half-finished attempt (only missing steps run).
      await getCircleService().ensureOrganizerJoined(pendingSessionVault);
      router.push(`/invite/${encodeURIComponent(pendingSessionVault)}`);
    } catch (err) {
      if (err instanceof SessionRefreshError) {
        setError(t("sessionApprovalRequired"));
      } else {
        setError(
          err instanceof CircleTxError ? tErr(err.key as "UNKNOWN") : t("validationError")
        );
      }
      setApprovingSession(false);
    }
  }

  return (
    <div className="animate-fade-in space-y-4">
      <div className="px-0.5">
        <h1 className="text-xl font-bold tracking-tight text-slate-900">{t("title")}</h1>
        <p className="mt-1 text-sm text-slate-600">
          {circleType === "savings" ? tSavings("typeSavingsHint") : t("subtitle")}
        </p>
      </div>

      <div role="radiogroup" aria-label={tSavings("typeLabel")} className="grid grid-cols-2 gap-2">
        {(["rotating", "savings"] as const).map((type) => (
          <button
            key={type}
            type="button"
            role="radio"
            aria-checked={circleType === type}
            data-testid={`circle-type-${type}`}
            onClick={() => setCircleType(type)}
            className={`rounded-2xl border px-3 py-2.5 text-start transition ${
              circleType === type
                ? "border-teal-600 bg-teal-50 ring-2 ring-teal-500/20"
                : "border-slate-200 bg-white hover:border-slate-300"
            }`}
          >
            <span className="block text-sm font-semibold text-slate-900">
              {type === "rotating" ? tSavings("typeRotating") : tSavings("typeSavings")}
            </span>
            <span className="mt-0.5 block text-[11px] leading-snug text-slate-600">
              {type === "rotating" ? tSavings("typeRotatingHint") : tSavings("typeSavingsHint")}
            </span>
          </button>
        ))}
      </div>

      {circleType === "savings" ? (
        <SavingsCreateForm
          chainMode={chainMode}
          organizerAddress={chainMode ? (wallet.address ?? null) : user.address}
          privateWallet={wallet.kind === "private"}
          onCreated={(id) => router.push(`/invite/${encodeURIComponent(id)}`)}
        />
      ) : (
      <>
      {estimatedPot && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-teal-200/80 bg-teal-50/75 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white shadow-xs"
              aria-hidden="true"
            >
              <IconCoins className="h-[18px] w-[18px]" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-teal-950">{t("estimatedPotLabel")}</p>
              <p className="text-[11px] text-teal-800/80">
                {t("estimatedPotHint", { payers: estimatedPot.payers })}
              </p>
            </div>
          </div>
          <p
            dir="ltr"
            className="shrink-0 text-lg font-bold tracking-tight text-teal-900 tabular-nums"
          >
            {estimatedPot.amount}
          </p>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="surface-card space-y-4 p-4 sm:p-5"
      >
        <div>
          <label
            htmlFor="circle-name"
            className="block text-xs font-semibold text-slate-700"
          >
            {t("nameLabel")}
          </label>
          <input
            id="circle-name"
            type="text"
            maxLength={MAX_CIRCLE_NAME_LENGTH}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("namePlaceholder")}
            className={INPUT_CLASS}
            required
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="member-capacity"
              className="block text-xs font-semibold text-slate-700"
            >
              {t("capacityLabel")}
            </label>
            <input
              id="member-capacity"
              type="number"
              min={MIN_MEMBER_COUNT}
              max={MAX_MEMBER_COUNT}
              step={1}
              value={memberCapacity}
              onChange={(e) => handleCapacityChange(Number(e.target.value))}
              className={`${INPUT_CLASS} tabular-nums`}
            />
          </div>

          <div>
            <label
              htmlFor="contribution-usdc"
              className="block text-xs font-semibold text-slate-700"
            >
              {t("contributionLabel")}
            </label>
            <input
              id="contribution-usdc"
              type="text"
              inputMode="decimal"
              value={contributionUsdc}
              onChange={(e) => setContributionUsdc(e.target.value)}
              placeholder={t("contributionPlaceholder")}
              className={`${INPUT_CLASS} tabular-nums`}
              required
            />
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
              {tCommon("moneyNote")} {tCommon("testMoneyNote")}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <span id="period-label" className="block text-xs font-semibold text-slate-700">
              {t("periodLabel")}
            </span>
            <div
              role="group"
              aria-labelledby="period-label"
              className="mt-1.5 grid min-h-[44px] grid-cols-2 rounded-xl bg-slate-100 p-1"
            >
              {(["Weekly", "Monthly"] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  // The choice is shown by colour only; screen readers hear "pressed".
                  aria-pressed={periodKind === kind}
                  onClick={() => setPeriodKind(kind)}
                  className={`rounded-lg py-2 text-xs font-semibold transition-all ${
                    periodKind === kind
                      ? "bg-teal-700 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {kind === "Weekly" ? tCommon("weekly") : tCommon("monthly")}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="home-timezone"
              className="block text-xs font-semibold text-slate-700"
            >
              {t("homeTimezoneLabel")}
            </label>
            <select
              id="home-timezone"
              value={homeTimezone}
              onChange={(e) => setHomeTimezone(e.target.value)}
              className={INPUT_CLASS}
            >
              {timezoneOptions.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>
        </div>

        {chainMode && (
          <div className="space-y-2.5 border-t border-slate-100 pt-4">
            <div>
              <label htmlFor="organizer-name" className="block text-xs font-semibold text-slate-700">
                {t("organizerNameLabel")}
              </label>
              <input
                id="organizer-name"
                type="text"
                maxLength={40}
                value={organizerName}
                onChange={(e) => setOrganizerName(e.target.value)}
                className={INPUT_CLASS}
                required
              />
            </div>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={organizerIsMember}
                onChange={(e) => setOrganizerIsMember(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-teal-700"
              />
              <span className="leading-snug">{t("organizerJoinsLabel")}</span>
            </label>
            <p className="text-[11px] leading-relaxed text-slate-500">{t("chainMembersNote")}</p>
            {!wallet.address && (
              <p className="text-[11px] font-medium text-amber-800">{tWallet("signInRequired")}</p>
            )}
          </div>
        )}

        <div className={chainMode ? "grid grid-cols-1 gap-3" : "grid grid-cols-1 gap-3 sm:grid-cols-2"}>
          {!chainMode && (
            <div>
              <label
                htmlFor="first-deadline-date"
                className="block text-xs font-semibold text-slate-700"
              >
                {t("firstDeadlineLabel")}
              </label>
              <input
                id="first-deadline-date"
                type="date"
                value={firstDeadlineDate}
                onChange={(e) => setFirstDeadlineDate(e.target.value)}
                className={INPUT_CLASS}
                required
              />
            </div>
          )}

          <div>
            <label
              htmlFor="local-time"
              className="block text-xs font-semibold text-slate-700"
            >
              {t("localTimeLabel")}
            </label>
            <input
              id="local-time"
              type="time"
              value={localTime}
              onChange={(e) => setLocalTime(e.target.value)}
              className={INPUT_CLASS}
              required
            />
          </div>
        </div>

        {!chainMode && (
          <div className="border-t border-slate-100 pt-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {t("payoutOrderTitle")}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">{t("payoutOrderHint")}</p>
              </div>
              <button
                type="button"
                onClick={addMemberRow}
                disabled={members.length >= memberCapacity}
                className="inline-flex min-h-[36px] shrink-0 items-center rounded-xl border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 transition hover:bg-teal-100 disabled:opacity-40"
              >
                {t("addMember")}
              </button>
            </div>

            <ul className="mt-3 space-y-2">
              {members.map((memberRow, index) => (
                <li key={index} className="flex items-center gap-2">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600 tabular-nums">
                    {index + 1}
                  </span>
                  <input
                    type="text"
                    value={memberRow.name}
                    onChange={(e) => updateMemberName(index, e.target.value)}
                    placeholder={t("memberPlaceholder", { slot: index + 1 })}
                    className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm text-slate-900 transition focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                  />
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => moveMember(index, -1)}
                      disabled={index === 0}
                      aria-label={t("moveUp")}
                      title={t("moveUp")}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 disabled:opacity-35"
                    >
                      <IconArrowUp className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveMember(index, 1)}
                      disabled={index === members.length - 1}
                      aria-label={t("moveDown")}
                      title={t("moveDown")}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 disabled:opacity-35"
                    >
                      <IconArrowDown className="h-4 w-4" />
                    </button>
                    {members.length > MIN_MEMBER_COUNT && !memberRow.isOrganizer && (
                      <button
                        type="button"
                        onClick={() => removeMemberRow(index)}
                        aria-label={t("removeMember")}
                        title={t("removeMember")}
                        className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-rose-200/80 bg-white text-rose-600 transition hover:bg-rose-50"
                      >
                        <IconX className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {!chainMode && previewDeadlines.length > 0 && (
          <div className="rounded-2xl border border-slate-200/80 bg-slate-50/80 p-3.5">
            <div className="flex items-center gap-2">
              <IconCalendar className="h-4 w-4 shrink-0 text-teal-700" />
              <h3 className="text-xs font-semibold text-slate-800">
                {t("schedulePreviewTitle")}
              </h3>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              {t("schedulePreviewSubtitle", { timezone: homeTimezone })}
            </p>
            <ol className="mt-2.5 max-h-44 space-y-1.5 overflow-y-auto text-xs text-slate-700">
              {previewDeadlines.map((ts, idx) => (
                <li
                  key={idx}
                  // Wraps the date under the label on narrow phones instead of cutting the label to "R…".
                  className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 rounded-xl border border-slate-200/60 bg-white px-3 py-2"
                >
                  <span className="min-w-0 max-w-full truncate font-medium text-slate-800">
                    {t("scheduleRoundLabel", { round: idx + 1 })}
                    {members[idx]?.name.trim() ? (
                      <>
                        {" · "}
                        <bdi>{members[idx].name.trim()}</bdi>
                      </>
                    ) : null}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-slate-600 tabular-nums">
                    {formatLocalDateTime(ts, locale, homeTimezone)}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="flex items-start gap-2.5 rounded-2xl bg-slate-50 p-3.5 text-xs text-slate-600">
          <IconShield className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2 font-semibold text-slate-900">
              <span>{tCommon("feeLabel")}</span>
              <span className="text-teal-700">{tCommon("feeValue")}</span>
            </div>
            <p className="mt-1 leading-relaxed">{tCommon("feeHint")}</p>
            <p className="mt-1 leading-relaxed">{tCommon("organizerCustodyNote")}</p>
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
          >
            <IconAlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </p>
        )}

        {pendingSetupVault && (
          <div className="space-y-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
            <p className="leading-relaxed">{t("setupPendingHint")}</p>
            <button
              type="button"
              disabled={finishingSetup}
              onClick={handleFinishSetup}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 font-semibold text-white transition hover:bg-teal-800 disabled:opacity-60"
            >
              {finishingSetup && <IconSpinner className="h-3.5 w-3.5" />}
              <span>{finishingSetup ? t("finishingSetup") : t("finishSetupButton")}</span>
            </button>
          </div>
        )}

        {pendingSessionVault && (
          <div className="space-y-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
            <p className="leading-relaxed">{t("sessionApprovalHint")}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={approvingSession}
                onClick={handleApproveSessionAndJoin}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 font-semibold text-white transition hover:bg-teal-800 disabled:opacity-60"
              >
                {approvingSession && <IconSpinner className="h-3.5 w-3.5" />}
                <span>{approvingSession ? t("approvingSession") : t("approveSessionAndJoin")}</span>
              </button>
              <button
                type="button"
                disabled={approvingSession}
                onClick={() =>
                  router.push(`/invite/${encodeURIComponent(pendingSessionVault)}`)
                }
                className="inline-flex min-h-[42px] items-center rounded-xl border border-amber-300 bg-white px-3.5 py-2 font-semibold text-amber-900 transition hover:bg-amber-100 disabled:opacity-60"
              >
                {t("openInviteInstead")}
              </button>
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || Boolean(pendingSessionVault) || Boolean(pendingSetupVault)}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 active:scale-[0.985] disabled:opacity-60"
        >
          {submitting && <IconSpinner className="h-4 w-4" />}
          <span>{submitting && chainMode ? t("creating") : t("submitButton")}</span>
        </button>
      </form>
      </>
      )}
    </div>
  );
}
