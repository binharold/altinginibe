"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { txStatusBus, type TxEvent } from "@/lib/chain/signer";
import { IconAlertTriangle, IconCheckCircle, IconSpinner } from "./Icons";

const KNOWN_LABELS = new Set([
  "createCircle",
  "requestJoin",
  "approveMember",
  "rejectRequest",
  "revokeInvites",
  "removeMember",
  "setPayoutOrder",
  "confirmOrder",
  "start",
  "cancel",
  "leave",
  "contribute",
  "payArrears",
  "settleRound",
  "releasePayout",
  "mint",
  // Date-locked savings mode
  "savingsSetup",
  "setSchedule",
  "confirmSchedule",
  "releaseSavings",
  // STRK20 private mode (beta)
  "returnToPrivate",
  "privateMint",
  "privateShield",
]);

/** Calls anyone may send: "recorded" means that somebody else was first. */
const ALREADY_DONE_LABELS = new Set(["settleRound", "releasePayout", "releaseSavings"]);

/** Shows pending / confirmed / failed for every on-chain write, with mapped errors. */
export function TxStatusToast() {
  const t = useTranslations("tx");
  const tErr = useTranslations("txErrors");
  const [events, setEvents] = useState<TxEvent[]>([]);

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const unsubscribe = txStatusBus.subscribe((event) => {
      setEvents((prev) => [event, ...prev.filter((e) => e.id !== event.id)].slice(0, 3));
      if (event.status === "confirmed" || event.status === "recorded") {
        const timer = setTimeout(() => {
          timers.delete(timer);
          setEvents((prev) => prev.filter((e) => e.id !== event.id));
        }, 4000);
        timers.add(timer);
      }
    });
    return () => {
      unsubscribe();
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  if (events.length === 0) return null;

  return (
    <div
      className="bottom-above-nav fixed left-1/2 z-30 w-full max-w-md -translate-x-1/2 space-y-2 px-4"
      aria-live="polite"
    >
      {events.map((e) => {
        const label = KNOWN_LABELS.has(e.label) ? t(`labels.${e.label}` as "labels.contribute") : e.label;
        const tone =
          e.status === "failed"
            ? "border-rose-200 bg-rose-50/95 text-rose-950"
            : e.status === "confirmed" || e.status === "recorded"
              ? "border-emerald-200 bg-emerald-50/95 text-emerald-950"
              : "border-slate-200 bg-white/95 text-slate-900";
        const iconTone =
          e.status === "failed"
            ? "text-rose-600"
            : e.status === "confirmed" || e.status === "recorded"
              ? "text-emerald-600"
              : "text-teal-700";
        // "recorded" (R5-C-02) is not a transaction confirmation: no hash, own wording,
        // settlement and payout release shown separately.
        const text =
          e.status === "pending"
            ? t("pending")
            : e.status === "confirmed"
              ? t("confirmed")
              : e.status === "recorded"
                ? [
                    t(ALREADY_DONE_LABELS.has(e.label) ? "alreadyDone" : "alreadyRecorded"),
                    e.settlement ? t(`settlement.${e.settlement}`) : null,
                    e.release ? t(`release.${e.release}`) : null,
                  ]
                    .filter(Boolean)
                    .join(" ")
                : t("failed", { reason: tErr((e.errorKey ?? "UNKNOWN") as "UNKNOWN") });
        return (
          <div
            key={e.id}
            role="status"
            className={`animate-fade-in flex items-start justify-between gap-3 rounded-2xl border px-3.5 py-3 text-xs shadow-lg backdrop-blur-md ${tone}`}
          >
            <div className="flex min-w-0 items-start gap-2.5">
              <span className={`mt-0.5 shrink-0 ${iconTone}`} aria-hidden="true">
                {e.status === "pending" ? (
                  <IconSpinner className="h-4 w-4" />
                ) : e.status === "failed" ? (
                  <IconAlertTriangle className="h-4 w-4" />
                ) : (
                  <IconCheckCircle className="h-4 w-4" />
                )}
              </span>
              <div className="min-w-0">
                <p className="font-semibold">{label}</p>
                <p className="mt-0.5 leading-snug opacity-90">{text}</p>
              </div>
            </div>
            {e.status !== "pending" && (
              <button
                type="button"
                className="min-h-[44px] shrink-0 rounded-lg px-3 py-2 text-xs font-semibold underline decoration-current/40 underline-offset-2 hover:bg-black/5"
                onClick={() => setEvents((prev) => prev.filter((x) => x.id !== e.id))}
              >
                {t("dismiss")}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
