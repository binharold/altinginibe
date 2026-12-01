/**
 * Optional HTTP smoke against a running app (APP_BASE_URL, e.g. http://127.0.0.1:3071)
 * built with the same devnet NEXT_PUBLIC_* variables. Exercises the real
 * /api/circles route handlers, the JSON file store and server-side SNIP-12
 * verification through is_valid_signature. Skipped when APP_BASE_URL is unset.
 */
import { describe, expect, it } from "vitest";
import { readChainConfig, type ChainConfig } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import { createChainRpc, createRpcProvider } from "../chain/rpc";
import type { CircleSigner } from "../chain/signer";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { HttpMetadataClient } from "../metadata/client";
import { connectDevnetWallet } from "../wallets/devnetWallet";

const base = process.env.APP_BASE_URL?.replace(/\/$/, "");
const config: ChainConfig | null = (() => {
  if (!base || process.env.NEXT_PUBLIC_STARKNET_NETWORK !== "devnet") return null;
  try {
    return readChainConfig(process.env);
  } catch {
    return null;
  }
})();

if (!config) console.log("SKIP http metadata smoke: set APP_BASE_URL and the devnet NEXT_PUBLIC_* variables.");

describe.skipIf(!config)("metadata routes over HTTP", () => {
  it("registers, reads with the code only, and accepts a signed join claim", async () => {
    const cfg = config as ChainConfig;
    const wallet = await connectDevnetWallet(cfg);
    const [org, member] = [wallet.signerFor(6), wallet.signerFor(7)];
    let current: CircleSigner = org;
    const service = new StarknetCircleService({
      config: cfg,
      rpc: createChainRpc(createRpcProvider(cfg.rpcUrl)),
      getSigner: () => current,
      metadata: new HttpMetadataClient(base),
      keyring: new MemoryInviteKeyring(),
    });
    const created = await service.createCircle(
      {
        name: "HTTP smoke circle",
        memberCapacity: 2,
        contributionUsdc: "1",
        periodKind: "Weekly",
        homeTimezone: "Asia/Manila",
        firstDeadlineDate: "2030-01-01",
        localTime: "08:00",
        plannedStartAt: 0,
        memberNames: ["Org"],
        organizerDisplayName: "Org",
        organizerIsMember: false,
      },
      org.address
    );
    const vault = created.circle.vaultAddress;
    expect(created.circle.name).toBe("HTTP smoke circle");

    const list = await fetch(`${base}/api/circles`);
    expect(list.status).toBe(405);
    const wrong = await fetch(`${base}/api/circles/${vault}/view`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: "f".repeat(32) }),
    });
    expect(wrong.status).toBe(404);

    current = member;
    const joined = await service.requestJoin(vault, { address: member.address, displayName: "Member" });
    const pending = joined.members.find((m) => m.status === "pending");
    expect(pending).toMatchObject({ displayName: "Member", claimMatched: true });
    await expect.poll(async () => {
      const details = await service.readDetails(vault);
      return details.members.find((m) => m.status === "pending")?.nameVerified;
    }, { timeout: 12_000 }).toBe(true);
  });
});
