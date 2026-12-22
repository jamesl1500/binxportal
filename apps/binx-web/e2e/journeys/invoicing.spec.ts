/**
 * invoicing.spec.ts — journey: an agency owner bills a client and gets paid.
 *
 *   1. New invoice → client → three lines (decimal quantities) → 10% off → 8.25% tax;
 *      the totals preview updates live and matches what the server saves
 *   2. Edit the draft (drop a line) → totals recompute, with tax landing on a half cent
 *   3. Issue it with an email notice → the client gets the email, sees it in the portal
 *   4. Record a partial payment → "Partial", balance due, everywhere
 *   5. The client pays the rest online through real Stripe Checkout (test card),
 *      or, without a test-mode connected account, staff record it by hand
 *   6. Paid: invoice, list, client dashboard and portal all agree
 *   7. A second invoice is issued then voided; a third is deleted as a draft
 *
 * Runs in Cedar Works (Scale plan, see DEMO.journeys).
 */
import type { Locator, Page } from "@playwright/test";

import { test, expect, DEMO, readEmail } from "../fixtures";
import { clientWithPortalContact, createClient, linkIn, uniqueStamp, usd } from "./helpers";

// Lines as first entered:   1 × 1,800.00 + 2.5 × 1,240.00 + 12 × 95.50 = 6,046.00
//   10% discount = 604.60 → taxable 5,441.40 → 8.25% tax = 448.9155 → 448.92 → total 5,890.32
// After dropping the copywriting line: subtotal 4,900.00
//   10% discount = 490.00 → taxable 4,410.00 → tax 363.825 → 363.83 (half up) → total 4,773.83
const FIRST = { subtotal: 6046, discount: 604.6, tax: 448.92, total: 5890.32 };
const EDITED = { subtotal: 4900, discount: 490, tax: 363.83, total: 4773.83 };
const PARTIAL = 1000;

// A new invoice is due the agency's default 14 days after today, counted in
// the browser's local date (InvoiceForm's localIsoDate), which is this
// machine's too.
const DUE = new Date();
DUE.setDate(DUE.getDate() + 14);
const DUE_LONG = DUE.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const DUE_SHORT = DUE.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

type Totals = typeof FIRST;

/** The value (<dd>) next to an exact term (<dt>). */
function termValue(scope: Locator, term: string): Locator {
  return scope
    .getByRole("term")
    .filter({ hasText: new RegExp(`^${term}$`) })
    .first()
    .locator("xpath=following-sibling::dd[1]");
}

/** Stripe-hosted Checkout, test mode: card 4242 4242 4242 4242. */
async function payWithTestCard(portal: Page, email: string): Promise<void> {
  await portal.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 });
  // The whole form lives in Stripe's iframe.
  const form = portal.frameLocator('iframe[title="Secure embedded form frame"]');
  await form.getByLabel("Email").fill(email, { timeout: 30_000 });
  await form.getByText("Card", { exact: true }).click();
  await form.getByLabel("Card number").fill("4242 4242 4242 4242");
  await form.getByLabel(/^Expiration/).fill("12 / 34");
  await form.getByLabel("Security code").fill("123");
  await form.getByLabel("Name on card").fill("Casey Morgan");
  await form.getByLabel(/zip|postal/i).fill("10001");
  // Ticked by default, and it asks for a phone number.
  // Stripe's form can swallow a click while it settles, so try until it sticks.
  await expect(() => form.getByRole("checkbox", { name: /save my information/i }).uncheck({ timeout: 2_000 })).toPass();
  await expect(form.getByLabel("Mobile number")).toHaveCount(0);
  // The frame shrinks as that field goes, which can swallow the first click.
  // Clicking again can't pay twice: a Checkout Session is only ever paid once.
  await expect(async () => {
    if (/checkout\.stripe\.com/.test(portal.url())) {
      await form.getByTestId("payment-form-submit-button").click({ timeout: 2_000 });
    }
    await expect(portal).not.toHaveURL(/checkout\.stripe\.com/, { timeout: 12_000 });
  }).toPass({ timeout: 45_000 });
}

