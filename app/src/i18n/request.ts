import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import english from "../../messages/en.json";
import { BRAND, withBrandName } from "@/lib/brand";
import { DEFAULT_LOCALE, LOCALE_COOKIE, resolveLocale, withEnglishFallback } from "./config";

export default getRequestConfig(async () => {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const locale = resolveLocale(
    cookieStore.get(LOCALE_COOKIE)?.value,
    headerStore.get("accept-language")
  );
  if (locale === DEFAULT_LOCALE) {
    return { locale, messages: withBrandName(english, BRAND.name) };
  }
  let localized: typeof english | null = null;
  switch (locale) {
    case "ur":
      localized = (await import("../../messages/ur.json")).default;
      break;
    case "tl":
      localized = (await import("../../messages/tl.json")).default;
      break;
    default:
      return { locale: DEFAULT_LOCALE, messages: withBrandName(english, BRAND.name) };
  }
  return { locale, messages: withBrandName(withEnglishFallback(english, localized), BRAND.name) };
});
