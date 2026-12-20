/**
 * Private mode (STRK20 beta) in a real browser: the Ready / Xverse compatibility and privacy
 * details of the 2026-12-19 review. The viewing-key backup stays reachable after the warning,
 * a shield of an exact multiple of the contribution needs a second tap, the balance read asks
 * the wallet for a short authorization window, and a wallet that cannot read the join request
 * (Wallet API INVALID_REQUEST_PAYLOAD) gets a clear message with nothing sent. Same local
 * set-up as journey.private.ts: starknet-devnet, strk20Proxy.mjs and the test wallet; test
 * mUSDC and synthetic values only.
 */
import { expect, test } from "@playwright/test";
import { RpcProvider } from "starknet";
import { readChainConfig, sameFelt, type ChainConfig } from "../../src/lib/chain/config";
import { MemoryInviteKeyring } from "../../src/lib/chain/keyring";
import { createGuardedChainRpc } from "../../src/lib/chain/rpc";
import { StarknetCircleService } from "../../src/lib/chain/starknetCircleService";
import { HttpMetadataClient } from "../../src/lib/metadata/client";
import { SHADOW_DAPP_NAME, STRK20_SEPOLIA } from "../../src/lib/strk20/config";
import { BALANCE_READ_WINDOW_SECONDS } from "../../src/lib/strk20/privateWallet";
import {
  ADDRESS_FORMULA_PROBE,
  shadowAddressFromCommitment,
  shadowNonceForVault,
} from "../../src/lib/strk20/shadowIdentity";
import { connectDevnetWallet } from "../../src/lib/wallets/devnetWallet";
import { LIVE_PROBE_ANSWER } from "../../src/lib/__tests__/strk20Fixtures";
import { installTestPrivacyWallet, TEST_WALLET_NAME, TestPrivacyWallet } from "./testWallet";

const DAY = 86_400;
/** Synthetic full commitment for this test's circle (differs from the journey's). */
const COMMITMENT = "0x7e57ab1e5eed";
const GUIDE_URL = "https://strk20.starknet.io/docs/viewing-keys";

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

