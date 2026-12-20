import { expect, test } from "@playwright/test";
import { hash } from "starknet";
import {
  FACTORY_ENTRYPOINTS,
  INVITE_ENTRYPOINTS,
  SAVINGS_VAULT_WRITE_ENTRYPOINTS,
  VAULT_WRITE_ENTRYPOINTS,
} from "../src/lib/contract/names";

// RFP red line "Never hold or move the money, and never be able to. No admin keys, no backup
// access, no ability to sweep a vault." The classes this suite deployed to the local devnet (the
// same build the app talks to) expose exactly the documented state-changing calls
// (docs/CONTRACT_INTERFACE.md): no upgrade, sweep, rescue, withdraw, pause or owner call, no
// entrypoint outside the ABI and no L1 handler. Token movements inside the documented calls are
// covered by the snforge tests (contracts/tests/) and the money checks in the other browser tests.

interface AbiItem {
  type: string;
  name?: string;
  state_mutability?: string;
  items?: AbiItem[];
}
interface SierraClass {
  abi: string;
  entry_points_by_type: Record<"CONSTRUCTOR" | "EXTERNAL" | "L1_HANDLER", { selector: string }[]>;
}

async function getClass(rpcUrl: string, classHash: string): Promise<SierraClass> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "starknet_getClass", params: { block_id: "latest", class_hash: classHash } }),
  });
  const json = (await res.json()) as { result?: SierraClass; error?: unknown };
  if (!json.result) throw new Error(`starknet_getClass: ${JSON.stringify(json.error)}`);
  return json.result;
}

async function classHashAt(rpcUrl: string, address: string): Promise<string> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "starknet_getClassHashAt", params: { block_id: "latest", contract_address: address } }),
  });
  return ((await res.json()) as { result: string }).result;
}

function functionsOf(abi: AbiItem[]): AbiItem[] {
  return abi.flatMap((item) =>
    item.type === "function" ? [item] : item.type === "interface" ? functionsOf(item.items ?? []) : []
  );
}

const BANNED = /upgrade|replace_class|sweep|rescue|withdraw|drain|pause|owner|admin|set_token|set_fee|transfer|redirect|emergency/i;

async function expectOnlyDocumentedWrites(rpcUrl: string, classHash: string, documented: string[]) {
  const sierra = await getClass(rpcUrl, classHash);
  const functions = functionsOf(JSON.parse(sierra.abi) as AbiItem[]);
  const writes = functions.filter((f) => f.state_mutability === "external").map((f) => f.name!);
  expect(writes.sort()).toEqual([...documented].sort());
  expect(writes.filter((name) => BANNED.test(name))).toEqual([]);
  // Every external entrypoint in the class is one of the ABI functions: nothing hidden.
  const abiSelectors = new Set(functions.map((f) => BigInt(hash.getSelectorFromName(f.name!))));
  const external = sierra.entry_points_by_type.EXTERNAL.map((e) => BigInt(e.selector));
  expect(external.length).toBe(functions.length);
  expect(external.filter((s) => !abiSelectors.has(s))).toEqual([]);
  expect(sierra.entry_points_by_type.L1_HANDLER).toEqual([]);
  expect(sierra.entry_points_by_type.CONSTRUCTOR).toHaveLength(1);
}

test("deployed factories and vault classes expose only the documented calls (no admin, upgrade or sweep)", async () => {
  const env = process.env;
  const rpcUrl = env.NEXT_PUBLIC_STARKNET_RPC_URL!;
  expect(new URL(rpcUrl).hostname).toBe("127.0.0.1");
  const factoryWrites = [FACTORY_ENTRYPOINTS.createCircle];
  const rotating = Object.values(VAULT_WRITE_ENTRYPOINTS);

  await expectOnlyDocumentedWrites(rpcUrl, await classHashAt(rpcUrl, env.NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS!), factoryWrites);
  await expectOnlyDocumentedWrites(rpcUrl, env.NEXT_PUBLIC_VAULT_CLASS_HASH!, rotating);

  // Date-locked savings mode: the same factory class, deployed with the SavingsVault class.
  expect(env.NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS, "scripts/deploy-testnet.sh deploys the savings factory on devnet").toBeTruthy();
  const savingsFactoryClass = await classHashAt(rpcUrl, env.NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS!);
  expect(BigInt(savingsFactoryClass)).toBe(BigInt(await classHashAt(rpcUrl, env.NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS!)));
  await expectOnlyDocumentedWrites(rpcUrl, env.NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH!, [
    ...rotating.filter((name) => !["set_payout_order", "confirm_order", "settle_round", "release_payout", "pay_arrears"].includes(name)),
    ...Object.values(SAVINGS_VAULT_WRITE_ENTRYPOINTS),
  ]);

  // CircleVaultV2 (invite tickets, behind NEXT_PUBLIC_INVITE_TICKETS; the app keeps V1 by default).
  expect(env.DEVNET_TICKET_VAULT_CLASS_HASH, "scripts/deploy-testnet.sh deploys the ticket factory on devnet").toBeTruthy();
  await expectOnlyDocumentedWrites(rpcUrl, env.DEVNET_TICKET_VAULT_CLASS_HASH!, [
    ...rotating,
    INVITE_ENTRYPOINTS.requestJoinWithTicket,
    INVITE_ENTRYPOINTS.revokeInvites,
  ]);
});
