import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const sw = readFileSync(path.resolve(__dirname, "../../../public/sw.js"), "utf8");
const sha256 = (text: string) => `sha256-${createHash("sha256").update(text, "utf8").digest("base64")}`;
const constant = (name: string) => sw.match(new RegExp(`const ${name} = "([^"]+)";`))?.[1];
const inline = (tag: "script" | "style") => {
  const found = sw.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  if (!found) throw new Error(`no inline <${tag}> in sw.js`);
  // The page is a template literal: an interpolation would change the hashed text at runtime.
  expect(found[1]).not.toContain("${");
  expect(found[1]).not.toContain("\\");
  return found[1];
};

describe("offline page (public/sw.js)", () => {
  it("allows exactly its own inline script and style by hash, and nothing else", () => {
    expect(constant("OFFLINE_SCRIPT_HASH")).toBe(sha256(inline("script")));
    expect(constant("OFFLINE_STYLE_HASH")).toBe(sha256(inline("style")));
    expect(sw.match(/<script>/g)).toHaveLength(1);
    expect(sw.match(/<style>/g)).toHaveLength(1);
    expect(sw).toContain(
      "default-src 'none'; script-src '${OFFLINE_SCRIPT_HASH}'; style-src '${OFFLINE_STYLE_HASH}'; frame-ancestors 'none'"
    );
  });

  it("has every text in each app language, and keeps the reload on retry and on reconnect", () => {
    const script = inline("script");
    const texts = JSON.parse(script.match(/^const T=(\{.*?\}\});/)?.[1] ?? "null") as Record<
      string,
      Record<string, string>
    >;
    expect(Object.keys(texts).sort()).toEqual(["en", "tl", "ur"]);
    for (const locale of Object.values(texts)) {
      expect(Object.keys(locale).sort()).toEqual(["body", "retry", "title"]);
      for (const text of Object.values(locale)) expect(text.trim()).not.toBe("");
    }
    // The visible fallback (before the script runs) is the English text.
    expect(sw).toContain(`<h1 id="title">${texts.en.title}</h1>`);
    expect(script).toContain('d.dir=l==="ur"?"rtl":"ltr"');
    // Same alias as src/i18n/config.ts: a Filipino browser gets Tagalog.
    expect(script).toContain(`t==="fil"?"tl":t`);
    expect(script).toContain('getElementById("retry").addEventListener("click",()=>location.reload())');
    expect(script).toContain('addEventListener("online",()=>location.reload())');
  });

  it("gives the retry button a 44 px touch target", () => {
    expect(inline("style")).toMatch(/button\{min-height:44px;/);
  });
});
