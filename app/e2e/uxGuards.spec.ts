import { expect, test, type Page } from "@playwright/test";
import { actAs, button, openDevnetChain } from "./devnetChain";

/**
 * Phone and keyboard guards on the public flows (devnet test wallet; no money moves). Each test
 * makes its own circle. Personas: 6 and 7 (rotating circle), 3 and 4 (savings circle).
 *
 * - A second tap on "Join" while the home screen was still loading sent the join request again
 *   and showed an error, although the first request had worked.
 * - A double tap on "Leave the circle" in a savings circle left the circle: the confirm button
 *   appeared under the finger, and there was no way back from the confirm step.
 * - Opening the leave confirmation or the "Cancel circle" dialog dropped keyboard focus to the
 *   page, so Escape did nothing and screen readers were not told what opened.
 * - The Weekly/Monthly choice was shown by colour only.
 */
const PHONE = { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true };

const pressed = (group: ReturnType<Page["getByRole"]>, name: string) =>
  group.getByRole("button", { name, exact: true });

async function noToasts(page: Page) {
  // Confirmed-transaction toasts sit above the bottom nav for 4 s and would catch a tap.
  await expect(page.getByRole("status").filter({ hasText: /Transaction confirmed|Submitting/ })).toHaveCount(0, {
    timeout: 20_000,
  });
}

