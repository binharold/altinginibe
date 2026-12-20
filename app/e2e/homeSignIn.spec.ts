import { expect, test, type Request } from "@playwright/test";
import { actAs, button, openDevnetChain } from "./devnetChain";

/**
 * Signing in on the home screen must not read the whole circle from the chain a second time.
 * The dashboard remounts when the account changes, so state of the earlier account (open
 * dialogs, errors, a payment in progress) never carries over. The circle details themselves do
 * not depend on the account, so the new dashboard reuses the details already on screen.
 *
 * On devnet the "Acting as" choice is the account change (on Sepolia: signing in with a
 * passkey). Personas 8 and 9, a fresh circle; no money moves.
 */
test("switching the account on the home screen reuses the circle on screen instead of reading it again", async ({
  browser,
}) => {
  const chain = await openDevnetChain();
  const context = await browser.newContext();
  const page = await context.newPage();

  await actAs(page, chain.origin, "/create", 8);
  await page.getByLabel("Circle name").fill("Sign-in Circle");
  await page.getByLabel(/Member capacity/).fill("3");
  await page.getByLabel(/Contribution per period/).fill("2");
  await button(page, "Weekly").click();
  await page.getByLabel("Your name", { exact: true }).fill("Nadia");
  await page.getByLabel(/I also save/).check();
  await button(page, "Create circle and get invite link").click();
  const inviteField = page.getByRole("textbox", { name: "Private invite link" });
  await expect(inviteField).toBeVisible();
  const vault = new URL(await inviteField.inputValue()).pathname.split("/").pop()!;

  await page.goto(`${chain.origin}/?circle=${vault}`);
  await expect(page.getByText("Sign-in Circle").first()).toBeVisible();
  await expect(button(page, "Start circle")).toBeVisible();
  await page.waitForLoadState("networkidle");

  // From here on, count the chain reads sent to this circle's vault.
  const vaultReads: string[] = [];
  page.on("request", (req: Request) => {
    if (req.method() !== "POST" || req.url() !== chain.rpcUrl) return;
    let body: unknown;
    try {
      body = JSON.parse(req.postData() ?? "null");
    } catch {
      return;
    }
    for (const call of Array.isArray(body) ? body : [body]) {
      const { method, params } = (call ?? {}) as { method?: string; params?: { request?: Record<string, string> } };
      if (method !== "starknet_call" || !params?.request) continue;
      if (BigInt(params.request.contract_address) === BigInt(vault)) vaultReads.push(params.request.entry_point_selector);
    }
  });
  const settle = async () => {
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1_000);
  };

  // Another account: the circle stays on screen and the organizer's controls are gone, without
  // reading the circle again (before this fix: 50 reads of this vault).
  await page.getByLabel("Acting as").selectOption("9");
  await expect(page.getByLabel("Acting as")).toHaveValue("9");
  await expect(page.getByText("Sign-in Circle").first()).toBeVisible();
  await expect(button(page, "Start circle")).toHaveCount(0);
  await expect(button(page, "Cancel circle")).toHaveCount(0);
  await settle();
  expect(vaultReads).toEqual([]);

  // Back to the organizer: the controls are back, still without a second read.
  await page.getByLabel("Acting as").selectOption("8");
  await expect(button(page, "Start circle")).toBeVisible();
  await expect(button(page, "Cancel circle")).toBeVisible();
  await settle();
  expect(vaultReads).toEqual([]);

  // "Refresh circle" still reads the chain.
  await button(page, "Refresh circle").click();
  await expect(button(page, "Refresh circle")).toBeEnabled();
  await settle();
  expect(vaultReads.length).toBeGreaterThan(0);

  await context.close();
});
