import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BrandMark, IconCoins, IconRefresh, IconShield } from "../../components/Icons";
import { CardSkeleton, HomeSkeleton, StatsSkeleton } from "../../components/Skeletons";
import { circleService, listLocalMockCircles } from "../mock";

const SRC = path.join(__dirname, "..", "..");
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf8");

describe("modern UI/UX redesign guards", () => {
  it("renders custom SVG brand mark and icons with aria-hidden so button accessible names stay exact", () => {
    for (const Icon of [BrandMark, IconCoins, IconRefresh, IconShield]) {
      const html = renderToStaticMarkup(createElement(Icon));
      expect(html).toContain("<svg");
      expect(html).toContain('aria-hidden="true"');
    }
  });

  it("renders accessible status skeletons with screen-reader loading labels", () => {
    const home = renderToStaticMarkup(createElement(HomeSkeleton, { label: "Loading circle..." }));
    expect(home).toContain('role="status"');
    expect(home).toContain("Loading circle...");
    expect(home).toContain("skeleton-shimmer");

    const card = renderToStaticMarkup(createElement(CardSkeleton, { label: "Loading...", rows: 2 }));
    expect(card).toContain('role="status"');
    expect(card).toContain("Loading...");

    const stats = renderToStaticMarkup(createElement(StatsSkeleton, { label: "Loading stats..." }));
    expect(stats).toContain('role="status"');
    expect(stats).toContain("Loading stats...");
  });

  it("keeps CircleSwitcher strictly device-local with zero server/API calls (Red Line 4)", () => {
    const src = read("components/CircleSwitcher.tsx");
    expect(src).not.toContain("fetch(");
    expect(src).not.toContain("/api/");
    expect(src).not.toContain("@/lib/mock");
    expect(src).toContain("listKnownCirclesOnDevice");
    const servicesSrc = read("lib/services.ts");
    expect(servicesSrc).toContain("readKnownVaultsForConfig");
  });

  it("lists locally stored mock circles without leaking invite codes", () => {
    circleService.reset();
    const circles = listLocalMockCircles();
    expect(circles.length).toBeGreaterThanOrEqual(1);
    expect(circles[0]).toMatchObject({ name: "Our circle", phase: "Active" });
    expect("inviteCode" in circles[0]).toBe(false);
  });

  it("formats stats counts using the active locale instead of hardcoded en-US", () => {
    const statsSrc = read("app/stats/page.tsx");
    expect(statsSrc).toContain("new Intl.NumberFormat(locale)");
    expect(statsSrc).not.toContain('new Intl.NumberFormat("en-US")');
  });

  it("keeps WalletBar free of the dead disabled email placeholder button", () => {
    const walletSrc = read("components/WalletBar.tsx");
    expect(walletSrc).not.toContain("emailComingSoon");
  });

  it("preserves safe-area header and bottom-nav CSS contracts", () => {
    const shell = read("components/AppShell.tsx");
    expect(shell).toMatch(/<header className="safe-top\b/);
    expect(shell).toMatch(/className="bottom-nav\b/);
    // No pt-* directly on <header> or pb-* directly on <nav className="bottom-nav">
    const headerTag = shell.match(/<header[^>]*>/)?.[0] ?? "";
    const navTag = shell.match(/<nav[\s\S]*?>/)?.[0] ?? "";
    expect(headerTag).not.toMatch(/\bpt-/);
    expect(navTag).not.toMatch(/\bpb-/);
  });
});
