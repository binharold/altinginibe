"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

interface CancelCircleDialogProps {
  busy: boolean;
  onConfirmCancel: () => Promise<void> | void;
}

export function CancelCircleDialog({
  busy,
  onConfirmCancel,
}: CancelCircleDialogProps) {
  const t = useTranslations("forming");
  const [open, setOpen] = useState(false);
  // Keyboard focus moves into the dialog when it opens (so Escape works) and back to the
  // "Cancel circle" button when the dialog is closed without cancelling.
  const restoreFocus = useRef(false);
  function close() {
    restoreFocus.current = true;
    setOpen(false);
  }

  if (!open) {
    return (
      <button
        type="button"
        disabled={busy}
        ref={(el) => {
          if (el && restoreFocus.current) {
            restoreFocus.current = false;
            el.focus();
          }
        }}
        onClick={() => setOpen(true)}
        className="min-h-[44px] w-full rounded-xl border border-rose-200 bg-white px-4 py-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
      >
        {t("cancelCircleButton")}
      </button>
    );
  }

  return (
    <div
      role="alertdialog"
      aria-labelledby="cancel-circle-dialog-title"
      aria-describedby="cancel-circle-dialog-body"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) {
          close();
        }
      }}
      className="space-y-3 rounded-2xl border border-rose-200 bg-rose-50/80 p-4 text-xs text-slate-800"
    >
      <h3
        id="cancel-circle-dialog-title"
        className="text-sm font-semibold text-rose-900"
      >
        {t("cancelDialogTitle")}
      </h3>
      <p id="cancel-circle-dialog-body" className="leading-relaxed text-slate-700">
        {t("cancelDialogBody")}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            await onConfirmCancel();
            setOpen(false);
          }}
          className="inline-flex min-h-[42px] items-center rounded-xl bg-rose-700 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-rose-800 disabled:opacity-60"
        >
          {t("cancelDialogConfirm")}
        </button>
        <button
          type="button"
          disabled={busy}
          autoFocus
          onClick={close}
          className="inline-flex min-h-[42px] items-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
        >
          {t("cancelDialogKeep")}
        </button>
      </div>
    </div>
  );
}
