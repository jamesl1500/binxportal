/**
 * staff-auth.spec.ts — journeys: how someone on an agency team gets into
 * Binx, stays in, gets back in, and leaves.
 *
 *   1. Sign up: a guessable password is refused; signing in before verifying
 *      offers a new email; verifying opens onboarding, then their agency.
 *      The link works once, and the address can't be registered twice
 *   2. Sessions: "remember me", a lapsed access token renews itself, and
 *      signing out ends the session even for a copy of its cookies
 *   3. Forgot password: the emailed link works once, and resetting signs out
 *      every other device
 *   4. Account settings: changing the password keeps this device and signs
 *      out the others; changing the email takes effect once confirmed;
 *      deleting the account ends it
 *   5. Someone who already has an account accepts an invite to a second
 *      agency
 *
 * Each uses its own new account, so nothing here can end a session another
 * spec depends on.
 */
import { test, expect, DEMO, EMAIL_OUTBOX, readEmail } from "../fixtures";
import {
  emailAfter,
  lapseAccessToken,
  linkIn,
  nameAgency,
  newStaffAccount,
  signIn,
  signOutStaff,
  submitSignIn,
  submitSignUp,
  uniqueStamp,
} from "./helpers";

const NEW_PASSWORD = "larkspur-second-password-2026";

test.beforeEach(() => {
  test.skip(!EMAIL_OUTBOX, "needs EMAIL_OUTBOX_DIR to follow emailed links");
  test.slow();
});

test("staff sign-up: verify by email, open an agency, and sign back in", async ({ page }) => {
  const stamp = uniqueStamp();
  const person = {
    name: "Noor Haddad",
    email: `noor+${stamp}@${DEMO.journeys.staffDomain}`,
    password: "larkspur-first-password-2026",
  };
  let used = "";

  await test.step("a password from the breach lists is refused, a better one isn't", async () => {
    await submitSignUp(page, { ...person, password: "password12345" });
    await expect(page.getByText(/too common/)).toBeVisible();
    await page.getByLabel("Password").fill(person.password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("main").getByRole("status")).toContainText("Check your email", { timeout: 20_000 });
  });

  await test.step("signing in before verifying explains why, and sends the email again", async () => {
    const first = await readEmail(person.email, /verify/i);
    await submitSignIn(page, "/auth/login", person.email, person.password);
    await expect(page.getByText("Email not verified")).toBeVisible();
    await page.getByRole("button", { name: "Resend verification email" }).click();
    await expect(page.getByText("If that account exists, a verification email has been sent.")).toBeVisible();
    used = linkIn((await emailAfter(first, /verify/i)).body, /\/auth\/verify-email/);
  });

  await test.step("the new link verifies them and leads to opening their agency", async () => {
    await page.goto(used);
    await nameAgency(page, `Larkspur Studio ${stamp}`);
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
  });

  await test.step("signed out, the used link is dead and the address is taken, in any case", async () => {
    await signOutStaff(page, person.name);
    await page.goto(used);
    await expect(page.getByText("Invalid or expired token")).toBeVisible();
    await submitSignUp(page, { ...person, email: person.email.toUpperCase() });
    await expect(page.getByText("That email or username is already registered")).toBeVisible();
  });

  await test.step("they sign back in, however they capitalise their email", async () => {
    await signIn(page, "/auth/login", person.email.replace("noor", "Noor"), person.password);
  });
});

test("staff sessions: remembered, renewed, and really over after signing out", async ({ browser }) => {
  const { account, context, page } = await newStaffAccount(browser);

  await test.step("a lapsed access token renews itself without a sign-in", async () => {
    await lapseAccessToken(context);
    await page.goto("/clients");
    await expect(page).toHaveURL(/\/clients$/);
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    // Already signed in, so the sign-in page has nothing to ask.
    await page.goto("/auth/login");
    await expect(page).toHaveURL(/\/dashboard/);
  });

  await test.step("signing out ends the session, even for a copy of its cookies", async () => {
    const copied = await context.cookies();
    await signOutStaff(page, account.name);
    await page.goto("/clients");
    await expect(page).toHaveURL(/\/auth\/login/);

    const thief = await browser.newContext();
    await thief.addCookies(copied);
    await lapseAccessToken(thief);
    const stolen = await thief.newPage();
    await stolen.goto("/clients");
    await expect(stolen).toHaveURL(/\/auth\/login/);
    await thief.close();
  });

  await test.step("a wrong password is refused; 'remember me' fills in the email next time", async () => {
    await submitSignIn(page, "/auth/login", account.email, "not-the-password");
    await expect(page.getByText("Incorrect email or password")).toBeVisible();

    await page.goto("/auth/login");
    await page.getByLabel("Email").fill(account.email);
    await page.getByLabel("Password", { exact: true }).fill(account.password);
    await page.getByLabel("Remember me on this device").check();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });
    await signOutStaff(page, account.name);
    await page.reload();
    await expect(page.getByLabel("Email")).toHaveValue(account.email);
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
  });

  await context.close();
});

