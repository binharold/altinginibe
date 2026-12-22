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
import { IconGlobe } from "./Icons";

/** Saves the language choice in a cookie and re-renders the page in that language. */
export function LanguageSwitcher() {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations("language");
  const [pending, startTransition] = useTransition();
  // Shows the new choice right away while the page re-renders in that language.
  const [shown, setShown] = useOptimistic(locale);

  return (
    // 44px tall and the select fills the pill top to bottom: the whole control is the tap target.
    <label className="relative inline-flex min-h-[44px] items-stretch rounded-xl border border-slate-200 bg-slate-50/80 ps-2.5 pe-2 text-xs text-slate-700 transition hover:border-slate-300 hover:bg-white focus-within:border-teal-600 focus-within:bg-white focus-within:ring-2 focus-within:ring-teal-500/20">
      <IconGlobe className="h-3.5 w-3.5 shrink-0 self-center text-slate-500" />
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
        className="min-h-[42px] cursor-pointer bg-transparent py-1.5 ps-1.5 pe-1 text-xs font-semibold text-slate-700 focus:outline-none disabled:opacity-60"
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
