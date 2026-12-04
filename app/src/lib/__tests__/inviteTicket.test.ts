/**
 * V2 invite tickets (docs/CONTRACT_INTERFACE.md, "Proposed V2"): the app's SNIP-12 hash equals the
 * vault's invite_hash for the same fixed vector as contracts/tests/invites.cairo, and the
 * request_join calldata carries the ticket and a bounded signature.
 */
import { describe, expect, it } from "vitest";
import {
  buildRequestJoinWithTicketCall,
  INVITE_DOMAIN_VERSION,
  inviteTicketMessageHash,
  inviteTicketTypedData,
} from "../contract/inviteTicket";

// Same vector as `the_ticket_hash_is_the_snip12_hash_starknet_js_computes` in invites.cairo.
const VECTOR = { vault: "0x1234", epoch: 7, expiresAt: 1700086400 };
const ORGANIZER = "0x3e9";
const VECTOR_HASH = "0x5c40ec0d81e5f6551af24075cc6031784512ede1e9e4e41285007cf97e2e6d3";

describe("V2 invite tickets", () => {
  it("hashes like the vault's invite_hash (shared vector)", () => {
    expect(inviteTicketMessageHash(VECTOR, ORGANIZER, "SN_SEPOLIA")).toBe(VECTOR_HASH);
  });

  it("binds the hash to the vault, epoch, expiry, organizer and chain", () => {
    const base = inviteTicketMessageHash(VECTOR, ORGANIZER, "SN_SEPOLIA");
    expect(inviteTicketMessageHash({ ...VECTOR, vault: "0x1235" }, ORGANIZER, "SN_SEPOLIA")).not.toBe(base);
    expect(inviteTicketMessageHash({ ...VECTOR, epoch: 8 }, ORGANIZER, "SN_SEPOLIA")).not.toBe(base);
    expect(inviteTicketMessageHash({ ...VECTOR, expiresAt: VECTOR.expiresAt + 1 }, ORGANIZER, "SN_SEPOLIA")).not.toBe(base);
    expect(inviteTicketMessageHash(VECTOR, "0x3ea", "SN_SEPOLIA")).not.toBe(base);
    expect(inviteTicketMessageHash(VECTOR, ORGANIZER, "SN_MAIN")).not.toBe(base);
  });

  it("uses a version that no library reads as a number", () => {
    expect(INVITE_DOMAIN_VERSION).toBe("v1");
    expect(inviteTicketTypedData(VECTOR, "SN_SEPOLIA").domain).toEqual({
      name: "Circle Invite",
      version: "v1",
      chainId: "SN_SEPOLIA",
      revision: "1",
    });
    expect(() => inviteTicketTypedData({ ...VECTOR, epoch: -1 }, "SN_SEPOLIA")).toThrow();
    expect(() => inviteTicketTypedData({ ...VECTOR, expiresAt: 0 }, "SN_SEPOLIA")).toThrow();
  });

  it("builds request_join_with_ticket(ticket, signature) calldata with a bounded signature", () => {
    const call = buildRequestJoinWithTicketCall(VECTOR, ["0xaa", "0xbb"]);
    expect(call.entrypoint).toBe("request_join_with_ticket");
    expect(call.contractAddress).toBe("0x1234");
    expect(call.calldata).toEqual(["4660", "7", "1700086400", "2", "170", "187"]);
    expect(() => buildRequestJoinWithTicketCall(VECTOR, [])).toThrow();
    expect(() => buildRequestJoinWithTicketCall(VECTOR, Array(129).fill("0x1"))).toThrow();
  });
});
