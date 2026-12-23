/**
 * client-access.spec.ts — journey: an agency gets into a client's accounts
 * without anyone sharing a password, and hands them back.
 *
 *   1. Staff request WordPress and Google Ads; the client is emailed once
 *   2. The client follows the steps in the portal and marks both as done
 *   3. Staff confirm one and send the other back with a reason; the client
 *      sees why and tries again
 *   4. Staff ask for WordPress to be removed; the client removes it, and
 *      both sides keep a record
 *
 * Runs in Cedar Works (see DEMO.journeys).
 */
import { test, expect, readEmail } from "../fixtures";
import { clientWithPortalContact } from "./helpers";

test.use({ actionTimeout: 15_000 });

test("client access: request, share, send back, confirm and remove", async ({ journeysOwnerPage: page, browser }) => {
  test.setTimeout(180_000);
  const { id, contactEmail, portal, context } = await clientWithPortalContact(page, browser, "Access Test");
  const row = (name: string) => page.getByRole("main").getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });

  await test.step("the portal doesn't mention accounts before any are requested", async () => {
    await portal.goto("/portal");
    await expect(portal.getByRole("link", { name: /^Messages/ })).toBeVisible();
    await expect(portal.getByRole("link", { name: /^Account access/ })).toHaveCount(0);
  });

  await test.step("staff request two accounts", async () => {
    await page.goto(`/clients/${id}/access`);
    await page.getByRole("button", { name: "Request access" }).click();
    const dialog = page.getByRole("dialog", { name: "Request access" });
    await dialog.getByRole("checkbox", { name: "WordPress" }).check();
    await dialog.getByLabel("Email to invite").fill("web@cedarworks.example.com");
    await dialog.getByLabel("Note for the client (optional)").fill("Administrator, please.");
    await dialog.getByRole("checkbox", { name: "Google Ads" }).check();
    await dialog.getByRole("button", { name: "Request 2 accounts" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row("WordPress").getByText("Waiting on client")).toBeVisible();
    await expect(row("Google Ads").getByText(/web@cedarworks/)).toBeVisible();
    const email = await readEmail(contactEmail, /needs access to 2 of your accounts/);
    expect(email.body).toContain("/portal/access");
  });

  await test.step("staff viewing the portal as the client can look but not act", async () => {
    const [preview] = await Promise.all([
      page.waitForEvent("popup"),
      page.getByText(/^View as client$/i).click(),
    ]);
    await expect(preview.getByRole("region", { name: "Portal preview" })).toBeVisible();
    await preview.goto("/portal/access");
    await expect(preview.getByRole("button", { name: "I've shared WordPress" })).toBeDisabled();
    await preview.close();
  });

  await test.step("the client follows the steps and marks both done", async () => {
    await portal.goto("/portal");
    await portal.getByRole("link", { name: /Share access to 2 accounts/ }).click();
    await expect(portal.getByRole("heading", { name: "Share WordPress" })).toBeVisible();
    await expect(portal.getByText("Administrator, please.")).toBeVisible();
    await expect(portal.getByText(/Choose Users, then Add New/)).toBeVisible();
    await portal.getByRole("button", { name: "I've shared WordPress" }).click();
    await expect(portal.getByRole("heading", { name: "Share WordPress" })).toHaveCount(0);
    await portal.getByRole("button", { name: "I've shared Google Ads" }).click();
    await expect(portal.getByRole("heading", { name: "To do" })).toHaveCount(0);
  });

  await test.step("staff confirm one and send the other back", async () => {
    await page.reload();
    await row("WordPress").getByRole("button", { name: /^It works/ }).click();
    await expect(row("WordPress").getByText("Working", { exact: true })).toBeVisible();
    await row("Google Ads").getByRole("button", { name: /^Doesn't work/ }).click();
    await row("Google Ads").getByLabel(/What's wrong/).fill("The invitation expired.");
    await row("Google Ads").getByRole("button", { name: "Send back" }).click();
    await expect(row("Google Ads").getByText("Waiting on client")).toBeVisible();
  });

  await test.step("the client sees why and tries again", async () => {
    await portal.reload();
    await expect(portal.getByText(/The invitation expired\./)).toBeVisible();
    await portal.getByRole("button", { name: "I've shared Google Ads" }).click();
    await expect(portal.getByRole("heading", { name: "To do" })).toHaveCount(0);
  });

  await test.step("access is handed back, and both sides keep the record", async () => {
    await row("WordPress").getByRole("button", { name: /^Ask to remove/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Ask them" }).click();
    await expect(row("WordPress").getByText("Being removed")).toBeVisible();
    await portal.reload();
    await portal.getByRole("button", { name: "I've removed access to WordPress" }).click();
    await expect(portal.getByRole("region", { name: "Removed" }).getByText("WordPress")).toBeVisible();
    await page.reload();
    await expect(row("WordPress").locator('[data-status="removed"]')).toBeVisible();
  });

  await context.close();
});
