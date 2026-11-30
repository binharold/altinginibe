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
  const localized = (await import(`../../messages/${locale}.json`)).default;
  return { locale, messages: withBrandName(withEnglishFallback(english, localized), BRAND.name) };
});
