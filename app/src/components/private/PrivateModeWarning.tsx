"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";

/**
 * Private mode (beta) warning screen. Shown before the first private-wallet connection
 * on a device, and again on request. Accepting is stored per device (versioned key).
 */
export function PrivateModeWarning({
  onAccept,
  readOnly = false,
}: {
  onAccept?: () => void;
  /** Re-reading the warning after it was accepted: no checkbox. */
  readOnly?: boolean;
}) {
  const t = useTranslations("privateMode");
  const [checked, setChecked] = useState(false);
  const checkboxId = useId();

  return (
    <div className="space-y-3 text-xs text-slate-700" data-testid="private-mode-warning">
      <p className="font-semibold text-slate-900">{t("warningTitle")}</p>
      <ol className="list-decimal space-y-2 pl-4">
        <li>
          <span className="font-semibold">{t("warningViewingKeyTitle")}</span>{" "}
          {t("warningViewingKeyBody")}
        </li>
        <li>
          <span className="font-semibold">{t("warningPublicTitle")}</span>{" "}
          {t("warningPublicBody")}
        </li>
        <li>
          <span className="font-semibold">{t("warningPatternTitle")}</span>{" "}
          {t("warningPatternBody")}
        </li>
        <li>
          <span className="font-semibold">{t("warningNameTitle")}</span>{" "}
          {t("warningNameBody")}
        </li>
        <li>
          <span className="font-semibold">{t("warningObserversTitle")}</span>{" "}
          {t("warningObserversBody")}
        </li>
        <li>
          <span className="font-semibold">{t("warningBetaTitle")}</span>{" "}
          {t("warningBetaBody")}
        </li>
      </ol>
      {!readOnly && (
        <div className="space-y-2 border-t border-violet-100 pt-3">
          <label htmlFor={checkboxId} className="flex items-start gap-2 text-slate-800">
            <input
              id={checkboxId}
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              className="mt-0.5"
            />
            <span>{t("warningCheckbox")}</span>
          </label>
          <button
            type="button"
            disabled={!checked}
            onClick={() => onAccept?.()}
            className="w-full rounded-xl bg-violet-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
          >
            {t("warningContinue")}
          </button>
        </div>
      )}
    </div>
  );
}
