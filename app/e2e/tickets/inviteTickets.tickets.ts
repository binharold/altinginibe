import { expect, test, type Page } from "@playwright/test";
import { buildRequestJoinWithTicketCall, inviteTicketFromHash } from "../../src/lib/contract/inviteTicket";
import { actAs, button, directCall, openDevnetChain } from "../devnetChain";

// V2 invite tickets (CircleVaultV2, NEXT_PUBLIC_INVITE_TICKETS=1) in the browser on a fresh local
// devnet, with the organizer's account signing each ticket: a V2 circle has no shareable link
// until the organizer signs a ticket for one account; the join page says up front when a link has
// no ticket, names another account, was cancelled, has expired or belongs to a declined account,
// and then offers no join button; the organizer sees the tickets signed on this device, cancels
// them all with revoke_invites, signs a new one, and declines a request for good. The contract
// itself refuses a cancelled ticket and a declined account. Devnet OpenZeppelin accounts only: a
// Cartridge passkey account is not covered (docs/STATUS.md).
const DAY = 86_400;

const canonical = (address: string) => `0x${BigInt(address).toString(16)}`;

test("organizer signs, lists, cancels and re-signs invite tickets; the join page explains each state", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const chain = await openDevnetChain();
  const [ana, ben, cleo] = [6, 7, 8].map((i) => canonical(chain.wallet.personas[i].address));
  const issuedRow = (page: Page, address: string) =>
    page.getByTestId("issued-tickets").getByRole("listitem").filter({ hasText: address });
  const notice = (page: Page) => page.getByTestId("invite-ticket-notice");
  const joinButton = (page: Page) => button(page, "Join with the local test wallet");
  const inviteField = (page: Page) => page.getByRole("textbox", { name: "Private invite link" });

  const org = await browser.newPage();
  await actAs(org, chain.origin, "/create", 5);
  await org.getByLabel("Circle name").fill("Ticket Circle");
  await org.getByLabel(/Member capacity/).fill("4");
  await org.getByLabel(/Contribution per period/).fill("2");
  await button(org, "Weekly").click();
  await org.getByLabel("Your name", { exact: true }).fill("Orla");
  await org.getByLabel(/I also save/).check();
  await button(org, "Create circle and get invite link").click();
  await expect(org).toHaveURL(/\/invite\/0x[\da-f]+$/i);
  const vault = new URL(org.url()).pathname.split("/").pop()!;
  const invitePath = `/invite/${vault}`;

  // A V2 circle has no shareable link until the organizer signs a ticket for one account.
  await expect(org.getByLabel(/Starknet address/)).toBeVisible();
  await expect(inviteField(org)).toHaveCount(0);

  async function signFor(address: string): Promise<string> {
    await org.getByLabel(/Starknet address/).fill(address);
    await button(org, "Sign invite").click();
    await expect(inviteField(org)).toBeVisible();
    const link = await inviteField(org).inputValue();
    expect(new URL(link).hash).toMatch(/^#t=[^&]+&ticket=v2%3A/);
    return link;
  }

  const anaLink = await signFor(ana);
  await expect(issuedRow(org, ana)).toContainText("Not used yet");

  // Another account opens Ana's link: the page says so and offers no join button.
  const other = await browser.newPage();
  await actAs(other, "", anaLink, 7);
  await expect(notice(other)).toHaveAttribute("data-state", "otherAccount");
  await expect(notice(other)).toContainText("signed for another account");
  expect(canonical(await other.getByLabel("Your account address").inputValue())).toBe(ben);
  await expect(joinButton(other)).toHaveCount(0);
  // Ana herself joins with it.
  await other.getByLabel("Acting as").selectOption("6");
  await expect(notice(other)).toHaveCount(0);
  await other.getByLabel("Your name in this circle").fill("Ana");
  await joinButton(other).click();
  await expect(other).toHaveURL(/\/\?circle=/);
  await other.close();

  // A plain link without a ticket: the page asks for a personal invite and shows the address.
  const plain = anaLink.replace(/&ticket=[^&]*/, "");
  const cleoPage = await browser.newPage();
  await actAs(cleoPage, "", plain, 8);
  await expect(notice(cleoPage)).toHaveAttribute("data-state", "missing");
  expect(canonical(await cleoPage.getByLabel("Your account address").inputValue())).toBe(cleo);
  await expect(joinButton(cleoPage)).toHaveCount(0);

  await org.reload();
  await expect(issuedRow(org, ana)).toContainText("Asked to join");

  // Cancel all invites: Ben's ticket stops working; Ana's request stays.
  const benOld = await signFor(ben);
  await expect(issuedRow(org, ben)).toContainText("Not used yet");
  await button(org, "Cancel all signed invites").click();
  await button(org, "Yes, cancel all invites").click();
  await expect(org.getByText("All earlier invites are cancelled.")).toBeVisible();
  await expect(inviteField(org)).toHaveCount(0);
  await expect(issuedRow(org, ben)).toContainText("Cancelled");
  await expect(issuedRow(org, ana)).toContainText("Asked to join");
  expect(BigInt((await chain.view(vault, "invite_epoch"))[0])).toBe(BigInt(1));

  const benPage = await browser.newPage();
  await actAs(benPage, "", benOld, 7);
  await expect(notice(benPage)).toHaveAttribute("data-state", "revoked");
  await expect(notice(benPage)).toContainText("The organizer cancelled this invite");
  await expect(joinButton(benPage)).toHaveCount(0);
  // The contract refuses the cancelled ticket too.
  const oldTicket = inviteTicketFromHash(new URL(benOld).hash)!;
  const ticketCall = (t: typeof oldTicket) =>
    buildRequestJoinWithTicketCall({ vault, applicant: t.applicant, epoch: t.epoch, expiresAt: t.expiresAt }, t.signature);
  await expect(directCall(chain, 7, vault, "request_join_with_ticket", ticketCall(oldTicket).calldata)).rejects.toThrow();

  // Re-sign from the list: Ben joins with the new ticket.
  await issuedRow(org, ben).getByRole("button", { name: "Sign a new invite" }).click();
  await expect(inviteField(org)).toBeVisible();
  const benNew = await inviteField(org).inputValue();
  await expect(issuedRow(org, ben)).toContainText("Not used yet");
  await benPage.goto(benNew);
  await expect(notice(benPage)).toHaveCount(0);
  await benPage.getByLabel("Your name in this circle").fill("Ben");
  await joinButton(benPage).click();
  await expect(benPage).toHaveURL(/\/\?circle=/);

  // Declining is permanent on V2: the dashboard says so, and a fresh ticket cannot bring Ben back.
  await org.getByRole("link", { name: "Go to circle dashboard" }).click();
  await expect(org.getByText("a declined account can never ask to join again")).toBeVisible();
  await org.getByRole("listitem").filter({ hasText: "Ben" }).getByRole("button", { name: "Reject" }).click();
  await expect.poll(async () => BigInt((await chain.view(vault, "is_rejected", [ben]))[0])).toBe(BigInt(1));
  await org.goto(chain.origin + invitePath);
  await expect(issuedRow(org, ben)).toContainText("Declined");
  await expect(issuedRow(org, ana)).toContainText("Asked to join");
  const benAfterDecline = await signFor(ben);
  await benPage.goto(benAfterDecline);
  await expect(notice(benPage)).toHaveAttribute("data-state", "rejected");
  await expect(notice(benPage)).toContainText("The organizer declined your request");
  await expect(joinButton(benPage)).toHaveCount(0);
  const freshTicket = inviteTicketFromHash(new URL(benAfterDecline).hash)!;
  await expect(directCall(chain, 7, vault, "request_join_with_ticket", ticketCall(freshTicket).calldata)).rejects.toThrow();

  // An expired ticket (30 days): the join page and the organizer's list both say so.
  const cleoLink = await signFor(cleo);
  try {
    await chain.advanceTo((await chain.chainNow()) + 31 * DAY);
    await cleoPage.goto(cleoLink);
    await expect(notice(cleoPage)).toHaveAttribute("data-state", "expired");
    await expect(notice(cleoPage)).toContainText("This invite has expired");
    await expect(joinButton(cleoPage)).toHaveCount(0);
    await org.reload();
    await expect(issuedRow(org, cleo)).toContainText("Expired");
    await expect(issuedRow(org, cleo).getByRole("button", { name: "Sign a new invite" })).toBeVisible();
  } finally {
    await chain.restoreTime();
  }
});
