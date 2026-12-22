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

import { DEMO, EMAIL_OUTBOX, expect, readEmail, type OutboxEmail } from "../fixtures";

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

// ---- Auth journeys ----

/** Which sign-in page: the agency team's, or the client portal's. */
export type SignInPage = "/auth/login" | "/portal/login";

/** Fills in and submits the sign-in form, without waiting for an outcome. */
export async function submitSignIn(page: Page, path: SignInPage, email: string, password: string): Promise<void> {
  await page.goto(path);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Signs in and waits to land in the app (staff) or the portal (clients). */
export async function signIn(page: Page, path: SignInPage, email: string, password: string): Promise<void> {
  await submitSignIn(page, path, email, password);
  await expect(page).toHaveURL(path === "/portal/login" ? /\/portal$/ : /\/dashboard/, { timeout: 20_000 });
}

/**
 * Skips ahead to when the 30-minute access token has lapsed. From here only
 * the refresh token can keep this browser signed in, so the next page load
 * shows whether the session is really still alive.
 */
export async function lapseAccessToken(context: BrowserContext): Promise<void> {
  const had = (await context.cookies()).some((cookie) => cookie.name === "binx_refresh_token");
  expect(had, "a refresh token to fall back on").toBe(true);
  await context.clearCookies({ name: "binx_access_token" });
}

/** The next email to arrive after `previous`, to the same person. */
export async function emailAfter(previous: OutboxEmail, subject: RegExp): Promise<OutboxEmail> {
  let next = previous;
  await expect(async () => {
    next = await readEmail(previous.to, subject);
    expect(next.body, "a newer email").not.toBe(previous.body);
  }).toPass({ timeout: 15_000 });
  return next;
}

export interface StaffAccount {
  name: string;
  email: string;
  password: string;
  agency: string;
}

/**
 * A brand-new person who has signed up, verified and opened their own agency.
 * The auth journeys change passwords and end sessions, so each uses one of
 * these rather than the shared seeded logins. The seed removes agencies
 * called "Larkspur Studio …" (JOURNEYS_SIGNUP_AGENCY_PREFIX) on the next run.
 */
export async function newStaffAccount(browser: Browser): Promise<{ account: StaffAccount; context: BrowserContext; page: Page }> {
  const stamp = uniqueStamp();
  const account: StaffAccount = {
    name: "Noor Haddad",
    email: `noor+${stamp}@${DEMO.journeys.staffDomain}`,
    password: "larkspur-first-password-2026",
    agency: `Larkspur Studio ${stamp}`,
  };
  const context = await browser.newContext();
  const page = await context.newPage();
  await submitSignUp(page, account);
  await expect(page.getByRole("main").getByRole("status")).toContainText("Check your email", { timeout: 20_000 });
  const mail = await readEmail(account.email, /verify/i);
  await page.goto(linkIn(mail.body, /\/auth\/verify-email/));
  await nameAgency(page, account.agency);
  return { account, context, page };
}

export async function submitSignUp(page: Page, person: { name: string; email: string; password: string }): Promise<void> {
  await page.goto("/auth/signup");
  await page.getByLabel("Full name").fill(person.name);
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password").fill(person.password);
  await page.getByRole("button", { name: "Create account" }).click();
}

/** Onboarding's one step, then past the first-visit welcome tour. */
export async function nameAgency(page: Page, agency: string): Promise<void> {
  await page.waitForURL(/\/onboarding\/two/, { timeout: 20_000 });
  await page.getByLabel("Agency name").fill(agency);
  await page.getByRole("button", { name: "Create agency" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });
  const tour = page.getByRole("dialog", { name: "Welcome to Binx" });
  await tour.getByRole("button", { name: "Skip" }).click();
  await expect(tour).toHaveCount(0);
}

/** Signs staff out from the account menu in the header. */
export async function signOutStaff(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: `${name} account menu` }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/auth\/login/, { timeout: 20_000 });
}
