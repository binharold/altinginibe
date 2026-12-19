/**
 * V2 invite tickets (docs/CONTRACT_INTERFACE.md, "Proposed V2"): the app's SNIP-12 hash equals the
 * vault's invite_hash for the same fixed vector as contracts/tests/invites.cairo, and the
 * request_join calldata carries the ticket and a bounded signature.
 */
import { describe, expect, it } from "vitest";
import {
  buildRequestJoinWithTicketCall,
  encodeSignedInviteTicket,
  INVITE_DOMAIN_VERSION,
  inviteTicketFromHash,
  inviteTicketMessageHash,
  inviteTicketTypedData,
  MAX_INVITE_SIGNATURE_LEN,
  parseSignedInviteTicket,
} from "../contract/inviteTicket";

// Same vector as `the_ticket_hash_is_the_snip12_hash_starknet_js_computes` in invites.cairo.
const VECTOR = { vault: "0x1234", applicant: "0x3ea", epoch: 7, expiresAt: 1700086400 };
const ORGANIZER = "0x3e9";
const VECTOR_HASH = "0x4491fac0edb83e5813de343bd657ce5d50de194b97c7aff8ee3f87efe0f47b";

describe("V2 invite tickets", () => {
  it("hashes like the vault's invite_hash (shared vector)", () => {
    expect(inviteTicketMessageHash(VECTOR, ORGANIZER, "SN_SEPOLIA")).toBe(VECTOR_HASH);
  });

  it("binds the hash to the vault, applicant, epoch, expiry, organizer and chain", () => {
    const base = inviteTicketMessageHash(VECTOR, ORGANIZER, "SN_SEPOLIA");
    expect(inviteTicketMessageHash({ ...VECTOR, vault: "0x1235" }, ORGANIZER, "SN_SEPOLIA")).not.toBe(base);
    expect(inviteTicketMessageHash({ ...VECTOR, applicant: "0x3eb" }, ORGANIZER, "SN_SEPOLIA")).not.toBe(base);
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
    expect(call.calldata).toEqual(["4660", "1002", "7", "1700086400", "2", "170", "187"]);
    expect(() => buildRequestJoinWithTicketCall(VECTOR, [])).toThrow();
    expect(() => buildRequestJoinWithTicketCall(VECTOR, Array(129).fill("0x1"))).toThrow();
  });

  it("stores a signed ticket in one canonical string form and refuses anything else", () => {
    const encoded = encodeSignedInviteTicket({ applicant: "0x3ea", epoch: 3, expiresAt: 1_900_000_000, signature: ["0x0AB", "12"] });
    expect(encoded).toBe("v2:0x3ea:3:1900000000:0xab,0xc");
    expect(inviteTicketFromHash(`#t=some-code&ticket=${encodeURIComponent(encoded)}`)).toEqual({ applicant: "0x3ea", epoch: 3, expiresAt: 1_900_000_000, signature: ["0xab", "0xc"] });
    const max = Array.from({ length: MAX_INVITE_SIGNATURE_LEN }, () => "0x1").join(",");
    expect(parseSignedInviteTicket(`v2:0x3ea:0:1:${max}`)?.signature).toHaveLength(MAX_INVITE_SIGNATURE_LEN);
    for (const bad of [
      `v2:0x3ea:0:1:${max},0x1`, // 129 felts
      "v2:0x3ea:0:1:", // no signature
      "v2:0x3ea:0:0:0x1", // no expiry
      "v2:0x3ea:4294967296:1:0x1", // epoch beyond u32
      "v2:0x3ea:0:1:0x01", // not canonical
      "v2:0x3ea:0:1:0xAB", // upper case
      "v1:0:1:0x1",
      "v2:0x0:0:1:0x1",
      `v2:0x3ea:0:1:0x${"f".repeat(64)}`, // not a felt
      42,
      null,
    ]) {
      expect(parseSignedInviteTicket(bad)).toBeNull();
    }
    expect(() => encodeSignedInviteTicket({ applicant: "0x3ea", epoch: 0, expiresAt: 1, signature: [] })).toThrow();
  });
});
