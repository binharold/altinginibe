"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { MetadataError } from "@/lib/metadata/types";
import { getChainCircleService } from "@/lib/services";
import type { CircleDetails, Member } from "@/lib/types";

/**
 * Bulgu 1 (2026-12-01 audit): true when the connected member should see "Verify my name": the
 * account is pending or a member on-chain, and its name is missing or unverified. Private-mode
 * names (their own "Save my name") and demo seed names never ask.
 */
export function needsNameVerification(member: Member | undefined): member is Member {
  if (!member || (member.status !== "pending" && member.status !== "approved")) return false;
  if (member.nameSource === "private" || member.nameSource === "seed") return false;
  return !member.nameVerified;
}

/**
 * One tap to verify the member's own name with the passkey (Bulgu 1). The background re-claim
 * after request_join can stop on a phone, where a passkey prompt needs a user gesture; this
 * button gives it one. The name field starts with the stored name, else the one this device
 * remembers.
 */
export function VerifyMyName({
  vault,
  member,
  onUpdated,
}: {
  vault: string;
  member: Member;
  onUpdated: (next: CircleDetails) => void;
}) {
  const t = useTranslations("forming");
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  let remembered: string | null = null;
  try {
    remembered = getChainCircleService().rememberedName(vault, member.address);
  } catch {
    remembered = null;
  }
  const value = name ?? (member.claimMatched ? member.displayName : (remembered ?? ""));

  async function verify() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const service = getChainCircleService();
      const { verified } = await service.verifyOwnName(vault, value);
      setMessage(verified ? { ok: true, text: t("verifyNameDone") } : { ok: false, text: t("verifyNameNotYet") });
      const details = await service.getCircle(vault).catch(() => null);
      if (details) onUpdated(details);
    } catch (err) {
      const taken = err instanceof MetadataError && err.status === 409 && err.code === "NAME_TAKEN";
      setMessage({ ok: false, text: taken ? t("verifyNameTaken") : t("verifyNameFailed") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2" data-testid="verify-my-name">
      <p className="text-sm font-semibold text-amber-900">{t("verifyNameTitle")}</p>
      <p className="text-xs text-amber-900">{t("verifyNameHelp")}</p>
      <label className="block text-xs font-semibold text-slate-700">
        {t("verifyNameLabel")}
        <input
          type="text"
          maxLength={40}
          value={value}
          onChange={(e) => setName(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-normal"
        />
      </label>
      <button
        type="button"
        disabled={busy || value.trim().length === 0}
        onClick={() => void verify()}
        className="w-full rounded-lg bg-teal-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
      >
        {busy ? t("verifyNameBusy") : t("verifyNameButton")}
      </button>
      {message && (
        <p role="status" className={`text-xs ${message.ok ? "text-emerald-800" : "text-rose-800"}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}
