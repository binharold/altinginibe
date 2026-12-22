import { expect, test, type Page } from "@playwright/test";
import { decodeRoundInfo, decodeSchedule } from "../src/lib/chain/codec";
import { actAs, button, directCall, openDevnetChain } from "./devnetChain";

// RFP: the circle's rules on-chain ("late-payment rules, exit rules") and the member's summary
// ("our circle, N members, $X a month, my payout comes in <month>"), in the browser on a fresh
// local devnet. Covered here: leaving before the start costs nothing; each member's summary names
// the month of their own payout slot in their own time zone; a member whose payout slot has opened
// can no longer leave (the app says so and the contract refuses); a missed round is settled after
// the grace period with what was collected, shows up as arrears, and paying it sends exactly one
// contribution to that round's recipient; a payment after the deadline but within the grace period
// is marked late and, as the last payment, still releases the pot in the same transaction.
// Personas 6-9 keep this file apart from circle.spec.ts (0-2) and savings.spec.ts (3-5).
const DAY = 86_400;
const PAYMENT = BigInt(2_000_000); // $2 in MockUSDC base units

function monthIn(unixSeconds: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en", { month: "long", timeZone }).format(new Date(unixSeconds * 1000));
}

test("late payment, arrears and exit rules, and each member's payout month", async ({ browser }) => {
  test.setTimeout(300_000);
  const chain = await openDevnetChain();
  const [mona, pavel, quinn, rosa] = [6, 7, 8, 9].map((i) => chain.wallet.personas[i].address);
  await chain.fund([mona, pavel, quinn], PAYMENT * BigInt(5));
  const row = (page: Page, name: string) => page.getByRole("listitem").filter({ hasText: name });
  const zones = { mona: "Asia/Karachi", pavel: "Europe/London", quinn: "America/Los_Angeles" };

  try {
    const org = await browser.newPage({ timezoneId: zones.mona });
    await actAs(org, chain.origin, "/create", 6);
    await org.getByLabel("Circle name").fill("Rules Circle");
    await org.getByLabel(/Member capacity/).fill("4");
    await org.getByLabel(/Contribution per period/).fill("2");
    await button(org, "Weekly").click();
    await org.getByLabel("Your name", { exact: true }).fill("Mona");
    await org.getByLabel(/I also save/).check();
    await button(org, "Create circle and get invite link").click();
    const inviteField = org.getByRole("textbox", { name: "Private invite link" });
    await expect(inviteField).toBeVisible();
    const invite = await inviteField.inputValue();
    const vault = new URL(invite).pathname.split("/").pop()!;

    const pages: Record<string, Page> = {};
    for (const [key, persona, name, zone] of [
      ["pavel", 7, "Pavel", zones.pavel],
      ["quinn", 8, "Quinn", zones.quinn],
      ["rosa", 9, "Rosa", "UTC"],
    ] as const) {
      const page = await browser.newPage({ timezoneId: zone });
      await page.goto(invite);
      await page.getByLabel("Acting as").selectOption(String(persona));
      await page.getByLabel("Your name in this circle").fill(name);
      await button(page, "Join with the local test wallet").click();
      await expect(page).toHaveURL(/\/\?circle=/);
      pages[key] = page;
    }
    const { pavel: p, quinn: q, rosa: r } = pages;

    await org.getByRole("link", { name: "Go to circle dashboard" }).click();
    for (const name of ["Pavel", "Quinn", "Rosa"]) {
      await row(org, name).getByRole("button", { name: "Approve" }).click();
      await expect(row(org, name).getByRole("button", { name: "Remove" })).toBeVisible();
    }

    // Exit rule 1: leaving before the start costs nothing and returns nothing.
    await r.reload();
    await button(r, "Leave circle").click();
    await expect(r.getByText(/Leaving before the circle starts costs \$0 and returns \$0/)).toBeVisible();
    await button(r, "Confirm leave").click();
    await expect.poll(async () => BigInt((await chain.view(vault, "is_member", [rosa]))[0])).toBe(BigInt(0));
    await r.close();

    await org.reload();
    await expect(row(org, "Rosa")).toHaveCount(0);
    await button(org, "Set payout order & dates").click();
    for (const [i, page] of [org, p, q].entries()) {
      if (i > 0) await page.reload();
      await button(page, /^Confirm order & dates/).click();
      await expect
        .poll(async () => BigInt((await chain.view(vault, "is_confirmed", [[mona, pavel, quinn][i]]))[0]))
        .toBe(BigInt(1));
    }
    const schedule = decodeSchedule(await chain.view(vault, "proposed_schedule"));
    expect(schedule.order.map(BigInt)).toEqual([mona, pavel, quinn].map(BigInt));
    const [d1, d2, d3] = schedule.deadlines;
    await org.reload();
    await button(org, "Start circle").click();
    await expect(org.getByText("Round 1 of 3", { exact: true })).toBeVisible();

    // "my payout comes in <month>": each member sees the month of their own slot's date, in their
    // own time zone.
    for (const [page, deadline, zone] of [
      [org, d1, zones.mona],
      [p, d2, zones.pavel],
      [q, d3, zones.quinn],
    ] as const) {
      if (page !== org) await page.reload();
      await expect(
        page.getByText(`Rules Circle · 3 members · $2/week · your payout: ${monthIn(deadline, zone)}`, { exact: true })
      ).toBeVisible();
    }

    // Round 1 (Mona receives): Pavel pays on time, Quinn does not pay. Pavel's slot is still ahead.
    await expect(button(p, "Leave circle")).toBeVisible();
    await button(p, "Pay $2").click();
    await expect(row(p, "Pavel").getByText("Paid", { exact: true })).toBeVisible();

    // After the grace period the round closes with what was collected.
    await chain.advanceTo(d1 + DAY + 60);
    const monaBefore = await chain.balance(mona);
    await org.reload();
    // Quinn can already pay round 2, which is open; that payment would close round 1 as well.
    await q.reload();
    await expect(button(q, "Pay round 2 ($2)")).toBeVisible();
    await expect(q.getByText(/Your payment also closes round 1, which is overdue/)).toBeVisible();
    // One tap closes the round and sends the pot; nothing is left to release.
    await expect(org.getByTestId("close-round").getByText(/The money collected goes to Mona/)).toBeVisible();
    await button(org, "Close round 1 and send the pot").click();
    await expect(org.getByText("Round 2 of 3", { exact: true })).toBeVisible();
    await expect(org.getByRole("button", { name: /^Release payout/ })).toHaveCount(0);
    await expect.poll(() => chain.balance(mona)).toBe(monaBefore + PAYMENT);
    expect(decodeRoundInfo(await chain.view(vault, "round_info", ["1"]))).toMatchObject({
      payers: 1, requiredPayers: 2, settled: true, payoutOwed: BigInt(0),
    });

    // Exit rule 2: Pavel's payout slot (round 2) has opened, so he can no longer leave.
    await p.reload();
    await expect(p.getByText("Round 2 of 3", { exact: true })).toBeVisible();
    await expect(p.getByText("You can only leave while your payout slot is still in the future.")).toBeVisible();
    await expect(button(p, "Leave circle")).toHaveCount(0);
    await expect(directCall(chain, 7, vault, "leave", [])).rejects.toThrow(/EXIT_LOCKED/);
    // Quinn's slot (round 3) is still ahead.
    await q.reload();
    await expect(button(q, "Leave circle")).toBeVisible();

    // Late-payment rule: the missed round is arrears, and paying it sends exactly one
    // contribution to that round's recipient.
    await expect(q.getByText("$2 owed (Rounds: 1)")).toBeVisible();
    await button(q, "Pay round 1 ($2)").click();
    await expect.poll(() => chain.balance(mona)).toBe(monaBefore + PAYMENT * BigInt(2));
    await expect(q.getByText("No overdue balances in this circle.")).toBeVisible();
    expect(BigInt((await chain.view(vault, "has_paid", ["1", quinn]))[0])).toBe(BigInt(1));

    // Round 2 (Pavel receives): after the deadline but within the grace period Quinn pays late,
    // then Mona's last payment releases the pot to Pavel in the same transaction.
    await chain.advanceTo(d2 + 3_600);
    await q.reload();
    await button(q, "Pay $2").click();
    await expect(row(q, "Quinn").getByText("Paid late", { exact: true })).toBeVisible();
    const pavelBefore = await chain.balance(pavel);
    await org.reload();
    await button(org, "Pay $2").click();
    await expect(org.getByText("Round 3 of 3", { exact: true })).toBeVisible();
    expect(await chain.balance(pavel)).toBe(pavelBefore + PAYMENT * BigInt(2));
    expect(decodeRoundInfo(await chain.view(vault, "round_info", ["2"]))).toMatchObject({
      payers: 2, requiredPayers: 2, settled: true, payoutOwed: BigInt(0),
    });
    expect(await chain.balance(vault)).toBe(BigInt(0));
  } finally {
    await chain.restoreTime();
  }
});