test("staff forgot password: a one-time link that signs out every other device", async ({ browser }) => {
  const { account, context: laptop, page } = await newStaffAccount(browser);
  const phone = await browser.newContext();
  const phonePage = await phone.newPage();
  await signIn(phonePage, "/auth/login", account.email, account.password);
  let link = "";

  await test.step("asking for a link says the same thing whether or not the account exists", async () => {
    await signOutStaff(page, account.name);
    const answer = page.getByText("If that account exists, a password reset email has been sent.");
    for (const email of [`nobody+${uniqueStamp()}@${DEMO.journeys.staffDomain}`, account.email]) {
      await page.goto("/auth/login");
      await page.getByRole("link", { name: "Forgot password?" }).click();
      await expect(page).toHaveURL(/\/auth\/forgot-password/);
      // Again if the page wasn't listening yet: that empties the form.
      await expect(async () => {
        await page.getByLabel("Email").fill(email, { timeout: 2_000 });
        await page.getByRole("button", { name: "Send reset link" }).click();
        await expect(answer).toBeVisible({ timeout: 5_000 });
      }).toPass({ timeout: 30_000 });
    }
    const mail = await readEmail(account.email, /Reset your Binx Portal password/);
    link = linkIn(mail.body, /^\/auth\/reset-password/);
  });

  await test.step("the new password has to be long enough and typed the same twice", async () => {
    await page.goto(link);
    const password = page.getByLabel("New password", { exact: true });
    const confirm = page.getByLabel("Confirm new password");
    await password.fill("too-short");
    await confirm.fill("too-short");
    await page.getByRole("button", { name: "Reset password" }).click();
    await expect(page.getByText("Use at least 12 characters")).toBeVisible();
    await password.fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Reset password" }).click();
    await expect(page.getByText("Passwords do not match")).toBeVisible();
    await confirm.fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Reset password" }).click();
    await expect(page.getByText("Password reset successfully.")).toBeVisible();
  });

  await test.step("the phone that was signed in is signed out at once", async () => {
    await phonePage.goto("/clients");
    await expect(phonePage).toHaveURL(/\/auth\/login/);
  });

  await test.step("neither the link nor the old password works again; the new password does", async () => {
    await phonePage.goto(link);
    await phonePage.getByLabel("New password", { exact: true }).fill("someone-elses-password-1");
    await phonePage.getByLabel("Confirm new password").fill("someone-elses-password-1");
    await phonePage.getByRole("button", { name: "Reset password" }).click();
    await expect(phonePage.getByText("Invalid or expired token")).toBeVisible();

    await submitSignIn(phonePage, "/auth/login", account.email, account.password);
    await expect(phonePage.getByText("Incorrect email or password")).toBeVisible();

    await page.getByRole("link", { name: "Back to sign in" }).click();
    await expect(page).toHaveURL(/\/auth\/login/);
    await signIn(page, "/auth/login", account.email, NEW_PASSWORD);
  });

  await phone.close();
  await laptop.close();
});

