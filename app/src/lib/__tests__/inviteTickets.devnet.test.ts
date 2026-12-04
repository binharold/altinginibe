/**
 * V2 invite tickets end to end on starknet-devnet through StarknetCircleService, with the app's
 * NEXT_PUBLIC_INVITE_TICKETS mode (ChainConfig.inviteTickets) pointed at the CircleVaultV2
 * factory that scripts/deploy-testnet.sh adds on devnet. The organizer is a devnet
 * OpenZeppelin account: its is_valid_signature must answer 'VALID' for the vault to accept
 * the ticket. A Cartridge passkey account is not covered here (docs/STATUS.md).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { readChainConfig, sameFelt, type ChainConfig } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import { createGuardedChainRpc, type ChainRpc } from "../chain/rpc";
import type { CircleSigner } from "../chain/signer";
import { StarknetCircleService } from "../chain/starknetCircleService";
import { parseSignedInviteTicket } from "../contract/inviteTicket";
import { buildRequestJoinCall } from "../contract/callBuilder";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { connectDevnetWallet, isDevnetAvailable } from "../wallets/devnetWallet";

const config: ChainConfig | null = (() => {
  if (process.env.NEXT_PUBLIC_STARKNET_NETWORK !== "devnet") return null;
  const factory = process.env.DEVNET_TICKET_FACTORY_ADDRESS?.trim();
  const classHash = process.env.DEVNET_TICKET_VAULT_CLASS_HASH?.trim();
  if (!factory || !classHash) return null;
  try {
    const base = readChainConfig({
      ...process.env,
      NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS: factory,
      NEXT_PUBLIC_VAULT_CLASS_HASH: classHash,
      NEXT_PUBLIC_INVITE_TICKETS: "1",
      NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS: "",
      NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH: "",
    });
    return base?.inviteTickets ? base : null;
  } catch {
    return null;
  }
})();

if (!config) {
  console.log("SKIP invite-ticket devnet flow: DEVNET_TICKET_FACTORY_ADDRESS / DEVNET_TICKET_VAULT_CLASS_HASH not set.");
}

describe.skipIf(!config)("V2 invite tickets on starknet-devnet", () => {
  const cfg = config as ChainConfig;
  let rpc: ChainRpc;
  let organizerService: StarknetCircleService;
  let memberService: StarknetCircleService;
  let strangerService: StarknetCircleService;
  let organizer: CircleSigner;
  let member: CircleSigner;
  let stranger: CircleSigner;
  const organizerKeyring = new MemoryInviteKeyring();
  const memberKeyring = new MemoryInviteKeyring();

  beforeAll(async () => {
    expect(await isDevnetAvailable(cfg)).toBe(true);
    rpc = createGuardedChainRpc(cfg);
    const wallet = await connectDevnetWallet(cfg);
    [organizer, member, stranger] = [4, 5, 6].map((i) => wallet.signerFor(i));
    const metadata = new InProcessMetadataClient({ config: cfg, rpc, store: new MemoryMetadataStore() });
    // One service per person, each with its own device keyring (the member got the link).
    const make = (signer: CircleSigner, keyring = new MemoryInviteKeyring()) =>
      new StarknetCircleService({ config: cfg, rpc, getSigner: () => signer, metadata, keyring });
    organizerService = make(organizer, organizerKeyring);
    memberService = make(member, memberKeyring);
    strangerService = make(stranger);
  });

  it("a member joins with the organizer's signed ticket; request_join without one is refused", async () => {
    const created = await organizerService.createCircle(
      {
        name: "Ticket circle",
        memberCapacity: 3,
        contributionUsdc: "5",
        periodKind: "Weekly",
        homeTimezone: "UTC",
        firstDeadlineDate: "2030-01-01",
        localTime: "12:00",
        plannedStartAt: 0,
        memberNames: ["Org"],
        organizerDisplayName: "Org",
      },
      organizer.address
    );
    const vault = created.circle.vaultAddress;
    expect((await organizerService.verifyVault(vault)).ok).toBe(true);
    // The organizer joined with plain request_join (V2 allows only the organizer).
    expect(created.members.some((m) => sameFelt(m.address, organizer.address) && m.status === "approved")).toBe(true);

    // An organizer signs a ticket for the invitee after creation.
    const code = organizerKeyring.get(vault);
    expect(code).toBeTruthy();
    memberKeyring.set(vault, code!);
    const ticket = parseSignedInviteTicket(await organizerService.signInviteTicket(vault, member.address));
    expect(ticket && sameFelt(ticket.applicant, member.address)).toBe(true);
    await expect(strangerService.requestJoin(vault, {
      address: stranger.address, displayName: "Stranger", ticket: ticket!,
    })).rejects.toMatchObject({ key: "BAD_TICKET" });
    const joined = await memberService.requestJoin(vault, { address: member.address, displayName: "Member", ticket: ticket! });
    expect(joined.members.some((m) => sameFelt(m.address, member.address) && m.status === "pending")).toBe(true);

    // Without a ticket the V2 vault refuses a plain request_join from anyone but the organizer.
    await expect(
      strangerService.send("requestJoin", [buildRequestJoinCall(vault)], stranger.address)
    ).rejects.toMatchObject({ key: "BAD_TICKET" });
    // Without a ticket the app stops before signing anything.
    await expect(
      strangerService.requestJoin(vault, { address: stranger.address, displayName: "Stranger" })
    ).rejects.toMatchObject({ key: "BAD_TICKET" });
  });
});
