/**
 * Private mode (STRK20 beta) in a real browser, off the happy path of journey.private.ts:
 *
 * 1. late payment and arrears: a refused arrears payment for lack of private balance sends
 *    nothing; once shielded, the private member pays exactly one contribution of arrears;
 * 2. pots that reach the private identity outside its own bundles: a round settled by a keeper
 *    but not released (release and return in one private transaction), and another member's
 *    arrears paid straight to the private identity (visible after "Refresh circle", returned);
 * 3. a late contribution of the private member that is also the last payment of the final round;
 * 4. exit: leaving in Forming (a refused prompt first), joining again, then leaving after start
 *    with an unpaid round (A-1 display) and paying that round afterwards.
 *
 * Same local set-up as journey.private.ts: starknet-devnet with the real circle contracts,
 * strk20Proxy.mjs for the pinned STRK20 reads and the in-page test wallet (testWallet.ts).
 * Organizer, other members and the keeper act from the test process. Test mUSDC and synthetic
 * values only; devnet time is moved forward with devnet_increaseTime.
 */
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { hash, RpcProvider } from "starknet";
import { readChainConfig, sameFelt, type ChainConfig } from "../../src/lib/chain/config";
import { MemoryInviteKeyring } from "../../src/lib/chain/keyring";
import { createGuardedChainRpc } from "../../src/lib/chain/rpc";
import type { CircleSigner } from "../../src/lib/chain/signer";
import { StarknetCircleService } from "../../src/lib/chain/starknetCircleService";
import { HttpMetadataClient } from "../../src/lib/metadata/client";
import { generateDeadlines } from "../../src/lib/schedule";
import { SHADOW_DAPP_NAME, STRK20_SEPOLIA } from "../../src/lib/strk20/config";
import {
  ADDRESS_FORMULA_PROBE,
  shadowAddressFromCommitment,
  shadowNonceForVault,
} from "../../src/lib/strk20/shadowIdentity";
import { buildMintCall, connectDevnetWallet } from "../../src/lib/wallets/devnetWallet";
import { LIVE_PROBE_ANSWER } from "../../src/lib/__tests__/strk20Fixtures";
import { emptyStandIn } from "./emptyStandIn";
import { installTestPrivacyWallet, TEST_WALLET_NAME, TestPrivacyWallet } from "./testWallet";

const DAY = 86_400;
const CONTRIBUTION = BigInt(2_000_000); // 2 test mUSDC
const USDC = BigInt(1_000_000);

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

