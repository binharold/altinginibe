import { describe, expect, it, vi } from "vitest";
import { canShowNavInvite, readInviteCircle } from "../navInvite";

const chain = vi.hoisted(() => ({ readVaultConfig: vi.fn(), readPhase: vi.fn() }));
vi.mock("../services", () => ({
  isChainMode: () => true,
  getChainCircleService: () => chain,
}));

const forming = { organizer: "0x000abc", phase: "Forming" } as const;

describe("bottom navigation Invite", () => {
  it("shows for the Forming organizer with an equivalent felt address", () => {
    expect(canShowNavInvite("0xABC", forming)).toBe(true);
  });
  it.each([["member", "0x2"], ["visitor", "0x3"]])("hides for a %s", (_, address) => {
    expect(canShowNavInvite(address, forming)).toBe(false);
  });
  it.each(["Active", "Completed", "Cancelled"] as const)("hides during %s", phase => {
    expect(canShowNavInvite("0xabc", { ...forming, phase })).toBe(false);
  });
  it("hides without a connected wallet", () => {
    expect(canShowNavInvite(null, forming)).toBe(false);
  });
  it("hides without a circle snapshot (no selection or loading)", () => {
    expect(canShowNavInvite("0xabc", null)).toBe(false);
  });
  it("hides if reading the phase fails after loading the organizer", async () => {
    chain.readVaultConfig.mockResolvedValueOnce({ organizer: forming.organizer });
    chain.readPhase.mockRejectedValueOnce(new Error("HTTP 429"));
    expect(canShowNavInvite("0xabc", await readInviteCircle("0x123"))).toBe(false);
  });
});