test("staff account settings: change password and email, then delete the account", async ({ browser }) => {
  const { account, context, page } = await newStaffAccount(browser);
  const phone = await browser.newContext();
  const phonePage = await phone.newPage();
  await signIn(phonePage, "/auth/login", account.email, account.password);

  const section = (heading: string) =>
    page.locator("section").filter({ has: page.getByRole("heading", { name: heading, exact: true }) });

  await test.step("the password form catches a short password and a wrong current one", async () => {
    await page.goto("/account/security");
    const form = section("Password");
    await form.getByLabel("Current password").fill("not-the-password");
    // Regression: the form allowed 8 characters, which the API then refused.
    await form.getByLabel("New password", { exact: true }).fill("ten-chars!");
    await form.getByLabel("Confirm new password").fill("ten-chars!");
    await form.getByRole("button", { name: "Update password" }).click();
    await expect(form.getByText("Use at least 12 characters")).toBeVisible();
    await form.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await form.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await form.getByRole("button", { name: "Update password" }).click();
    await expect(form.getByText("Incorrect password")).toBeVisible();
  });

  await test.step("changing it keeps this device signed in and signs out the phone", async () => {
    const form = section("Password");
    await form.getByLabel("Current password").fill(account.password);
    await form.getByRole("button", { name: "Update password" }).click();
    await expect(form.getByText("Password updated. Your other devices have been signed out.")).toBeVisible();

    await lapseAccessToken(context);
    await page.goto("/account/security");
    await expect(page.getByRole("heading", { name: "Account settings" })).toBeVisible();
    await expect(section("Recent security activity").getByText("Password changed")).toBeVisible();

    // At once: its access token still has most of its 30 minutes left.
    await phonePage.goto("/dashboard");
    await expect(phonePage).toHaveURL(/\/auth\/login/);
  });

  const newEmail = account.email.replace("noor+", "noor.haddad+");

  await test.step("a new email needs the password and an address nobody else has", async () => {
    const form = section("Email");
    await expect(form.getByLabel("Current email")).toHaveValue(account.email);
    await form.getByLabel("New email").fill(DEMO.journeys.member.email);
    await form.getByLabel("Current password").fill(NEW_PASSWORD);
    await form.getByRole("button", { name: "Change email" }).click();
    await expect(form.getByText("Email already registered")).toBeVisible();
    await form.getByLabel("New email").fill(newEmail);
    await form.getByRole("button", { name: "Change email" }).click();
    await expect(form.getByText("Check your new inbox to confirm the change.")).toBeVisible();
  });

  await test.step("nothing changes until the link sent to the new address is confirmed", async () => {
    await page.reload();
    await expect(section("Email").getByLabel("Current email")).toHaveValue(account.email);

    const mail = await readEmail(newEmail, /./);
    await page.goto(linkIn(mail.body, /\/auth\/confirm-email/));
    await expect(page.getByLabel("New email")).toHaveValue(newEmail);
    await page.getByRole("button", { name: "Confirm email change" }).click();
    await expect(page.getByText("Email address updated.")).toBeVisible();

    await page.goto("/account/security");
    await expect(section("Email").getByLabel("Current email")).toHaveValue(newEmail);
    await submitSignIn(phonePage, "/auth/login", account.email, NEW_PASSWORD);
    await expect(phonePage.getByText("Incorrect email or password")).toBeVisible();
    await signIn(phonePage, "/auth/login", newEmail, NEW_PASSWORD);
  });

  await test.step("deleting the account takes the password and typing DELETE, and ends it", async () => {
    const form = section("Danger zone");
    await form.getByLabel("Current password").fill(NEW_PASSWORD);
    await form.getByLabel("Type DELETE to confirm").fill("delete");
    await form.getByRole("button", { name: "Delete my account" }).click();
    await expect(form.getByText('Type "DELETE" to confirm')).toBeVisible();
    await form.getByLabel("Type DELETE to confirm").fill("DELETE");
    await form.getByRole("button", { name: "Delete my account" }).click();
    await expect(page).toHaveURL(/\/auth\/login/, { timeout: 20_000 });

    // The phone is out at once: every request checks the account exists.
    await phonePage.goto("/clients");
    await expect(phonePage).toHaveURL(/\/auth\/login/);
    await submitSignIn(page, "/auth/login", newEmail, NEW_PASSWORD);
    await expect(page.getByText("Incorrect email or password")).toBeVisible();
  });

  await phone.close();
  await context.close();
});

test("staff invite: someone with an account joins a second agency", async ({ journeysOwnerPage: owner, browser }) => {
  const { account, context, page } = await newStaffAccount(browser);
  let invite = "";

  await test.step("the owner of Cedar Works invites them", async () => {
    await owner.goto("/team/invitations");
    await owner.getByLabel("Email").fill(account.email);
    await owner.getByRole("button", { name: "Send invite" }).click();
    await expect(owner.getByText(`Invitation sent to ${account.email}.`)).toBeVisible();
    const mail = await readEmail(account.email, /invited you to join Cedar Works/);
    invite = linkIn(mail.body, /\/auth\/accept-invite/);
  });

  await test.step("opened while signed in as someone else, it offers to switch", async () => {
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signIn(otherPage, "/auth/login", DEMO.journeys.member.email, DEMO.password);
    await otherPage.goto(invite);
    await expect(otherPage.getByText(`You're signed in as ${DEMO.journeys.member.email}`)).toBeVisible();
    await expect(otherPage.getByRole("button", { name: `Join ${DEMO.journeys.agency}` })).toHaveCount(0);
    await otherPage.getByRole("button", { name: "Sign out and continue" }).click();
    await expect(otherPage.getByText(`Log in or create an account using ${account.email}`)).toBeVisible();
    await other.close();
  });

  await test.step("signed in as themselves, they accept and land in Cedar Works", async () => {
    await page.goto(invite);
    await expect(page.getByText(`${DEMO.journeys.owner.name} invited you to join ${DEMO.journeys.agency}.`)).toBeVisible();
    await page.getByRole("button", { name: `Join ${DEMO.journeys.agency}` }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });
    await expect(page.getByRole("banner").getByText(DEMO.journeys.agency).first()).toBeVisible();
  });

  await test.step("the invite can't be used again", async () => {
    await page.goto(invite);
    await expect(page.getByText(/invalid or has expired/i)).toBeVisible();
    await expect(page.getByRole("button", { name: `Join ${DEMO.journeys.agency}` })).toHaveCount(0);
  });

  await context.close();
});
