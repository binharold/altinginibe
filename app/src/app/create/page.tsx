"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import {
  formatLocalDateTime,
  MAX_MEMBER_COUNT,
  MIN_MEMBER_COUNT,
  parseUsdcAmount,
} from "@/lib/dates";
import { CircleTxError } from "@/lib/chain/errors";
import { MAX_CIRCLE_NAME_LENGTH } from "@/lib/circleRules";
import { getCircleService } from "@/lib/services";
import {
  COMMON_TIMEZONES,
  generateDeadlines,
  getDeviceTimeZone,
} from "@/lib/schedule";
import type { PeriodKind } from "@/lib/types";
import { getCurrentUser } from "@/lib/wallet";
import { ensureSessionCovers, SessionRefreshError } from "@/lib/wallets/session";
import { useWallet } from "@/lib/wallets/useWallet";

function defaultFirstDeadlineIso(): string {
  const nextMonth = new Date(Date.now() + 30 * 86_400 * 1000);
  return nextMonth.toISOString().slice(0, 10);
}

interface MemberRow {
  name: string;
  isOrganizer: boolean;
}

export default function CreateCirclePage() {
  const router = useRouter();
  const t = useTranslations("create");
  const locale = useLocale();
  const tCommon = useTranslations("common");

  const wallet = useWallet();
  const chainMode = wallet.mode !== "mock";
  const tWallet = useTranslations("wallet");
  const tErr = useTranslations("txErrors");
  const user = chainMode
    ? { address: wallet.address ?? "", displayName: "" }
    : getCurrentUser();
  const [organizerName, setOrganizerName] = useState("");
  const [organizerIsMember, setOrganizerIsMember] = useState(true);
  const deviceTimezone = useMemo(() => getDeviceTimeZone(), []);
  const timezoneOptions = useMemo(() => {
    const list = [deviceTimezone, ...COMMON_TIMEZONES];
    return Array.from(new Set(list));
  }, [deviceTimezone]);

  const [name, setName] = useState("");
  const [memberCapacity, setMemberCapacity] = useState(10);
  const [contributionUsdc, setContributionUsdc] = useState("100");
  const [periodKind, setPeriodKind] = useState<PeriodKind>("Monthly");
  const [homeTimezone, setHomeTimezone] = useState(deviceTimezone);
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

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
      if (err instanceof SessionRefreshError) {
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
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{t("title")}</h1>
        <p className="mt-1 text-sm text-slate-600">{t("subtitle")}</p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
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
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            required
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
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
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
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
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              required
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className="block text-xs font-semibold text-slate-700">
              {t("periodLabel")}
            </span>
            <div className="mt-1 grid grid-cols-2 rounded-xl border border-slate-300 p-0.5">
              {(["Weekly", "Monthly"] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setPeriodKind(kind)}
                  className={`rounded-lg py-2 text-xs font-semibold transition ${
                    periodKind === kind
                      ? "bg-teal-700 text-white"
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
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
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
          <div className="space-y-2 border-t border-slate-100 pt-3">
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
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                required
              />
            </div>
            <label className="flex items-start gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={organizerIsMember}
                onChange={(e) => setOrganizerIsMember(e.target.checked)}
                className="mt-0.5"
              />
              <span>{t("organizerJoinsLabel")}</span>
            </label>
            <p className="text-[11px] text-slate-500">{t("chainMembersNote")}</p>
            {!wallet.address && (
              <p className="text-[11px] font-medium text-amber-800">{tWallet("signInRequired")}</p>
            )}
          </div>
        )}

        <div className={chainMode ? "grid grid-cols-1 gap-3" : "grid grid-cols-2 gap-3"}>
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
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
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
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              required
            />
          </div>
        </div>

        {!chainMode && (
        <div className="border-t border-slate-100 pt-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {t("payoutOrderTitle")}
              </h2>
              <p className="text-xs text-slate-500">{t("payoutOrderHint")}</p>
            </div>
            <button
              type="button"
              onClick={addMemberRow}
              disabled={members.length >= memberCapacity}
              className="rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-40"
            >
              {t("addMember")}
            </button>
          </div>

          <ul className="mt-3 space-y-2">
            {members.map((memberRow, index) => (
              <li key={index} className="flex items-center gap-2">
                <span className="w-6 shrink-0 text-center text-xs font-semibold text-slate-500">
                  #{index + 1}
                </span>
                <input
                  type="text"
                  value={memberRow.name}
                  onChange={(e) => updateMemberName(index, e.target.value)}
                  placeholder={t("memberPlaceholder", { slot: index + 1 })}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => moveMember(index, -1)}
                    disabled={index === 0}
                    aria-label={t("moveUp")}
                    title={t("moveUp")}
                    className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => moveMember(index, 1)}
                    disabled={index === members.length - 1}
                    aria-label={t("moveDown")}
                    title={t("moveDown")}
                    className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                  >
                    ↓
                  </button>
                  {members.length > MIN_MEMBER_COUNT && !memberRow.isOrganizer && (
                    <button
                      type="button"
                      onClick={() => removeMemberRow(index)}
                      aria-label={t("removeMember")}
                      title={t("removeMember")}
                      className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                    >
                      ×
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
        )}

        {!chainMode && previewDeadlines.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <h3 className="text-xs font-semibold text-slate-800">
              {t("schedulePreviewTitle")}
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {t("schedulePreviewSubtitle", { timezone: homeTimezone })}
            </p>
            <ol className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs text-slate-700">
              {previewDeadlines.map((ts, idx) => (
                <li
                  key={idx}
                  className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5"
                >
                  <span className="truncate font-medium text-slate-800">
                    {t("scheduleRoundLabel", { round: idx + 1 })}
                    {members[idx]?.name.trim() ? (
                      <>
                        {" · "}
                        <bdi>{members[idx].name.trim()}</bdi>
                      </>
                    ) : null}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-slate-600">
                    {formatLocalDateTime(ts, locale, homeTimezone)}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
          <div className="flex items-center justify-between font-semibold text-slate-900">
            <span>{tCommon("feeLabel")}</span>
            <span className="text-teal-700">{tCommon("feeValue")}</span>
          </div>
          <p className="mt-1">{tCommon("feeHint")}</p>
          <p className="mt-1">{tCommon("organizerCustodyNote")}</p>
        </div>

        {error && (
          <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {error}
          </p>
        )}

        {pendingSessionVault && (
          <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <p>{t("sessionApprovalHint")}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={approvingSession}
                onClick={handleApproveSessionAndJoin}
                className="rounded-xl bg-teal-700 px-3 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {approvingSession ? t("approvingSession") : t("approveSessionAndJoin")}
              </button>
              <button
                type="button"
                disabled={approvingSession}
                onClick={() =>
                  router.push(`/invite/${encodeURIComponent(pendingSessionVault)}`)
                }
                className="rounded-xl border border-amber-300 bg-white px-3 py-2 font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
              >
                {t("openInviteInstead")}
              </button>
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || Boolean(pendingSessionVault)}
          className="w-full rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-60"
        >
          {submitting && chainMode ? t("creating") : t("submitButton")}
        </button>
      </form>
    </div>
  );
}
