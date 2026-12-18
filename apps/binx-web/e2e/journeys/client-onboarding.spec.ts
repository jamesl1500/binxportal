/**
 * client-onboarding.spec.ts — journey: an agency owner signs a new client
 * and gets them into their portal.
 *
 *   1. Clients (empty) → New client → fill every field → Create client
 *   2. Step 2 of 2 (portal setup) → invite the primary contact
 *   3. The contact opens the emailed invite, sets a password, lands in the portal
 *   4. Back on the client's page the contact shows as active, details all saved
 *   5. Edit details from the client's settings; archive, find it under archived, restore
 *
 * Runs in Cedar Works (Scale plan, see DEMO.journeys).
 */
import { test, expect, DEMO, EMAIL_OUTBOX, readEmail } from "../fixtures";

test("client onboarding: create a client, invite their contact, they reach the portal", async ({
  journeysOwnerPage: page,
  browser,
}) => {
  test.slow();
  const stamp = Date.now();
  const clientName = `Juniper Bakery ${stamp}`;
  const contactEmail = `owner+${stamp}@${DEMO.journeys.peopleDomain}`;

  await test.step("create the client from the clients list", async () => {
    await page.goto("/clients");
    await page.getByRole("link", { name: "New client" }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: "New client" })).toBeVisible();

    await page.getByLabel("Client name").fill(clientName);
    await page.getByLabel("Primary contact").fill("Rosa Juniper");
    await page.getByLabel("Website").fill("https://juniperbakery.example.com");
    await page.getByLabel("Contact email").fill(contactEmail);
    await page.getByLabel("Contact phone").fill("+1 555 0199");
    await page.getByLabel("Billing address").fill("8 Mill Lane\nBurlington, VT 05401");
    await page.getByLabel("Notes").fill("Wholesale bakery, three locations.");
    await page.getByRole("button", { name: "Create client" }).click();

    await expect(page).toHaveURL(/\/clients\/new\/portal-setup\?clientId=/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { level: 1, name: `Set up ${clientName}'s portal` })).toBeVisible();
  });

  await test.step("brand the portal and invite the contact (prefilled from the client)", async () => {
    const branding = page.getByRole("region", { name: "Make it theirs" });
    await branding.getByLabel("Primary colour", { exact: true }).fill("#7c3aed");
    await branding.getByLabel("Welcome message").fill("Welcome to your Cedar Works portal, Rosa!");
    await branding.getByRole("button", { name: "Save branding" }).click();
    await expect(page.getByText(/branding saved|saved/i).first()).toBeVisible();

    const invite = page.getByRole("region", { name: "Invite them in" });
    await expect(invite.getByLabel("Contact email")).toHaveValue(contactEmail);
    await invite.getByLabel("Contact title").fill("Founder");
    await invite.getByRole("button", { name: "Invite" }).click();
    await expect(page.getByText(`Invitation sent to ${contactEmail}`)).toBeVisible();
    const pending = invite.getByRole("listitem").filter({ hasText: contactEmail });
    await expect(pending).toContainText(`invited by ${DEMO.journeys.owner.name}`);
    await expect(page.getByText("All set — you can manage access any time from the client's Settings.")).toBeVisible();
  });

  await test.step("the contact accepts the emailed invite and lands in the portal", async () => {
    test.skip(!EMAIL_OUTBOX, "needs EMAIL_OUTBOX_DIR to read the invite email");
    const mail = await readEmail(contactEmail, /.*/);
    expect(mail.subject).toBe(`${DEMO.journeys.owner.name} invited you to ${DEMO.journeys.agency}'s client portal`);
    const link = mail.body.match(/https?:\/\/\S+/g)?.find((url) => /invit|accept/i.test(url));
    expect(link, "an accept link in the invite email").toBeTruthy();
    const context = await browser.newContext();
    const contact = await context.newPage();
    await contact.goto(new URL(link!).pathname + new URL(link!).search);
    await contact.getByRole("link", { name: "Create my login" }).click();
    await expect(contact.getByRole("heading", { level: 1, name: `Join ${clientName}'s portal` })).toBeVisible();
    await expect(contact.getByLabel("Email")).toHaveValue(contactEmail);
    await contact.getByLabel("Full name").fill("Rosa Juniper");
    await contact.getByLabel("Password").fill("juniper-bakery-portal-2026");
    await contact.getByRole("button", { name: "Create account" }).click();
    await expect(contact.getByRole("main").getByRole("status")).toContainText("Account created. Check your email to verify your address.");

    const verify = await readEmail(contactEmail, /verif|confirm/i);
    const verifyLink = new URL(verify.body.match(/https?:\/\/\S+/)![0]);
    await contact.goto(verifyLink.pathname + verifyLink.search);
    // Verifying signs them in and brings them back to the invite, ready to accept.
    await expect(contact.getByRole("heading", { level: 1, name: `${clientName}'s portal is ready` })).toBeVisible({
      timeout: 20_000,
    });
    await contact.getByRole("button", { name: `Enter ${clientName}'s portal` }).click();
    await expect(contact).toHaveURL(/\/portal(\?|$|\/)/, { timeout: 20_000 });
    // First visit opens the portal tour; a new contact can skip it.
    await expect(contact.getByRole("dialog", { name: "Welcome, Rosa" })).toBeVisible();
    await contact.getByRole("button", { name: "Skip tour" }).click();
    await expect(contact.getByText(`${clientName} · ${DEMO.journeys.agency}`)).toBeVisible();
    await expect(contact.getByRole("heading", { level: 1, name: /, Rosa$/ })).toBeVisible();
    await expect(contact.getByRole("blockquote")).toHaveText("Welcome to your Cedar Works portal, Rosa!");
    await context.close();
  });

  await test.step("back on the client's page: details saved, contact active", async () => {
    await page.goto("/clients");
    await page.getByRole("link", { name: clientName }).click();
    await expect(page.getByRole("heading", { level: 1, name: clientName })).toBeVisible();
    await expect(page.getByText("Added").first()).toContainText("Rosa Juniper");
    const setup = page.getByRole("region", { name: `Finish setting up ${clientName}` });
    await expect(setup.getByText("2 of 3 done")).toBeVisible();
    await expect(setup.getByRole("link", { name: /Add their branding \(done\)/ })).toBeVisible();
    await expect(setup.getByRole("link", { name: /Invite them to the portal \(done\)/ })).toBeVisible();

    await page.getByRole("navigation", { name: "Client" }).getByRole("link", { name: "Settings" }).click();
    await expect(page.getByLabel("Contact phone")).toHaveValue("+1 555 0199");
    await expect(page.getByLabel("Billing address")).toHaveValue("8 Mill Lane\nBurlington, VT 05401");

    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Client portal" }).click();
    const contactRow = page.getByRole("listitem").filter({ hasText: contactEmail });
    await expect(contactRow).toContainText("Rosa Juniper");
    await expect(contactRow).toContainText("joined");
  });

  await test.step("edit the client's details", async () => {
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Details" }).click();
    await page.getByLabel("Billing email").fill(`accounts+${stamp}@${DEMO.journeys.peopleDomain}`);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText(/saved|updated/i).first()).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Billing email")).toHaveValue(`accounts+${stamp}@${DEMO.journeys.peopleDomain}`);
  });

  await test.step("archive the client, find it under Archived, restore it", async () => {
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Status" }).click();
    await page.getByRole("button", { name: "Archive", exact: true }).click();
    await page.getByRole("button", { name: "Archive client" }).click();
    await expect(page.getByRole("button", { name: "Restore" })).toBeVisible();

    await page.goto("/clients");
    await expect(page.getByRole("tab", { name: /Archived/ })).toBeVisible(); // the list has loaded
    await expect(page.getByRole("link", { name: clientName })).toHaveCount(0);
    await page.getByRole("tab", { name: /Archived/ }).click();
    const row = page.getByRole("row").filter({ hasText: clientName });
    await expect(row).toContainText("Archived");
    await row.getByRole("button", { name: "Restore" }).click();
    await expect(row).toHaveCount(0); // restored, so it leaves the Archived tab
    await page.getByRole("tab", { name: /Active/ }).click();
    await expect(page.getByRole("link", { name: clientName })).toBeVisible();
  });
});
