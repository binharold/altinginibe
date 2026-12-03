// Locales. English is the default; Urdu and Tagalog cover the first two corridors named in the
// StarkWare RFP (UK-Pakistan and Gulf-Philippines). Translations other than English are
// machine-drafted and need a native-speaker review before a public launch.
export const SUPPORTED_LOCALES = ["en", "ur", "tl"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

/** Cookie that stores the viewer's language choice (not personal data, no server state). */
export const LOCALE_COOKIE = "NEXT_LOCALE";

/** Language names shown in the switcher, each in its own language. */
export const LOCALE_LABELS: Record<Locale, string> = {
  en: "English",
  ur: "اردو",
  tl: "Tagalog",
};

const RTL_LOCALES: readonly Locale[] = ["ur"];

/** Accept-Language primary subtags that map to a supported locale ("fil" is Filipino). */
const LANGUAGE_ALIASES = new Map<string, Locale>([
  ["en", "en"],
  ["ur", "ur"],
  ["tl", "tl"],
  ["fil", "tl"],
]);

export function isSupportedLocale(value: string): value is Locale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

export function isRtlLocale(locale: string): boolean {
  return (RTL_LOCALES as readonly string[]).includes(locale);
}

/** Supported locales from an Accept-Language header, best quality first. */
function localesFromAcceptLanguage(header: string): Locale[] {
  const ranked: { locale: Locale; q: number; index: number }[] = [];
  header.split(",").forEach((part, index) => {
    const [tag, ...params] = part.trim().split(";");
    const primary = tag.trim().toLowerCase().split("-")[0];
    const locale = LANGUAGE_ALIASES.get(primary);
    if (!locale) return;
    let q = 1;
    for (const param of params) {
      const [key, value] = param.trim().split("=");
      if (key === "q") {
        const parsed = Number.parseFloat(value);
        q = Number.isFinite(parsed) ? parsed : 0;
      }
    }
    if (q > 0) ranked.push({ locale, q, index });
  });
  ranked.sort((a, b) => b.q - a.q || a.index - b.index);
  return ranked.map((r) => r.locale);
}

/**
 * Picks the locale for a request: a valid saved choice (cookie) wins, then the browser's
 * Accept-Language preference, then English.
 */
export function resolveLocale(
  cookieValue: string | null | undefined,
  acceptLanguage: string | null | undefined
): Locale {
  const saved = cookieValue?.trim().toLowerCase();
  if (saved && isSupportedLocale(saved)) return saved;
  if (acceptLanguage && acceptLanguage.length <= 1024) {
    const [best] = localesFromAcceptLanguage(acceptLanguage);
    if (best) return best;
  }
  return DEFAULT_LOCALE;
}

type MessageTree = { [key: string]: string | MessageTree };

/**
 * English messages overlaid with a locale's messages, so a key missing from a translation
 * falls back to English instead of breaking the page.
 */
export function withEnglishFallback(english: MessageTree, localized: MessageTree): MessageTree {
  const merged: MessageTree = { ...english };
  for (const [key, value] of Object.entries(localized)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    const base = Object.prototype.hasOwnProperty.call(english, key) ? english[key] : undefined;
    if (typeof value === "string") {
      if (typeof base === "string" || base === undefined) merged[key] = value;
    } else if (base !== undefined && typeof base !== "string") {
      merged[key] = withEnglishFallback(base, value);
    }
  }
  return merged;
}
