/**
 * client-proposals.spec.ts — journey, from the client's side: deciding on
 * the agency's proposals.
 *
 *   1. The agency sends a proposal built from a catalog service
 *   2. The client sees it waiting: on their home page, in the checklist and
 *      under Proposals → "Awaiting your decision"
 *   3. They read the scope and price, consent to e-sign and sign; the signed
 *      record arrives by email and the signing certificate is in the portal
 *   4. The agency sees it signed by the client
 *   5. A second proposal is declined with a reason the agency can read
 *   6. Nothing is left waiting: both are under history, the checklist is done
 *
 * Runs in Cedar Works (Scale plan, see DEMO.journeys).
 */
import type { Page } from "@playwright/test";

import { clickUntilVisible, expect, readEmail, test } from "../fixtures";
import { clientWithPortalContact, uniqueStamp, usd } from "./helpers";

async function addService(page: Page, name: string, price: string, description: string): Promise<void> {
  await page.goto("/settings/services");
  await page.getByRole("button", { name: "Add service" }).first().click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Pricing").selectOption("fixed");
  await page.getByLabel(/^Price/).fill(price);
  await page.getByLabel("Description").fill(description);
  await page.getByRole("button", { name: "Add service" }).last().click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
}

/** Drafts a proposal for the client from one catalog service, sends it, and returns its id. */
async function sendProposal(
  page: Page,
  { title, service, client, contact }: { title: string; service: string; client: string; contact: { name: string; email: string } },
): Promise<string> {
  await page.goto("/proposals/new");
  // The <label> wraps the <select>, so its accessible name includes the
  // option text; find the select inside the "Client" label instead.
  await page.locator("label", { hasText: /^Client/ }).locator("select").selectOption({ label: client });
  await page.getByLabel(/^Title$/).fill(title);
  await page.getByLabel("Recipient name").fill(contact.name);
  await page.getByLabel("Recipient email").fill(contact.email);
  const select = page.getByLabel("Add from services");
  await select.selectOption((await select.locator("option", { hasText: service }).first().getAttribute("value"))!);
  await page.getByRole("button", { name: /create draft/i }).click();
  await page.waitForURL(/\/proposals\/[0-9a-f-]{36}$/);
  const id = page.url().split("/").pop()!;
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Send proposal" }).click();
  await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
  return id;
}

