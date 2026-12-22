/**
 * client-auth.spec.ts — journeys, from the client's side: getting into the
 * portal, staying in, and being kept out.
 *
 *   1. They sign up from the invite but lose the verification email. Asking
 *      for another from the portal's sign-in page still leads to the portal
 *   2. An invite opened in a browser signed in as another client: they
 *      switch accounts and join their own portal, not the other one
 *   3. Sessions: a lapsed access token renews itself, the staff app stays
 *      closed, signing out is final, and a password reset signs out every
 *      other device
 *   4. Their account page: change the password, then the email they sign in
 *      with
 *   5. The agency removes them: the portal closes at once and says so, now
 *      and at the next sign-in, until they're invited back
 *
 * The first visit's own reset and tour are in client-first-visit.spec.ts.
 * Runs in Cedar Works (Scale plan, see DEMO.journeys).
 */
import { test, expect, DEMO, EMAIL_OUTBOX, readEmail } from "../fixtures";
import {
  clientWithPortalContact,
  CONTACT_PASSWORD,
  createClient,
  emailAfter,
  lapseAccessToken,
  linkIn,
  signIn,
  submitSignIn,
  uniqueStamp,
} from "./helpers";

const NEW_PASSWORD = "wren-portal-second-password-2026";

test.beforeEach(() => {
  test.skip(!EMAIL_OUTBOX, "needs EMAIL_OUTBOX_DIR to follow emailed links");
  test.slow();
});

test("client sign-up: a lost verification email still leads to the portal", async ({
  journeysOwnerPage: owner,
  browser,
}) => {
  const stamp = uniqueStamp();
  const email = `casey+${stamp}@${DEMO.journeys.peopleDomain}`;
  const client = await createClient(owner, `Heron House ${stamp}`, { name: "Casey Morgan", email });
  const context = await browser.newContext();
  const portal = await context.newPage();

  await test.step("without an invite there's nothing to sign up to", async () => {
    await portal.goto("/portal/signup");
    await expect(portal.getByRole("heading", { name: "You'll need an invitation" })).toBeVisible();
    await expect(portal.getByRole("button", { name: "Create account" })).toHaveCount(0);
  });

  await test.step("they sign up from the emailed invite, for the invited address only", async () => {
    const invite = owner.getByRole("region", { name: "Invite them in" });
    await expect(invite.getByLabel("Contact email")).toHaveValue(email);
    await invite.getByRole("button", { name: "Invite" }).click();
    await expect(owner.getByText(`Invitation sent to ${email}`)).toBeVisible();
    await portal.goto(linkIn((await readEmail(email, /invited you/)).body, /portal-invite/));
    await portal.getByRole("link", { name: "Create my login" }).click();
    await expect(portal.getByLabel("Email")).toHaveValue(email);
    await expect(portal.getByLabel("Email")).not.toBeEditable();
    await portal.getByLabel("Full name").fill("Casey Morgan");
    await portal.getByLabel("Password").fill(CONTACT_PASSWORD);
    await portal.getByRole("button", { name: "Create account" }).click();
    await expect(portal.getByRole("main").getByRole("status")).toContainText("Check your email");
  });

  await test.step("later, the portal's sign-in page sends the email again", async () => {
    const lost = await readEmail(email, /verify/i);
    await submitSignIn(portal, "/portal/login", email, CONTACT_PASSWORD);
    await expect(portal.getByText("Email not verified")).toBeVisible();
    await portal.getByRole("button", { name: "Resend verification email" }).click();
    await expect(portal.getByText("If that account exists, a verification email has been sent.")).toBeVisible();

    // Regression: this link forgot the invite and led to "Name your agency".
    const mail = await emailAfter(lost, /verify/i);
    await portal.goto(linkIn(mail.body, /^\/portal\/verify-email/));
    await portal.getByRole("button", { name: `Enter ${client.name}'s portal` }).click({ timeout: 20_000 });
    await expect(portal).toHaveURL(/\/portal$/, { timeout: 20_000 });
    await expect(portal.getByText(`${client.name} · ${DEMO.journeys.agency}`)).toBeVisible();
  });

  await context.close();
});

