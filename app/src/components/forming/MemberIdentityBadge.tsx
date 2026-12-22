"use client";

import { useTranslations } from "next-intl";
import type { Member } from "@/lib/types";
import { CheckCode } from "./CheckCode";
import { formatCheckCode, getMemberVerificationInfo, memberBadgeKind } from "./formingModel";

interface MemberIdentityBadgeProps {
  member: Pick<Member, "address" | "displayName" | "nameVerified" | "nameSource">;
  prefix?: string;
  /** Show the short check code inline (always on at approval and for unverified members). */
  showCheckCode?: boolean;
}

export function MemberIdentityBadge({
  member,
  prefix,
  showCheckCode = false,
}: MemberIdentityBadgeProps) {
  const t = useTranslations("forming");

  const checkCode = formatCheckCode(member.address);
  const { verified, source } = getMemberVerificationInfo(member);
  const badge = memberBadgeKind(member);
  const showInlineCheckCode = showCheckCode || !verified;

  const badgeTitle =
    badge === "private"
      ? t("privateMemberTitle")
      : verified
        ? t("verifiedTitle")
        : source === "unverifiable"
          ? t("unverifiedUnverifiableTitle")
          : source === "seed"
            ? t("unverifiedSeedTitle")
            : t("unverifiedUnknownTitle");
  const badgeLabel =
    badge === "private"
      ? t("privateMemberBadge")
      : verified
        ? t("verifiedBadge")
        : t("unverifiedBadge");
  const badgeClass =
    badge === "private"
      ? "bg-violet-100 text-violet-800"
      : verified
        ? "bg-emerald-100 text-emerald-800"
        : "bg-amber-100 text-amber-900";

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="truncate font-medium text-slate-900">
          {prefix}
          <bdi>{member.displayName}</bdi>
        </span>
        <span
          title={badgeTitle}
          data-testid={`member-badge-${badge}`}
          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${badgeClass}`}
        >
          {badgeLabel}
        </span>
      </div>
      {showInlineCheckCode && (
        <p className="mt-0.5 text-[11px] font-medium text-slate-600">
          <CheckCode address={member.address} />
        </p>
      )}
      <details className="mt-0.5">
        <summary
          aria-label={t("tapToRevealAddressAria", {
            name: member.displayName,
            address: checkCode,
          })}
          className="inline-flex min-h-[44px] cursor-pointer list-none items-center rounded-lg px-1 text-xs font-medium text-slate-500 underline decoration-dotted underline-offset-2 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 [&::-webkit-details-marker]:hidden"
        >
          {t("detailsButton")}
        </summary>
        <div className="mt-1 space-y-1 rounded-lg bg-slate-100 px-2.5 py-2 text-[11px] text-slate-700">
          {!showInlineCheckCode && (
            <p className="font-medium text-slate-800">
              <CheckCode address={member.address} />
            </p>
          )}
          <p className="text-[10px] font-medium text-slate-500">{t("accountAddressLabel")}</p>
          <p dir="ltr" className="break-all font-mono text-[10px] text-slate-700">
            {member.address}
          </p>
        </div>
      </details>
    </div>
  );
}
