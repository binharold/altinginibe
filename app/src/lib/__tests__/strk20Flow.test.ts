import { describe, expect, it } from "vitest";
import {
  membershipOf,
  privateCircleActions,
  privateStep,
  releasableRoundsFor,
  type PrivateFlowInput,
} from "../strk20/privateFlow";
import type { CircleDetails } from "../types";

const VAULT = "0x7a017";
const SHADOW = "0x5ad0";

const BASE: PrivateFlowInput = {
  availability: "on",
  acknowledged: true,
  walletCount: 1,
  connection: "none",
  boundVault: null,
  viewedVault: VAULT,
  binding: false,
  errorKey: null,
};

describe("private-mode panel steps", () => {
  it("renders nothing unless the flag is on (Cartridge stays the default)", () => {
    for (const availability of ["off", "unsupportedNetwork", "unsupportedWalletMode"] as const) {
      expect(privateStep({ ...BASE, availability })).toBe("off");
    }
  });

  it("shows the warning screen first", () => {
    expect(privateStep({ ...BASE, acknowledged: false })).toBe("intro");
    expect(privateStep({ ...BASE, acknowledged: false, connection: "connected" })).toBe("intro");
  });

  it("asks for a wallet, or explains that none is installed", () => {
    expect(privateStep(BASE)).toBe("chooseWallet");
    expect(privateStep({ ...BASE, walletCount: 0 })).toBe("noWallet");
    expect(privateStep({ ...BASE, connection: "connecting" })).toBe("connecting");
  });

  it("needs this circle's identity after connecting, and is ready once it is bound", () => {
    expect(privateStep({ ...BASE, connection: "connected" })).toBe("needsBinding");
    expect(privateStep({ ...BASE, connection: "connected", binding: true })).toBe("binding");
    expect(privateStep({ ...BASE, connection: "connected", boundVault: VAULT })).toBe("ready");
    expect(privateStep({ ...BASE, connection: "connected", boundVault: "0x0" + VAULT.slice(2) })).toBe("ready");
  });

  it("never reuses another circle's identity", () => {
    expect(privateStep({ ...BASE, connection: "connected", boundVault: "0x7a018" })).toBe("needsBinding");
  });

  it("separates the unregistered wallet from other failures", () => {
    expect(privateStep({ ...BASE, connection: "connected", errorKey: "PRIVATE_NOT_REGISTERED" })).toBe(
      "notRegistered"
    );
    expect(privateStep({ ...BASE, errorKey: "PRIVATE_WRONG_NETWORK" })).toBe("error");
  });
});

describe("private circle actions", () => {
  it("offers Join privately only in Forming to a non-member", () => {
    expect(
      privateCircleActions({ phase: "Forming", membership: "none", shadowBalance: null, releasableRounds: [] })
        .canJoin
    ).toBe(true);
    expect(
      privateCircleActions({ phase: "Forming", membership: "pending", shadowBalance: null, releasableRounds: [] })
        .canJoin
    ).toBe(false);
    expect(
      privateCircleActions({ phase: "Active", membership: "none", shadowBalance: null, releasableRounds: [] }).canJoin
    ).toBe(false);
  });

  it("offers Return to private balance when the shadow account holds a pot or is owed one", () => {
    const base = { phase: "Active" as const, membership: "member" as const, releasableRounds: [] as number[] };
    expect(privateCircleActions({ ...base, shadowBalance: BigInt(0) }).canReturnToPrivate).toBe(false);
    expect(privateCircleActions({ ...base, shadowBalance: null }).canReturnToPrivate).toBe(false);
    expect(privateCircleActions({ ...base, shadowBalance: BigInt(4_000_000) }).canReturnToPrivate).toBe(true);
    expect(
      privateCircleActions({ ...base, shadowBalance: BigInt(0), releasableRounds: [1] }).canReturnToPrivate
    ).toBe(true);
    expect(
      privateCircleActions({ ...base, membership: "none", shadowBalance: BigInt(5) }).canReturnToPrivate
    ).toBe(false);
  });
});

describe("circle state of the shadow account", () => {
  const details = {
    circle: { phase: "Active" },
    members: [
      { address: SHADOW, status: "approved", exitEffectiveRound: 0 },
      { address: "0xb0b", status: "pending", exitEffectiveRound: 0 },
      { address: "0xca201", status: "approved", exitEffectiveRound: 3 },
    ],
    rounds: [
      { round: 1, recipient: SHADOW, settled: true, forfeited: false, payoutOwed: "4000000" },
      { round: 2, recipient: SHADOW, settled: true, forfeited: false, payoutOwed: "0" },
      { round: 3, recipient: "0xb0b", settled: true, forfeited: false, payoutOwed: "1" },
      { round: 4, recipient: SHADOW, settled: false, forfeited: false, payoutOwed: "0" },
    ],
  } as unknown as CircleDetails;

  it("reads membership from the loaded roster", () => {
    expect(membershipOf(details, SHADOW)).toBe("member");
    expect(membershipOf(details, "0xb0b")).toBe("pending");
    expect(membershipOf(details, "0xca201")).toBe("left");
    expect(membershipOf(details, "0xdead")).toBe("none");
    expect(membershipOf(details, null)).toBe("none");
  });

  it("lists only settled rounds paid to the shadow account with a payout still owed", () => {
    expect(releasableRoundsFor(details, SHADOW)).toEqual([1]);
    expect(releasableRoundsFor(details, null)).toEqual([]);
  });
});
