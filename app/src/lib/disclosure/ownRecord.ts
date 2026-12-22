// Browser side of the member record: made on this device from chain reads, saved on this device.
// Nothing here talks to this app's server; the only requests are reads to the configured RPC node,
// the same one every circle screen reads from.
import { publicEnv, readChainConfig, sameFelt } from "../chain/config";
import { createGuardedChainRpc } from "../chain/rpc";
import type { Address } from "../types";
import type { WalletSnapshot } from "../wallets/session";
import { readMemberFacts } from "./readFacts";
import { buildMemberRecord, memberRecordFilename, serializeMemberRecord, type MemberRecord } from "./record";

export interface OwnRecordRequest {
  vault: Address;
  /** The connected identity. In private mode its address is the circle's private address. */
  wallet: Pick<WalletSnapshot, "status" | "kind" | "address" | "privateVault">;
  /** The member ticked the separate private-mode confirmation. */
  privateLinkConfirmed: boolean;
}

/**
 * The address the record is about. In private mode the record ties its holder to the circle's
 * private address, so it needs the member's own separate confirmation, and only the private
 * address of this very circle is ever used. The main wallet's address is not an input at all.
 */
export function recordAddress({ vault, wallet, privateLinkConfirmed }: OwnRecordRequest): Address {
  if (wallet.status !== "connected" || !wallet.address) throw new Error("Sign in to make a record.");
  if (wallet.kind === "private") {
    if (!sameFelt(wallet.privateVault, vault)) throw new Error("The private identity belongs to another circle.");
    if (!privateLinkConfirmed) throw new Error("The private-mode confirmation is missing.");
  }
  return wallet.address;
}

export async function prepareOwnRecord(request: OwnRecordRequest): Promise<MemberRecord> {
  const member = recordAddress(request);
  const config = readChainConfig(publicEnv());
  if (!config) throw new Error("The circle network is not configured.");
  const facts = await readMemberFacts({ rpc: createGuardedChainRpc(config), config, vault: request.vault, member });
  return buildMemberRecord(facts, Math.floor(Date.now() / 1000));
}

/** Saves the file on this device. Call it only from the member's own tap. */
export function downloadMemberRecord(record: MemberRecord): void {
  const url = URL.createObjectURL(new Blob([serializeMemberRecord(record)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = memberRecordFilename(record);
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
