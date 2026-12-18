/**
 * team-and-permissions.spec.ts — journeys: growing the team, and what each
 * role can do.
 *
 *   1. The owner invites a new teammate by email → they follow the link,
 *      create an account and verify it → onboarding offers "Join Cedar Works"
 *      (not just "Name your agency") → they land in Cedar Works as an admin,
 *      and the owner sees them on the roster
 *   2. A member (Jamie, seeded) does the day-to-day work — clients, client
 *      status, draft invoices, recording payments — while the money and
 *      access decisions (issuing, voiding, deleting, portal access, plan,
 *      payouts, invitations) stay with owners and admins. The UI never offers
 *      a member what the API would refuse.
 *
 * Runs in Cedar Works (Scale plan, see DEMO.journeys).
 */
import { test, expect, DEMO, EMAIL_OUTBOX, readEmail } from "../fixtures";
import { CONTACT_PASSWORD, createClient, linkIn, uniqueStamp } from "./helpers";

test("team: invite a teammate by email; they join with the right role", async ({
  journeysOwnerPage: page,
  browser,
}) => {
  test.slow();
  test.skip(!EMAIL_OUTBOX, "needs EMAIL_OUTBOX_DIR to read the invite email");
  const stamp = uniqueStamp();
  const email = `riley+${stamp}@${DEMO.journeys.staffDomain}`;
  const name = `Riley Quinn ${stamp}`;

  await test.step("the owner sends the invite", async () => {
    await page.goto("/team/invitations");
    await page.getByLabel("Email").fill(email);
    await page.getByRole("combobox", { name: "Role" }).selectOption({ label: "Admin" });
    await page.getByRole("button", { name: "Send invite" }).click();
    await expect(page.getByText(`Invitation sent to ${email}.`)).toBeVisible();
    // The list below the form picks the new invite up without a reload.
    const pending = page.getByRole("row").filter({ hasText: email });
    await expect(pending).toContainText(`${email}Admin${DEMO.journeys.owner.name}`, { timeout: 15_000 });
  });

  const context = await browser.newContext();
  const invitee = await context.newPage();

  await test.step("they create an account from the emailed link", async () => {
    const mail = await readEmail(email, /invited you to join Cedar Works/);
    await invitee.goto(linkIn(mail.body, /\/auth\/accept-invite/));
    await invitee.getByRole("link", { name: "Create account" }).click();
    await invitee.getByLabel("Full name").fill(name);
    await invitee.getByLabel("Email").fill(email);
    await invitee.getByLabel("Password").fill(CONTACT_PASSWORD);
    await invitee.getByRole("button", { name: "Create account" }).click();
    await expect(invitee.getByRole("main").getByRole("status")).toContainText("Check your email", { timeout: 20_000 });
    const verify = await readEmail(email, /verify/i);
    await invitee.goto(linkIn(verify.body, /\/auth\/verify-email/));
    // The page verifies on load, signs them in, and moves on to onboarding.
    await invitee.waitForURL(/\/onboarding\/two/, { timeout: 20_000 });
  });

  await test.step("onboarding offers the team that invited them, and joining lands them in it", async () => {
    // Regression: this used to be only "Name your agency", so an invited
    // teammate opened an empty agency of their own instead of joining.
    await expect(invitee.getByRole("heading", { name: "You've been invited" })).toBeVisible({ timeout: 20_000 });
    await expect(invitee.getByRole("listitem").filter({ hasText: DEMO.journeys.agency })).toContainText(
      `${DEMO.journeys.owner.name} invited you as an admin.`,
    );
    await invitee.getByRole("button", { name: `Join ${DEMO.journeys.agency}` }).click();
    await invitee.waitForURL(/\/dashboard/, { timeout: 20_000 });

    // An admin: invitations are theirs to manage. First visit, so the welcome
    // tour is open; the page's own tip waits for it instead of stacking on top.
    await invitee.goto("/team/invitations");
    await expect(invitee).toHaveURL(/\/team\/invitations/);
    await expect(invitee.getByRole("dialog", { name: "Welcome to Binx" })).toBeVisible();
    await expect(invitee.getByRole("dialog", { name: "Bring your team in" })).toHaveCount(0);
    await invitee.getByRole("button", { name: "Skip" }).click();
    await invitee.getByRole("button", { name: "Got it" }).click();
    await expect(invitee.getByRole("button", { name: "Send invite" })).toBeVisible();
  });
  await context.close();

  await test.step("the owner sees them on the roster, and the invite is no longer pending", async () => {
    await page.goto("/team");
    await expect(page.getByRole("main").getByText(name)).toBeVisible();
    await page.goto("/team/invitations");
    await expect(page.getByRole("button", { name: "Send invite" })).toBeVisible(); // the page has loaded
    await expect(page.getByRole("row").filter({ hasText: email }).filter({ hasText: /pending/i })).toHaveCount(0);
  });
});

