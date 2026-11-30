import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import enMessages from "../../../messages/en.json";
import tlMessages from "../../../messages/tl.json";
import urMessages from "../../../messages/ur.json";
import {
  brandFromEnv,
  brandPaletteCss,
  DEFAULT_BRAND_COLOR,
  parseBrandColor,
  parseBrandName,
  withBrandName,
} from "../brand";

describe("white-label brand settings", () => {
  it("keeps the defaults when nothing or something invalid is configured", () => {
    expect(brandFromEnv({})).toEqual({ name: null, color: DEFAULT_BRAND_COLOR });
    expect(brandFromEnv({ NEXT_PUBLIC_BRAND_NAME: "  ", NEXT_PUBLIC_BRAND_COLOR: "teal" })).toEqual(
      { name: null, color: DEFAULT_BRAND_COLOR }
    );
  });

  it("accepts plain names in any script and normalizes spaces", () => {
    expect(parseBrandName("  Family   Pool ")).toBe("Family Pool");
    expect(parseBrandName("Oraan")).toBe("Oraan");
    expect(parseBrandName("بچت کمیٹی")).toBe("بچت کمیٹی");
    expect(parseBrandName("Ma'an & Co.")).toBe("Ma'an & Co.");
    expect(parseBrandName("a".repeat(40))).toBe("a".repeat(40));
  });

  it("rejects names that are too long, look like links, markup or addresses", () => {
    expect(parseBrandName("a".repeat(41))).toBeNull();
    expect(parseBrandName("https://example.com")).toBeNull();
    expect(parseBrandName("<b>Pool</b>")).toBeNull();
    expect(parseBrandName("{brand}")).toBeNull();
    expect(parseBrandName("Pool/Partner")).toBeNull();
    expect(parseBrandName("0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7")).toBeNull();
    expect(parseBrandName("-Pool")).toBeNull();
    expect(parseBrandName(undefined)).toBeNull();
  });

  it("accepts only #rrggbb colours", () => {
    expect(parseBrandColor("#1D4ED8")).toBe("#1d4ed8");
    expect(parseBrandColor(" #1d4ed8 ")).toBe("#1d4ed8");
    for (const bad of ["1d4ed8", "#1d4", "#1d4ed8ff", "red", "#12345g", "#123456;}", ""]) {
      expect(parseBrandColor(bad)).toBe(DEFAULT_BRAND_COLOR);
    }
  });

  it("recolours the teal palette only for a custom colour", () => {
    expect(brandPaletteCss(DEFAULT_BRAND_COLOR)).toBe("");
    expect(brandPaletteCss("#0F766E")).toBe("");
    expect(brandPaletteCss("not-a-colour")).toBe("");
    const css = brandPaletteCss("#1d4ed8");
    expect(css.startsWith(":root:root{")).toBe(true);
    expect(css).toContain("--color-teal-700: #1d4ed8;");
    for (const shade of [50, 100, 200, 300, 400, 500, 600, 800, 900, 950]) {
      expect(css).toContain(`--color-teal-${shade}: color-mix(in oklab, #1d4ed8 `);
    }
    // Every teal shade the app uses is covered.
    const srcDir = path.resolve(__dirname, "../..");
    const used = new Set<string>();
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "__tests__") walk(full);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          for (const m of fs.readFileSync(full, "utf8").matchAll(/teal-(\d+)/g)) used.add(m[1]);
        }
      }
    };
    walk(srcDir);
    expect(used.size).toBeGreaterThan(0);
    for (const shade of used) expect(css).toContain(`--color-teal-${shade}:`);
  });

  it("puts the partner name into the product-name messages only", () => {
    const branded = withBrandName(enMessages, "Oraan Circles");
    expect(branded.meta.title).toBe("Oraan Circles");
    expect(branded.nav.brand).toBe("Oraan Circles");
    expect(branded.nav.home).toBe(enMessages.nav.home);
    expect(branded.meta.description).toBe(enMessages.meta.description);
    expect(enMessages.nav.brand).toBe("Savings Circle");
    expect(withBrandName(enMessages, null)).toBe(enMessages);
  });

  it("names the product through {brand} instead of a fixed name in every locale", () => {
    for (const messages of [enMessages, urMessages, tlMessages]) {
      expect(messages.blocked.body).toContain("{brand}");
      expect(messages.join.unverifiedVaultBody).toContain("{brand}");
      expect(JSON.stringify(messages)).not.toContain("Savings Circle factory");
    }
  });
});
