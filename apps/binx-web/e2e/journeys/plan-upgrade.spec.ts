/**
 * plan-upgrade.spec.ts — journeys: an agency owner pays for Binx.
 *
 *   1. From Free: back out of Stripe, have a card declined, then subscribe
 *   2. With checkout open in two tabs: only the newer one can be paid
 *   3. From a trial: subscribe with the launch discount, then cancel
 *
 * Changing from one paid plan to another isn't here: it needs "Customers can
 * switch plans" turned on in the Stripe account's billing portal settings.
 *
 * These really go through Stripe in test mode, and the plan only switches on
 * once Stripe's webhook arrives, so they're opt-in: see "Paying for a plan"
 * in this folder's README.
 */
import type { Page } from "@playwright/test";

import { test, expect, EMAIL_OUTBOX } from "../fixtures";
import { newStaffAccount } from "./helpers";

const GOOD_CARD = "4242 4242 4242 4242";
const DECLINED_CARD = "4000 0000 0000 0002";

test.beforeEach(() => {
  test.skip(process.env.E2E_STRIPE_PLANS !== "1", "needs Stripe test keys and a webhook listener (E2E_STRIPE_PLANS=1)");
  test.skip(!EMAIL_OUTBOX, "needs EMAIL_OUTBOX_DIR to follow emailed links");
  test.setTimeout(240_000);
});

const planCard = (page: Page, name: string) =>
  page.getByRole("main").locator("[data-current]").filter({ has: page.getByText(name, { exact: true }) });

async function openCheckout(page: Page, plan: string): Promise<void> {
  await page.goto("/settings/plan");
  await planCard(page, plan).getByRole("button", { name: "Switch to this plan" }).click();
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 });
}

/** The plan follows the webhook, which can land after the browser does. */
async function expectPlan(page: Page, plan: string): Promise<void> {
  await expect(async () => {
    await page.goto("/settings/plan");
    await expect(planCard(page, plan).getByText("Current plan")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000 });
}

const cardForm = (page: Page) => page.frameLocator('iframe[title="Secure embedded form frame"]');

async function fillCard(page: Page, card: string): Promise<void> {
  const form = cardForm(page);
  await form.getByLabel("Email").fill("billing@larkspur.example.com", { timeout: 30_000 });
  // Stripe's form can swallow a click while it settles, so try until it sticks.
  await expect(async () => {
    await form.getByText("Card", { exact: true }).click({ timeout: 2_000 });
    await expect(form.getByLabel("Card number")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await form.getByLabel("Card number").fill(card);
  await form.getByLabel(/^Expiration/).fill("12 / 34");
  await form.getByLabel("Security code").fill("123");
  await form.getByLabel("Name on card").fill("Noor Haddad");
  await form.getByLabel(/zip|postal/i).fill("10001");
  // Ticked by default, and it asks for a phone number.
  await expect(() => form.getByRole("checkbox", { name: /save my information/i }).uncheck({ timeout: 2_000 })).toPass();
  await expect(form.getByLabel("Mobile number")).toHaveCount(0);
}

/** Pays and returns to Binx. A Checkout Session is only ever paid once, so clicking again is safe. */
async function subscribe(page: Page): Promise<void> {
  await expect(async () => {
    if (/checkout\.stripe\.com/.test(page.url())) {
      await cardForm(page).getByTestId("payment-form-submit-button").click({ timeout: 2_000 });
    }
    // The page drops ?checkout=success once it has read it.
    await expect(page).toHaveURL(/\/settings\/plan(\?checkout=success)?$/, { timeout: 12_000 });
  }).toPass({ timeout: 45_000 });
  await expect(page.getByText(/You're on the \w+ plan/)).toBeVisible({ timeout: 40_000 });
}

test("from Free: back out, have a card declined, then subscribe", async ({ browser }) => {
  const { page, context } = await newStaffAccount(browser);

  await test.step("backing out of Stripe changes nothing", async () => {
    await openCheckout(page, "Starter");
    await expect(page.getByText("$49.00")).toBeVisible();
    await page.getByRole("link", { name: /^Back/ }).click();
    await expect(page).toHaveURL(/\/settings\/plan\?checkout=cancel/, { timeout: 20_000 });
    await expect(planCard(page, "Free").getByText("Current plan")).toBeVisible();
  });

  await test.step("a declined card says so, and they stay on Free", async () => {
    await openCheckout(page, "Starter");
    await fillCard(page, DECLINED_CARD);
    await cardForm(page).getByTestId("payment-form-submit-button").click();
    await expect(cardForm(page).getByText(/declined/i).first()).toBeVisible({ timeout: 20_000 });
    const other = await context.newPage();
    await other.goto("/settings/plan");
    await expect(planCard(other, "Free").getByText("Current plan")).toBeVisible();
    await other.close();
  });

  await test.step("a good card switches the plan on", async () => {
    await cardForm(page).getByLabel("Card number").fill(GOOD_CARD);
    await subscribe(page);
    await expectPlan(page, "Starter");
  });

  await context.close();
});

test("starting checkout again closes the first page, so nobody pays twice", async ({ browser }) => {
  const { page, context } = await newStaffAccount(browser);
  await openCheckout(page, "Starter");
  const other = await context.newPage();
  await openCheckout(other, "Pro");

  await page.reload();
  await expect(page.getByText(/expired|no longer|timed out|something went wrong/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(cardForm(page).getByTestId("payment-form-submit-button")).toHaveCount(0);

  await fillCard(other, GOOD_CARD);
  await subscribe(other);
  await expectPlan(other, "Pro");
  await context.close();
});

test("from a trial: subscribe with the launch discount, then cancel", async ({ browser }) => {
  const { page, context } = await newStaffAccount(browser);

  await test.step("the trial's upgrade button takes 20% off", async () => {
    await page.goto("/settings/plan");
    await planCard(page, "Pro").getByRole("button", { name: "Start 14-day free trial" }).click();
    await page.getByRole("button", { name: "Upgrade now" }).click();
    await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 });
    await expect(page.getByText("$119.20").first()).toBeVisible();
    await fillCard(page, GOOD_CARD);
    await subscribe(page);
    await expectPlan(page, "Pro");
    await expect(page.getByRole("button", { name: "Upgrade now" })).toHaveCount(0);
  });

  await test.step("switching to Free cancels in Stripe, and the paid month is theirs to use", async () => {
    await planCard(page, "Free").getByRole("button", { name: "Switch to this plan" }).click();
    await page.waitForURL(/billing\.stripe\.com/, { timeout: 30_000 });
    await page.getByRole("button", { name: /cancel/i }).first().click();
    await expect(page.getByText("Plan canceled")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Access ends on/)).toBeVisible();
    await expectPlan(page, "Pro");
    await expect(async () => {
      await page.reload();
      await expect(page.getByText(/Your Pro plan ends on \w+ \d+, \d{4}/)).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 45_000 });
  });

  await context.close();
});
