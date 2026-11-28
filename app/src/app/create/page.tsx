"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { MIN_MEMBER_COUNT, parseUsdcAmount } from "@/lib/dates";
import { circleService } from "@/lib/mock";
import type { PeriodKind } from "@/lib/types";
import { getCurrentUser } from "@/lib/wallet";

function defaultStartDateIso(): string {
  const nextWeek = new Date(Date.now() + 7 * 86_400 * 1000);
  return nextWeek.toISOString().slice(0, 10);
}

export default function CreateCirclePage() {
  const router = useRouter();
  const t = useTranslations("create");
  const tCommon = useTranslations("common");

  const user = getCurrentUser();

  const [name, setName] = useState("");
  const [contributionUsdc, setContributionUsdc] = useState("100");
  const [periodKind, setPeriodKind] = useState<PeriodKind>("Monthly");
  const [startDate, setStartDate] = useState(defaultStartDateIso);
  const [members, setMembers] = useState<string[]>([
    user.displayName,
    "",
    "",
    "",
  ]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function handleMemberCountChange(nextCount: number) {
    if (!Number.isFinite(nextCount)) return;
    const clamped = Math.max(MIN_MEMBER_COUNT, Math.min(24, Math.trunc(nextCount)));
    setMembers((prev) => {
      if (clamped === prev.length) return prev;
      if (clamped > prev.length) {
        return [...prev, ...Array<string>(clamped - prev.length).fill("")];
      }
      return prev.slice(0, clamped);
    });
  }

  function updateMemberName(index: number, value: string) {
    setMembers((prev) => prev.map((item, idx) => (idx === index ? value : item)));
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
    if (members.length >= 24) return;
    setMembers((prev) => [...prev, ""]);
  }

  function removeMemberRow(index: number) {
    if (members.length <= MIN_MEMBER_COUNT) return;
    setMembers((prev) => prev.filter((_, idx) => idx !== index));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const cleanedNames = members
      .map((item) => item.trim())
      .filter((item) => item.length > 0);

    let contributionBaseUnits: bigint;
    try {
      contributionBaseUnits = BigInt(parseUsdcAmount(contributionUsdc));
    } catch {
      setError(t("validationError"));
      return;
    }

    if (
      name.trim().length === 0 ||
      contributionBaseUnits <= BigInt(0) ||
      cleanedNames.length < MIN_MEMBER_COUNT
    ) {
      setError(t("validationError"));
      return;
    }

    const startTimestamp = Math.floor(
      new Date(`${startDate}T12:00:00Z`).getTime() / 1000
    );

    setSubmitting(true);
    try {
      const created = await circleService.createCircle(
        {
          name,
          contributionUsdc,
          periodKind,
          plannedStartAt: Number.isFinite(startTimestamp)
            ? startTimestamp
            : Math.floor(Date.now() / 1000),
          memberNames: cleanedNames,
        },
        user.address
      );
      router.push(`/invite/${encodeURIComponent(created.circle.id)}`);
    } catch {
      setError(t("validationError"));
      setSubmitting(false);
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
              htmlFor="member-count"
              className="block text-xs font-semibold text-slate-700"
            >
              {t("memberCountLabel")}
            </label>
            <input
              id="member-count"
              type="number"
              min={MIN_MEMBER_COUNT}
              max={24}
              step={1}
              value={members.length}
              onChange={(e) => handleMemberCountChange(Number(e.target.value))}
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
              htmlFor="start-date"
              className="block text-xs font-semibold text-slate-700"
            >
              {t("startDateLabel")}
            </label>
            <input
              id="start-date"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              required
            />
          </div>
        </div>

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
              className="rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-100"
            >
              {t("addMember")}
            </button>
          </div>

          <ul className="mt-3 space-y-2">
            {members.map((memberName, index) => (
              <li key={index} className="flex items-center gap-2">
                <span className="w-6 shrink-0 text-center text-xs font-semibold text-slate-500">
                  #{index + 1}
                </span>
                <input
                  type="text"
                  value={memberName}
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
                  {members.length > MIN_MEMBER_COUNT && (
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

        <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
          <div className="flex items-center justify-between font-semibold text-slate-900">
            <span>{tCommon("feeLabel")}</span>
            <span className="text-teal-700">{tCommon("feeValue")}</span>
          </div>
          <p className="mt-1">{tCommon("feeHint")}</p>
          <p className="mt-1">{tCommon("organizerCustodyNote")}</p>
        </div>

        {error && (
          <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-60"
        >
          {t("submitButton")}
        </button>
      </form>
    </div>
  );
}
