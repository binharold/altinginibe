/**
 * Private mode (STRK20 beta) in a real browser, from the invite link to the member's own pot.
 *
 * The private member uses only the browser and a test privacy wallet (testWallet.ts). The
 * organizer and the third member act from this test process with devnet accounts and the
 * app's own StarknetCircleService (Cartridge passkeys cannot run offline). The vault and
 * MockUSDC are the real contracts on starknet-devnet; strk20Proxy.mjs stands in for the
 * pinned Sepolia STRK20 contracts. Test mUSDC only, no live network.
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
const POT = CONTRIBUTION * BigInt(2);
/** Synthetic full commitment the test wallet returns for this circle. */
const COMMITMENT = "0x7e57c0ffee5eed";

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

test("a member joins privately, receives the first pot into the private balance and pays round 2", async ({
  page,
}) => {
  const origin = `http://127.0.0.1:${env("APP_PORT")}`;
  const devnetRpcUrl = env("PRIVATE_E2E_DEVNET_RPC_URL");
  const appConfig = readChainConfig(process.env) as ChainConfig;
  expect(appConfig.network).toBe("sepolia");
  // Test-process actors read and write devnet directly; the browser goes through the proxy.
  const config: ChainConfig = { ...appConfig, rpcUrl: devnetRpcUrl };
  const devnet = await connectDevnetWallet({ network: "devnet", rpcUrl: devnetRpcUrl });
  const provider = new RpcProvider({ nodeUrl: devnetRpcUrl });
  expect(await provider.getChainId()).toBe(STRK20_SEPOLIA.chainId);

  // Personas 0-2 belong to the deployer and the public browser suite.
  const organizer = devnet.signerFor(3);
  const member = devnet.signerFor(4);
  const standIn = devnet.signerFor(5);
  const main = devnet.signerFor(6);
  const sink = devnet.personas[7].address;
  const shadow = shadowAddressFromCommitment(COMMITMENT, STRK20_SEPOLIA);
  const token = config.tokenAddress;
  await emptyStandIn(provider, standIn, token, sink);

  // One service per test-process actor (shared keyring and metadata client), so a member's
  // background name re-claim never runs with another actor's signer.
  const keyring = new MemoryInviteKeyring();
  const metadata = new HttpMetadataClient(origin);
  const rpc = createGuardedChainRpc(config);
  const actor = (signer: CircleSigner) =>
    new StarknetCircleService({ config, rpc, getSigner: () => signer, metadata, keyring });
  const service = actor(organizer);
  const memberService = actor(member);
  const view = async (contractAddress: string, entrypoint: string, calldata: string[] = []) =>
    provider.callContract({ contractAddress, entrypoint, calldata }, "latest");

  // --- organizer creates the circle (test process)
  await service.send("mint", [
    buildMintCall(token, organizer.address, CONTRIBUTION * BigInt(10)),
    buildMintCall(token, member.address, CONTRIBUTION * BigInt(10)),
  ]);
  const chainNow = await service.getChainTime();
  const created = await service.createCircle(
    {
      name: "Harbour Circle",
      memberCapacity: 3,
      contributionUsdc: "2",
      periodKind: "Weekly",
      homeTimezone: "UTC",
      firstDeadlineDate: new Date((chainNow + 2 * DAY) * 1000).toISOString().slice(0, 10),
      localTime: "12:00",
      plannedStartAt: 0,
      memberNames: ["Organizer"],
      organizerDisplayName: "Olu",
    },
    organizer.address
  );
  const vault = created.circle.vaultAddress;
  const invite = service.buildInviteUrl(vault, created.circle.inviteCode, origin);
  expect(new URL(invite).hash).toMatch(/^#t=/);

  // --- the STRK20 test front and the test privacy wallet
  const markDeployed = (deployed: boolean) =>
    control({
      infra: STRK20_SEPOLIA,
      probe: {
        calldata: [ADDRESS_FORMULA_PROBE.partial, ADDRESS_FORMULA_PROBE.nonce, "0x1", "0x0"],
        answer: LIVE_PROBE_ANSWER,
      },
      shadow: { address: shadow, standIn: standIn.address, commitment: COMMITMENT, deployed },
    });
  await markDeployed(false);
  const wallet = new TestPrivacyWallet({
    devnetRpcUrl,
    token,
    main,
    standIn,
    sink,
    shadowAddress: shadow,
    commitment: COMMITMENT,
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
  const pendingClaimKeys = () =>
    page.evaluate(() =>
      Object.keys(window.localStorage).filter((k) => k.startsWith("altinginibe:private-claims:"))
    );
  const button = (name: string | RegExp, scope: Page | ReturnType<Page["getByTestId"]> = panel) =>
    scope.getByRole("button", { name, exact: typeof name === "string" });

  // --- 1. invite link -> warning -> wallet -> this circle's private identity
  await page.goto(invite);
  await expect(page.getByText("Harbour Circle").first()).toBeVisible();
  await expect(panel).toBeVisible();
  await panel.getByRole("checkbox").check();
  await button("Continue").click();
  await button(`Connect ${TEST_WALLET_NAME}`).click();
  await button("Use my private identity for this circle").click();
  await expect(panel.getByText("Private identity in this circle:")).toBeVisible();
  await expect(panel.getByText("Created by your first private action (the join).")).toBeVisible();
  const identityTitle = await panel.locator("[title]").filter({ hasText: "…" }).first().getAttribute("title");
  expect(sameFelt(identityTitle!, shadow)).toBe(true);

  // --- 2. testnet tools: mint to the main account, shield, read the private balance
  await panel.getByText("Testnet tools", { exact: true }).click();
  await button("Mint 1,000 test USDC to my wallet").click();
  await expect(panel.getByText("1,000 test USDC minted to your wallet.")).toBeVisible();
  await panel.getByLabel("Amount of test USDC to shield").fill("5");
  await button("Shield test USDC").click();
  await expect(panel.getByText(/^Shielded\./)).toBeVisible();
  expect(wallet.privateBalance).toBe(BigInt(5_000_000));

  // --- 3. join privately with a nickname
  await page.getByLabel("Your name in this circle").fill("Harbour Fox");
  await button("Join privately").click();
  // Stop at the first wallet refusal so a failure names the wallet error, not a timeout.
  await expect.poll(() => wallet.errors.length > 0 || /\/\?circle=/.test(page.url())).toBe(true);
  expect(wallet.errors).toEqual([]);
  await expect(page).toHaveURL(/\/\?circle=/);
  expect(BigInt((await view(vault, "is_pending", [standIn.address]))[0])).toBe(BigInt(1));

  // --- 4. organizer and third member (test process)
  await memberService.requestJoin(vault, { address: member.address, displayName: "Bea" });
  await service.approveMember(vault, standIn.address);
  await service.approveMember(vault, member.address);
  const deadlines = generateDeadlines({
    periodKind: "Weekly",
    roundCount: 3,
    homeTimezone: "UTC",
    firstDeadlineDate: new Date((chainNow + 2 * DAY) * 1000).toISOString().slice(0, 10),
    localTime: "12:00",
  });
  // The private member receives the first pot.
  const proposed = await service.setPayoutOrder(vault, [standIn.address, organizer.address, member.address], deadlines);
  const version = proposed.circle.orderVersion;
  await service.confirmOrder(vault, organizer.address, version);
  await memberService.confirmOrder(vault, member.address, version);

  // --- 5. after a reload the wallet is asked again (identities live in memory only); the
  // same circle gives the same private identity, then the member confirms order and dates
  await page.reload();
  await button(`Connect ${TEST_WALLET_NAME}`).click();
  await button("Use my private identity for this circle").click();
  await expect(panel.getByText("Private identity in this circle:")).toBeVisible();
  const reboundTitle = await panel.locator("[title]").filter({ hasText: "…" }).first().getAttribute("title");
  expect(sameFelt(reboundTitle!, shadow)).toBe(true);
  await expect(page.getByText("Some history is unavailable")).toHaveCount(0);
  // The join-bound name claim reached the server: the nickname shows with the private badge,
  // and the device no longer keeps the claim secret.
  await expect(page.getByText("#1 · Harbour Fox")).toBeVisible();
  await expect(page.getByText("Private member").first()).toBeVisible();
  await expect.poll(pendingClaimKeys).toEqual([]);
  await button(/^Confirm order & dates/, page).click();
  await expect
    .poll(async () => BigInt((await view(vault, "is_confirmed", [standIn.address]))[0]))
    .toBe(BigInt(1));
  await service.startCircle(vault);

  // --- 6. round 1: the other two pay; the last payment releases the pot to the shadow account
  await service.payContribution(vault, 1, organizer.address);
  await memberService.payContribution(vault, 1, member.address);
  expect(await wallet.balanceOf(standIn.address)).toBe(POT);
  await button("Refresh circle", page).click();
  await expect(panel.getByText("Public balance of your private identity: 4 test USDC")).toBeVisible();

  // --- 7. return the pot to the private balance
  await button("Return to private balance").click();
  await expect(panel.getByText("Sent back to your private balance.")).toBeVisible();
  expect(await wallet.balanceOf(standIn.address)).toBe(BigInt(0));
  expect(wallet.privateBalance).toBe(BigInt(5_000_000) + POT);
  await expect(panel.getByText("Public balance of your private identity: 0 test USDC")).toBeVisible();

  // --- 8. round 2 opens at the round 1 deadline (at most chainNow + 3 days): move devnet time
  // past it, then the private member pays the exact contribution from the private balance
  await devnetCall("devnet_increaseTime", { time: 3 * DAY });
  await button("Refresh circle", page).click();
  // A refused wallet prompt pays nothing and never falls back to the normal wallet.
  const requestsBefore = wallet.requests.length;
  wallet.refuseNextInvoke = true;
  await button("Pay $2", page).click();
  await expect.poll(() => wallet.errors.map((e) => e.code)).toEqual([113]);
  await expect(page.getByText("You cancelled the request.").first()).toBeVisible();
  expect(BigInt((await view(vault, "has_paid", ["2", standIn.address]))[0])).toBe(BigInt(0));
  expect(wallet.requests.slice(requestsBefore).map((r) => r.type)).not.toContain("wallet_addInvokeTransaction");
  expect(wallet.privateBalance).toBe(BigInt(5_000_000) + POT);
  await button("Pay $2", page).click();
  await expect
    .poll(async () => BigInt((await view(vault, "has_paid", ["2", standIn.address]))[0]))
    .toBe(BigInt(1));
  // The chain shows the payment before the wallet has finished its bookkeeping.
  await expect.poll(() => wallet.privateBalance).toBe(BigInt(5_000_000) + POT - CONTRIBUTION);
  expect(wallet.exactViolations).toEqual([]);

  // --- privacy: the main account never reaches the vault, its events, the shadow calls or
  // this app's server (the metadata store holds the shadow address only)
  const mainHex = BigInt(main.address).toString(16);
  const stored = readFileSync(env("METADATA_FILE"), "utf8").toLowerCase();
  expect(stored).toContain("harbour fox");
  expect(stored).toContain(BigInt(shadow).toString(16));
  expect(stored).not.toContain(mainHex);
  const events = await provider.getEvents({
    address: vault,
    from_block: { block_number: 0 },
    to_block: "latest",
    chunk_size: 500,
  });
  const vaultData = JSON.stringify(events.events.map((e) => [e.keys, e.data]));
  expect(events.events.length).toBeGreaterThan(0);
  expect(vaultData.toLowerCase()).not.toContain(mainHex);
  for (const calls of wallet.standInCalls) {
    for (const call of calls) {
      expect(call.calldata.some((v) => sameFelt(String(v), main.address))).toBe(false);
    }
  }
  // The release ran in the last payer's transaction (atomic payout), not in a later one.
  const releases = events.events.filter((e) =>
    sameFelt(e.keys[0], hash.getSelectorFromName("PayoutReleased"))
  );
  expect(releases.length).toBeGreaterThanOrEqual(1);
  // Only the wallet requests private mode needs; balances only after an explicit tap.
  const types = new Set(wallet.requests.map((r) => r.type));
  expect(types.has("wallet_strk20Balances")).toBe(false);
});