test("team: a member does the day-to-day work; money and access stay with owners and admins", async ({
  journeysMemberPage: member,
  journeysOwnerPage: owner,
}) => {
  test.slow();
  const stamp = uniqueStamp();
  let client: Awaited<ReturnType<typeof createClient>>;
  let invoiceUrl = "";
  let number = "";

  await test.step("a member adds a client, and sees its details and status but not portal access", async () => {
    client = await createClient(member, `Juniper Studio ${stamp}`, {
      name: "Morgan Lee",
      email: `morgan+${stamp}@${DEMO.journeys.peopleDomain}`,
    });
    await member.goto(`/clients/${client.id}/settings`);
    const sections = member.getByRole("navigation", { name: "Settings sections" });
    await expect(sections.getByRole("button", { name: "Details" })).toBeVisible();
    await expect(sections.getByRole("button", { name: "Status" })).toBeVisible();
    for (const hidden of ["Client portal", "Branding", "Danger zone"]) {
      await expect(sections.getByRole("button", { name: hidden })).toHaveCount(0);
    }
  });

  await test.step("they draft an invoice but can't issue or delete it", async () => {
    await member.goto("/invoices/new");
    await member.getByRole("combobox", { name: "Client" }).selectOption({ label: client.name });
    await member.getByLabel("Line 1 description").fill("Moodboard");
    await member.getByLabel("Line 1 unit price").fill("750");
    await member.getByRole("button", { name: "Create draft" }).click();
    await expect(member.getByText("An owner or admin issues invoices.")).toBeVisible({ timeout: 20_000 });
    invoiceUrl = member.url();
    number = (await member.getByRole("article").getByRole("heading", { level: 1 }).textContent())!.trim();
    await expect(member.getByRole("button", { name: "Issue invoice" })).toHaveCount(0);
    await expect(member.getByRole("button", { name: "Delete" })).toHaveCount(0);
  });

  await test.step("once the owner issues it, the member records the payment but can't void it", async () => {
    await owner.goto(invoiceUrl);
    await owner.getByRole("button", { name: "Issue invoice" }).click();
    await owner.getByRole("dialog", { name: `Issue ${number}?` }).getByRole("button", { name: "Issue invoice" }).click();
    await expect(owner.getByRole("button", { name: "Void" })).toBeVisible();

    await member.goto(invoiceUrl);
    await expect(member.getByRole("button", { name: "Record payment" })).toBeVisible();
    await expect(member.getByRole("button", { name: "Void" })).toHaveCount(0);
    await member.getByRole("button", { name: "Record payment" }).click();
    const dialog = member.getByRole("dialog");
    await expect(dialog.getByLabel("Amount")).toHaveValue("750.00");
    await dialog.getByLabel("Method").selectOption({ label: "Check" });
    await dialog.getByRole("button", { name: "Record payment" }).click();
    await expect(dialog).toHaveCount(0, { timeout: 15_000 });
    await expect(member.getByRole("article").locator('[data-status="paid"]')).toBeVisible();
  });

  await test.step("invitations, plan and payouts are off limits", async () => {
    await member.goto("/team/invitations");
    await expect(member).toHaveURL(/\/team$/);
    await expect(member.getByRole("button", { name: "Send invite" })).toHaveCount(0);

    await member.goto("/settings/plan");
    await expect(member.getByText("Only the agency owner can change the plan.")).toBeVisible();

    await member.goto("/settings/payouts");
    await expect(member.getByText("Only owners and admins can see and manage payouts.")).toBeVisible();
  });
});
