/**
 * client-keeping-in-touch.spec.ts — journey, from the client's side: the
 * everyday ways a client reaches their agency, and Binx.
 *
 *   1. With the agency's weekly hours set, the client books a meeting from
 *      the portal; the agency sees it as client-booked
 *   2. The client cancels it, and the agency sees it cancelled
 *   3. The client books again; this time the agency cancels it, and the
 *      client is emailed and sees it cancelled
 *   4. The agency starts a conversation linked to the client; the client
 *      sees it unread, reads it and replies, and the agency sees the reply
 *   5. The client sends feedback about the portal to Binx (not the agency)
 *      and finds it under Your feedback
 *
 * Runs in Cedar Works (Scale plan, see DEMO.journeys).
 */
import type { Page } from "@playwright/test";

import { test, expect, DEMO, readEmail } from "../fixtures";
import { clientWithPortalContact, uniqueStamp } from "./helpers";

test.use({ actionTimeout: 15_000 });

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/**
 * Makes sure every weekday has open hours, so there's a slot to book
 * whatever day the suite runs. Only adds a block to an empty day, so it's
 * safe alongside anything else that set hours.
 */
async function ensureWeeklyHours(page: Page): Promise<void> {
  await page.goto("/settings/meetings");
  await expect(page.getByRole("switch", { name: "Self-service booking" })).toBeChecked();
  let added = false;
  for (const day of WEEKDAYS) {
    if ((await page.getByLabel(`${day} block start time`).count()) > 0) continue;
    const row = page.getByText(day, { exact: true }).locator("..");
    await row.getByRole("button", { name: "Add time block" }).click();
    await expect(page.getByLabel(`${day} block start time`)).toHaveValue("09:00");
    added = true;
  }
  if (!added) return;
  await page.getByRole("button", { name: "Save availability" }).click();
  await expect(page.getByText("Availability saved.")).toBeVisible();
}

/**
 * Books the first open time on a randomly picked day (other journeys may
 * book in this agency at the same time) and returns the meeting's title.
 */
async function bookMeeting(portal: Page, title: string): Promise<void> {
  await portal.goto("/portal/meetings");
  await portal.getByRole("button", { name: "Book a meeting" }).click();
  const dialog = portal.getByRole("dialog", { name: "Book a meeting" });
  await expect(dialog.getByText("Pick a day with open time.")).toBeVisible();
  const days = dialog.getByRole("button").filter({ hasNotText: "Cancel" });
  await expect(days.first()).toBeVisible();
  const count = await days.count();
  await days.nth(Math.floor(Math.random() * count)).click();
  await expect(dialog.getByText(/^Pick a time on /)).toBeVisible();
  await dialog.getByRole("button").filter({ hasText: /\d:\d\d/ }).first().click();
  await expect(dialog.getByText(/^Confirm your meeting on /)).toBeVisible();
  await dialog.getByLabel("What's this about? (optional)").fill(title);
  await dialog.getByRole("button", { name: "Confirm booking" }).click();
  await expect(dialog).toHaveCount(0);
}

