"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { formatLocalDate, formatUsdcAmount } from "@/lib/dates";
import { circleService } from "@/lib/mock";
import type { CircleDetails } from "@/lib/types";
import { signInWithEmail, signInWithPasskey } from "@/lib/wallet";

export default function JoinCirclePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const t = useTranslations("join");
  const tCommon = useTranslations("common");

  const circleId = params?.id ?? "";
  const [details, setDetails] = useState<CircleDetails | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [email, setEmail] = useState("");
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      const found = await circleService.getCircle(circleId);
      if (active) {
        setDetails(found);
        setLoaded(true);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [circleId]);

  if (!loaded) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
        {tCommon("loading")}
      </div>
    );
  }

  if (!details) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold text-slate-900">
          {t("notFoundTitle")}
        </h1>
        <p className="mt-2 text-sm text-slate-600">{t("notFoundBody")}</p>
        <Link
          href="/"
          className="mt-4 inline-block rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white"
        >
          {t("backHome")}
        </Link>
      </section>
    );
  }

  const { circle, members } = details;
  const amountUsdc = formatUsdcAmount(circle.contribution);
  const periodLabel =
    circle.periodKind === "Weekly" ? tCommon("week") : tCommon("month");
  const startTimestamp =
    circle.startedAt > 0 ? circle.startedAt : (circle.plannedStartAt ?? 0);
  const startDateFormatted =
    startTimestamp > 0 ? formatLocalDate(startTimestamp) : null;

  async function handleJoin(method: "email" | "passkey") {
    if (joining) return;
    setJoining(true);
    try {
      const session =
        method === "email"
          ? await signInWithEmail(email)
          : await signInWithPasskey();

      await circleService.joinCircle(circle.id, {
        address: session.address,
        displayName: session.displayName,
        approved: true,
        exitEffectiveRound: 0,
      });

      router.push(`/?circle=${encodeURIComponent(circle.id)}`);
    } finally {
      setJoining(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h1 className="text-xl font-semibold text-slate-900">
          {t("invitedTitle", { circleName: circle.name })}
        </h1>
        <p className="mt-1 text-sm text-slate-600">{t("invitedSubtitle")}</p>

        <dl className="mt-4 grid grid-cols-1 gap-2 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
          <div className="flex justify-between">
            <dt className="text-slate-500">
              {t("summaryMembers", { count: circle.memberCount })}
            </dt>
            <dd className="font-semibold text-slate-900">
              {t("summaryContribution", {
                amount: amountUsdc,
                token: circle.tokenSymbol,
                period: periodLabel,
              })}
            </dd>
          </div>
          <div className="flex justify-between text-xs text-slate-500">
            <dt>
              {startDateFormatted
                ? t("summaryStart", { date: startDateFormatted })
                : t("summaryStartPending")}
            </dt>
            <dd className="font-medium text-teal-700">{tCommon("feeValue")}</dd>
          </div>
        </dl>

        <div className="mt-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {t("payoutOrderPreviewTitle")}
          </h2>
          <ol className="mt-2 space-y-1 text-xs text-slate-700">
            {circle.payoutOrder.slice(0, 5).map((addr, idx) => {
              const member = members.find(
                (m) => m.address.toLowerCase() === addr.toLowerCase()
              );
              return (
                <li key={addr} className="flex items-center gap-2">
                  <span className="font-semibold text-teal-700">
                    #{idx + 1}
                  </span>
                  <span>{member?.displayName ?? addr.slice(0, 10)}</span>
                </li>
              );
            })}
          </ol>
        </div>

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
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <button
            type="button"
            disabled={joining}
            onClick={() => handleJoin("email")}
            className="w-full rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60"
          >
            {joining ? t("joining") : t("continueEmail")}
          </button>

          <button
            type="button"
            disabled={joining}
            onClick={() => handleJoin("passkey")}
            className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
          >
            {joining ? t("joining") : t("continuePasskey")}
          </button>

          <p className="text-center text-xs text-slate-500">
            {t("noSeedNote")}
          </p>
        </div>
      </section>

      <p className="px-2 text-center text-xs text-slate-500">
        {tCommon("organizerCustodyNote")}
      </p>
    </div>
  );
}
