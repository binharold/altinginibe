import { describe, expect, it } from "vitest";
import enMessages from "../../../messages/en.json";
import tlMessages from "../../../messages/tl.json";
import urMessages from "../../../messages/ur.json";
import {
  DEFAULT_LOCALE,
  isRtlLocale,
  isSupportedLocale,
  LOCALE_LABELS,
  resolveLocale,
  SUPPORTED_LOCALES,
  withEnglishFallback,
} from "../../i18n/config";

type Tree = { [key: string]: string | Tree };

function leafPaths(tree: Tree, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const keyPath = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string" ? [keyPath] : leafPaths(value, keyPath);
  });
}

function leafValue(tree: Tree, keyPath: string): string | undefined {
  let node: string | Tree | undefined = tree;
  for (const part of keyPath.split(".")) {
    if (node === undefined || typeof node === "string") return undefined;
    node = node[part];
  }
  return typeof node === "string" ? node : undefined;
}

/** ICU argument names such as {amount}; plain text in braces never appears in our strings. */
function placeholders(message: string): string[] {
  return [...message.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
}

const en = enMessages as unknown as Tree;
const translations: Record<string, Tree> = {
  ur: urMessages as unknown as Tree,
  tl: tlMessages as unknown as Tree,
};

describe("locale config", () => {
  it("supports English, Urdu and Tagalog with English as default", () => {
    expect([...SUPPORTED_LOCALES]).toEqual(["en", "ur", "tl"]);
    expect(DEFAULT_LOCALE).toBe("en");
    for (const locale of SUPPORTED_LOCALES) {
      expect(LOCALE_LABELS[locale].length).toBeGreaterThan(0);
    }
    expect(isSupportedLocale("ur")).toBe(true);
    expect(isSupportedLocale("tr")).toBe(false);
    expect(isSupportedLocale("")).toBe(false);
  });

  it("marks only Urdu as right-to-left", () => {
    expect(isRtlLocale("ur")).toBe(true);
    expect(isRtlLocale("en")).toBe(false);
    expect(isRtlLocale("tl")).toBe(false);
  });

  it("prefers a valid cookie, then Accept-Language, then English", () => {
    expect(resolveLocale("tl", "ur-PK,ur;q=0.9")).toBe("tl");
    expect(resolveLocale(" UR ", null)).toBe("ur");
    expect(resolveLocale("de", "ur-PK,en;q=0.5")).toBe("ur");
    expect(resolveLocale(undefined, "fr-FR,fr;q=0.9")).toBe("en");
    expect(resolveLocale(undefined, undefined)).toBe("en");
    expect(resolveLocale("", "")).toBe("en");
  });

  it("reads Accept-Language quality values and the Filipino alias", () => {
    expect(resolveLocale(null, "en;q=0.4, fil-PH;q=0.8")).toBe("tl");
    expect(resolveLocale(null, "ur;q=0, tl;q=0.1")).toBe("tl");
    expect(resolveLocale(null, "ur;q=0")).toBe("en");
    expect(resolveLocale(null, "tl, ur")).toBe("tl");
    expect(resolveLocale(null, "ur;q=abc, en")).toBe("en");
  });

  it("ignores an oversized Accept-Language header", () => {
    expect(resolveLocale(null, `ur,${"x".repeat(2000)}`)).toBe("en");
  });

  it("falls back to English for keys a translation lacks", () => {
    const merged = withEnglishFallback(
      { a: "A", nested: { b: "B", c: "C" } },
      { nested: { b: "B-local", extra: "ignored-shape-ok" }, a: { wrong: "shape" } }
    );
    expect(merged).toEqual({
      a: "A",
      nested: { b: "B-local", c: "C", extra: "ignored-shape-ok" },
    });
  });
});

describe.each(Object.keys(translations))("messages/%s.json", (locale) => {
  const localized = translations[locale];

  it("has exactly the same keys as English", () => {
    expect(leafPaths(localized).sort()).toEqual(leafPaths(en).sort());
  });

  it("keeps every ICU placeholder of the English string", () => {
    const mismatches: string[] = [];
    for (const keyPath of leafPaths(en)) {
      const english = leafValue(en, keyPath) ?? "";
      const translated = leafValue(localized, keyPath) ?? "";
      if (placeholders(english).join(",") !== placeholders(translated).join(",")) {
        mismatches.push(keyPath);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it("has no empty strings", () => {
    const empty = leafPaths(localized).filter((p) => !leafValue(localized, p)?.trim());
    expect(empty).toEqual([]);
  });

  it("contains no red-line wording (yield, interest, auction, bid, lottery)", () => {
    const serialized = JSON.stringify(localized);
    expect(serialized).not.toMatch(
      /\b(yield|interest|apy|apr|auction|bid|bidding|lottery|shuffle|raffle|interes|tubo|subasta|loterya|bunutan)\b/i
    );
    expect(serialized).not.toMatch(/سود|منافع|نیلام|قرعہ|لاٹری|بولی/);
    if (locale === "tl") {
      // Arrears in a paluwagan are unpaid contributions, never a loan/debt ("utang").
      expect(serialized).not.toMatch(/\butang\b/i);
    }
  });
});
