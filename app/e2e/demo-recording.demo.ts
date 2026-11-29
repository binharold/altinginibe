import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { RpcProvider, uint256 } from "starknet";
import { decodeRoundInfo } from "../src/lib/chain/codec";
import { assertChainIdAllowed } from "../src/lib/contract/network";
import { buildMintCall, connectDevnetWallet } from "../src/lib/wallets/devnetWallet";

test("record silent mobile demo following DEMO_SCRIPT scenes on local devnet", async ({ page }) => {
  const videoStartMs = Date.now();
  const sceneMarks: Array<{ scene: number; startSec: number }> = [];
  const markScene = (scene: number) => {
    sceneMarks.push({ scene, startSec: Number(((Date.now() - videoStartMs) / 1000).toFixed(3)) });
  };

  const rpcUrl = process.env.NEXT_PUBLIC_STARKNET_RPC_URL!;
  const token = process.env.NEXT_PUBLIC_USDC_TOKEN_ADDRESS!;
  expect(new URL(rpcUrl).hostname).toBe("127.0.0.1");
  expect(process.env.NEXT_PUBLIC_STARKNET_NETWORK).toBe("devnet");

  const rpc = new RpcProvider({ nodeUrl: rpcUrl });
  assertChainIdAllowed("devnet", await rpc.getChainId());
  const wallet = await connectDevnetWallet({ network: "devnet", rpcUrl });
  const addresses = wallet.personas.slice(0, 3).map(p => p.address);
  const contribution = BigInt(50_000_000); // 50 MockUSDC (6 decimals)
  const pot = contribution * BigInt(2); // Two non-recipient payers in a 3-member circle

  const view = (contractAddress: string, entrypoint: string, calldata: string[] = []) =>
    rpc.callContract({ contractAddress, entrypoint, calldata }, "latest");

  async function balance(address: string) {
    const [low, high] = await view(token, "balance_of", [address]);
    return uint256.uint256ToBN({ low, high });
  }

  // Ensure the first three devnet personas have enough MockUSDC even if demo-seed was skipped.
  const mints = [];
  for (const address of addresses) {
    if (await balance(address) < pot) {
      mints.push(buildMintCall(token, address, BigInt(1_000_000_000)));
    }
  }
  if (mints.length) {
    const tx = await wallet.signerFor(0).execute(mints);
    await rpc.waitForTransaction(tx.transactionHash);
  }

  const origin = `http://127.0.0.1:${process.env.APP_PORT}`;
  const button = (p: Page, name: string | RegExp) => p.getByRole("button", { name, exact: true });
  const row = (p: Page, name: string) => p.getByRole("listitem").filter({ hasText: name });
  const pause = (ms: number) => page.waitForTimeout(ms);

  // Scene 1: Intro & Create Circle (0:00-0:20)
  await page.goto(origin + "/create");
  await expect(page.getByLabel("Acting as")).toHaveValue("0");
  markScene(1);
  await pause(2000);

  await page.getByLabel("Circle name").fill("Family Tanda");
  await page.getByLabel(/Member capacity/).fill("3");
  await page.getByLabel(/Contribution per period/).fill("50");
  await button(page, "Monthly").click();
  await page.getByLabel("Your name", { exact: true }).fill("Amina");
  await page.getByLabel(/I also save/).check();

  const createBtn = button(page, "Create circle and get invite link");
  await createBtn.scrollIntoViewIfNeeded();
  await pause(1800);
  await createBtn.click();
  // Mark Scene 2 right after submitting so Scene 1 holds on /create rather than /invite.
  markScene(2);

  // Scene 2: Share Private Invite via WhatsApp (0:20-0:40)
  // Show the private invite link and share buttons; skip opening the external WhatsApp/phone share sheet.
  const inviteField = page.getByRole("textbox", { name: "Private invite link" });
  await expect(inviteField).toBeVisible();
  const invite = await inviteField.inputValue();
  const url = new URL(invite);
  expect(url.origin).toBe(origin);
  expect(url.search).toBe("");
  expect(url.hash).toMatch(/^#t=.+/);
  expect(url.pathname).toMatch(/^\/join\/0x[\da-f]+$/i);
  const vault = url.pathname.split("/").pop()!;

  await pause(2000);
  const whatsappLink = page.getByRole("link", { name: "Share on WhatsApp" });
  await whatsappLink.scrollIntoViewIfNeeded();
  for (const [name, destination, param] of [
    ["Share on WhatsApp", "https://wa.me/", "text"],
    ["Share on Telegram", "https://t.me/share/url", "url"],
    ["Share via SMS", "sms:", "body"],
  ]) {
    const href = await page.getByRole("link", { name }).getAttribute("href");
    const share = new URL(href!);
    expect(share.href.split("?")[0]).toBe(destination);
    expect(share.searchParams.get(param)?.split(" ")).toContain(invite);
  }
  await pause(2500);

  // Scene 3: Members Join (0:40-1:05)
  // Real passkey sign-in (Starkzap + Cartridge Controller) is skipped on devnet; use local test wallet personas.
  markScene(3);
  for (const [personaIndex, name, preJoinPause] of [
    [1, "Mateo", 3000],
    [2, "Yuki", 1500],
  ] as const) {
    await page.goto(invite);
    await expect(page.getByLabel("Your name in this circle")).toBeVisible();
    await pause(preJoinPause);

    await page.getByLabel("Acting as").selectOption(String(personaIndex));
    await page.getByLabel("Your name in this circle").fill(name);
    const joinBtn = button(page, "Join with the local test wallet");
    await joinBtn.scrollIntoViewIfNeeded();
    await pause(1200);
    await joinBtn.click();
    await expect(page).toHaveURL(/\/\?circle=/);
    await expect(page.getByText(/Family Tanda/)).toBeVisible();
    await pause(1200);
  }

  // Scene 4: Approve, Propose Order & Confirm On-Chain (1:05-1:35)
  markScene(4);
  await page.getByLabel("Acting as").selectOption("0");
  for (const name of ["Mateo", "Yuki"]) {
    const approveBtn = row(page, name).getByRole("button", { name: "Approve" });
    await expect(approveBtn).toBeVisible();
    await approveBtn.scrollIntoViewIfNeeded();
    await approveBtn.click();
    await expect(row(page, name).getByRole("button", { name: "Remove" })).toBeVisible();
    await pause(800);
  }

  const proposeBtn = button(page, "Set payout order & dates");
  await proposeBtn.scrollIntoViewIfNeeded();
  await pause(1000);
  await proposeBtn.click();

  const startBtn = button(page, "Start circle");
  await expect(startBtn).toBeDisabled();
  await startBtn.scrollIntoViewIfNeeded();
  await pause(1800);

  for (const personaIndex of [0, 1, 2]) {
    if (personaIndex > 0) {
      await page.getByLabel("Acting as").selectOption(String(personaIndex));
    }
    const confirmBtn = button(page, /^Confirm order & dates/);
    await expect(confirmBtn).toBeVisible();
    await confirmBtn.scrollIntoViewIfNeeded();
    await confirmBtn.click();
    await expect
      .poll(async () => BigInt((await view(vault, "is_confirmed", [addresses[personaIndex]]))[0]))
      .toBe(BigInt(1));
    await pause(900);
  }

  await page.getByLabel("Acting as").selectOption("0");
  await expect(startBtn).toBeEnabled();
  await startBtn.scrollIntoViewIfNeeded();
  await pause(1200);
  await startBtn.click();

  // Scene 5: Contributions & Automatic Pot Release (1:35-2:05)
  await expect(page.getByText("Round 1 of 3", { exact: true })).toBeVisible();
  markScene(5);
  await expect(page.getByText(/Family Tanda · 3 members · 50 USDC\/month/)).toBeVisible();
  await expect(page.getByText("100 USDC", { exact: true })).toBeVisible();
  await expect(row(page, "Amina").getByText("Recipient")).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  await pause(2500);

  const beforeBalance = await balance(addresses[0]);

  await page.getByLabel("Acting as").selectOption("1");
  const payBtn = button(page, "Pay 50 USDC");
  await expect(payBtn).toBeVisible();
  await payBtn.scrollIntoViewIfNeeded();
  await pause(1000);
  await payBtn.click();
  await expect(page.getByText(/1 of 2 payers paid/)).toBeVisible();
  await expect(row(page, "Mateo").getByText("Paid", { exact: true })).toBeVisible();
  await pause(2000);

  await page.getByLabel("Acting as").selectOption("2");
  await expect(payBtn).toBeVisible();
  await payBtn.scrollIntoViewIfNeeded();
  await pause(1000);
  await payBtn.click();
  await expect(page.getByText("Round 2 of 3", { exact: true })).toBeVisible();

  const round1 = decodeRoundInfo(await view(vault, "round_info", ["1"]));
  expect(round1).toMatchObject({
    requiredPayers: 2,
    payers: 2,
    total: pot,
    settled: true,
    payoutOwed: BigInt(0),
  });
  expect(await balance(addresses[0])).toBe(beforeBalance + pot);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  await pause(2500);

  // Scene 6: Home Screen & Group Status (2:05-2:25)
  markScene(6);
  const activeVault = process.env.DEMO_ACTIVE_VAULT;
  const activeInviteCode = process.env.DEMO_ACTIVE_INVITE_CODE;
  if (activeVault) {
    if (activeInviteCode) {
      // Load via invite link first so the browser keyring caches the invite token for off-chain metadata.
      await page.goto(`${origin}/join/${activeVault}#t=${activeInviteCode}`);
      await expect(page.getByText(/Monthly Savings Circle/)).toBeVisible();
    }
    await page.goto(`${origin}/?circle=${activeVault}`);
    await page.getByLabel("Acting as").selectOption("0");
    await expect(page.getByText(/Monthly Savings Circle/)).toBeVisible();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    await pause(2500);

    const groupHeading = page.getByText("Group contributions");
    if (await groupHeading.isVisible()) {
      await groupHeading.scrollIntoViewIfNeeded();
      await pause(3000);
    }
  }

  // Scene 7: Closing Red Lines (2:25-2:40)
  markScene(7);
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" }));
  await pause(4000);

  const scenesFile = process.env.DEMO_SCENES_FILE;
  if (scenesFile) {
    const totalSec = Number(((Date.now() - videoStartMs) / 1000).toFixed(3));
    const scenes = sceneMarks.map((m, idx) => ({
      scene: m.scene,
      startSec: m.startSec,
      endSec: idx + 1 < sceneMarks.length ? sceneMarks[idx + 1].startSec : totalSec,
    }));
    writeFileSync(scenesFile, JSON.stringify({ totalSec, scenes }, null, 2) + "\n", "utf8");
  }
});