test("client invite: opened in a browser signed in as another client", async ({
  journeysOwnerPage: owner,
  browser,
}) => {
  const first = await clientWithPortalContact(owner, browser, "Otter Books");
  const { portal, context } = first;
  const stamp = uniqueStamp();
  const email = `drew+${stamp}@${DEMO.journeys.peopleDomain}`;
  const second = await createClient(owner, `Finch Florist ${stamp}`, { name: "Drew Ellis", email });
  const invite = owner.getByRole("region", { name: "Invite them in" });
  await expect(invite.getByLabel("Contact email")).toHaveValue(email);
  await invite.getByRole("button", { name: "Invite" }).click();
  const link = linkIn((await readEmail(email, /invited you/)).body, /portal-invite/);

  await test.step("they're told whose invite it is, and switch accounts", async () => {
    await portal.goto(link);
    await expect(portal.getByText(`You're signed in as ${first.contactEmail}`)).toBeVisible();
    await expect(portal.getByRole("button", { name: /^Enter / })).toHaveCount(0);
    await portal.getByRole("button", { name: "Sign out and continue" }).click();
    await portal.getByRole("link", { name: "Create my login" }).click({ timeout: 20_000 });
  });

  await test.step("the new contact signs up and lands in their own portal", async () => {
    await portal.getByLabel("Full name").fill("Drew Ellis");
    await portal.getByLabel("Password").fill(CONTACT_PASSWORD);
    await portal.getByRole("button", { name: "Create account" }).click();
    await expect(portal.getByRole("main").getByRole("status")).toContainText("Check your email");
    await portal.goto(linkIn((await readEmail(email, /verify/i)).body, /^\/portal\/verify-email/));
    await portal.getByRole("button", { name: `Enter ${second.name}'s portal` }).click({ timeout: 20_000 });
    await expect(portal.getByText(`${second.name} · ${DEMO.journeys.agency}`)).toBeVisible({ timeout: 20_000 });
    await expect(portal.getByText(first.name)).toHaveCount(0);
  });

  await context.close();
});

test("client sessions: renewed quietly, final on sign-out, closed everywhere by a reset", async ({
  journeysOwnerPage: owner,
  browser,
}) => {
  const client = await clientWithPortalContact(owner, browser, "Plover & Sons");
  const { portal, context } = client;

  await test.step("a lapsed access token renews itself, and the staff app stays closed", async () => {
    await lapseAccessToken(context);
    await portal.goto("/portal/invoices");
    await expect(portal).toHaveURL(/\/portal\/invoices$/);
    for (const staffOnly of ["/clients", "/account/security", "/onboarding/two", "/auth/login"]) {
      await portal.goto(staffOnly);
      await expect(portal, staffOnly).toHaveURL(/\/portal$/);
    }
  });

  await test.step("signing out is final, even for a copy of the cookies", async () => {
    const copied = await context.cookies();
    await portal.getByRole("button", { name: "Sign out" }).click();
    await expect(portal).toHaveURL(/\/portal\/login/, { timeout: 20_000 });
    const thief = await browser.newContext();
    await thief.addCookies(copied);
    await lapseAccessToken(thief);
    const stolen = await thief.newPage();
    await stolen.goto("/portal");
    await expect(stolen).toHaveURL(/\/login/);
    await thief.close();
  });

  await test.step("the agency team's sign-in page takes them to their portal too", async () => {
    await submitSignIn(portal, "/auth/login", client.contactEmail, CONTACT_PASSWORD);
    await expect(portal).toHaveURL(/\/portal$/, { timeout: 20_000 });
  });

  await test.step("resetting the password on another device signs this one out", async () => {
    const phone = await browser.newContext();
    const phonePage = await phone.newPage();
    await phonePage.goto("/portal/forgot-password");
    await phonePage.getByLabel("Email").fill(client.contactEmail.replace("casey", "Casey"));
    await phonePage.getByRole("button", { name: "Send reset link" }).click();
    await expect(phonePage.getByText("If that account exists, a password reset email has been sent.")).toBeVisible();
    const mail = await readEmail(client.contactEmail, /Reset your Binx Portal password/);
    await phonePage.goto(linkIn(mail.body, /^\/portal\/reset-password/));
    await phonePage.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await phonePage.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await phonePage.getByRole("button", { name: "Reset password" }).click();
    await expect(phonePage.getByText("Password reset successfully.")).toBeVisible();

    // At once, though its access token still has most of its 30 minutes left.
    await portal.goto("/portal/invoices");
    await expect(portal).toHaveURL(/\/portal\/login/);
    await submitSignIn(portal, "/portal/login", client.contactEmail, CONTACT_PASSWORD);
    await expect(portal.getByText("Incorrect email or password")).toBeVisible();
    await signIn(phonePage, "/portal/login", client.contactEmail, NEW_PASSWORD);
    await phone.close();
  });

  await context.close();
});

