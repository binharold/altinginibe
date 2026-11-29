"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import type { Member } from "@/lib/types";
import { formatShortAddress, getMemberVerificationInfo } from "./formingModel";

interface MemberIdentityBadgeProps {
  member: Pick<Member, "address" | "displayName" | "nameVerified" | "nameSource">;
  prefix?: string;
}

export function MemberIdentityBadge({ member, prefix }: MemberIdentityBadgeProps) {
  const t = useTranslations("forming");
  const [expanded, setExpanded] = useState(false);
  const fullAddrId = useId();

  const shortAddr = formatShortAddress(member.address);
  const { verified, source } = getMemberVerificationInfo(member);

  const badgeTitle = verified
    ? t("verifiedTitle")
    : source === "unverifiable"
      ? t("unverifiedUnverifiableTitle")
      : source === "seed"
        ? t("unverifiedSeedTitle")
        : t("unverifiedUnknownTitle");

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="truncate font-medium text-slate-900">
          {prefix ? `${prefix}${member.displayName}` : member.displayName}
        </span>
        <span
          title={badgeTitle}
          data-testid={verified ? "member-badge-verified" : "member-badge-unverified"}
          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            verified
              ? "bg-emerald-100 text-emerald-800"
              : "bg-amber-100 text-amber-900"
          }`}
        >
          {verified ? t("verifiedBadge") : t("unverifiedBadge")}
        </span>
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          title={member.address}
          aria-expanded={expanded}
          aria-controls={fullAddrId}
          aria-label={t("tapToRevealAddressAria", {
            name: member.displayName,
            address: shortAddr,
          })}
          className="rounded font-mono text-[11px] text-slate-500 underline decoration-dotted underline-offset-2 hover:text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500"
        >
          {shortAddr}
        </button>
      </div>
      {expanded && (
        <p
          id={fullAddrId}
          className="mt-1 break-all rounded bg-slate-100 px-2 py-1 font-mono text-[10px] text-slate-700"
        >
          {member.address}
        </p>
      )}
    </div>
  );
}
