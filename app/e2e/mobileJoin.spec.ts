import { expect, test, type Page } from "@playwright/test";
import { RpcProvider } from "starknet";
import { assertChainIdAllowed } from "../src/lib/contract/network";
import { connectDevnetWallet } from "../src/lib/wallets/devnetWallet";

/**
 * Phone-sized invite and join (devnet test wallet, no money moves). Personas 8 and 9 are used
 * only here; circle.spec.ts and ramps.spec.ts use 0-2, the private suite 3-7.
 *
 * Checks the points where a member got stuck on a phone:
 * - the "Copy link" button did nothing when the clipboard was not available;
 * - the join button stayed greyed out with no reason until a name was typed;
 * - the keyboard's Go key did nothing;
 * - a member who opened the invite again had to type a name to reach their circle.
 */
const PHONE = { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true };

test("a member joins from a phone, and opening the invite again leads straight to the circle", async ({
  browser,
}) => {
  const rpcUrl = process.env.NEXT_PUBLIC_STARKNET_RPC_URL!;
  expect(new URL(rpcUrl).hostname).toBe("127.0.0.1");
  const rpc = new RpcProvider({ nodeUrl: rpcUrl });
  assertChainIdAllowed("devnet", await rpc.getChainId());
  const origin = `http://127.0.0.1:${process.env.APP_PORT}`;
  const memberAddress = (await connectDevnetWallet({ network: "devnet", rpcUrl })).personas[9].address;
  const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
  const view = (contractAddress: string, entrypoint: string, calldata: string[] = []) =>
    rpc.callContract({ contractAddress, entrypoint, calldata }, "latest");

  // --- organizer creates the circle on a phone and copies the invite link
  const organizerContext = await browser.newContext({ ...PHONE });
  await organizerContext.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  const organizer = await organizerContext.newPage();
  await organizer.goto(origin + "/create");
  await organizer.getByLabel("Acting as").selectOption("8");
  await expect(organizer.getByLabel("Acting as")).toHaveValue("8");
  await organizer.getByLabel("Circle name").fill("Market Circle");
  await organizer.getByLabel(/Member capacity/).fill("3");
  await organizer.getByLabel(/Contribution per period/).fill("2");
  await button(organizer, "Weekly").click();
  await organizer.getByLabel("Your name", { exact: true }).fill("Nadia");
  await organizer.getByLabel(/I also save/).check();
  await button(organizer, "Create circle and get invite link").click();
  const inviteField = organizer.getByRole("textbox", { name: "Private invite link" });
  await expect(inviteField).toBeVisible();
  const invite = await inviteField.inputValue();
  const vault = new URL(invite).pathname.split("/").pop()!;
  await button(organizer, "Copy link").click();
  await expect(button(organizer, "Copied!")).toBeVisible();
  expect(await organizer.evaluate(() => navigator.clipboard.readText())).toBe(invite);
  await expectNoSideScroll(organizer);

  // Without any clipboard (some in-app browsers): the link is selected and the user is told
  // to copy it by hand, instead of the button doing nothing.
  const noClipboard = await organizerContext.newPage();
  await noClipboard.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    document.execCommand = () => false;
  });
  await noClipboard.goto(organizer.url());
  await button(noClipboard, "Copy link").click();
  await expect(noClipboard.getByText("Could not copy automatically. Press and hold the link to copy it.")).toBeVisible();
  await expect(button(noClipboard, "Copy link")).toBeVisible();
  const selected = await noClipboard.evaluate(() => {
    const el = document.activeElement as HTMLInputElement | null;
    return el && el.selectionStart !== null && el.selectionEnd !== null
      ? el.value.slice(el.selectionStart, el.selectionEnd)
      : "";
  });
  expect(selected).toBe(invite);

  // --- member joins on a phone
  const memberContext = await browser.newContext({ ...PHONE });
  const member = await memberContext.newPage();
  await member.goto(invite);
  await member.getByLabel("Acting as").selectOption("9");
  await expect(member.getByLabel("Acting as")).toHaveValue("9");
  const nameField = member.getByLabel("Your name in this circle");
  await expect(nameField).toBeVisible();
  await expectNoSideScroll(member);

  // No name yet: the button says why instead of staying greyed out, and nothing is sent.
  const join = button(member, "Join with the local test wallet");
  await expect(join).toBeEnabled();
  await join.click();
  // (Next.js keeps its own empty role="alert" route announcer on every page.)
  const nameAlert = member.getByRole("alert").filter({ hasText: "Enter your name in this circle to join." });
  await expect(nameAlert).toBeVisible();
  await expect(nameField).toBeFocused();
  await expect(nameField).toHaveAttribute("aria-invalid", "true");
  await expect(member).toHaveURL(/\/join\//);
  expect(BigInt((await view(vault, "is_pending", [memberAddress]))[0])).toBe(BigInt(0));

  // The keyboard's Go key submits the form.
  await nameField.fill("Ravi");
  await expect(nameAlert).toHaveCount(0);
  await nameField.press("Enter");
  await expect(member).toHaveURL(/\/\?circle=/);
  await expect(member.getByText("Market Circle", { exact: false }).first()).toBeVisible();
  expect(BigInt((await view(vault, "is_pending", [memberAddress]))[0])).toBe(BigInt(1));

  // --- the member opens the invite link again: no name, straight to the circle, nothing sent
  const blockBefore = await rpc.getBlockNumber();
  await member.goto(invite);
  await expect(member.getByText("You are already in this circle.")).toBeVisible();
  await expect(member.getByLabel("Your name in this circle")).toHaveCount(0);
  await member.getByRole("link", { name: "Go to circle dashboard" }).click();
  await expect(member).toHaveURL(new RegExp(`/\\?circle=${vault}`));

  expect(await rpc.getBlockNumber()).toBe(blockBefore);
  expect(BigInt((await view(vault, "is_pending", [memberAddress]))[0])).toBe(BigInt(1));

  await organizerContext.close();
  await memberContext.close();
});

async function expectNoSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("the create page renders without a hydration mismatch in a phone's own time zone", async ({ browser }) => {
  const origin = `http://127.0.0.1:${process.env.APP_PORT}`;
  // The server renders in UTC; a phone elsewhere must not get a server/client text mismatch.
  const context = await browser.newContext({ ...PHONE, timezoneId: "Asia/Karachi" });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (err) => problems.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(msg.text());
  });
  await page.goto(origin + "/create");
  await expect(page.getByLabel("Circle home timezone")).toHaveValue("Asia/Karachi");
  expect(problems.filter((p) => /hydrat|did(?:n't| not) match/i.test(p))).toEqual([]);
  await context.close();
});
