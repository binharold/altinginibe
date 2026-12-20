import { expect, test, type Page } from "@playwright/test";
import { actAs, button, directCall, openDevnetChain } from "./devnetChain";

// RFP: "A second mode locks savings until a chosen date." The whole date-locked savings mode in the
// browser on a fresh local devnet: create, invite, join, approve, agree on the plan, start, pay,
// no early release (the app offers none and the contract refuses one), then after the unlock date
// each member gets back exactly their own total, and the vault ends empty.
// Personas 3 (organizer), 4 (member) and 5 (outsider) keep this file apart from circle.spec.ts (0-2).
const DAY = 86_400;
const PAYMENT = BigInt(2_000_000); // $2 in MockUSDC base units

test("a date-locked savings circle returns each member's own total only after the unlock date", async ({ browser }) => {
  test.setTimeout(240_000);
  const chain = await openDevnetChain();
  const [organizer, member, outsider] = [3, 4, 5].map((i) => chain.wallet.personas[i].address);
  await chain.fund([organizer, member], PAYMENT * BigInt(4));
  const savedOf = async (vault: string, address: string) => {
    const [low, high] = await chain.view(vault, "saved_of", [address]);
    return BigInt(low) + (BigInt(high) << BigInt(128));
  };
  const row = (page: Page, name: string) => page.getByRole("listitem").filter({ hasText: name });

  try {
    const org = await browser.newPage({ timezoneId: "Europe/London" });
    await actAs(org, chain.origin, "/create", 3);
    await org.getByTestId("circle-type-savings").click();
    await org.getByLabel("Circle name").fill("Eid Savings");
    await org.getByLabel("Your name", { exact: true }).fill("Hana");
    await org.getByLabel(/Member capacity/).fill("2");
    await org.getByLabel(/Contribution per period/).fill("2");
    await button(org, "Weekly").click();
    await org.getByLabel("Number of payments").fill("2");
    await org.getByLabel(/Unlock: days after/).fill("1");
    // The first payment date is set from devnet time, which earlier tests may have moved.
    const firstDate = new Date(((await chain.chainNow()) + 3 * DAY) * 1000).toISOString().slice(0, 10);
    await org.getByLabel("First payment date").fill(firstDate);
    await expect(org.getByText("2 payments of $2, weekly")).toBeVisible();
    await expect(org.getByText("Each member saves $4 in total")).toBeVisible();
    await button(org, "Create savings circle").click();

    const inviteField = org.getByRole("textbox", { name: "Private invite link" });
    await expect(inviteField).toBeVisible();
    const invite = new URL(await inviteField.inputValue());
    expect(invite.hash).toMatch(/^#t=.+/);
    const vault = invite.pathname.split("/").pop()!;
    expect(BigInt((await chain.view(vault, "is_member", [organizer]))[0])).toBe(BigInt(1));

    const mem = await browser.newPage({ timezoneId: "Asia/Karachi" });
    await mem.goto(invite.href);
    await mem.getByLabel("Acting as").selectOption("4");
    await mem.getByLabel("Your name in this circle").fill("Omar");
    await button(mem, "Join with the local test wallet").click();
    await expect(mem).toHaveURL(/\/\?circle=/);
    await expect(mem.getByTestId("savings-dashboard")).toBeVisible();

    await org.getByRole("link", { name: "Go to circle dashboard" }).click();
    await expect(org.getByTestId("savings-dashboard")).toBeVisible();
    await button(org, "Approve").click();
    await expect(org.getByTestId("savings-plan").getByText("Omar")).toBeVisible();
    await expect(org.getByText("1 of 2 members agreed")).toBeVisible();
    await expect(button(org, "Start saving")).toBeDisabled();

    await mem.reload();
    await button(mem, "I agree to this plan").click();
    await expect(mem.getByText("2 of 2 members agreed")).toBeVisible();
    expect(BigInt((await chain.view(vault, "is_confirmed", [member]))[0])).toBe(BigInt(1));

    await org.reload();
    await button(org, "Start saving").click();
    await expect(org.getByText("Payment 1 of 2")).toBeVisible();
    const [unlockAt] = (await chain.view(vault, "unlock_at")).map(Number);
    const [, firstDeadline] = (await chain.view(vault, "proposed_schedule")).map(Number);

    // Round 1: both save on time.
    await button(org, "Save $2 (payment 1)").click();
    await expect(org.getByText("You are up to date.")).toBeVisible();
    await mem.reload();
    await button(mem, "Save $2 (payment 1)").click();
    await expect(mem.getByText("You are up to date.")).toBeVisible();
    await expect(row(mem, "Hana").getByText("Saved", { exact: true })).toBeVisible();
    await expect(row(mem, "Omar").getByText("Saved", { exact: true })).toBeVisible();

    // Locked: no release screen while saving, and the contract refuses a release before the date.
    await expect(mem.getByTestId("savings-release")).toHaveCount(0);
    await expect(directCall(chain, 5, vault, "release_savings", [member])).rejects.toThrow(/TOO_EARLY/);
    expect(await savedOf(vault, member)).toBe(PAYMENT);

    // Round 2 opens at the first deadline. Only the organizer pays it; the member skips it.
    await chain.advanceTo(firstDeadline + 60);
    await org.reload();
    await expect(org.getByText("Payment 2 of 2")).toBeVisible();
    await button(org, "Save $2 (payment 2)").click();
    await expect(org.getByText("You are up to date.")).toBeVisible();
    await expect(directCall(chain, 5, vault, "release_savings", [organizer])).rejects.toThrow(/TOO_EARLY/);

    // Unlock date: each member's release returns exactly their own total to their own wallet.
    await chain.advanceTo(unlockAt + 60);
    const [orgBefore, memBefore, outsiderBefore] = await Promise.all([organizer, member, outsider].map(chain.balance));
    await mem.reload();
    await expect(mem.getByText("Unlocked", { exact: true })).toBeVisible();
    await expect(mem.getByTestId("savings-payments")).toHaveCount(0);
    await button(mem, "Get my $2 back").click();
    await expect(button(mem, "Send Hana their $4")).toBeEnabled();
    await expect(button(mem, "Get my $2 back")).toHaveCount(0);
    expect((await chain.balance(member)) - memBefore).toBe(PAYMENT);

    await org.reload();
    await expect(button(org, "Send Omar their $2")).toHaveCount(0);
    await button(org, "Get my $4 back").click();
    await expect(org.getByText("Everyone's savings have been sent back.")).toBeVisible();
    await expect(org.getByTestId("savings-release").getByRole("button")).toHaveCount(0);
    expect((await chain.balance(organizer)) - orgBefore).toBe(PAYMENT * BigInt(2));
    expect(await chain.balance(member)).toBe(memBefore + PAYMENT);
    expect(await chain.balance(outsider)).toBe(outsiderBefore);
    expect(await chain.balance(vault)).toBe(BigInt(0));
    expect(await savedOf(vault, organizer)).toBe(BigInt(0));
  } finally {
    await chain.restoreTime();
  }
});