test("backup guidance, the shield-amount pattern, a short balance-read window and a wallet that cannot read the join", async ({
  page,
}) => {
  const origin = `http://127.0.0.1:${env("APP_PORT")}`;
  const devnetRpcUrl = env("PRIVATE_E2E_DEVNET_RPC_URL");
  const appConfig = readChainConfig(process.env) as ChainConfig;
  const config: ChainConfig = { ...appConfig, rpcUrl: devnetRpcUrl };
  const devnet = await connectDevnetWallet({ network: "devnet", rpcUrl: devnetRpcUrl });
  const provider = new RpcProvider({ nodeUrl: devnetRpcUrl });
  // Personas 3-7 as in the journey: organizer, stand-in for the shadow account, main, sink.
  const organizer = devnet.signerFor(3);
  const standIn = devnet.signerFor(5);
  const main = devnet.signerFor(6);
  const sink = devnet.personas[7].address;
  const shadow = shadowAddressFromCommitment(COMMITMENT, STRK20_SEPOLIA);
  const token = config.tokenAddress;
  const service = new StarknetCircleService({
    config,
    rpc: createGuardedChainRpc(config),
    getSigner: () => organizer,
    metadata: new HttpMetadataClient(origin),
    keyring: new MemoryInviteKeyring(),
  });
  const view = async (contractAddress: string, entrypoint: string, calldata: string[] = []) =>
    provider.callContract({ contractAddress, entrypoint, calldata }, "latest");

  // --- organizer creates a 2 mUSDC circle (test process)
  const chainNow = await service.getChainTime();
  const created = await service.createCircle(
    {
      name: "Cedar Circle",
      memberCapacity: 2,
      contributionUsdc: "2",
      periodKind: "Weekly",
      homeTimezone: "UTC",
      firstDeadlineDate: new Date((chainNow + 2 * DAY) * 1000).toISOString().slice(0, 10),
      localTime: "12:00",
      plannedStartAt: 0,
      memberNames: ["Organizer"],
      organizerDisplayName: "Ines",
    },
    organizer.address
  );
  const vault = created.circle.vaultAddress;
  const invite = service.buildInviteUrl(vault, created.circle.inviteCode, origin);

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
  await page.exposeFunction("__crewturnTestWallet", (json: string) => wallet.handle(json));
  await page.addInitScript(installTestPrivacyWallet, { name: TEST_WALLET_NAME, mainAddress: main.address });
  const panel = page.getByTestId("private-mode-panel");
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  const invokes = () => wallet.requests.filter((r) => r.type === "wallet_strk20InvokeTransaction").length;
  const pendingClaimKeys = () =>
    page.evaluate(() =>
      Object.keys(window.localStorage).filter((k) => k.startsWith("altinginibe:private-claims:"))
    );

  // --- connect and bind this circle's private identity
  await page.goto(invite);
  await expect(page.getByText("Cedar Circle").first()).toBeVisible();
  await panel.getByRole("checkbox").check();
  await button("Continue").click();
  await button(`Connect ${TEST_WALLET_NAME}`).click();
  await button("Use my private identity for this circle").click();
  await expect(panel.getByText("Private identity in this circle:")).toBeVisible();

  // --- 1. the viewing-key backup is reachable after the one-time warning, with both wallets'
  // export paths and StarkWare's guide; the app never asks for the key
  const backup = panel.getByTestId("viewing-key-backup");
  await expect(backup).toBeVisible();
  await backup.getByText("Back up your viewing key first.").click();
  await expect(backup.getByText(/Export private viewing key/)).toBeVisible();
  const guide = backup.getByRole("link", { name: "How to export and store it (StarkWare guide)" });
  await expect(guide).toHaveAttribute("href", GUIDE_URL);
  await expect(guide).toHaveAttribute("rel", "noopener noreferrer");
  await expect(backup.locator("input, textarea")).toHaveCount(0);

  // --- 2. a shield of exactly two contributions (4 mUSDC) needs a second tap
  await panel.getByText("Testnet tools", { exact: true }).click();
  await button("Mint 1,000 test USDC to my wallet").click();
  await expect(panel.getByText("1,000 test USDC minted to your wallet.")).toBeVisible();
  const before = invokes();
  await panel.getByLabel("Amount of test USDC to shield").fill("4");
  await button("Shield test USDC").click();
  await expect(panel.getByTestId("shield-pattern-warning")).toBeVisible();
  expect(invokes()).toBe(before);
  expect(wallet.privateBalance).toBe(BigInt(0));
  await button("Shield anyway").click();
  await expect(panel.getByText(/^Shielded\./)).toBeVisible();
  expect(wallet.privateBalance).toBe(BigInt(4_000_000));
  await expect(panel.getByTestId("shield-pattern-warning")).toHaveCount(0);
  // A non-multiple shields at once.
  await panel.getByLabel("Amount of test USDC to shield").fill("3");
  await button("Shield test USDC").click();
  await expect.poll(() => wallet.privateBalance).toBe(BigInt(7_000_000));
  await expect(panel.getByTestId("shield-pattern-warning")).toHaveCount(0);

  // --- 3. the balance read happens only on a tap and asks for a short authorization window
  expect(wallet.requests.some((r) => r.type === "wallet_strk20Balances")).toBe(false);
  await button("Check my private balance (asks your wallet)").click();
  await expect(panel.getByText(/^Private balance: 7 test USDC/)).toBeVisible();
  const reads = wallet.requests.filter((r) => r.type === "wallet_strk20Balances");
  expect(reads).toHaveLength(1);
  const params = reads[0].params as { tokens: string[]; valid_until?: number };
  expect(params.tokens.some((t) => sameFelt(t, token))).toBe(true);
  const nowSeconds = Math.floor(Date.now() / 1000);
  expect(typeof params.valid_until).toBe("number");
  expect(params.valid_until!).toBeGreaterThan(nowSeconds);
  expect(params.valid_until!).toBeLessThanOrEqual(nowSeconds + BALANCE_READ_WINDOW_SECONDS + 5);

  // --- 4. a wallet that cannot read the join request: clear message, nothing sent, no fallback
  await page.getByLabel("Your name in this circle").fill("Cedar Heron");
  const requestsBefore = wallet.requests.length;
  wallet.failNextInvoke = { code: 114, message: "An error occurred (INVALID_REQUEST_PAYLOAD)" };
  await button("Join privately").click();
  await expect(
    panel.getByText("Your wallet could not process this private request, so nothing was sent.", { exact: false })
  ).toBeVisible();
  expect(wallet.errors.map((e) => e.code)).toEqual([114]);
  expect(BigInt((await view(vault, "is_pending", [standIn.address]))[0])).toBe(BigInt(0));
  expect(wallet.requests.slice(requestsBefore).map((r) => r.type)).not.toContain("wallet_addInvokeTransaction");
  expect(page.url()).not.toMatch(/\/\?circle=/);
  // Nothing was sent, so the fresh claim secret of this attempt is not kept on the device.
  expect(await pendingClaimKeys()).toEqual([]);
  // The member can try again once the wallet reads the request.
  await button("Join privately").click();
  await expect(page).toHaveURL(/\/\?circle=/);
  expect(BigInt((await view(vault, "is_pending", [standIn.address]))[0])).toBe(BigInt(1));
  expect(wallet.exactViolations).toEqual([]);
});