async function control(body: unknown): Promise<void> {
  const res = await fetch(`${env("PRIVATE_E2E_PROXY_URL")}/__control`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(200);
}

/** A devnet-only JSON-RPC method (time travel), sent straight to devnet, not through the front. */
async function devnetCall(method: string, params: unknown): Promise<void> {
  const res = await fetch(env("PRIVATE_E2E_DEVNET_RPC_URL"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { error?: unknown };
  expect(body.error).toBeUndefined();
}

type StrkAction = { type: string; amount?: string; recipient?: string; calls?: unknown; collect_policy?: unknown };
type WalletCall = { contract_address: string; entry_point: string; calldata: string[] };

/**
 * One private member (browser), an organizer and a second member (test process) around a
 * fresh circle, with this circle's own synthetic commitment and shadow address.
 */
async function setUp(page: Page, input: { name: string; commitment: string; organizerName: string }) {
  const origin = `http://127.0.0.1:${env("APP_PORT")}`;
  const devnetRpcUrl = env("PRIVATE_E2E_DEVNET_RPC_URL");
  const appConfig = readChainConfig(process.env) as ChainConfig;
  expect(appConfig.network).toBe("sepolia");
  const config: ChainConfig = { ...appConfig, rpcUrl: devnetRpcUrl };
  const devnet = await connectDevnetWallet({ network: "devnet", rpcUrl: devnetRpcUrl });
  const provider = new RpcProvider({ nodeUrl: devnetRpcUrl });
  // Personas 3-7 as in the journey: organizer, second member, stand-in for the shadow
  // account, the private member's main account, the sink of shielded funds.
  const organizer = devnet.signerFor(3);
  const other = devnet.signerFor(4);
  const standIn = devnet.signerFor(5);
  const main = devnet.signerFor(6);
  const sink = devnet.personas[7].address;
  const shadow = shadowAddressFromCommitment(input.commitment, STRK20_SEPOLIA);
  const token = config.tokenAddress;
  await emptyStandIn(provider, standIn, token, sink);

  const keyring = new MemoryInviteKeyring();
  const metadata = new HttpMetadataClient(origin);
  const rpc = createGuardedChainRpc(config);
  const actor = (signer: CircleSigner) =>
    new StarknetCircleService({ config, rpc, getSigner: () => signer, metadata, keyring });
  const org = actor(organizer);
  const bea = actor(other);
  const view = async (contractAddress: string, entrypoint: string, calldata: string[] = []) =>
    provider.callContract({ contractAddress, entrypoint, calldata }, "latest");

  await org.send("mint", [
    buildMintCall(token, organizer.address, CONTRIBUTION * BigInt(10)),
    buildMintCall(token, other.address, CONTRIBUTION * BigInt(10)),
  ]);
  const chainNow = await org.getChainTime();
  const firstDeadlineDate = new Date((chainNow + 2 * DAY) * 1000).toISOString().slice(0, 10);
  const created = await org.createCircle(
    {
      name: input.name,
      memberCapacity: 3,
      contributionUsdc: "2",
      periodKind: "Weekly",
      homeTimezone: "UTC",
      firstDeadlineDate,
      localTime: "12:00",
      plannedStartAt: 0,
      memberNames: ["Organizer"],
      organizerDisplayName: input.organizerName,
    },
    organizer.address
  );
  const vault = created.circle.vaultAddress;
  const invite = org.buildInviteUrl(vault, created.circle.inviteCode, origin);
  const deadlines = generateDeadlines({
    periodKind: "Weekly",
    roundCount: 3,
    homeTimezone: "UTC",
    firstDeadlineDate,
    localTime: "12:00",
  });

  const markDeployed = (deployed: boolean) =>
    control({
      infra: STRK20_SEPOLIA,
      probe: {
        calldata: [ADDRESS_FORMULA_PROBE.partial, ADDRESS_FORMULA_PROBE.nonce, "0x1", "0x0"],
        answer: LIVE_PROBE_ANSWER,
      },
      shadow: { address: shadow, standIn: standIn.address, commitment: input.commitment, deployed },
    });
  await markDeployed(false);
  const wallet = new TestPrivacyWallet({
    devnetRpcUrl,
    token,
    main,
    standIn,
    sink,
    shadowAddress: shadow,
    commitment: input.commitment,
    dappName: SHADOW_DAPP_NAME,
    nonce: shadowNonceForVault(vault),
    strkToken: STRK20_SEPOLIA.strkToken,
    markDeployed: () => markDeployed(true),
  });
  if (process.env.PRIVATE_E2E_DEBUG) {
    page.on("console", (m) => console.log(`[browser ${m.type()}] ${m.text()}`));
  }
  await page.exposeFunction("__crewturnTestWallet", (json: string) => wallet.handle(json));
  await page.addInitScript(installTestPrivacyWallet, { name: TEST_WALLET_NAME, mainAddress: main.address });

  const panel = page.getByTestId("private-mode-panel");
  const button = (name: string | RegExp, scope: Page | ReturnType<Page["getByTestId"]> = panel) =>
    scope.getByRole("button", { name, exact: typeof name === "string" });

  /** Connects the test wallet and binds this circle's identity (after a load or reload). */
  async function connectAndBind() {
    await button(`Connect ${TEST_WALLET_NAME}`).click();
    await button("Use my private identity for this circle").click();
    await expect(panel.getByText("Private identity in this circle:")).toBeVisible();
    const title = await panel.locator("[title]").filter({ hasText: "…" }).first().getAttribute("title");
    expect(sameFelt(title!, shadow)).toBe(true);
  }

  async function shield(amount: string) {
    const field = panel.getByLabel("Amount of test USDC to shield");
    if (!(await field.isVisible())) await panel.getByText("Testnet tools", { exact: true }).click();
    const before = wallet.privateBalance;
    await field.fill(amount);
    await button("Shield test USDC").click();
    await expect.poll(() => wallet.privateBalance).toBe(before + BigInt(Math.round(Number(amount) * 1e6)));
  }

  /**
   * Invite link -> warning (first time on this device) -> wallet -> identity -> mint (first
   * time) -> shield -> join with a nickname.
   */
  async function joinPrivately(nickname: string, shieldAmount: string, first = true) {
    await page.goto(invite);
    await expect(page.getByText(input.name).first()).toBeVisible();
    if (first) {
      await panel.getByRole("checkbox").check();
      await button("Continue").click();
    }
    await connectAndBind();
    if (first) {
      await panel.getByText("Testnet tools", { exact: true }).click();
      await button("Mint 1,000 test USDC to my wallet").click();
      await expect(panel.getByText("1,000 test USDC minted to your wallet.")).toBeVisible();
    }
    await shield(shieldAmount);
    await page.getByLabel("Your name in this circle").fill(nickname);
    const errorsBefore = wallet.errors.length;
    await button("Join privately").click();
    await expect.poll(() => wallet.errors.length > errorsBefore || /\/\?circle=/.test(page.url())).toBe(true);
    expect(wallet.errors.slice(errorsBefore)).toEqual([]);
    await expect(page).toHaveURL(/\/\?circle=/);
  }

  const balanceOf = (address: string) => wallet.balanceOf(address);
  const isTrue = async (entrypoint: string, calldata: string[]) =>
    BigInt((await view(vault, entrypoint, calldata))[0]) === BigInt(1);
  /** The STRK20 actions of the last private transaction the app asked the wallet for. */
  const lastInvoke = (): StrkAction[] => {
    const invokes = wallet.requests.filter((r) => r.type === "wallet_strk20InvokeTransaction");
    return (invokes[invokes.length - 1].params as { actions: StrkAction[] }).actions;
  };
  const invokeCount = () => wallet.requests.filter((r) => r.type === "wallet_strk20InvokeTransaction").length;
  async function advancePast(timestamp: number) {
    const now = await org.getChainTime();
    if (timestamp >= now) await devnetCall("devnet_increaseTime", { time: timestamp - now + 60 });
  }
  async function refresh() {
    await button("Refresh circle", page).click();
    await expect(button("Refresh circle", page)).toBeEnabled();
  }

  /** The main account never reaches the vault, its events, the shadow calls or the server. */
  async function assertMainAccountHidden() {
    const mainHex = BigInt(main.address).toString(16);
    const stored = readFileSync(env("METADATA_FILE"), "utf8").toLowerCase();
    expect(stored).not.toContain(mainHex);
    const events = await provider.getEvents({
      address: vault,
      from_block: { block_number: 0 },
      to_block: "latest",
      chunk_size: 1000,
    });
    expect(events.events.length).toBeGreaterThan(0);
    expect(JSON.stringify(events.events.map((e) => [e.keys, e.data])).toLowerCase()).not.toContain(mainHex);
    for (const calls of wallet.standInCalls) {
      for (const call of calls) expect(call.calldata.some((v) => sameFelt(String(v), main.address))).toBe(false);
    }
    expect(wallet.requests.some((r) => r.type === "wallet_strk20Balances")).toBe(false);
    return events.events;
  }

  return {
    page,
    panel,
    button,
    wallet,
    vault,
    deadlines,
    organizer,
    other,
    standIn,
    shadow,
    org,
    bea,
    view,
    isTrue,
    balanceOf,
    lastInvoke,
    invokeCount,
    connectAndBind,
    shield,
    joinPrivately,
    advancePast,
    refresh,
    assertMainAccountHidden,
  };
}

test.describe.configure({ mode: "serial" });

test("late payment, a refused arrears payment, pots settled or paid by others and a late last payment", async ({
  page,
}) => {
  test.setTimeout(480_000);
  const c = await setUp(page, { name: "Maple Circle", commitment: "0x7e57a77ea25", organizerName: "Ade" });
  const { panel, button, wallet, vault, organizer, other, standIn } = c;
  const standInStart = await c.balanceOf(standIn.address);

  // --- the private member joins with 1 test mUSDC shielded (less than one contribution)
  await c.joinPrivately("Lucky Robin 31", "1");
  await c.bea.requestJoin(vault, { address: other.address, displayName: "Bea" });
  await c.org.approveMember(vault, standIn.address);
  await c.org.approveMember(vault, other.address);
  // Round 2's pot goes to the private member.
  const proposed = await c.org.setPayoutOrder(vault, [organizer.address, standIn.address, other.address], c.deadlines);
  const version = proposed.circle.orderVersion;
  await c.org.confirmOrder(vault, organizer.address, version);
  await c.bea.confirmOrder(vault, other.address, version);
  await page.reload();
  await c.connectAndBind();
  await button(/^Confirm order & dates/, page).click();
  await expect.poll(() => c.isTrue("is_confirmed", [standIn.address])).toBe(true);
  await c.org.startCircle(vault);

  // --- round 1 (pot to the organizer): the private member does not pay. After the grace
  // period a keeper closes the round with what was collected and releases it.
  await c.bea.payContribution(vault, 1, other.address);
  const round1 = await c.org.readRoundInfo(vault, 1);
  await c.advancePast(round1.closesAt);
  await c.bea.settleRound(vault, 1);
  await c.bea.releasePayout(vault, 1);
  await c.refresh();
  const payArrears = button("Pay round 1 ($2)", page);
  await expect(payArrears).toBeVisible();

  // --- 1. the arrears payment needs more than the private balance: the wallet refuses with
  // INSUFFICIENT_PRIVATE_BALANCE, the message says so and nothing reaches the chain
  const requestsBefore = wallet.requests.length;
  await payArrears.click();
  await expect.poll(() => wallet.errors.map((e) => e.code)).toEqual([119]);
  await expect(page.getByText(/Not enough private balance\./).first()).toBeVisible();
  const refused = c.lastInvoke();
  expect(refused.map((a) => a.type)).toEqual(["withdraw", "shadow_account_invoke"]);
  expect(BigInt(refused[0].amount!)).toBe(CONTRIBUTION);
  const refusedCalls = refused[1].calls as WalletCall[];
  expect(refusedCalls.map((call) => call.entry_point)).toEqual(["approve", "pay_arrears"]);
  expect(await c.isTrue("has_paid", ["1", standIn.address])).toBe(false);
  expect(await c.balanceOf(standIn.address)).toBe(standInStart);
  expect(wallet.privateBalance).toBe(USDC);
  // No second prompt, and never the normal wallet.
  const sent = wallet.requests.slice(requestsBefore).map((r) => r.type);
  expect(sent.filter((t) => t === "wallet_strk20InvokeTransaction")).toHaveLength(1);
  expect(sent).not.toContain("wallet_addInvokeTransaction");

  // --- 2. with enough shielded test mUSDC the same button pays exactly one contribution,
  // straight to round 1's recipient (pay_arrears), and the identity keeps nothing
  await c.shield("5");
  const organizerBefore = await c.balanceOf(organizer.address);
  await payArrears.click();
  await expect.poll(() => c.isTrue("has_paid", ["1", standIn.address])).toBe(true);
  expect(await c.balanceOf(organizer.address)).toBe(organizerBefore + CONTRIBUTION);
  await expect.poll(() => wallet.privateBalance).toBe(USDC * BigInt(6) - CONTRIBUTION);
  expect(BigInt(c.lastInvoke()[0].amount!)).toBe(CONTRIBUTION);
  expect(await c.balanceOf(standIn.address)).toBe(standInStart);
  await expect(page.getByText("No overdue balances in this circle.")).toBeVisible();

  // --- 3. round 2 (pot to the private member): only the organizer pays; a keeper closes the
  // round without releasing it. "Return to private balance" releases the pot and moves it
  // into the private balance in one private transaction.
  await c.org.payContribution(vault, 2, organizer.address);
  const round2 = await c.org.readRoundInfo(vault, 2);
  await c.advancePast(round2.closesAt);
  await c.org.settleRound(vault, 2);
  expect((await c.org.readRoundInfo(vault, 2)).payoutOwed).toBe(CONTRIBUTION);
  await c.refresh();
  await expect(panel.getByText("Public balance of your private identity: 0 test USDC")).toBeVisible();
  await button("Return to private balance").click();
  await expect(panel.getByText("Sent back to your private balance.")).toBeVisible();
  const returned = c.lastInvoke();
  expect(returned.map((a) => a.type)).toEqual(["transfer", "shadow_account_invoke"]);
  expect(returned[0].amount).toBe("OPEN");
  expect((returned[1].calls as WalletCall[]).map((call) => call.entry_point)).toEqual(["release_payout"]);
  expect(returned[1].collect_policy).toEqual({ type: "all" });
  expect((await c.org.readRoundInfo(vault, 2)).payoutOwed).toBe(BigInt(0));
  expect(await c.balanceOf(standIn.address)).toBe(standInStart);
  expect(wallet.privateBalance).toBe(USDC * BigInt(6));

  // --- 4. the second member pays round 2's arrears later: pay_arrears sends it straight to the
  // private identity, outside any transaction of the private member. "Refresh circle" must show
  // it and offer the return, so it is never stranded on the public identity.
  await c.bea.payArrears(vault, 2, other.address);
  expect(await c.balanceOf(standIn.address)).toBe(standInStart + CONTRIBUTION);
  await c.refresh();
  await expect(panel.getByText("Public balance of your private identity: 2 test USDC")).toBeVisible();
  await button("Return to private balance").click();
  await expect(panel.getByText("Sent back to your private balance.")).toBeVisible();
  const swept = c.lastInvoke();
  expect((swept[1].calls as WalletCall[]).map((call) => call.entry_point)).toEqual(["transfer"]);
  expect(await c.balanceOf(standIn.address)).toBe(standInStart);
  expect(wallet.privateBalance).toBe(USDC * BigInt(8));
  await expect(panel.getByText("Public balance of your private identity: 0 test USDC")).toBeVisible();

  // --- 5. round 3 (pot to the second member): the organizer pays on time, the private member
  // pays after the deadline (late, within the grace period). Its payment is the last one, so the
  // same private transaction releases the final pot and completes the circle.
  await c.org.payContribution(vault, 3, organizer.address);
  const round3 = await c.org.readRoundInfo(vault, 3);
  const now = await c.org.getChainTime();
  expect(now).toBeLessThan(round3.deadline);
  await devnetCall("devnet_increaseTime", { time: round3.deadline - now + 3600 });
  await c.refresh();
  const otherBefore = await c.balanceOf(other.address);
  await button("Pay $2", page).click();
  await expect.poll(() => c.isTrue("has_paid", ["3", standIn.address])).toBe(true);
  const lastPayment = c.lastInvoke();
  expect(BigInt(lastPayment[0].amount!)).toBe(CONTRIBUTION);
  expect((lastPayment[1].calls as WalletCall[]).map((call) => call.entry_point)).toEqual([
    "approve",
    "contribute",
    "release_payout",
  ]);
  expect(await c.balanceOf(other.address)).toBe(otherBefore + CONTRIBUTION * BigInt(2));
  expect(await c.org.readPhase(vault)).toBe("Completed");
  await expect.poll(() => wallet.privateBalance).toBe(USDC * BigInt(6));
  expect(wallet.exactViolations).toEqual([]);

  // --- privacy and on-chain facts
  const events = await c.assertMainAccountHidden();
  const contributed = hash.getSelectorFromName("Contributed");
  const lateRound3 = events.filter(
    (e) => sameFelt(e.keys[0], contributed) && BigInt(e.keys[1] ?? "0") === BigInt(3) && BigInt(e.data[1] ?? "0") === BigInt(1)
  );
  expect(lateRound3).toHaveLength(1);
  // Only the 119 refusal: no other wallet error on the way.
  expect(wallet.errors.map((e) => e.code)).toEqual([119]);
});

test("a private member leaves in Forming, joins again, then leaves after start and still pays the round it owes", async ({
  page,
}) => {
  test.setTimeout(480_000);
  const c = await setUp(page, { name: "Willow Circle", commitment: "0x7e57de9a27", organizerName: "Ike" });
  const { panel, button, wallet, vault, organizer, other, standIn } = c;
  const standInStart = await c.balanceOf(standIn.address);

  // --- 1. join privately, then withdraw the request while Forming. A refused prompt first:
  // nothing is sent and the request stays.
  await c.joinPrivately("Quiet Heron 17", "3");
  expect(await c.isTrue("is_pending", [standIn.address])).toBe(true);
  await button("Leave circle", page).click();
  await expect(page.getByText("Leaving before the circle starts costs $0 and returns $0.", { exact: false })).toBeVisible();
  wallet.refuseNextInvoke = true;
  await button("Confirm leave", page).click();
  await expect(page.getByText("You cancelled the request.").first()).toBeVisible();
  expect(await c.isTrue("is_pending", [standIn.address])).toBe(true);
  // Leave, then leave the page before the detached name release after the leave reaches the
  // server (here: that release request fails, as when the page is closed within a second).
  let droppedReleases = 0;
  await page.route("**/claims/release", (route) => {
    droppedReleases += 1;
    return route.abort();
  });
  await button("Confirm leave", page).click();
  await expect.poll(() => c.isTrue("is_pending", [standIn.address])).toBe(false);
  const leaveForming = c.lastInvoke();
  expect(leaveForming.map((a) => a.type)).toEqual(["shadow_account_invoke"]);
  expect((leaveForming[0].calls as WalletCall[]).map((call) => call.entry_point)).toEqual(["leave"]);
  await expect(panel.getByText(/This private identity is not a member of this circle\./)).toBeVisible();

  await expect.poll(() => droppedReleases, { timeout: 15_000 }).toBeGreaterThan(0);
  await page.unroute("**/claims/release");
  // The earlier name is still stored when the member joins again.
  const storedNames = () => readFileSync(env("METADATA_FILE"), "utf8").toLowerCase();
  expect(storedNames().includes("quiet heron 17")).toBe(true);
  const claimFailures: string[] = [];
  page.on("console", (m) => {
    if (m.text().includes("private name claim")) claimFailures.push(m.text());
  });

  // --- 2. the same private identity joins again from the invite link with a new nickname;
  // the page drops the earlier name before the join (the chain does not link the identity
  // then), and the new join's claim proof stores the new one
  await c.joinPrivately("Gentle Lynx 58", "1", false);
  expect(await c.isTrue("is_pending", [standIn.address])).toBe(true);
  await expect.poll(() => storedNames().includes("gentle lynx 58"), { timeout: 30_000 }).toBe(true);
  expect(storedNames().includes("quiet heron 17")).toBe(false);
  expect(claimFailures).toEqual([]);

  await c.bea.requestJoin(vault, { address: other.address, displayName: "Bo" });
  await c.org.approveMember(vault, standIn.address);
  await c.org.approveMember(vault, other.address);
  // The private member's slot is the last one.
  const proposed = await c.org.setPayoutOrder(vault, [organizer.address, other.address, standIn.address], c.deadlines);
  const version = proposed.circle.orderVersion;
  await c.org.confirmOrder(vault, organizer.address, version);
  await c.bea.confirmOrder(vault, other.address, version);
  await page.reload();
  await c.connectAndBind();
  await expect(page.getByText("Gentle Lynx 58").first()).toBeVisible();
  await button(/^Confirm order & dates/, page).click();
  await expect.poll(() => c.isTrue("is_confirmed", [standIn.address])).toBe(true);
  await c.org.startCircle(vault);

  // --- 3. round 1 is open and unpaid by the private member; it leaves. The confirmation shows
  // nothing forfeited or returned, the lost slot and the unpaid round that stays owed (A-1).
  await c.bea.payContribution(vault, 1, other.address);
  await c.refresh();
  await button("Leave circle", page).click();
  const terms = page.locator("dl").filter({ hasText: "Unpaid balance that remains owed" });
  await expect(terms).toBeVisible();
  await expect(terms.getByText("Payout #3", { exact: false })).toBeVisible();
  await expect(terms.locator("dd").first()).toHaveText("$0");
  await expect(terms.locator("dd").last()).toHaveText("$2");
  const beforeLeave = c.invokeCount();
  await button("Confirm leave", page).click();
  await expect.poll(async () => BigInt((await c.view(vault, "exit_round", [standIn.address]))[0])).toBe(BigInt(2));
  expect(c.invokeCount()).toBe(beforeLeave + 1);
  expect(c.lastInvoke().map((a) => a.type)).toEqual(["shadow_account_invoke"]);
  await expect(page.getByText("You have left this circle. Your future payout slot was forfeited.")).toBeVisible();
  expect((await c.org.readRoundInfo(vault, 3)).forfeited).toBe(true);
  expect(await c.org.owes(vault, 2, standIn.address)).toBe(false);

  // --- 4. the round it still owes: the left member pays it privately. It is the last payment
  // of round 1, so the same private transaction releases the organizer's pot.
  const organizerBefore = await c.balanceOf(organizer.address);
  await button("Pay $2", page).click();
  await expect.poll(() => c.isTrue("has_paid", ["1", standIn.address])).toBe(true);
  expect(await c.balanceOf(organizer.address)).toBe(organizerBefore + CONTRIBUTION * BigInt(2));
  await expect.poll(() => wallet.privateBalance).toBe(USDC * BigInt(4) - CONTRIBUTION);
  expect(await c.balanceOf(standIn.address)).toBe(standInStart);
  expect(wallet.exactViolations).toEqual([]);
  expect(wallet.errors.map((e) => e.code)).toEqual([113]);

  await c.assertMainAccountHidden();
});
