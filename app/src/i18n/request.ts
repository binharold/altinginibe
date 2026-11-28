import { getRequestConfig } from "next-intl/server";
import { DEFAULT_LOCALE } from "./config";

export default getRequestConfig(async () => {
  // Future locales can be resolved from a cookie, user preference, or URL prefix.
  const locale = DEFAULT_LOCALE;

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
