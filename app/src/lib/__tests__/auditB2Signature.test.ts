/**
 * 2026-12-01 audit (aq2) Bulgu 2: the paymaster accepted signatures up to 128 felts, but the
 * account check behind its quota (metadata/verify.ts) and the metadata routes refused anything
 * over 64, so a long passkey (WebAuthn) or session signature failed with 401/400 without the
 * account ever being asked. One shared limit now applies everywhere, and the metadata body cap
 * leaves room for a maximal signature.
 */
import { describe, expect, it } from "vitest";
import { normalizeFelt } from "../chain/config";
import { handleClaim, handleRegister, type MetadataDeps } from "../metadata/handlers";
import { METADATA_MAX_BODY_BYTES } from "../metadata/server";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import { verifyAccountSignature } from "../metadata/verify";
import { PAYMASTER_MAX_SIGNATURE_LENGTH } from "../paymasterPolicy";
import { MAX_ACCOUNT_SIGNATURE_FELTS, MAX_SIGNATURE_JSON_BYTES } from "../signatureLimits";
import { CHAIN_ID, FakeChain, installVault, signTyped, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const PASSKEY = "0xbeef";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;

/** A 100-felt signature, like a WebAuthn signer's (client-data bytes are one felt each). */
const LONG_SIGNATURE = Array.from({ length: 100 }, (_, i) => `0x${(i + 1).toString(16)}`);

describe("Bulgu 2: one signature length limit", () => {
  it("the paymaster, the account check and the metadata routes share one limit", () => {
    expect(PAYMASTER_MAX_SIGNATURE_LENGTH).toBe(MAX_ACCOUNT_SIGNATURE_FELTS);
    expect(MAX_ACCOUNT_SIGNATURE_FELTS).toBe(128);
    // 128 full-size felts as JSON fit next to the 4 KB of other fields.
    const maximal = JSON.stringify(Array.from({ length: 128 }, () => `0x${"f".repeat(64)}`));
    expect(maximal.length).toBeLessThanOrEqual(MAX_SIGNATURE_JSON_BYTES);
    expect(METADATA_MAX_BODY_BYTES).toBe(4_096 + MAX_SIGNATURE_JSON_BYTES);
  });

  it("a 100-felt signature reaches the account's own check, and a 129-felt one never does", async () => {
    const chain = new FakeChain();
    chain.classHashes.set(normalizeFelt(PASSKEY), "0xacc");
    const seen: number[] = [];
    chain.setView(PASSKEY, "is_valid_signature", (calldata) => {
      seen.push(Number(calldata[1]));
      return ["0x56414c4944"];
    });
    const td = buildCircleActionTypedData({
      chainId: CHAIN_ID,
      action: "claim",
      vault: normalizeFelt(VAULT),
      fields: { displayName: "Pat", inviteCodeHash: await sha256Hex(CODE) },
      issuedAt: NOW,
    });
    expect(await verifyAccountSignature(chain, PASSKEY, td, LONG_SIGNATURE)).toBe("valid");
    expect(seen).toEqual([100]);
    const tooLong = Array.from({ length: 129 }, () => "0x1");
    expect(await verifyAccountSignature(chain, PASSKEY, td, tooLong)).toBe("invalid");
    expect(seen).toEqual([100]);
  });

  it("a metadata claim with a 100-felt passkey signature is checked and stored, not refused as 400", async () => {
    const chain = new FakeChain();
    chain.addAccount(ORG, ORG_KEY);
    installVault(chain, { organizer: ORG, roster: [ORG] });
    chain.classHashes.set(normalizeFelt(PASSKEY), "0xacc");
    chain.setView(PASSKEY, "is_valid_signature", () => ["0x56414c4944"]);
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => NOW };
    const fields = { name: "Our susu", homeTimezone: "UTC", localTime: "12:00", inviteCodeHash: await sha256Hex(CODE), organizerName: "Ada" };
    const reg = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields, issuedAt: NOW });
    expect((await handleRegister({ vault: VAULT, ...fields, address: ORG, issuedAt: NOW, signature: signTyped(reg, ORG, ORG_KEY) }, deps)).status).toBe(200);
    const body = { inviteCode: CODE, address: PASSKEY, displayName: "Pat", issuedAt: NOW, signature: LONG_SIGNATURE };
    expect(JSON.stringify(body).length).toBeLessThan(METADATA_MAX_BODY_BYTES);
    // installVault answers is_pending true for everyone: the claim is verified.
    expect(await handleClaim(VAULT, body, deps)).toEqual({ status: 200, body: { verified: true } });
  });
});
