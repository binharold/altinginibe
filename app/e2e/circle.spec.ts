import { expect, test, type Page } from "@playwright/test";
import { hash, RpcProvider, uint256 } from "starknet";
import { decodeRoundInfo, decodeSchedule } from "../src/lib/chain/codec";
import { assertChainIdAllowed } from "../src/lib/contract/network";
import { buildMintCall, connectDevnetWallet } from "../src/lib/wallets/devnetWallet";
import { checkSafeAreaLayout } from "./safeArea";

test("three members agree a weekly circle and the final payer releases the first pot", async ({
  browser, page: organizer,
}) => {
  const rpcUrl = process.env.NEXT_PUBLIC_STARKNET_RPC_URL!;
  const token = process.env.NEXT_PUBLIC_USDC_TOKEN_ADDRESS!;
  expect(new URL(rpcUrl).hostname).toBe("127.0.0.1");
  expect(process.env.NEXT_PUBLIC_STARKNET_NETWORK).toBe("devnet");
  const rpc = new RpcProvider({ nodeUrl: rpcUrl });
  assertChainIdAllowed("devnet", await rpc.getChainId());
  const wallet = await connectDevnetWallet({ network: "devnet", rpcUrl });
  const addresses = wallet.personas.slice(0, 3).map(p => p.address);
  const pot = BigInt(4_000_000); // Two non-recipient payers at 2 MockUSDC each.
  const view = (contractAddress: string, entrypoint: string, calldata: string[] = []) =>
    rpc.callContract({ contractAddress, entrypoint, calldata }, "latest");
  async function balance(address: string) {
    const [low, high] = await view(token, "balance_of", [address]);
    return uint256.uint256ToBN({ low, high });
  }
  // The full e2e target already funded these accounts with demo-seed.sh.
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
  const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
  const row = (page: Page, name: string) => page.getByRole("listitem").filter({ hasText: name });
  const inviteTab = (page: Page) => page.getByRole("navigation").getByRole("link", { name: "Invite", exact: true });
  await organizer.goto(origin + "/create");
  await expect(organizer.getByLabel("Acting as")).toHaveValue("0");
  await expect(inviteTab(organizer)).toHaveCount(0);
  await organizer.getByLabel("Circle name").fill("Sunday Circle");
  await organizer.getByLabel(/Member capacity/).fill("3");
  await organizer.getByLabel(/Contribution per period/).fill("2");
  await button(organizer, "Weekly").click();
  await organizer.getByLabel("Your name", { exact: true }).fill("Amina");
  await organizer.getByLabel(/I also save/).check();
  await button(organizer, "Create circle and get invite link").click();
  const inviteField = organizer.getByRole("textbox", { name: "Private invite link" });
  await expect(inviteField).toBeVisible();
  const invite = await inviteField.inputValue();
  const url = new URL(invite);
  expect(url.origin).toBe(origin);
  expect(url.search).toBe("");
  expect(url.hash).toMatch(/^#t=.+/);
  expect(url.pathname).toMatch(/^\/join\/0x[\da-f]+$/i);
  const vault = url.pathname.split("/").pop()!;
  await expect(inviteTab(organizer)).toHaveAttribute("href", new URL(organizer.url()).pathname);
  for (const [name, destination, param] of [
    ["Share on WhatsApp", "https://wa.me/", "text"],
    ["Share on Telegram", "https://t.me/share/url", "url"],
    ["Share via SMS", "sms:", "body"],
  ]) {
    const href = await organizer.getByRole("link", { name }).getAttribute("href");
    const share = new URL(href!);
    expect(share.href.split("?")[0]).toBe(destination);
    expect(share.searchParams.get(param)?.split(" ")).toContain(invite);
  }

  const b = await browser.newPage();
  const c = await browser.newPage();
  for (const [i, member, name] of [[1, b, "Ben"], [2, c, "Cora"]] as const) {
    await member.goto(invite);
    await member.getByLabel("Acting as").selectOption(String(i));
    await member.getByLabel("Your name in this circle").fill(name);
    await button(member, "Join with the local test wallet").click();
    await expect(member).toHaveURL(/\/\?circle=/);
    await expect(member.getByText("Sunday Circle", { exact: false }).first()).toBeVisible();
    await expect(inviteTab(member)).toHaveCount(0);
  }

  await organizer.getByRole("link", { name: "Go to circle dashboard" }).click();
  await expect(inviteTab(organizer)).toHaveAttribute("href", `/invite/${vault}`);
  for (const name of ["Ben", "Cora"]) {
    await row(organizer, name).getByRole("button", { name: "Approve" }).click();
    await expect(row(organizer, name).getByRole("button", { name: "Remove" })).toBeVisible();
  }
  await button(organizer, "Set payout order & dates").click();
  await expect(button(organizer, "Start circle")).toBeDisabled();
  for (const [i, member] of [organizer, b, c].entries()) {
    if (i > 0) await member.reload();
    await button(member, /^Confirm order & dates/).click();
    await expect.poll(async () => BigInt((await view(vault, "is_confirmed", [addresses[i]]))[0])).toBe(BigInt(1));
  }
  const schedule = decodeSchedule(await view(vault, "proposed_schedule"));
  expect(schedule.order.map(BigInt)).toEqual(addresses.map(BigInt));
  expect(schedule.deadlines).toHaveLength(3);
  expect(schedule.deadlines[2]).toBeGreaterThan(schedule.deadlines[1]);
  expect(schedule.deadlines[1]).toBeGreaterThan(schedule.deadlines[0]);

  await organizer.reload();
  await button(organizer, "Start circle").click();
  await expect(organizer.getByText("Round 1 of 3", { exact: true })).toBeVisible();
  await expect(organizer.getByText(/Sunday Circle · 3 members · 2 USDC\/week/)).toBeVisible();
  await expect(organizer.getByText("4 USDC", { exact: true })).toBeVisible();
  await expect(row(organizer, "Amina").getByText("Recipient")).toBeVisible();
  await expect(inviteTab(organizer)).toHaveCount(0);
  const before = await balance(addresses[0]);
  await b.reload();
  await button(b, "Pay 2 USDC").click();
  // The redesigned home card shows the count twice (progress bar and summary line); check the bar.
  await expect(b.getByText("1 of 2 payers paid", { exact: true })).toBeVisible();
  await expect(row(b, "Ben").getByText("Paid", { exact: true })).toBeVisible();
  await expect(row(b, "Cora").getByText("Unpaid", { exact: true })).toBeVisible();
  expect(await balance(addresses[0])).toBe(before);
  await c.reload();
  await button(c, "Pay 2 USDC").click();
  await expect(c.getByText("Round 2 of 3", { exact: true })).toBeVisible();

  const round = decodeRoundInfo(await view(vault, "round_info", ["1"]));
  expect(round).toMatchObject({ requiredPayers: 2, payers: 2, total: pot, settled: true, payoutOwed: BigInt(0) });
  expect(BigInt(round.recipient)).toBe(BigInt(addresses[0]));
  for (const address of addresses.slice(1)) {
    expect(BigInt((await view(vault, "has_paid", ["1", address]))[0])).toBe(BigInt(1));
  }
  expect(await balance(addresses[0])).toBe(before + pot);
  expect(await balance(vault)).toBe(BigInt(0));

  // A later release transaction would produce the same balance but break atomic payout.
  const events = await rpc.getEvents({
    address: vault, from_block: { block_number: 0 }, to_block: "latest",
    keys: [["Contributed", "PayoutReleased"].map(name => hash.getSelectorFromName(name)), ["0x1"]],
    chunk_size: 10,
  });
  expect(events.events).toHaveLength(3);
  const [, lastPayment, release] = events.events;
  expect(BigInt(lastPayment.keys[2])).toBe(BigInt(addresses[2]));
  expect(BigInt(release.keys[0])).toBe(BigInt(hash.getSelectorFromName("PayoutReleased")));
  expect(release.transaction_hash).toBe(lastPayment.transaction_hash);

  // iPhone-sized home screen with emulated notch/home-indicator insets: nothing under the
  // notch, and the last content (and last action, if any) clears the bottom nav.
  await organizer.reload();
  await expect(organizer.getByText("Round 2 of 3", { exact: true })).toBeVisible();
  await checkSafeAreaLayout(organizer, "safe-area-iphone-390x844.png");
});
