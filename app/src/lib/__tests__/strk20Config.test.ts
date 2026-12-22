import { describe, expect, it } from "vitest";
import { publicEnv } from "../chain/config";
import {
  isPrivateModeEnabled,
  privateModeAvailability,
  REQUIRED_WALLET_API,
  SHADOW_DAPP_NAME,
  STRK20_SEPOLIA,
  strk20InfrastructureFor,
} from "../strk20/config";

const SEPOLIA_STARKZAP = {
  NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
  NEXT_PUBLIC_WALLET_MODE: "starkzap",
};

describe("STRK20 private mode feature flag", () => {
  it("is off by default, so the Cartridge passkey flow stays the only path", () => {
    expect(privateModeAvailability(SEPOLIA_STARKZAP)).toBe("off");
    expect(isPrivateModeEnabled(SEPOLIA_STARKZAP)).toBe(false);
  });

  it.each(["0", "true", "yes", "on", "", " 2 "])("stays off for NEXT_PUBLIC_PRIVATE_MODE=%j", (value) => {
    expect(privateModeAvailability({ ...SEPOLIA_STARKZAP, NEXT_PUBLIC_PRIVATE_MODE: value })).toBe("off");
  });

  it("turns on only with exactly 1 on Sepolia in starkzap mode", () => {
    expect(privateModeAvailability({ ...SEPOLIA_STARKZAP, NEXT_PUBLIC_PRIVATE_MODE: "1" })).toBe("on");
    expect(privateModeAvailability({ ...SEPOLIA_STARKZAP, NEXT_PUBLIC_PRIVATE_MODE: " 1 " })).toBe("on");
  });

  it("refuses devnet, mock/devnet wallet modes and mainnet", () => {
    expect(
      privateModeAvailability({
        NEXT_PUBLIC_PRIVATE_MODE: "1",
        NEXT_PUBLIC_WALLET_MODE: "starkzap",
        NEXT_PUBLIC_STARKNET_NETWORK: "devnet",
      })
    ).toBe("unsupportedNetwork");
    for (const mode of ["mock", "devnet", undefined]) {
      expect(
        privateModeAvailability({
          ...SEPOLIA_STARKZAP,
          NEXT_PUBLIC_WALLET_MODE: mode,
          NEXT_PUBLIC_PRIVATE_MODE: "1",
        })
      ).toBe("unsupportedWalletMode");
    }
    expect(
      privateModeAvailability({
        NEXT_PUBLIC_PRIVATE_MODE: "1",
        NEXT_PUBLIC_WALLET_MODE: "starkzap",
        NEXT_PUBLIC_STARKNET_NETWORK: "mainnet",
      })
    ).toBe("unsupportedNetwork");
  });

  it("exposes the flag to client code through publicEnv (Next.js inlines literal accesses only)", () => {
    expect(Object.keys(publicEnv())).toContain("NEXT_PUBLIC_PRIVATE_MODE");
    expect(Object.keys(publicEnv())).toContain("NEXT_PUBLIC_INVITE_TICKETS");
  });

  it("stays off with unsupportedInviteMode when V2 invite tickets are enabled", () => {
    for (const value of ["1", " 1 "]) {
      const env = { ...SEPOLIA_STARKZAP, NEXT_PUBLIC_PRIVATE_MODE: "1", NEXT_PUBLIC_INVITE_TICKETS: value };
      expect(privateModeAvailability(env)).toBe("unsupportedInviteMode");
      expect(isPrivateModeEnabled(env)).toBe(false);
    }
    for (const value of [undefined, "", "0", "true"]) {
      const env = { ...SEPOLIA_STARKZAP, NEXT_PUBLIC_PRIVATE_MODE: "1", NEXT_PUBLIC_INVITE_TICKETS: value };
      expect(privateModeAvailability(env)).toBe("on");
      expect(isPrivateModeEnabled(env)).toBe(true);
    }
  });
});

describe("pinned STRK20 Sepolia infrastructure", () => {
  it("matches the addresses verified on 2026-11-30 (strk20.starknet.io contract-addresses page)", () => {
    expect(STRK20_SEPOLIA.pool).toBe("0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91");
    expect(STRK20_SEPOLIA.anonymizer).toBe("0x010a2285310c107c731d997afc147afb7495daff6397c2d242133d9fe8d9b147");
    expect(STRK20_SEPOLIA.primerClassHash).toBe(
      "0x00123e6bc1c14ae9934e933d3f64916a6116dd6b036a922b2b1f0815e0d1d300"
    );
    expect(BigInt(STRK20_SEPOLIA.chainId)).toBe(BigInt("0x534e5f5345504f4c4941")); // SN_SEPOLIA
  });

  it("pins every infrastructure value literally, so no class, token or network pin changes unreviewed", () => {
    // Re-verification 2026-12-20: pool and anonymizer still match the contract-addresses page
    // (checked 29 Sep 2026 there); the class hashes and STRK token are the values read on Sepolia
    // on 2026-11-30 (docs/STRK20_PRIVATE_MODE.md, "Evidence"). Any edit to config.ts must fail here.
    expect(STRK20_SEPOLIA).toEqual({
      chainId: "0x534e5f5345504f4c4941",
      pool: "0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91",
      poolClassHash: "0x6d163f2b27df0f53c5b0d019366261ba8034af1bef949dee920a60fe58bcf83",
      anonymizer: "0x010a2285310c107c731d997afc147afb7495daff6397c2d242133d9fe8d9b147",
      anonymizerClassHash: "0x0b61dee4f9f6b243f5310fbfab4224128db5c4815077b6329c232f8fc9af409",
      shadowAccountClassHash: "0x070e76435b6ddb74b11665d3bc3264aaf354f59329976f3ffcb03b2ab992b78f",
      primerClassHash: "0x00123e6bc1c14ae9934e933d3f64916a6116dd6b036a922b2b1f0815e0d1d300",
      strkToken: "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d",
    });
  });

  it("is only defined for Sepolia", () => {
    expect(strk20InfrastructureFor("sepolia")).toBe(STRK20_SEPOLIA);
    expect(strk20InfrastructureFor("devnet")).toBeNull();
  });

  it("uses a stable dapp name and the shadow-account Wallet API version", () => {
    expect(SHADOW_DAPP_NAME).toBe("altinginibe");
    expect(SHADOW_DAPP_NAME.length).toBeLessThanOrEqual(31);
    expect(REQUIRED_WALLET_API).toBe("0.10.4");
  });
});
