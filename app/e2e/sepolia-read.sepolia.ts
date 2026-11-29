import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * Read-only check of the Sepolia circles (docs/STATUS.md) in a real Chromium at a
 * phone viewport. Opt-in: npx playwright test -c playwright.sepolia.config.ts
 * No wallet is connected; nothing is signed or sent.
 */

const CIRCLES = {
  forming: "0x56197a2e8e4341bf5cdba19280977b8a975f82838f11a7b9f55a089696d3096",
  active: "0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a",
  e2e: "0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55",
} as const;

// E2E vault deadlines recorded by scripts/sepolia-e2e.sh (docs/STATUS.md).
const E2E_DEADLINES = [1796017321, 1796622121];

const ASSETS = path.resolve(__dirname, "../../docs/assets/sepolia");

function localDay(unixSeconds: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "short", day: "numeric" })
    .format(new Date(unixSeconds * 1000));
}

function localDateTime(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(instant);
}

async function openCircle(page: Page, vault: string): Promise<string> {
  await page.goto(`/?circle=${vault}`);
  const summary = page.getByText(/^Circle 0x[0-9a-f]{4}…[0-9a-f]{4} · /);
  await expect(summary).toBeVisible();
  // Scoped to <main>: Next.js adds an empty role=alert route announcer outside it.
  await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
  return (await summary.innerText()).trim();
}

/** "Due in your local time" must be the same instant as "Circle time" (UTC), in the browser zone. */
async function expectLocalDueMatchesUtc(page: Page, timeZone: string): Promise<void> {
  const main = await page.locator("main").innerText();
  const utc = /Circle time: (.+ UTC)/.exec(main)?.[1];
  const local = /Due in your local time: (.+)/.exec(main)?.[1]?.trim();
  expect(utc, "circle time line").toBeTruthy();
  expect(local, "local due line").toBeTruthy();
  const instant = new Date(utc!.replace(/,(?= \d{1,2}:)/, "").replace(" UTC", " GMT"));
  expect(Number.isNaN(instant.getTime())).toBe(false);
  expect(local).toBe(localDateTime(instant, timeZone));
}

for (const timeZone of ["Europe/Istanbul", "America/Mexico_City"] as const) {
  test.describe(`Sepolia home screen in ${timeZone}`, () => {
    test.use({ timezoneId: timeZone, locale: "en-US" });

    test("browser reports the emulated zone", async ({ page }) => {
      await page.goto("/");
      expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe(timeZone);
    });

    test("forming demo circle", async ({ page }) => {
      const summary = await openCircle(page, CIRCLES.forming);
      expect(summary).toContain("1 member · 50 USDC/month");
      await expect(page.getByText("1 of 4 capacity")).toBeVisible();
      await expect(page.getByText(/Forming/).first()).toBeVisible();
      if (timeZone === "Europe/Istanbul") {
        await page.screenshot({ path: path.join(ASSETS, "home-forming-istanbul.png") });
      }
    });

    test("active demo circle", async ({ page }) => {
      const summary = await openCircle(page, CIRCLES.active);
      expect(summary).toContain("2 members · 25 USDC/week");
      await expect(page.getByText(/^Round \d of 2$/)).toBeVisible();
      await expect(page.getByText(/\d of 1 payers paid/)).toBeVisible();
      await expect(page.getByText(/^Payout #1 · /)).toBeVisible();
      await expect(page.getByText(/^Payout #2 · /)).toBeVisible();
      await expectLocalDueMatchesUtc(page, timeZone);
      if (timeZone === "Europe/Istanbul") {
        await page.screenshot({ path: path.join(ASSETS, "home-active-istanbul.png"), fullPage: true });
      }
    });

    test("on-chain E2E circle", async ({ page }) => {
      const summary = await openCircle(page, CIRCLES.e2e);
      expect(summary).toContain("2 members · 10 USDC/week");
      await expect(page.getByText(/\d of 1 payers paid/)).toBeVisible();
      // Payout dates are contract instants rendered in the browser's zone: round 1 is
      // 2026-11-30 05:42 UTC, i.e. Nov 30 in Istanbul but Nov 29 in Mexico City.
      for (const [i, deadline] of E2E_DEADLINES.entries()) {
        await expect(page.getByText(`Payout #${i + 1} · ${localDay(deadline, timeZone)}`)).toBeVisible();
      }
      await expectLocalDueMatchesUtc(page, timeZone);
      if (timeZone === "America/Mexico_City") {
        await page.screenshot({ path: path.join(ASSETS, "home-e2e-mexico-city.png"), fullPage: true });
      }
    });
  });
}
