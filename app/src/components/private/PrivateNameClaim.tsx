"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { PrivateClaimOutcome } from "@/lib/chain/starknetCircleService";
import { getChainCircleService } from "@/lib/services";
import type { RunAction } from "./PrivateTestnetTools";

/** User-facing text for a "Save my name" outcome (privateMode namespace keys). */
export function nameClaimMessageKey(
  outcome: PrivateClaimOutcome
):
  | "nameClaimStored"
  | "nameClaimNameTaken"
  | "nameClaimFinal"
  | "nameClaimNotYet"
  | "nameClaimFailed" {
  if (outcome.status === "stored") return "nameClaimStored";
  switch (outcome.reason) {
    case "nameTaken":
      return "nameClaimNameTaken";
    case "proof":
    case "exists":
      return "nameClaimFinal";
    case "noJoin":
      return "nameClaimNotYet";
    default:
      return outcome.httpStatus === 403 ? "nameClaimNotYet" : "nameClaimFailed";
  }
}

/**
 * Private mode (beta) "Save my name" (PR1 review A1). Shown while this device still holds
 * a pending private name claim for the circle's private identity and the server has no
 * private name for it yet (the background claim after the join failed, or the page closed
 * before it finished). The join transaction already carries the proof, so no new
 * transaction and no wallet prompt are needed.
 */
export function PrivateNameClaim({
  vault,
  shadowAddress,
  nameStored,
  busy,
  run,
  onNotice,
  onError,
  onStored,
}: {
  vault: string;
  shadowAddress: string;
  /** The circle details already show a private name for this address. */
  nameStored: boolean;
  busy: string | null;
  run: RunAction;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
  onStored?: () => void;
}) {
  const t = useTranslations("privateMode");
  const [name, setName] = useState<string | null>(null);
  // R12 F-06 (from PR #14): once this identity's name is stored, hide the box at once instead of
  // briefly showing "unavailable" until the circle details catch up.
  const [storedFor, setStoredFor] = useState<string | null>(null);
  const identityKey = `${vault}:${shadowAddress}`;
  if (nameStored || storedFor === identityKey) return null;
  // In-memory read of the device store: cheap enough for every render.
  let pending: { displayName: string; inFlight: boolean } | null = null;
  try {
    pending = getChainCircleService().pendingPrivateClaim(vault, shadowAddress);
  } catch {
    pending = null;
  }
  // While the claim after the join is still being sent, there is nothing to retry yet.
  if (!pending) {
    return (
      <p className="break-all text-xs text-slate-600">
        {t("nameClaimUnavailable", { address: shadowAddress })}
      </p>
    );
  }
  if (pending.inFlight && busy !== "saveName") return null;
  const value = name ?? pending.displayName;

  return (
    <div className="space-y-2 rounded-xl border border-violet-200 px-3 py-2" data-testid="private-name-claim">
      <p className="text-xs text-slate-700">{t("nameClaimPending")}</p>
      <label className="block text-xs font-semibold text-slate-700">
        {t("nameClaimLabel")}
        <input
          type="text"
          maxLength={40}
          value={value}
          onChange={(e) => setName(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 font-normal"
        />
      </label>
      <button
        type="button"
        disabled={Boolean(busy) || value.trim().length === 0}
        onClick={() =>
          void run(
            "saveName",
            async () => {
              const outcome = await getChainCircleService().retryPrivateClaim(vault, value);
              const message = t(nameClaimMessageKey(outcome));
              if (outcome.status === "stored") {
                onNotice(message);
                setStoredFor(identityKey);
                onStored?.();
              } else {
                onError(message);
              }
            },
            t("nameClaimFailed")
          )
        }
        className="w-full rounded-lg bg-violet-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
      >
        {busy === "saveName" ? t("nameClaimSaving") : t("nameClaimRetry")}
      </button>
    </div>
  );
}
