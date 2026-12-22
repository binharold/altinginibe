import { expect, test } from "@playwright/test";
import { RpcProvider, uint256 } from "starknet";
import { connectDevnetWallet } from "../src/lib/wallets/devnetWallet";

// Ramp rail demo (docs/RAMPS.md section 5): this suite's server runs with
// NEXT_PUBLIC_RAMP_PROVIDER=mock. "Add money" replaces the faucet button and mints test USDC to the
// member's own wallet only; "Cash out" explains that it needs a licensed partner.
test("the testnet ramp demo adds test dollars to the member's own wallet and explains cash out", async ({ page }) => {
  const rpcUrl = process.env.NEXT_PUBLIC_STARKNET_RPC_URL!;
  const token = process.env.NEXT_PUBLIC_USDC_TOKEN_ADDRESS!;
  expect(new URL(rpcUrl).hostname).toBe("127.0.0.1");
  const rpc = new RpcProvider({ nodeUrl: rpcUrl });
  const wallet = await connectDevnetWallet({ network: "devnet", rpcUrl });
  const persona = wallet.personas[0].address;
  async function balance(address: string) {
    const [low, high] = await rpc.callContract({ contractAddress: token, entrypoint: "balance_of", calldata: [address] }, "latest");
    return uint256.uint256ToBN({ low, high });
  }

  const origin = `http://127.0.0.1:${process.env.APP_PORT}`;
  await page.goto(origin + "/");
  await expect(page.getByLabel("Acting as")).toHaveValue("0");
  await expect(page.getByRole("button", { name: "Get test dollars", exact: true })).toHaveCount(0);
  await expect(page.getByText(/A licensed partner handles card or bank payments/)).toBeVisible();

  const before = await balance(persona);
  await page.getByRole("button", { name: "Add money", exact: true }).click();
  await expect(page.getByText("$1,000 in test dollars added to your account.")).toBeVisible();
  expect((await balance(persona)) - before).toBe(BigInt(1_000_000_000));

  await page.getByRole("button", { name: "Cash out", exact: true }).click();
  await expect(page.getByText(/not available on the test network/)).toBeVisible();
  // Nothing left the member's wallet.
  expect((await balance(persona)) - before).toBe(BigInt(1_000_000_000));
});
