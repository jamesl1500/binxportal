/**
 * helpers.ts — shared set-up for the staff journeys (e2e/journeys/).
 *
 * The client-onboarding journey tests these steps one by one. Here they're
 * just the way other journeys get a client with a signed-in portal contact,
 * done through the same UI a real agency uses.
 *
 * @module apps/binx-web/e2e/journeys/helpers.ts
 */
import type { Browser, BrowserContext, Page } from "@playwright/test";

import { DEMO, EMAIL_OUTBOX, expect, readEmail } from "../fixtures";

export const CONTACT_PASSWORD = "cedar-works-portal-2026";

/** A unique suffix, so journeys never collide across runs or retries. */
export function uniqueStamp(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
}

/** Dollar amounts the way the app prints them: "$1,234.50". */
export function usd(amount: number): string {
  return amount.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** The first link in an email body whose path matches. */
export function linkIn(body: string, path: RegExp): string {
  const url = body.match(/https?:\/\/\S+/g)?.map((raw) => new URL(raw)).find((candidate) => path.test(candidate.pathname));
  expect(url, `a link to ${path} in the email`).toBeTruthy();
  return url!.pathname + url!.search;
}

export interface JourneyClient {
  id: string;
  name: string;
  contactName: string;
  contactEmail: string;
}

/** Creates a client from /clients/new and skips the portal step. */
export async function createClient(
  page: Page,
  name: string,
  contact: { name: string; email: string },
): Promise<JourneyClient> {
  await page.goto("/clients/new");
  await page.getByLabel("Client name").fill(name);
  await page.getByLabel("Primary contact").fill(contact.name);
  await page.getByLabel("Contact email").fill(contact.email);
  await page.getByRole("button", { name: "Create client" }).click();
  // Owners and admins go on to portal setup; a member (no portal access)
  // goes straight to the new client's page.
  await expect(page).toHaveURL(/\/clients\/(new\/portal-setup\?clientId=|(?!new)[0-9a-f-]{36}$)/, { timeout: 20_000 });
  const url = new URL(page.url());
  const id = url.searchParams.get("clientId") ?? url.pathname.split("/").pop()!;
  return { id, name, contactName: contact.name, contactEmail: contact.email };
}

/**
 * Invites the client's contact from the portal-setup step (where
 * `createClient` leaves the page), then signs them up and verifies them in
 * a fresh browser context. Returns their signed-in portal page.
 */
export async function inviteAndSignInContact(
  page: Page,
  browser: Browser,
  client: JourneyClient,
  { skipTour = true }: { skipTour?: boolean } = {},
): Promise<{ context: BrowserContext; portal: Page }> {
  if (!EMAIL_OUTBOX) throw new Error("Portal journeys need EMAIL_OUTBOX_DIR to read the invite email");
  const invite = page.getByRole("region", { name: "Invite them in" });
  await expect(invite.getByLabel("Contact email")).toHaveValue(client.contactEmail);
  await invite.getByRole("button", { name: "Invite" }).click();
  await expect(page.getByText(`Invitation sent to ${client.contactEmail}`)).toBeVisible();

  const inviteMail = await readEmail(client.contactEmail, /invited you/);
  const context = await browser.newContext();
  const portal = await context.newPage();
  await portal.goto(linkIn(inviteMail.body, /portal-invite/));
  await portal.getByRole("link", { name: "Create my login" }).click();
  await portal.getByLabel("Full name").fill(client.contactName);
  await portal.getByLabel("Password").fill(CONTACT_PASSWORD);
  await portal.getByRole("button", { name: "Create account" }).click();
  await expect(portal.getByRole("main").getByRole("status")).toContainText("Check your email");

  const verifyMail = await readEmail(client.contactEmail, /verify/i);
  await portal.goto(linkIn(verifyMail.body, /./));
  await portal.getByRole("button", { name: `Enter ${client.name}'s portal` }).click({ timeout: 20_000 });
  await expect(portal).toHaveURL(/\/portal$/, { timeout: 20_000 });
  if (skipTour) {
    const skip = portal.getByRole("button", { name: "Skip tour" });
    await skip.click();
    await expect(skip).toHaveCount(0);
  }
  return { context, portal };
}

/**
 * Starts an active project for the client through the New project wizard,
 * with Jamie Park on the team as Designer. Returns the project's id.
 */
export async function startProject(page: Page, client: JourneyClient, name: string): Promise<string> {
  await page.goto(`/projects/new?clientId=${client.id}`);
  await expect(page.getByRole("combobox", { name: "Client" })).toHaveValue(client.id);
  await page.getByLabel("Project name").fill(name);
  await page.getByRole("combobox", { name: "Status" }).selectOption({ label: "Active" });
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Task tags" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Member roles" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("combobox", { name: "Add a teammate" }).selectOption({ label: DEMO.journeys.member.name });
  await page.getByRole("button", { name: "Add to team" }).click();
  await page.getByRole("combobox", { name: `Role for ${DEMO.journeys.member.name}` }).selectOption({ label: "Designer" });
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: `${name} is ready` })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Skip" }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/);
  return new URL(page.url()).pathname.split("/").pop()!;
}

/** A client in Cedar Works whose contact is signed in to the portal. */
export async function clientWithPortalContact(
  page: Page,
  browser: Browser,
  label: string,
): Promise<JourneyClient & { context: BrowserContext; portal: Page }> {
  const stamp = uniqueStamp();
  const client = await createClient(page, `${label} ${stamp}`, {
    name: "Casey Morgan",
    email: `casey+${stamp}@${DEMO.journeys.peopleDomain}`,
  });
  const signedIn = await inviteAndSignInContact(page, browser, client);
  return { ...client, ...signedIn };
}
