// White-label settings (StarkWare RFP: "your users, your brand, your home license untouched").
// A partner runs its own deployment of this app with its own name and colour. Nothing else
// changes: the same contracts, red lines, invite-only flow and country blocking apply, and the
// partner never holds the pooled money. Guide: docs/WHITE_LABEL.md.

/** Tailwind teal-700, the default brand colour. */
export const DEFAULT_BRAND_COLOR = "#0f766e";

const MAX_BRAND_NAME_LENGTH = 40;
// Letters and marks of any script, digits, spaces and a few punctuation marks. No URLs,
// markup, braces or contract-address-looking values.
const BRAND_NAME_RE = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .'&-]*$/u;
const BRAND_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export type Brand = {
  /** Partner name, or null to use the default localized name (messages nav.brand). */
  name: string | null;
  /** Primary colour as #rrggbb. */
  color: string;
};

type BrandEnv = {
  NEXT_PUBLIC_BRAND_NAME?: string;
  NEXT_PUBLIC_BRAND_COLOR?: string;
};

export function parseBrandName(raw: string | undefined): string | null {
  const name = raw?.trim().replace(/\s+/g, " ") ?? "";
  if (name.length === 0 || name.length > MAX_BRAND_NAME_LENGTH) return null;
  if (!BRAND_NAME_RE.test(name)) return null;
  if (/^0x[0-9a-f]+$/i.test(name.replace(/\s/g, ""))) return null;
  return name;
}

export function parseBrandColor(raw: string | undefined): string {
  const color = raw?.trim() ?? "";
  return BRAND_COLOR_RE.test(color) ? color.toLowerCase() : DEFAULT_BRAND_COLOR;
}

export function brandFromEnv(env: BrandEnv): Brand {
  return {
    name: parseBrandName(env.NEXT_PUBLIC_BRAND_NAME),
    color: parseBrandColor(env.NEXT_PUBLIC_BRAND_COLOR),
  };
}

// Literal process.env access so Next.js inlines the values into the browser bundle.
export const BRAND: Brand = brandFromEnv({
  NEXT_PUBLIC_BRAND_NAME: process.env.NEXT_PUBLIC_BRAND_NAME,
  NEXT_PUBLIC_BRAND_COLOR: process.env.NEXT_PUBLIC_BRAND_COLOR,
});

type MessageTree = { [key: string]: string | MessageTree };

/**
 * Messages with the partner name as the product name (meta.title and nav.brand). Every
 * other string that names the product takes it from nav.brand via a {brand} argument.
 */
export function withBrandName<T extends MessageTree>(messages: T, name: string | null): T {
  if (!name) return messages;
  const result: MessageTree = { ...messages };
  if (typeof messages.meta === "object") result.meta = { ...messages.meta, title: name };
  if (typeof messages.nav === "object") result.nav = { ...messages.nav, brand: name };
  return result as T;
}

// The app's accent is Tailwind's teal palette. A partner colour becomes teal-700 and the other
// shades are mixed from it, so every existing teal class follows the brand.
const SHADES: ReadonlyArray<[shade: number, mix: string]> = [
  [50, "6%, white"],
  [100, "12%, white"],
  [200, "24%, white"],
  [300, "40%, white"],
  [400, "58%, white"],
  [500, "74%, white"],
  [600, "88%, white"],
  [800, "80%, black"],
  [900, "64%, black"],
  [950, "46%, black"],
];

/** CSS that recolours the teal palette, or "" for the default colour (no change at all). */
export function brandPaletteCss(color: string): string {
  if (!BRAND_COLOR_RE.test(color) || color.toLowerCase() === DEFAULT_BRAND_COLOR) return "";
  const c = color.toLowerCase();
  const lines = [`--color-teal-700: ${c};`];
  for (const [shade, mix] of SHADES) {
    lines.push(`--color-teal-${shade}: color-mix(in oklab, ${c} ${mix});`);
  }
  return `:root:root{${lines.join("")}}`;
}