test("client proposals: review and sign one, decline another with a reason", async ({
  journeysOwnerPage: page,
  browser,
}) => {
  test.setTimeout(240_000);
  const stamp = uniqueStamp();
  const client = await clientWithPortalContact(page, browser, "Ferngully Florists");
  const { portal } = client;
  const contact = { name: client.contactName, email: client.contactEmail };
  const service = `Brand refresh ${stamp}`;
  const signTitle = `Brand refresh for ${client.name}`;
  const declineTitle = `Packaging redesign for ${client.name}`;
  let signId = "";
  let declineId = "";

  await test.step("the agency sends a proposal", async () => {
    await addService(page, service, "6400", "Logo, palette and a one-page brand guide.");
    signId = await sendProposal(page, { title: signTitle, service, client: client.name, contact });
  });

  await test.step("the client sees it waiting on their home page and under Proposals", async () => {
    await portal.goto("/portal");
    await expect(portal.getByRole("link", { name: new RegExp(`Review “${signTitle}”`) })).toBeVisible();
    const checklist = portal.getByRole("region", { name: "Getting started" });
    await expect(checklist.getByRole("link", { name: /^Review your proposal/ })).toBeVisible();

    await portal.goto("/portal/proposals");
    await expect(portal.getByText("1 awaiting your decision — review the scope and sign in one click.")).toBeVisible();
    const awaiting = portal.getByRole("region", { name: "Awaiting your decision" });
    await awaiting.getByRole("link", { name: new RegExp(signTitle) }).click();
    await expect(portal).toHaveURL(new RegExp(`/portal/proposals/${signId}$`));
  });

  await test.step("they read the scope and price, then sign it", async () => {
    // One h1 (the page header); the document's own title sits below it.
    await expect(portal.getByRole("heading", { level: 1 })).toHaveText(signTitle);
    await expect(portal.getByRole("heading", { level: 2, name: signTitle })).toBeVisible();
    await expect(portal.getByText("Read it through, then sign or decline at the bottom.")).toBeVisible();
    await expect(portal.getByText("Logo, palette and a one-page brand guide.")).toBeVisible();
    await expect(portal.getByRole("row", { name: new RegExp(service) })).toContainText(usd(6400));

    const sign = portal.getByRole("button", { name: "Sign proposal" });
    await clickUntilVisible(portal.getByRole("button", { name: "Sign this proposal" }), sign);
    // Signing waits on e-sign consent.
    await expect(sign).toBeDisabled();
    await portal.getByRole("checkbox").check();
    await sign.click();
    await expect(portal.getByText(`${contact.name} · ${contact.email}`)).toBeVisible({ timeout: 20_000 });
    await expect(portal.getByText(/^Signed [A-Z][a-z]+ \d{1,2}, \d{4} in the client portal$/)).toBeVisible();
    await expect(portal.getByRole("button", { name: "Sign this proposal" })).toHaveCount(0);
  });

  await test.step("the signed record: by email, and the certificate in the portal", async () => {
    const mail = await readEmail(contact.email, new RegExp(`^Signed: ${signTitle}`));
    expect(mail.body).toContain(signTitle);

    await portal.getByRole("link", { name: /view the signing certificate/i }).click();
    await expect(portal.getByText("The signed record matches its fingerprint.")).toBeVisible();
    await expect(portal.getByRole("heading", { name: "Signature", exact: true })).toBeVisible();
    await expect(portal.getByText("Client portal (signed-in account)")).toBeVisible();
    const pdf = await portal.request.get(`/api/portal/proposals/${signId}/certificate`);
    expect(pdf.headers()["content-type"]).toBe("application/pdf");
  });

  await test.step("the agency sees it signed by the client", async () => {
    await page.goto(`/proposals/${signId}`);
    await expect(page.getByText(`${contact.name} · ${contact.email}`)).toBeVisible();
    const history = page.getByRole("heading", { name: "History" }).locator("xpath=../..");
    await expect(history.getByText("Signed", { exact: false }).first()).toBeVisible();
  });

  await test.step("a second proposal is declined, with a reason", async () => {
    declineId = await sendProposal(page, { title: declineTitle, service, client: client.name, contact });

    await portal.goto(`/portal/proposals/${declineId}`);
    const decline = portal.getByRole("button", { name: "Decline proposal" });
    await clickUntilVisible(portal.getByRole("button", { name: "Decline", exact: true }), decline);
    await portal.getByLabel("Reason (optional)").fill("We're holding the packaging budget until spring.");
    await decline.click();
    await expect(portal.getByText("We're holding the packaging budget until spring.")).toBeVisible({ timeout: 20_000 });
    await expect(portal.getByText(/^Declined [A-Z][a-z]+ \d{1,2}, \d{4}$/)).toBeVisible();

    await page.goto(`/proposals/${declineId}`);
    // On the proposal, and in its history with who declined it and from where.
    await expect(page.getByText("We're holding the packaging budget until spring.", { exact: true })).toBeVisible();
    await expect(page.getByText(`${contact.name} <${contact.email}> (client portal) · We're holding`)).toBeVisible();
  });

  await test.step("nothing is left waiting on the client", async () => {
    await portal.goto("/portal/proposals");
    await expect(portal.getByText("2 proposals, all decided.")).toBeVisible();
    await expect(portal.getByRole("region", { name: "Awaiting your decision" })).toHaveCount(0);
    await expect(portal.getByRole("link", { name: new RegExp(signTitle) })).toContainText("Signed");
    await expect(portal.getByRole("link", { name: new RegExp(declineTitle) })).toContainText("Declined");

    await portal.goto("/portal");
    await expect(portal.getByText("You're all caught up")).toBeVisible();
    const checklist = portal.getByRole("region", { name: "Getting started" });
    await expect(checklist.getByRole("link", { name: /Review your proposal\s*\(done\)/ })).toBeVisible();
  });

  await client.context.close();
});