/** The Subtotal / Discount / Tax / Total rows, as the editor and the invoice both list them. */
async function expectTotals(scope: Locator, totals: Totals): Promise<void> {
  // The invoice labels the rates ("Discount (10%)", "Tax (8.25%)"); the editor doesn't.
  const row = (term: string) =>
    scope.getByRole("term").filter({ hasText: new RegExp(`^${term}( \\(.+\\))?$`) }).first();
  const value = (term: string) => row(term).locator("xpath=following-sibling::dd[1]");
  await expect(value("Subtotal")).toHaveText(usd(totals.subtotal));
  await expect(value("Discount")).toHaveText(`−${usd(totals.discount)}`);
  await expect(value("Tax")).toHaveText(usd(totals.tax));
  await expect(value("Total")).toHaveText(usd(totals.total));
}

test("invoicing: draft, edit, issue, partial payment, paid in full, void and delete", async ({
  journeysOwnerPage: page,
  browser,
}) => {
  test.setTimeout(240_000);
  const client = await clientWithPortalContact(page, browser, "Lumen Optics");
  let invoiceNumber = "";
  let emailLink = "";

  await test.step("draft an invoice with live totals", async () => {
    await page.goto("/invoices");
    await page.getByRole("link", { name: /new invoice/i }).first().click();
    await expect(page).toHaveURL(/\/invoices\/new/, { timeout: 20_000 });
    await page.getByRole("combobox", { name: "Client" }).selectOption({ label: client.name });

    const lines: [string, string, string][] = [
      ["Brand strategy workshop", "1", "1800"],
      ["Website design", "2.5", "1240"],
      ["Copywriting (hours)", "12", "95.50"],
    ];
    for (const [index, [description, quantity, price]] of lines.entries()) {
      if (index > 0) await page.getByRole("button", { name: "Add line" }).click();
      await page.getByLabel(`Line ${index + 1} description`).fill(description);
      await page.getByLabel(`Line ${index + 1} quantity`).fill(quantity);
      await page.getByLabel(`Line ${index + 1} unit price`).fill(price);
    }
    await page.getByRole("combobox", { name: "Discount" }).selectOption("percent");
    await page.getByLabel("Discount value").fill("10");
    await page.getByLabel("Tax rate (%)").fill("8.25");
    await expectTotals(page.getByRole("main"), FIRST);

    await page.getByRole("button", { name: "Create draft" }).click();
    await expect(page).toHaveURL(/\/invoices\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("button", { name: "Issue invoice" })).toBeVisible({ timeout: 20_000 });
    const invoice = page.getByRole("article");
    await expect(invoice.getByText("Draft", { exact: true })).toBeVisible();
    await expect(invoice.getByRole("row", { name: /Website design 2\.50 \$1,240\.00 \$3,100\.00/ })).toBeVisible();
    await expectTotals(invoice, FIRST);
    invoiceNumber = (await invoice.getByRole("heading", { level: 1 }).textContent())!.trim();
    expect(invoiceNumber).toMatch(/^INV-\d{4}$/);
  });

  await test.step("edit the draft: drop a line, totals recompute", async () => {
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await expect(page.getByLabel("Line 3 description")).toHaveValue("Copywriting (hours)");
    await page.getByRole("button", { name: "Remove line 3" }).click();
    await expect(page.getByLabel("Line 3 description")).toHaveCount(0);
    await expectTotals(page.getByRole("main"), EDITED);
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page).toHaveURL(/\/invoices\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("row", { name: /Copywriting/ })).toHaveCount(0);
    await expectTotals(page.getByRole("article"), EDITED);
  });

  await test.step("issue it and email the client", async () => {
    await page.getByRole("button", { name: "Issue invoice" }).click();
    const dialog = page.getByRole("dialog", { name: `Issue ${invoiceNumber}?` });
    await dialog.getByRole("checkbox", { name: /Email the client a notice/ }).check();
    await expect(dialog.getByLabel("Recipient email")).toHaveValue(client.contactEmail);
    await dialog.getByRole("button", { name: "Issue invoice" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("article").getByText("Sent", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Record payment" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);

    const mail = await readEmail(client.contactEmail, new RegExp(`Invoice ${invoiceNumber} from ${DEMO.journeys.agency}`));
    expect(mail.body).toContain("Amount due: 4,773.83 USD");
    expect(mail.body).toContain(`Due date: ${DUE_LONG}`);
    // The contact has a portal login, so the email links straight to the invoice.
    emailLink = linkIn(mail.body, /^\/portal\/invoices\/[0-9a-f-]{36}$/);
  });

  await test.step("the client sees it in the portal", async () => {
    await client.portal.goto("/portal/invoices");
    await expect(client.portal.getByText(`${usd(EDITED.total)} outstanding across 1 invoice`)).toBeVisible();
    await client.portal.goto(emailLink);
    await expect(client.portal.getByRole("heading", { level: 1, name: invoiceNumber }).first()).toBeVisible();
    await expect(client.portal.getByText(`${usd(EDITED.total)} due ${DUE_SHORT}`)).toBeVisible();
    await expectTotals(client.portal.getByRole("article"), EDITED);
    // Staff-only figures never reach the client.
    await expect(client.portal.getByText(/Binx fee|You keep|take-home/)).toHaveCount(0);
  });

  await test.step("record a partial payment by check", async () => {
    await page.getByRole("button", { name: "Record payment" }).click();
    const dialog = page.getByRole("dialog", { name: "Record a payment" });
    await expect(dialog.getByText(`${invoiceNumber} · balance ${usd(EDITED.total)}`)).toBeVisible();
    await expect(dialog.getByLabel("Amount")).toHaveValue(EDITED.total.toFixed(2)); // prefilled with the balance
    await dialog.getByLabel("Amount").fill(String(PARTIAL));
    await dialog.getByLabel("Method").selectOption({ label: "Check" });
    await dialog.getByLabel("Reference (optional)").fill("Check #1042");
    await dialog.getByRole("button", { name: "Record payment" }).click();
    await expect(dialog).toHaveCount(0);

    for (const view of [page, client.portal]) {
      if (view !== page) await view.reload();
      const invoice = view.getByRole("article");
      await expect(invoice.getByText("Partially paid", { exact: true })).toBeVisible();
      await expect(termValue(invoice, "Paid")).toHaveText(`−${usd(PARTIAL)}`);
      await expect(termValue(invoice, "Balance due")).toHaveText(usd(EDITED.total - PARTIAL));
      await expect(invoice.getByRole("listitem").filter({ hasText: "Check #1042" })).toContainText(usd(PARTIAL));
    }
    await expect(client.portal.getByText(`${usd(EDITED.total - PARTIAL)} due ${DUE_SHORT}`)).toBeVisible();
  });

  await test.step("the rest is paid: online by card when Stripe is ready, otherwise recorded by hand", async () => {
    const remaining = EDITED.total - PARTIAL;
    const payNow = client.portal.getByRole("button", { name: `Pay ${usd(remaining)} now` });
    await expect(payNow).toBeVisible();
    if (await payNow.isEnabled()) {
      await payNow.click();
      await payWithTestCard(client.portal, client.contactEmail);
      const result = client.portal.getByRole("dialog", { name: "Payment successful" });
      await expect(result).toContainText(`${usd(remaining)} paid for invoice ${invoiceNumber}`, { timeout: 30_000 });
      await result.getByRole("button", { name: "View invoice" }).click();
      await expect(client.portal.getByRole("article").locator('[data-status="paid"]')).toBeVisible({ timeout: 30_000 });
      await page.reload();
      // Real fees from Stripe replace the estimate once paid online.
      await expect(page.getByRole("article").getByRole("listitem").filter({ hasText: usd(remaining) })).toBeVisible();
    } else {
      test.info().annotations.push({
        type: "skipped-step",
        description:
          "Online payment: Cedar Works has no charge-enabled Stripe test account (see E2E_STRIPE_CONNECT_ACCOUNT_ID " +
          "in seed_e2e.py), so the balance was recorded by hand instead.",
      });
      await expect(client.portal.getByText(/Online payment isn.t set up yet/)).toBeVisible();
      await page.getByRole("button", { name: "Record payment" }).click();
      const dialog = page.getByRole("dialog", { name: "Record a payment" });
      await expect(dialog.getByLabel("Amount")).toHaveValue(remaining.toFixed(2));
      await dialog.getByRole("button", { name: "Record payment" }).click();
      await expect(dialog).toHaveCount(0);
    }

    const invoice = page.getByRole("article");
    await expect(invoice.locator('[data-status="paid"]')).toBeVisible();
    await expect(termValue(invoice, "Balance due")).toHaveText(usd(0));
    await expect(invoice.getByRole("heading", { name: "Payments" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Record payment" })).toBeVisible(); // still allowed, e.g. a correction
  });

  await test.step("paid shows up everywhere: invoices list, client dashboard, portal", async () => {
    await page.goto("/invoices");
    await expect(page.getByRole("row").filter({ hasText: invoiceNumber })).toContainText(`${usd(EDITED.total)}Paid`);

    await page.goto(`/clients/${client.id}`);
    await expect(termValue(page.getByRole("main"), "Outstanding")).toHaveText(usd(0));
    await expect(termValue(page.getByRole("main"), "Collected this year")).toHaveText(usd(EDITED.total));
    await expect(termValue(page.getByRole("main"), "Lifetime billed")).toHaveText(usd(EDITED.total));

    await client.portal.goto("/portal/invoices");
    await expect(client.portal.getByRole("listitem").filter({ hasText: /^Outstanding/ })).toContainText(usd(0));
    await expect(client.portal.getByRole("listitem").filter({ hasText: /^Paid to date/ })).toContainText(usd(EDITED.total));
    await expect(client.portal.getByRole("link", { name: new RegExp(`^${invoiceNumber} `) })).toContainText("Paid");
  });

  await test.step("a second invoice is issued, then voided", async () => {
    await page.goto("/invoices/new");
    await page.getByRole("combobox", { name: "Client" }).selectOption({ label: client.name });
    await page.getByLabel("Line 1 description").fill("Rush fee (billed in error)");
    await page.getByLabel("Line 1 unit price").fill("500");
    await page.getByRole("button", { name: "Create draft" }).click();
    await expect(page.getByRole("button", { name: "Issue invoice" })).toBeVisible({ timeout: 20_000 });
    const number = (await page.getByRole("article").getByRole("heading", { level: 1 }).textContent())!.trim();
    await page.getByRole("button", { name: "Issue invoice" }).click();
    await page.getByRole("dialog", { name: `Issue ${number}?` }).getByRole("button", { name: "Issue invoice" }).click();
    await expect(page.getByRole("button", { name: "Void" })).toBeVisible();

    await page.getByRole("button", { name: "Void" }).click();
    const dialog = page.getByRole("dialog", { name: `Void ${number}?` });
    await dialog.getByRole("button", { name: /void/i }).click();
    await expect(page.getByText("This invoice was voided.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Record payment" })).toHaveCount(0);

    // A voided invoice isn't owed: the client's outstanding stays at zero.
    await page.goto(`/clients/${client.id}`);
    await expect(termValue(page.getByRole("main"), "Outstanding")).toHaveText(usd(0));
    await client.portal.goto("/portal/invoices");
    const stats = client.portal.getByRole("main");
    await expect(stats.getByRole("listitem").filter({ hasText: /^Outstanding/ })).toContainText(usd(0));
    // Voided is neither paid nor owed.
    await expect(stats.getByRole("listitem").filter({ hasText: /^Paid to date/ })).toContainText(
      `${usd(EDITED.total)}Across 1 invoice`,
    );
    await expect(stats.getByRole("button", { name: /^Paid/ })).toHaveText(/1$/);
    await expect(client.portal.getByRole("link", { name: new RegExp(`^${number} `) })).toContainText("Void");
  });

  await test.step("a mistaken draft is deleted, after confirming", async () => {
    await page.goto("/invoices/new");
    await page.getByRole("combobox", { name: "Client" }).selectOption({ label: client.name });
    await page.getByLabel("Line 1 description").fill("Duplicate draft");
    await page.getByLabel("Line 1 unit price").fill("10");
    await page.getByRole("button", { name: "Create draft" }).click();
    await expect(page.getByRole("button", { name: "Issue invoice" })).toBeVisible({ timeout: 20_000 });
    const number = (await page.getByRole("article").getByRole("heading", { level: 1 }).textContent())!.trim();

    await page.getByRole("button", { name: "Delete", exact: true }).click();
    const confirm = page.getByRole("alertdialog", { name: `Delete ${number}?` });
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("article").getByRole("heading", { level: 1, name: number })).toBeVisible();

    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await confirm.getByRole("button", { name: "Delete draft" }).click();
    await expect(page).toHaveURL(/\/invoices$/, { timeout: 20_000 });
    await expect(page.getByRole("link", { name: /new invoice/i }).first()).toBeVisible(); // the list has loaded
    await expect(page.getByRole("link", { name: number })).toHaveCount(0);
  });
});

test("invoicing: a monthly retainer bills on its own schedule", async ({ journeysOwnerPage: page }) => {
  test.slow();
  const stamp = uniqueStamp();
  const client = await createClient(page, `Harbor Rowing Club ${stamp}`, {
    name: "Ellis Hart",
    email: `ellis+${stamp}@${DEMO.journeys.peopleDomain}`,
  });
  const title = `Monthly retainer ${stamp}`;

  await test.step("set up the schedule", async () => {
    await page.goto("/invoices/recurring/new");
    await page.getByRole("combobox", { name: "Client" }).selectOption({ label: client.name });
    await page.getByLabel("Title").fill(title);
    await page.getByRole("radio", { name: "Monthly" }).check();
    await page.getByLabel("Day of month").selectOption("15");
    await page.getByLabel("Line 1 description").fill("Design retainer");
    await page.getByLabel("Line 1 unit price").fill("2500");
    await page.getByRole("button", { name: "Create schedule" }).click();
    await expect(page).toHaveURL(/\/invoices\/recurring$/);
    const row = page.getByRole("row").filter({ hasText: title });
    await expect(row.getByRole("cell").nth(1)).toHaveText(client.name);
    await expect(row.getByRole("cell").nth(2)).toHaveText("Monthly on the 15th");
    await expect(row.getByRole("cell").nth(3)).toHaveText(/^[A-Z][a-z]{2} 15, \d{4}$/);
    await expect(row.getByRole("cell").nth(4)).toHaveText(usd(2500));
    await expect(row.getByRole("cell").nth(5)).toHaveText("Active");
  });

  await test.step("run it now: the next period is billed, the schedule moves on a month", async () => {
    const row = page.getByRole("row").filter({ hasText: title });
    const nextRun = (await row.getByRole("cell").nth(3).textContent())!.trim();
    const following = new Date(`${nextRun} 00:00`);
    following.setMonth(following.getMonth() + 1);
    const followingLabel = following.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

    await row.getByRole("button", { name: "Run now" }).click();
    const dialog = page.getByRole("dialog", { name: `Run “${title}” now?` });
    await expect(dialog).toContainText(`This bills the next period, ${nextRun}, right away`);
    await dialog.getByRole("button", { name: "Run now" }).click();
    await expect(page.getByText("Invoice generated")).toBeVisible();
    await expect(row.getByRole("cell").nth(3)).toHaveText(followingLabel);

    await page.goto(`/clients/${client.id}/invoices`);
    const invoiceRow = page.getByRole("row").filter({ hasText: /INV-\d{4}/ });
    await expect(invoiceRow).toHaveCount(1);
    await expect(invoiceRow).toContainText(`${nextRun}`);
    await expect(invoiceRow).toContainText(`${usd(2500)}Draft`);
  });

  await test.step("pause, resume, delete", async () => {
    await page.goto("/invoices/recurring");
    const row = page.getByRole("row").filter({ hasText: title });
    await row.getByRole("button", { name: "Pause" }).click();
    await expect(row.getByRole("cell").nth(5)).toHaveText("Paused");
    await row.getByRole("button", { name: "Resume" }).click();
    await expect(row.getByRole("cell").nth(5)).toHaveText("Active");

    await row.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog", { name: `Delete “${title}”?` }).getByRole("button", { name: "Delete schedule" }).click();
    await expect(row).toHaveCount(0);
    // The invoice it already generated stays.
    await page.goto(`/clients/${client.id}/invoices`);
    await expect(page.getByRole("row").filter({ hasText: /INV-\d{4}/ })).toHaveCount(1);
  });
});
