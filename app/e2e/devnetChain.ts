import { expect, type Page } from "@playwright/test";
import { RpcProvider, uint256 } from "starknet";
import { assertChainIdAllowed } from "../src/lib/contract/network";
import { buildMintCall, connectDevnetWallet, type DevnetWallet } from "../src/lib/wallets/devnetWallet";

// Shared helpers for browser tests that need the local devnet directly: balances, test minting,
// direct contract calls (to prove the contract refuses what the app hides) and devnet time.

export interface DevnetChain {
  rpcUrl: string;
  rpc: RpcProvider;
  wallet: DevnetWallet;
  origin: string;
  view(contractAddress: string, entrypoint: string, calldata?: string[]): Promise<string[]>;
  balance(address: string): Promise<bigint>;
  fund(addresses: string[], atLeast: bigint): Promise<void>;
  chainNow(): Promise<number>;
  /** Moves devnet time forward to `target` (unix seconds) and mines a block there. */
  advanceTo(target: number): Promise<void>;
  /** Puts devnet time back to where it was when the chain was opened, plus the wall time spent. */
  restoreTime(): Promise<void>;
}

async function devnetRpc(rpcUrl: string, method: string, params: unknown): Promise<unknown> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = (await res.json()) as { result?: unknown; error?: unknown };
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json.result;
}

export async function openDevnetChain(): Promise<DevnetChain> {
  const rpcUrl = process.env.NEXT_PUBLIC_STARKNET_RPC_URL!;
  const token = process.env.NEXT_PUBLIC_USDC_TOKEN_ADDRESS!;
  expect(new URL(rpcUrl).hostname).toBe("127.0.0.1");
  expect(process.env.NEXT_PUBLIC_STARKNET_NETWORK).toBe("devnet");
  const rpc = new RpcProvider({ nodeUrl: rpcUrl });
  assertChainIdAllowed("devnet", await rpc.getChainId());
  const wallet = await connectDevnetWallet({ network: "devnet", rpcUrl });
  const view = (contractAddress: string, entrypoint: string, calldata: string[] = []) =>
    rpc.callContract({ contractAddress, entrypoint, calldata }, "latest");
  async function balance(address: string) {
    const [low, high] = await view(token, "balance_of", [address]);
    return uint256.uint256ToBN({ low, high });
  }
  async function chainNow() {
    const block = await rpc.getBlockWithTxHashes("latest");
    return Number(block.timestamp);
  }
  const startChain = await chainNow();
  const startWall = Math.floor(Date.now() / 1000);

  return {
    rpcUrl,
    rpc,
    wallet,
    origin: `http://127.0.0.1:${process.env.APP_PORT}`,
    view,
    balance,
    chainNow,
    async fund(addresses, atLeast) {
      const mints = [];
      for (const address of addresses) {
        if ((await balance(address)) < atLeast) mints.push(buildMintCall(token, address, BigInt(1_000_000_000)));
      }
      if (mints.length) {
        const tx = await wallet.signerFor(0).execute(mints);
        await rpc.waitForTransaction(tx.transactionHash);
      }
    },
    async advanceTo(target) {
      const now = await chainNow();
      // devnet_increaseTime mines a block with the new timestamp.
      if (target > now) await devnetRpc(rpcUrl, "devnet_increaseTime", { time: target - now });
    },
    async restoreTime() {
      // Later tests in this suite schedule circles from the current time; keep the original offset.
      const elapsed = Math.floor(Date.now() / 1000) - startWall;
      await devnetRpc(rpcUrl, "devnet_setTime", { time: startChain + elapsed });
    },
  };
}

/** Sends one call from a devnet persona straight to a vault, bypassing the app. */
export async function directCall(
  chain: DevnetChain,
  persona: number,
  contractAddress: string,
  entrypoint: string,
  calldata: string[]
): Promise<void> {
  const tx = await chain.wallet.signerFor(persona).execute([{ contractAddress, entrypoint, calldata }]);
  const receipt = await chain.rpc.waitForTransaction(tx.transactionHash);
  if (!receipt.isSuccess()) throw new Error(`${entrypoint} reverted`);
}

export const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });

/** Opens `path` as devnet persona `index` (the "Acting as" choice persists per browser context). */
export async function actAs(page: Page, origin: string, path: string, index: number) {
  await page.goto(origin + path);
  const select = page.getByLabel("Acting as");
  await expect(select).toBeEnabled();
  if ((await select.inputValue()) !== String(index)) {
    await select.selectOption(String(index));
  }
  await expect(select).toHaveValue(String(index));
}
