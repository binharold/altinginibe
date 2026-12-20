/**
 * Invite links opened on a phone in the passkey build (Starkzap, as on Sepolia), run in this
 * suite because it is the one that builds the app in that mode (see strk20Proxy.mjs). The
 * organizer acts from this test process on devnet; no wallet signs in the browser and no money
 * moves.
 *
 * - Inside a chat or social app's built-in browser the member is told to open the invite in the
 *   phone's own browser, and can copy the full link (with its #t= code) in one tap.
 * - When passkey sign-in does not finish, the member is told to tap the sign-in button again,
 *   and nothing is sent on-chain.
 */
import { expect, test, type Browser } from "@playwright/test";
import { RpcProvider } from "starknet";
import { readChainConfig, type ChainConfig } from "../../src/lib/chain/config";
import { MemoryInviteKeyring } from "../../src/lib/chain/keyring";
import { createGuardedChainRpc } from "../../src/lib/chain/rpc";
import { StarknetCircleService } from "../../src/lib/chain/starknetCircleService";
import { HttpMetadataClient } from "../../src/lib/metadata/client";
import { connectDevnetWallet } from "../../src/lib/wallets/devnetWallet";

const DAY = 86_400;
const PHONE = { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true };
/** Instagram's in-app browser on an iPhone (synthetic, shape of the real user agent). */
const INSTAGRAM_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.0.0.0 (iPhone15,2; iOS 17_5; en_US; en; scale=3.00; 1179x2556)";
/** Chrome on Android (no in-app browser). */
const CHROME_ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

test("an invite opened in an in-app browser explains how to continue, and a passkey sign-in that does not finish can be retried", async ({
  browser,
}) => {
  const origin = `http://127.0.0.1:${env("APP_PORT")}`;
  const devnetRpcUrl = env("PRIVATE_E2E_DEVNET_RPC_URL");
  const appConfig = readChainConfig(process.env) as ChainConfig;
  expect(appConfig.network).toBe("sepolia");
  const config: ChainConfig = { ...appConfig, rpcUrl: devnetRpcUrl };
  const devnet = await connectDevnetWallet({ network: "devnet", rpcUrl: devnetRpcUrl });
  const provider = new RpcProvider({ nodeUrl: devnetRpcUrl });
  // Persona 3 is the organizer of the private journey too; a second circle does not disturb it.
  const organizer = devnet.signerFor(3);
  const service = new StarknetCircleService({
    config,
    rpc: createGuardedChainRpc(config),
    getSigner: () => organizer,
    metadata: new HttpMetadataClient(origin),
    keyring: new MemoryInviteKeyring(),
  });
  const chainNow = await service.getChainTime();
  const created = await service.createCircle(
    {
      name: "Tuesday Circle",
      memberCapacity: 3,
      contributionUsdc: "2",
      periodKind: "Weekly",
      homeTimezone: "UTC",
      firstDeadlineDate: new Date((chainNow + 2 * DAY) * 1000).toISOString().slice(0, 10),
      localTime: "12:00",
      plannedStartAt: 0,
      memberNames: ["Organizer"],
      organizerDisplayName: "Tomas",
    },
    organizer.address
  );
  const vault = created.circle.vaultAddress;
  const invite = service.buildInviteUrl(vault, created.circle.inviteCode, origin);

  // --- in Instagram's browser: the hint, and one tap copies the whole link
  const inApp = await openInvite(browser, invite, INSTAGRAM_IPHONE, origin);
  const hint = inApp.page.getByTestId("in-app-browser-hint");
  await expect(hint).toBeVisible();
  await expect(hint).toContainText("Open this invite in your phone's browser");
  await hint.getByRole("button", { name: "Copy invite link" }).click();
  await expect(hint.getByRole("button", { name: "Copied! Now paste it into your browser." })).toBeVisible();
  expect(await inApp.page.evaluate(() => navigator.clipboard.readText())).toBe(invite);
  // The hint never blocks: the passkey button stays usable.
  await expect(inApp.page.getByRole("button", { name: "Request to join with passkey" })).toBeEnabled();
  await expectNoSideScroll(inApp.page);
  await inApp.context.close();

  // --- in the phone's own browser: no hint
  const chrome = await openInvite(browser, invite, CHROME_ANDROID, origin);
  await expect(chrome.page.getByLabel("Your name in this circle")).toBeVisible();
  await expect(chrome.page.getByTestId("in-app-browser-hint")).toHaveCount(0);

  // --- passkey sign-in that does not finish (here the controller refuses the local http RPC)
  const blockBefore = await provider.getBlockNumber();
  await chrome.page.getByLabel("Your name in this circle").fill("Lena");
  await chrome.page.getByRole("button", { name: "Request to join with passkey" }).click();
  await expect(chrome.page.getByRole("alert").filter({ hasText: "Sign in to request to join." })).toBeVisible();
  await expect(
    chrome.page.getByText(
      "Passkey sign-in did not finish, so the app is read-only for now. Tap “Sign in with passkey” to try again."
    )
  ).toBeVisible();
  await expect(chrome.page.getByRole("button", { name: "Sign in with passkey" })).toBeEnabled();
  await expect(chrome.page).toHaveURL(/\/join\//);
  expect(await provider.getBlockNumber()).toBe(blockBefore);
  await chrome.context.close();
});

async function openInvite(browser: Browser, invite: string, userAgent: string, origin: string) {
  const context = await browser.newContext({ ...PHONE, userAgent });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  const page = await context.newPage();
  await page.goto(invite);
  await expect(page.getByText("Tuesday Circle").first()).toBeVisible();
  return { context, page };
}

async function expectNoSideScroll(page: import("@playwright/test").Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}