test("client account: change the password, then the email they sign in with", async ({
  journeysOwnerPage: owner,
  browser,
}) => {
  const client = await clientWithPortalContact(owner, browser, "Teal Bakery");
  const { portal, context } = client;
  const newEmail = client.contactEmail.replace("casey+", "casey.morgan+");

  await test.step("they open their account from the sidebar and change the password", async () => {
    await portal.getByRole("link", { name: `Your account, ${client.contactName}` }).click();
    await expect(portal).toHaveURL(/\/portal\/account$/);
    const form = portal.getByRole("region", { name: "Password" });
    await form.getByLabel("Current password").fill(CONTACT_PASSWORD);
    await form.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await form.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await form.getByRole("button", { name: "Update password" }).click();
    await expect(form.getByText("Password updated. Your other devices have been signed out.")).toBeVisible();
    await portal.reload();
    await expect(portal.getByRole("region", { name: "Recent security activity" }).getByText("Password changed")).toBeVisible();
  });

  await test.step("the new email takes over once confirmed, and leads back to the portal", async () => {
    const form = portal.getByRole("region", { name: "Email" });
    await form.getByLabel("New email").fill(newEmail);
    await form.getByLabel("Current password").fill(NEW_PASSWORD);
    await form.getByRole("button", { name: "Change email" }).click();
    await expect(form.getByText("Check your new inbox to confirm the change.")).toBeVisible();
    await portal.goto(linkIn((await readEmail(newEmail, /Confirm your new/)).body, /\/auth\/confirm-email/));
    await portal.getByRole("button", { name: "Confirm email change" }).click();
    await expect(portal.getByText("Email address updated.")).toBeVisible();
    await portal.getByRole("link", { name: "Back to your portal" }).click();
    await expect(portal).toHaveURL(/\/portal$/);
    await portal.getByRole("button", { name: "Sign out" }).click();
    await expect(portal).toHaveURL(/\/portal\/login/, { timeout: 20_000 });
    await signIn(portal, "/portal/login", newEmail, NEW_PASSWORD);
  });

  await context.close();
});

test("client removed by the agency: the portal closes at once", async ({ journeysOwnerPage: owner, browser }) => {
  const client = await clientWithPortalContact(owner, browser, "Sable Coffee");
  const { portal, context } = client;

  await test.step("the owner removes the contact", async () => {
    await owner.goto(`/clients/${client.id}/settings`);
    await owner
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "Client portal" })
      .click();
    await owner.getByRole("listitem").filter({ hasText: client.contactEmail }).getByRole("button", { name: "Remove" }).click();
    await expect(owner.getByText(`${client.contactName} removed`)).toBeVisible();
  });

  await test.step("their open session can't load the portal any more", async () => {
    // Regression: this led to staff onboarding's "Name your agency".
    await portal.goto("/portal/invoices");
    await expect(portal).toHaveURL(/\/portal-access-ended$/);
    await expect(portal.getByRole("heading", { name: "Your portal access has ended" })).toBeVisible();
    await expect(portal.getByText(client.name)).toHaveCount(0);
  });

  await test.step("signing in again says the same", async () => {
    await portal.getByRole("button", { name: "Sign out" }).click();
    await expect(portal).toHaveURL(/\/portal\/login/, { timeout: 20_000 });
    await submitSignIn(portal, "/portal/login", client.contactEmail, CONTACT_PASSWORD);
    await expect(portal).toHaveURL(/\/portal-access-ended$/, { timeout: 20_000 });
  });

  await test.step("invited back, they're straight in again", async () => {
    await owner.reload();
    await owner
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "Client portal" })
      .click();
    await owner.getByLabel("Contact email").fill(client.contactEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    await expect(owner.getByText(`Invitation sent to ${client.contactEmail}`)).toBeVisible();
    const link = async () => linkIn((await readEmail(client.contactEmail, /invited you/)).body, /portal-invite/);
    await portal.goto(await link());
    await portal.getByRole("button", { name: `Enter ${client.name}'s portal` }).click();
    await expect(portal).toHaveURL(/\/portal$/, { timeout: 20_000 });
  });

  await context.close();
});
