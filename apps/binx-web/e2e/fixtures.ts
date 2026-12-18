/**
 * fixtures.ts
 *
 * Shared Playwright fixtures + the demo-data constants the seed script
 * (`binx-api/src/binx_api/scripts/seed_e2e.py`) creates. Keep the constants
 * here in sync with that script.
 *
 * @module apps/binx-web/e2e/fixtures.ts
 */
import fs from "node:fs";
import path from "node:path";

import { expect as baseExpect, test as base, type Locator, type Page } from "@playwright/test";

export const AUTH_DIR = path.join(__dirname, ".auth");

/**
 * Whether the binx-api these tests run against has Stripe keys. CI doesn't
 * (so Stripe-backed actions return a clean "Stripe isn't configured" 503),
 * but a developer's local API often does — and then the same clicks really
 * redirect to Stripe. Specs branch on this instead of assuming either.
 * Only checks that a key is present (env var, or binx-api's own .env).
 */
function detectStripeConfigured(): boolean {
  if (process.env.STRIPE_SECRET_KEY) return true;
  try {
    const env = fs.readFileSync(path.resolve(__dirname, "../../binx-api/.env"), "utf8");
    return /^\s*STRIPE_SECRET_KEY\s*=\s*["']?[^\s"'#]/m.test(env);
  } catch {
    return false;
  }
}

export const STRIPE_CONFIGURED = detectStripeConfigured();

export const DEMO = {
  password: "e2e-Passw0rd!",
  staff: {
    email: "e2e-owner@northlight.example.com",
    name: "Morgan Reyes",
  },
  teammate: {
    email: "e2e-teammate@northlight.example.com",
    name: "Sam Okafor",
  },
  client: {
    email: "e2e-client@fjordandfield.example.com",
    name: "Priya Nair",
  },
  /**
   * A second agency on the Starter plan, for the sales flows (lead portals,
   * turning a signed proposal into a client), kept apart from Northlight's
   * Free-plan numbers that other specs assert on.
   */
  sales: {
    email: "e2e-sales@harborlane.example.com",
    name: "Riley Chen",
    agency: "Harbor Lane Studio",
    /** Harbor Lane's client, with a portal contact (the buyer). */
    clientName: "Pine & Co",
    buyer: { email: "e2e-buyer@pineandco.example.com", name: "Jordan Pike" },
  },
  /**
   * A third agency, on Scale (no plan limits), for the staff user journeys
   * in e2e/journeys/. Starts with only an owner and one member; every
   * journey builds its own clients, projects and invoices through the UI.
   * People a journey invites get an address on `journeys.peopleDomain`
   * (client contacts) or the agency's own domain (staff), and the seed
   * removes them all on the next run.
   */
  journeys: {
    agency: "Cedar Works",
    owner: { email: "e2e-journeys@cedarworks.example.com", name: "Avery Stone" },
    member: { email: "e2e-journeys-member@cedarworks.example.com", name: "Jamie Park" },
    staffDomain: "cedarworks.example.com",
    peopleDomain: "cedar-clients.example.com",
  },
  agency: "Northlight Studio",
  clientName: "Fjord & Field",
  projectName: "Brand & Website Refresh",
} as const;

type Fixtures = {
  staffPage: Page;
  clientPage: Page;
  salesPage: Page;
  buyerPage: Page;
  journeysOwnerPage: Page;
  journeysMemberPage: Page;
};

export const test = base.extend<Fixtures>({
  // Param is named `provide` (not Playwright's usual `use`) so ESLint's
  // react-hooks/rules-of-hooks doesn't mistake it for the React `use` hook.
  staffPage: async ({ browser }, provide) => {
    const context = await browser.newContext({ storageState: path.join(AUTH_DIR, "staff.json") });
    const page = await context.newPage();
    await provide(page);
    await context.close();
  },
  clientPage: async ({ browser }, provide) => {
    const context = await browser.newContext({ storageState: path.join(AUTH_DIR, "client.json") });
    const page = await context.newPage();
    await provide(page);
    await context.close();
  },
  salesPage: async ({ browser }, provide) => {
    const context = await browser.newContext({ storageState: path.join(AUTH_DIR, "sales.json") });
    const page = await context.newPage();
    await provide(page);
    await context.close();
  },
  buyerPage: async ({ browser }, provide) => {
    const context = await browser.newContext({ storageState: path.join(AUTH_DIR, "buyer.json") });
    const page = await context.newPage();
    await provide(page);
    await context.close();
  },
  journeysOwnerPage: async ({ browser }, provide) => {
    const context = await browser.newContext({ storageState: path.join(AUTH_DIR, "journeys-owner.json") });
    const page = await context.newPage();
    await provide(page);
    await context.close();
  },
  journeysMemberPage: async ({ browser }, provide) => {
    const context = await browser.newContext({ storageState: path.join(AUTH_DIR, "journeys-member.json") });
    const page = await context.newPage();
    await provide(page);
    await context.close();
  },
});

export { expect } from "@playwright/test";

/**
 * Clicks `trigger` until `effect` shows. On a freshly loaded page the server
 * HTML is clickable a moment before React hydrates and attaches handlers,
 * and a click in that window is silently lost; on a busy dev server that
 * window can be long. Retrying the click (rather than sleeping) keeps the
 * test as fast as the page allows.
 */
export async function clickUntilVisible(trigger: Locator, effect: Locator): Promise<void> {
  await baseExpect(async () => {
    if (await effect.isVisible()) return;
    // Only click while the trigger is still there: once the first click has
    // landed it may be gone (replaced by what it opened), and a click on a
    // missing element would wait forever.
    if (await trigger.isVisible()) await trigger.click({ timeout: 2_000 });
    await baseExpect(effect).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 45_000 });
}

/**
 * Where binx-api writes each email when SES is off (its EMAIL_OUTBOX_DIR;
 * CI sets it for both the API and this suite). Unset: tests that need a
 * real emailed code or link skip.
 */
export const EMAIL_OUTBOX = process.env.E2E_EMAIL_OUTBOX ?? process.env.EMAIL_OUTBOX_DIR ?? "";

export interface OutboxEmail {
  to: string;
  subject: string;
  body: string;
}

/** The newest email to `to` whose subject matches, waiting for it to land. */
export async function readEmail(to: string, subject: RegExp): Promise<OutboxEmail> {
  let found: OutboxEmail | undefined;
  await baseExpect(async () => {
    const names = fs.existsSync(EMAIL_OUTBOX) ? fs.readdirSync(EMAIL_OUTBOX).sort().reverse() : [];
    found = names
      .map((name) => JSON.parse(fs.readFileSync(path.join(EMAIL_OUTBOX, name), "utf8")) as OutboxEmail)
      .find((mail) => mail.to === to && subject.test(mail.subject));
    baseExpect(found, `an email to ${to} matching ${subject}`).toBeTruthy();
  }).toPass({ timeout: 15_000 });
  return found!;
}
