"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import {
  isSupportedLocale,
  LOCALE_COOKIE,
  LOCALE_LABELS,
  SUPPORTED_LOCALES,
} from "@/i18n/config";

/** Saves the language choice in a cookie and re-renders the page in that language. */
export function LanguageSwitcher() {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations("language");
  const [pending, startTransition] = useTransition();
  // Shows the new choice right away while the page re-renders in that language.
  const [shown, setShown] = useOptimistic(locale);

  return (
    <label className="inline-flex items-center gap-1 text-xs text-slate-600">
      <span className="sr-only">{t("label")}</span>
      <select
        value={shown}
        disabled={pending}
        aria-label={t("label")}
        onChange={(event) => {
          const next = event.target.value;
          if (!isSupportedLocale(next)) return;
          const secure = window.location.protocol === "https:" ? "; secure" : "";
          document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax${secure}`;
          startTransition(() => {
            setShown(next);
            router.refresh();
          });
        }}
        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 disabled:opacity-60"
      >
        {SUPPORTED_LOCALES.map((code) => (
          <option key={code} value={code} lang={code}>
            {LOCALE_LABELS[code]}
          </option>
        ))}
      </select>
    </label>
  );
}