test("client keeping in touch: book a meeting, message the team, send feedback", async ({
  journeysOwnerPage: page,
  browser,
}) => {
  test.setTimeout(240_000);
  const client = await clientWithPortalContact(page, browser, "Juniper Florals");
  const { portal } = client;
  const stamp = uniqueStamp();
  const firstMeeting = `Planting plan ${stamp}`;
  const secondMeeting = `Photo shoot walkthrough ${stamp}`;
  const opener = `Hi Casey, quick question about the spring range (${stamp}).`;
  const reply = `Spring range is a yes, tulips first (${stamp}).`;
  const feedback = `It would help to see every meeting on one calendar (${stamp}).`;

  await test.step("the agency has open hours for clients to book", async () => {
    await ensureWeeklyHours(page);
  });

  await test.step("the client books a meeting, and the agency sees it", async () => {
    await bookMeeting(portal, firstMeeting);
    const row = portal.getByRole("listitem").filter({ hasText: firstMeeting });
    await expect(row.getByText("Scheduled", { exact: true })).toBeVisible();
    await expect(row.getByText("You booked this")).toBeVisible();

    await page.goto(`/clients/${client.id}/meetings`);
    const staffRow = page.getByRole("row").filter({ hasText: firstMeeting });
    await expect(staffRow.getByText(client.contactName)).toBeVisible();
    await expect(staffRow.getByText("Scheduled", { exact: true })).toBeVisible();
  });

  await test.step("the client cancels it, and the agency sees that too", async () => {
    const row = portal.getByRole("listitem").filter({ hasText: firstMeeting });
    await row.getByRole("button", { name: "Cancel" }).click();
    await expect(row.getByText("Cancelled", { exact: true })).toBeVisible();
    await expect(row.getByRole("button", { name: "Cancel" })).toHaveCount(0);

    // The agency's list opens on Upcoming; cancelled ones have their own view.
    await page.reload();
    await expect(page.getByRole("row").filter({ hasText: firstMeeting })).toHaveCount(0);
    await page.getByRole("group", { name: "Filter meetings" }).getByRole("button", { name: "Cancelled" }).click();
    const staffRow = page.getByRole("row").filter({ hasText: firstMeeting });
    await expect(staffRow.getByText("Cancelled", { exact: true })).toBeVisible();
  });

  await test.step("when the agency cancels one, the client is told", async () => {
    await bookMeeting(portal, secondMeeting);
    const filters = page.getByRole("group", { name: "Filter meetings" });
    await page.reload();
    await filters.getByRole("button", { name: "Upcoming" }).click();
    const staffRow = page.getByRole("row").filter({ hasText: secondMeeting });
    await staffRow.getByRole("button", { name: "Cancel" }).click();
    await expect(staffRow).toHaveCount(0);
    await filters.getByRole("button", { name: "Cancelled" }).click();
    await expect(staffRow.getByText("Cancelled", { exact: true })).toBeVisible();

    const mail = await readEmail(client.contactEmail, new RegExp(`^Meeting cancelled: ${secondMeeting}$`));
    expect(mail.body).toContain(DEMO.journeys.agency);
    await portal.reload();
    const row = portal.getByRole("listitem").filter({ hasText: secondMeeting });
    await expect(row.getByText("Cancelled", { exact: true })).toBeVisible();
  });

  await test.step("the agency starts a conversation with the client", async () => {
    await page.goto("/messages");
    await page.getByRole("button", { name: "New message" }).click();
    const dialog = page.getByRole("dialog", { name: "New message" });
    await dialog.getByRole("checkbox", { name: new RegExp(DEMO.journeys.member.name) }).check();
    await dialog.getByLabel("Link to a client (optional)").selectOption({ label: client.name });
    await dialog.getByLabel("First message (optional)").fill(opener);
    await dialog.getByRole("button", { name: "Start conversation" }).click();
    await page.waitForURL(/\/messages\/[0-9a-f-]{36}$/);
    // In the thread, not just the conversation list's preview.
    await expect(page.getByRole("paragraph").filter({ hasText: opener })).toBeVisible();
  });

  await test.step("the client reads it and replies", async () => {
    await portal.goto("/portal/messages");
    const thread = portal.getByRole("link").filter({ hasText: opener });
    await expect(thread).toHaveAttribute("data-unread", "true");
    await thread.click();
    await expect(portal.getByRole("paragraph").filter({ hasText: opener })).toBeVisible();
    await portal.getByPlaceholder("Write a message…").fill(reply);
    await portal.getByRole("button", { name: "Send", exact: true }).click();
    await expect(portal.getByRole("paragraph").filter({ hasText: reply })).toBeVisible();
    await portal.reload();
    await expect(portal.getByRole("link").filter({ hasText: reply })).toHaveAttribute("data-unread", "false");

    await page.reload();
    await expect(page.getByRole("paragraph").filter({ hasText: reply })).toBeVisible();
  });

  await test.step("the client sends feedback about the portal to Binx", async () => {
    await portal.goto("/portal");
    await portal.getByRole("button", { name: "Share feedback" }).click();
    const dialog = portal.getByRole("dialog", { name: "Share feedback" });
    // Feedback goes to Binx; questions about the work go to the agency.
    await expect(dialog.getByText(`not to ${DEMO.journeys.agency}`)).toBeVisible();
    await dialog.getByText("Idea", { exact: true }).click();
    await dialog.getByLabel("What would make this better for you?").fill(feedback);
    await dialog.getByRole("button", { name: /^5 of 5/ }).click();
    await dialog.getByRole("button", { name: "Send feedback" }).click();
    const thanks = portal.getByRole("dialog", { name: "Thanks, we've got it" });
    await expect(thanks).toBeVisible();
    await thanks.getByRole("link", { name: "Your feedback" }).click();

    await expect(portal).toHaveURL(/\/portal\/feedback$/);
    const item = portal.getByRole("listitem").filter({ hasText: feedback });
    await expect(item.getByText("Received", { exact: true })).toBeVisible();
  });
});
