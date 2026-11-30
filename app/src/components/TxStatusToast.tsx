"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { txStatusBus, type TxEvent } from "@/lib/chain/signer";

const KNOWN_LABELS = new Set([
  "createCircle",
  "requestJoin",
  "approveMember",
  "rejectRequest",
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
  // STRK20 private mode (beta)
  "returnToPrivate",
  "privateMint",
  "privateShield",
]);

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
    <div className="bottom-above-nav fixed left-1/2 z-30 w-full max-w-md -translate-x-1/2 space-y-2 px-4" aria-live="polite">
      {events.map((e) => {
        const label = KNOWN_LABELS.has(e.label) ? t(`labels.${e.label}` as "labels.contribute") : e.label;
        const tone =
          e.status === "failed"
            ? "border-rose-200 bg-rose-50 text-rose-900"
            : e.status === "confirmed" || e.status === "recorded"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-slate-200 bg-white text-slate-800";
        // "recorded" (R5-C-02) is not a transaction confirmation: no hash, own wording,
        // settlement and payout release shown separately.
        const text =
          e.status === "pending"
            ? t("pending")
            : e.status === "confirmed"
              ? t("confirmed")
              : e.status === "recorded"
                ? [
                    t("alreadyRecorded"),
                    e.settlement ? t(`settlement.${e.settlement}`) : null,
                    e.release ? t(`release.${e.release}`) : null,
                  ]
                    .filter(Boolean)
                    .join(" ")
                : t("failed", { reason: tErr((e.errorKey ?? "UNKNOWN") as "UNKNOWN") });
        return (
          <div key={e.id} role="status" className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs shadow-sm ${tone}`}>
            <div>
              <p className="font-semibold">{label}</p>
              <p>{text}</p>
            </div>
            {e.status !== "pending" && (
              <button
                type="button"
                className="shrink-0 font-semibold underline"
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
