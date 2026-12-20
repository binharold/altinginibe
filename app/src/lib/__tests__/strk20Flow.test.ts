import { describe, expect, it } from "vitest";
import { validateDisplayName } from "../metadata/typedData";
import {
  membershipOf,
  privateCircleActions,
  privateStep,
  releasableRoundsFor,
  shadowBalanceKey,
  suggestPrivateNickname,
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
    for (const availability of [
      "off",
      "unsupportedNetwork",
      "unsupportedWalletMode",
      "unsupportedInviteMode",
    ] as const) {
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

describe("shadow balance refresh key (review O2)", () => {
  const base = {
    circle: { phase: "Active" },
    members: [{ address: SHADOW, status: "approved", exitEffectiveRound: 0 }],
    contributions: [{ round: 1, member: "0xb0b", paid: true }],
    rounds: [
      { round: 1, recipient: SHADOW, settled: false, forfeited: false, payoutOwed: "0", payoutReleased: false },
      { round: 2, recipient: "0xb0b", settled: false, forfeited: false, payoutOwed: "0", payoutReleased: false },
    ],
  };
  const clone = () => JSON.parse(JSON.stringify(base)) as CircleDetails;

  it("stays the same when polling returns new but equal details", () => {
    expect(shadowBalanceKey(clone(), SHADOW)).toBe(shadowBalanceKey(clone(), SHADOW));
    expect(shadowBalanceKey(null, SHADOW)).toBe("");
    expect(shadowBalanceKey(clone(), null)).toBe("");
  });

  it("changes when a round settles, a payout changes, a payment lands or the membership changes", () => {
    const before = shadowBalanceKey(clone(), SHADOW);
    const settled = clone();
    settled.rounds[0].settled = true;
    settled.rounds[0].payoutOwed = "1000000";
    const released = clone();
    released.rounds[0].payoutReleased = true;
    const paid = clone();
    paid.contributions.push({ round: 1, member: "0xca201", paid: true, late: false });
    const left = clone();
    left.members[0].exitEffectiveRound = 2;
    for (const changed of [settled, released, paid, left]) {
      expect(shadowBalanceKey(changed, SHADOW)).not.toBe(before);
    }
  });

  it("changes when another member's arrears to this identity flip an unpaid entry to paid", () => {
    // readDetails lists every eligible payer of an opened round, paid or not. pay_arrears sends
    // the contribution straight to the round's recipient and leaves settled and payout_owed as
    // they were, so only the paid flag shows that the shadow balance changed.
    const owed = clone();
    owed.rounds[0].settled = true;
    owed.contributions = [{ round: 1, member: "0xb0b", paid: false, late: false }];
    const arrearsPaid = JSON.parse(JSON.stringify(owed)) as CircleDetails;
    arrearsPaid.contributions[0].paid = true;
    expect(shadowBalanceKey(arrearsPaid, SHADOW)).not.toBe(shadowBalanceKey(owed, SHADOW));
  });
});

describe("nickname suggestion (review A2)", () => {
  it("is a valid display name that carries no personal data", () => {
    for (let i = 0; i < 50; i += 1) {
      const name = suggestPrivateNickname();
      expect(validateDisplayName(name)).toBe(name);
      expect(name).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+ [1-9][0-9]$/);
    }
  });

  it("uses the given randomness and stays in range at the edges", () => {
    expect(suggestPrivateNickname(() => 0)).toBe("Calm Falcon 10");
    expect(suggestPrivateNickname(() => 0.999999)).toBe("Clever Heron 99");
    expect(suggestPrivateNickname(() => 1)).toBe("Clever Heron 99");
  });
});