test("join stays busy until the home screen opens, and confirmations keep keyboard focus", async ({ browser }) => {
  const chain = await openDevnetChain();
  const memberAddress = chain.wallet.personas[7].address;

  // --- organizer creates a circle; the period choice is announced, the language picker is big enough
  const orgContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const org = await orgContext.newPage();
  await actAs(org, chain.origin, "/create", 6);
  const language = await org.getByRole("combobox", { name: "Language" }).boundingBox();
  expect(language!.height).toBeGreaterThanOrEqual(42);
  await org.getByLabel("Circle name").fill("Guard Circle");
  await org.getByLabel(/Member capacity/).fill("3");
  await org.getByLabel(/Contribution per period/).fill("2");
  const period = org.getByRole("group", { name: "Contribution schedule" });
  await expect(pressed(period, "Monthly")).toHaveAttribute("aria-pressed", "true");
  await button(org, "Weekly").click();
  await expect(pressed(period, "Weekly")).toHaveAttribute("aria-pressed", "true");
  await expect(pressed(period, "Monthly")).toHaveAttribute("aria-pressed", "false");
  await org.getByLabel("Your name", { exact: true }).fill("Mona");
  await button(org, "Create circle and get invite link").click();
  const invite = await org.getByRole("textbox", { name: "Private invite link" }).inputValue();
  const vault = new URL(invite).pathname.split("/").pop()!;

  // --- member joins on a phone while the home screen loads slowly
  const memberContext = await browser.newContext({ ...PHONE });
  const member = await memberContext.newPage();
  await member.goto(invite);
  await member.getByLabel("Acting as").selectOption("7");
  await expect(member.getByLabel("Acting as")).toHaveValue("7");
  await member.getByLabel("Your name in this circle").fill("Pavel");
  let releaseHome!: () => void;
  const homeHeld = new Promise<void>((resolve) => (releaseHome = resolve));
  let homeRequested!: () => void;
  const homeRequest = new Promise<void>((resolve) => (homeRequested = resolve));
  // Only the home screen of this circle (not a prefetch of the plain "/" nav link).
  await member.route((url) => url.pathname === "/" && url.searchParams.has("circle"), async (route) => {
    homeRequested();
    await homeHeld;
    await route.continue();
  });
  const join = member.locator("form").getByRole("button", { name: /Join with the local test wallet|Submitting request/ });
  await join.click();
  // The request went through and the app asked for the home screen, which has not arrived yet.
  await homeRequest;
  expect(BigInt((await chain.view(vault, "is_pending", [memberAddress]))[0])).toBe(BigInt(1));
  await member.waitForTimeout(500);
  await expect(member).toHaveURL(/\/join\//);
  // No second request possible while the home screen loads.
  await expect(join).toBeDisabled();
  await expect(join).toHaveText("Submitting request...");
  releaseHome();
  await expect(member).toHaveURL(/\/\?circle=/);
  await expect(member.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);

  // --- member: the leave confirmation takes keyboard focus and gives it back
  await member.setViewportSize({ width: 1280, height: 800 });
  const leave = button(member, "Leave circle");
  await leave.focus();
  await member.keyboard.press("Enter");
  await expect(member.getByRole("heading", { name: "Confirm leaving this circle" })).toBeFocused();
  await button(member, "Stay in circle").focus();
  await member.keyboard.press("Enter");
  await expect(leave).toBeFocused();
  expect(BigInt((await chain.view(vault, "is_pending", [memberAddress]))[0])).toBe(BigInt(1));

  // --- organizer: the "Cancel circle" dialog takes focus, Escape closes it, focus returns
  await org.getByRole("link", { name: "Go to circle dashboard" }).click();
  const cancel = button(org, "Cancel circle");
  await cancel.focus();
  await org.keyboard.press("Enter");
  await expect(button(org, "Keep circle")).toBeFocused();
  await org.keyboard.press("Escape");
  await expect(org.getByRole("alertdialog")).toHaveCount(0);
  await expect(cancel).toBeFocused();
  const [phase] = await chain.view(vault, "phase");
  expect(BigInt(phase)).toBe(BigInt(0)); // still Forming

  await orgContext.close();
  await memberContext.close();
});

test("a double tap on leave in a savings circle does not leave, and the member can step back", async ({ browser }) => {
  const chain = await openDevnetChain();
  const memberAddress = chain.wallet.personas[4].address;

  const orgContext = await browser.newContext({ ...PHONE });
  const org = await orgContext.newPage();
  await actAs(org, chain.origin, "/create", 3);
  await org.getByTestId("circle-type-savings").click();
  await org.getByLabel("Circle name").fill("Tap Savings");
  await org.getByLabel("Your name", { exact: true }).fill("Hana");
  await org.getByLabel(/Member capacity/).fill("2");
  await org.getByLabel(/Contribution per period/).fill("2");
  const period = org.getByRole("group", { name: "Contribution schedule" });
  await button(org, "Weekly").click();
  await expect(pressed(period, "Weekly")).toHaveAttribute("aria-pressed", "true");
  await org.getByLabel("Number of payments").fill("2");
  await org.getByLabel(/Unlock: days after/).fill("1");
  await button(org, "Create savings circle").click();
  const invite = await org.getByRole("textbox", { name: "Private invite link" }).inputValue();
  const vault = new URL(invite).pathname.split("/").pop()!;

  const memberContext = await browser.newContext({ ...PHONE });
  const member = await memberContext.newPage();
  await member.goto(invite);
  await member.getByLabel("Acting as").selectOption("4");
  await expect(member.getByLabel("Acting as")).toHaveValue("4");
  await member.getByLabel("Your name in this circle").fill("Omar");
  await button(member, "Join with the local test wallet").click();
  await expect(member.getByTestId("savings-dashboard")).toBeVisible();
  expect(BigInt((await chain.view(vault, "is_pending", [memberAddress]))[0])).toBe(BigInt(1));
  await noToasts(member);

  // Double tap on the same spot: the second tap lands on "Stay in circle", not on the confirm.
  const leave = button(member, "Leave the circle");
  await leave.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = (await leave.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await member.touchscreen.tap(x, y);
  await expect(button(member, "Yes, leave")).toBeVisible();
  await member.touchscreen.tap(x, y);
  await expect(leave).toBeVisible();
  await expect(button(member, "Yes, leave")).toHaveCount(0);
  await member.waitForTimeout(3_000);
  expect(BigInt((await chain.view(vault, "is_pending", [memberAddress]))[0])).toBe(BigInt(1));

  // Opening the confirm step focuses the safe choice; stepping back returns focus.
  await leave.click();
  await expect(button(member, "Stay in circle")).toBeFocused();
  await button(member, "Stay in circle").click();
  await expect(leave).toBeFocused();

  // Leaving on purpose still works.
  await leave.click();
  await button(member, "Yes, leave").click();
  await expect.poll(async () => BigInt((await chain.view(vault, "is_pending", [memberAddress]))[0])).toBe(BigInt(0));

  await orgContext.close();
  await memberContext.close();
});
