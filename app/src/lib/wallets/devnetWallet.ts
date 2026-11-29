/**
 * Local test wallet for starknet-devnet ONLY.
 *
 * Safety rules (see docs/DECISIONS.md, F2-A):
 * - Enabled only when NEXT_PUBLIC_STARKNET_NETWORK=devnet AND the RPC answers the
 *   devnet-only method devnet_getConfig. Sepolia/mainnet nodes never answer it.
 * - Keys are the devnet's own public test fixtures, fetched at runtime with
 *   devnet_getPredeployedAccounts. They are never committed, bundled or put in a
 *   NEXT_PUBLIC_ variable, and only live in memory for this page session.
 * - This is the only file under src/ allowed to construct a starknet.js Account
 *   from a raw key (enforced by securityBoundaries.test.ts).
 */
import { Account, stark, type TypedData } from "starknet";
import type { ChainConfig } from "../chain/config";
import { assertChainIdAllowed } from "../contract/network";
import { createRpcProvider } from "../chain/rpc";
import type { CircleSigner } from "../chain/signer";

export interface DevnetPersona {
  index: number;
  address: string;
}

interface DevnetAccountFixture {
  address: string;
  /** Held in memory only. */
  secret: string;
}

async function devnetRpc<T>(rpcUrl: string, method: string, params: unknown = {}): Promise<T> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`${method} failed with HTTP ${res.status}`);
  const json = (await res.json()) as { result?: T; error?: unknown };
  if (json.error !== undefined || json.result === undefined) {
    throw new Error(`${method} returned an error`);
  }
  return json.result;
}

/**
 * True only for a real starknet-devnet node on the configured devnet network:
 * the build must say "devnet", the node must answer the devnet-only
 * devnet_getConfig, and its starknet_chainId must not be mainnet (a devnet can be
 * started with --chain-id MAINNET; we refuse it so local signing never produces
 * SN_MAIN signatures).
 */
export async function isDevnetAvailable(config: Pick<ChainConfig, "network" | "rpcUrl">): Promise<boolean> {
  if (config.network !== "devnet") return false;
  try {
    const cfg = await devnetRpc<Record<string, unknown>>(config.rpcUrl, "devnet_getConfig");
    if (typeof cfg !== "object" || cfg === null || !("total_accounts" in cfg)) return false;
    const chainId = await devnetRpc<string>(config.rpcUrl, "starknet_chainId", []);
    assertChainIdAllowed("devnet", String(chainId));
    return true;
  } catch {
    return false;
  }
}

async function loadFixtures(rpcUrl: string): Promise<DevnetAccountFixture[]> {
  const raw = await devnetRpc<Array<Record<string, unknown>>>(rpcUrl, "devnet_getPredeployedAccounts");
  return raw
    .filter((a) => typeof a.address === "string" && typeof a.private_key === "string")
    .map((a) => ({ address: String(a.address), secret: String(a.private_key) }));
}

export interface DevnetWallet {
  personas: DevnetPersona[];
  signerFor(index: number): CircleSigner;
}

/**
 * Connects to the local devnet and exposes its predeployed accounts as personas,
 * so one browser can play the organizer and every member. The prefunded account
 * pays devnet fees itself, so the user never sees a gas step.
 */
export async function connectDevnetWallet(
  config: Pick<ChainConfig, "network" | "rpcUrl">
): Promise<DevnetWallet> {
  if (!(await isDevnetAvailable(config))) {
    throw new Error("Local test wallet is only available on a starknet-devnet node.");
  }
  const fixtures = await loadFixtures(config.rpcUrl);
  if (fixtures.length === 0) throw new Error("Devnet has no predeployed accounts.");
  const provider = createRpcProvider(config.rpcUrl);
  const signers = new Map<number, CircleSigner>();

  return {
    personas: fixtures.map((f, index) => ({ index, address: f.address })),
    signerFor(index: number): CircleSigner {
      const fixture = fixtures[index];
      if (!fixture) throw new Error(`No devnet persona #${index}`);
      const cached = signers.get(index);
      if (cached) return cached;
      const account = new Account({
        provider,
        address: fixture.address,
        signer: fixture.secret,
      });
      const signer: CircleSigner = {
        address: fixture.address,
        async execute(calls) {
          const res = await account.execute(calls);
          return { transactionHash: res.transaction_hash };
        },
        async signTypedData(typedData: TypedData) {
          return stark.formatSignature(await account.signMessage(typedData));
        },
      };
      signers.set(index, signer);
      return signer;
    },
  };
}

/** Test helper: mints MockUSDC through the devnet persona (MockUSDC.mint is public test minting). */
export function buildMintCall(token: string, recipient: string, amount: bigint) {
  const mask = (BigInt(1) << BigInt(128)) - BigInt(1);
  return {
    contractAddress: token,
    entrypoint: "mint",
    calldata: [recipient, (amount & mask).toString(10), (amount >> BigInt(128)).toString(10)],
  };
}
