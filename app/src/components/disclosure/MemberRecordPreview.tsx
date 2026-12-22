"use client";

import { useLocale, useTranslations } from "next-intl";
import { formatLocalDate, formatLocalDateTime, formatMoney } from "@/lib/dates";
import { serializeMemberRecord, UNKNOWN, type MemberRecord } from "@/lib/disclosure/record";

/** Stable, so the title is focused once when the preview appears and then read out. */
const focusOnMount = (el: HTMLElement | null) => el?.focus();

/** Everything the file holds, in plain words, and then the file itself. */
export function MemberRecordPreview({ record }: { record: MemberRecord }) {
  const t = useTranslations("memberRecord");
  const locale = useLocale();
  const { circle, member, payout, savings, block } = record;
  const money = (value: string) => (value === UNKNOWN ? t("unknown") : <span dir="ltr">{formatMoney(value)}</span>);
  const code = (value: string) => (
    <span dir="ltr" className="break-all font-mono text-[11px]">
      {value}
    </span>
  );

  const rows: Array<[string, React.ReactNode]> = [
    [t("rowKind"), circle.mode === "savings" ? t("kindSavings") : t("kindRotating")],
    [t("rowPhase"), circle.phase === "Active" ? t("phaseActive") : t("phaseCompleted")],
    [t("rowAmount"), money(circle.contributionBaseUnits)],
    ...(member.leftFromRound !== null
      ? [[t("rowLeft"), t("round", { round: member.leftFromRound })] as [string, React.ReactNode]]
      : []),
    ...(payout
      ? ([
          [
            t("rowPayoutRound"),
            `${t("round", { round: payout.round })} · ${
              {
                upcoming: t("payoutUpcoming"),
                forfeited: t("payoutForfeited"),
                closed: t("payoutClosed"),
              }[payout.status]
            }`,
          ],
          [t("rowWaiting"), money(payout.waitingBaseUnits)],
          [t("rowReceived"), money(payout.releasedBaseUnits)],
          [t("rowReceivedDirectly"), money(payout.receivedDirectlyBaseUnits)],
        ] as Array<[string, React.ReactNode]>)
      : []),
    ...(savings
      ? ([
          [t("rowUnlock"), formatLocalDateTime(savings.unlockAt, locale)],
          [t("rowHeld"), money(savings.heldBaseUnits)],
          [t("rowReturned"), money(savings.releasedBaseUnits)],
        ] as Array<[string, React.ReactNode]>)
      : []),
    [t("rowRead"), `${formatLocalDateTime(block.timestamp, locale)} · ${t("block", { number: String(block.number) })}`],
    [t("rowCreated"), formatLocalDateTime(record.createdAt, locale)],
    [t("rowAddress"), code(member.address)],
    [t("rowCircle"), code(circle.vault)],
    [t("rowFactory"), code(circle.factory)],
    [t("rowToken"), code(circle.token)],
    [t("rowNetwork"), code(`${record.network.name} (${record.network.chainId})`)],
  ];
  const statusText = {
    paidOnTime: t("statusPaidOnTime"),
    paidLate: t("statusPaidLate"),
    paidAfterClose: t("statusPaidAfterClose"),
    paidTimingUnknown: t("statusPaidTimingUnknown"),
    missed: t("statusMissed"),
    overdue: t("statusOverdue"),
    due: t("statusDue"),
    upcoming: t("statusUpcoming"),
    payoutRound: t("statusPayoutRound"),
    notRequired: t("statusNotRequired"),
  };

  return (
    <div className="space-y-3" data-testid="member-record-preview">
      <p tabIndex={-1} ref={focusOnMount} className="font-semibold text-slate-900 focus:outline-none">
        {t("previewTitle")}
      </p>
      <ul className="divide-y divide-slate-100">
        {record.rounds.map((r) => (
          <li key={r.round} className="flex items-baseline justify-between gap-3 py-1.5">
            <span className="shrink-0">
              {t("round", { round: r.round })} · {formatLocalDate(r.deadline, locale)}
            </span>
            <span className="text-end font-medium text-slate-900">{statusText[r.status]}</span>
          </li>
        ))}
      </ul>
      <dl className="space-y-1.5 rounded-xl bg-slate-50 p-3">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-slate-500">{label}</dt>
            <dd className="font-medium text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>
      {record.history !== "complete" && <p className="text-amber-900">{t("historyGap")}</p>}
      <p>{t("excluded")}</p>
      <p>{t("notProof")}</p>
      <details>
        <summary className="cursor-pointer font-semibold text-slate-700">{t("showFile")}</summary>
        <pre dir="ltr" className="mt-2 max-h-72 overflow-auto rounded-xl bg-slate-50 p-3 text-[11px] text-slate-800">
          {serializeMemberRecord(record)}
        </pre>
      </details>
    </div>
  );
}
