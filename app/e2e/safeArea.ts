import { expect, type Page } from "@playwright/test";
import path from "path";

// iPhone 14/15-sized portrait viewport with its status-bar/notch and home-indicator insets.
export const IPHONE = { width: 390, height: 844, top: 47, bottom: 34 };

/**
 * Emulates iOS safe-area insets in Chromium (CDP Emulation.setSafeAreaInsetsOverride feeds the
 * real env(safe-area-inset-*) values) and checks that the header clears the notch and that the
 * last action on the home screen, scrolled to the end, is not covered by the fixed bottom nav.
 * This is an emulation only; it is not a real-device result.
 */
export async function checkSafeAreaLayout(page: Page, screenshotName?: string) {
  await page.setViewportSize({ width: IPHONE.width, height: IPHONE.height });
  const header = page.locator("header").first();
  const nav = page.locator("nav.bottom-nav");
  const main = page.locator("main");

  // Without insets (desktop, Android) the shell adds no extra padding.
  await expect(header).toHaveCSS("padding-top", "0px");
  await expect(nav).toHaveCSS("padding-bottom", "0px");

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { top: IPHONE.top, bottom: IPHONE.bottom },
  });
  await expect(header).toHaveCSS("padding-top", `${IPHONE.top}px`);
  await expect(nav).toHaveCSS("padding-bottom", `${IPHONE.bottom}px`);

  const brand = header.getByRole("link").first();
  expect((await brand.boundingBox())!.y).toBeGreaterThanOrEqual(IPHONE.top);
  for (const link of await nav.getByRole("link").all()) {
    const box = (await link.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(IPHONE.height - IPHONE.bottom + 0.5);
  }

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const navBox = (await nav.boundingBox())!;
  // Home gating (R4-01/R4-02) can leave a screen with no action at all, e.g. the organizer
  // of an Active circle before the round opens; then only the content check below applies.
  const actions = main.locator("button:visible, a[href]:visible");
  if ((await actions.count()) > 0) {
    const last = actions.last();
    await expect(last).toBeInViewport();
    const lastBox = (await last.boundingBox())!;
    expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(navBox.y);
  }
  // The last content block (not only the last control) must also end above the nav.
  const tail = (await main.evaluate((el) => {
    let node: Element = el;
    while (node.lastElementChild) node = node.lastElementChild;
    const r = node.getBoundingClientRect();
    return r.bottom;
  }));
  expect(tail).toBeLessThanOrEqual(navBox.y);

  if (screenshotName) {
    await page.screenshot({
      path: path.resolve(__dirname, "../../docs/assets", screenshotName),
    });
  }
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: {} });
  await cdp.detach();
}
