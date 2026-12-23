/**
 * client-first-visit.spec.ts — journey, from the client's side: a new
 * contact finds their way around the portal and can always get back in.
 *
 *   1. They accept the emailed invite, sign up and verify, and the welcome
 *      tour opens; they read every step (going back once) and finish it
 *   2. Home: greeted by name, nothing waiting on them, the checklist counts
 *      the tour as done; the project the agency started shows up
 *   3. Following the checklist to their projects ticks that step off
 *   4. My team: the designer on their project, with her role
 *   5. They sign out, forget their password, reset it from the email and
 *      sign back in, landing in the portal (not the staff app)
 *   6. The tour can be reopened from the sidebar
 *
 * Runs in Cedar Works (Scale plan, see DEMO.journeys).
 */
import { test, expect, DEMO, readEmail } from "../fixtures";
import { createClient, inviteAndSignInContact, linkIn, startProject, uniqueStamp } from "./helpers";

const NEW_PASSWORD = "wren-studio-new-password-2026";

test("client first visit: join, take the tour, meet the team, reset a forgotten password", async ({
  journeysOwnerPage: page,
  browser,
}) => {
  test.setTimeout(240_000);
  const stamp = uniqueStamp();
  const client = await createClient(page, `Wren Studio ${stamp}`, {
    name: "Casey Morgan",
    email: `casey+${stamp}@${DEMO.journeys.peopleDomain}`,
  });
  const { context, portal } = await inviteAndSignInContact(page, browser, client, { skipTour: false });
  const projectName = `Shopfront signage ${stamp}`;

  await test.step("the welcome tour walks through the portal, step by step", async () => {
    const tour = portal.getByRole("dialog");
    const titles = [
      "Welcome, Casey",
      "Everything that needs you, first",
      "Watch the work move",
      "Share ideas and approve designs",
      "Talk to the team directly",
      "Your calls, in one list",
      "Sign and pay online",
      "You're ready to go",
    ];
    await expect(tour.getByText(titles[0], { exact: true })).toBeVisible();
    await expect(tour).toContainText(`${DEMO.journeys.agency} set up this portal`);
    await expect(tour.getByRole("img", { name: `Step 1 of ${titles.length}` })).toBeVisible();
    await tour.getByRole("button", { name: "Show me around" }).click();
    await expect(tour.getByText(titles[1], { exact: true })).toBeVisible();
    // One step back, then on again.
    await tour.getByRole("button", { name: "Back" }).click();
    await expect(tour.getByText(titles[0], { exact: true })).toBeVisible();
    await tour.getByRole("button", { name: "Show me around" }).click();
    for (const [index, title] of titles.entries()) {
      if (index < 2) continue;
      await tour.getByRole("button", { name: "Next" }).click();
      await expect(tour.getByText(title, { exact: true })).toBeVisible();
      await expect(tour.getByRole("img", { name: `Step ${index + 1} of ${titles.length}` })).toBeVisible();
    }
    await tour.getByRole("button", { name: "Get started" }).click();
    await expect(tour).toHaveCount(0);
  });

  await test.step("home: greeted by name, nothing waiting, the tour counts as done", async () => {
    await expect(portal.getByRole("heading", { level: 1, name: /, Casey$/ })).toBeVisible();
    await expect(portal.getByText(`${client.name} · ${DEMO.journeys.agency}`)).toBeVisible();
    await expect(portal.getByText("You're all caught up")).toBeVisible();
    const checklist = portal.getByRole("region", { name: "Getting started" });
    await expect(checklist.getByRole("button", { name: /Take the two-minute tour\s*\(done\)/ })).toBeVisible();
    await expect(checklist.getByRole("link", { name: /^Say hello to Cedar Works/ })).toBeVisible();
  });

  await test.step("the agency starts a project; it appears on the client's home", async () => {
    await startProject(page, client, projectName);
    await portal.reload();
    const checklist = portal.getByRole("region", { name: "Getting started" });
    const projectsStep = checklist.getByRole("link", { name: /^Check in on your projects/ });
    await expect(projectsStep).toBeVisible();
    await expect(portal.getByRole("main").getByRole("link", { name: new RegExp(projectName) }).first()).toBeVisible();

    // Following the step ticks it off (saved in the background).
    const saved = portal.waitForResponse(
      (res) => res.request().method() === "POST" && "next-action" in res.request().headers(),
    );
    await projectsStep.click();
    await expect(portal).toHaveURL(/\/portal\/projects$/);
    await saved;
    await expect(portal.getByRole("link", { name: new RegExp(`^${projectName} `) })).toBeVisible();
    await portal.goto("/portal");
    await expect(checklist.getByRole("link", { name: /Check in on your projects\s*\(done\)/ })).toBeVisible();
  });

  await test.step("My team: who is working on their project, and as what", async () => {
    const nav = portal.getByRole("navigation", { name: "Client portal" });
    await nav.getByRole("link", { name: /^My team/i }).click();
    await expect(portal).toHaveURL(/\/portal\/my-team$/);
    const designer = portal.getByRole("listitem").filter({ hasText: DEMO.journeys.member.name });
    await expect(designer.getByRole("heading", { name: DEMO.journeys.member.name })).toBeVisible();
    await expect(designer.getByRole("link", { name: new RegExp(projectName) })).toBeVisible();
    await expect(designer).toContainText("Designer");
  });

  await test.step("sign out, then the sign-in page keeps them out until they log in", async () => {
    await portal.getByRole("button", { name: "Sign out" }).click();
    await expect(portal).toHaveURL(/\/portal\/login/, { timeout: 20_000 });
    await portal.goto("/portal/invoices");
    await expect(portal).toHaveURL(/\/portal\/login/);
  });

  await test.step("a forgotten password is reset from the emailed link", async () => {
    await portal.goto("/portal/login");
    await portal.getByRole("link", { name: "Forgot password?" }).click();
    await expect(portal).toHaveURL(/\/portal\/forgot-password/);
    // Again if the page wasn't listening yet: that empties the form.
    await expect(async () => {
      await portal.getByLabel("Email").fill(client.contactEmail, { timeout: 2_000 });
      await portal.getByRole("button", { name: "Send reset link" }).click();
      await expect(portal.getByText("If that account exists, a password reset email has been sent.")).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 30_000 });

    const mail = await readEmail(client.contactEmail, /Reset your Binx Portal password/);
    // A portal-only account is sent to the portal's own reset page.
    const reset = linkIn(mail.body, /^\/portal\/reset-password/);
    await portal.goto(reset);
    await portal.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await portal.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await portal.getByRole("button", { name: "Reset password" }).click();
    await expect(portal.getByText("Password reset successfully.")).toBeVisible();
  });

  await test.step("they sign in with the new password and land back in their portal", async () => {
    await portal.goto("/portal/login");
    await portal.getByLabel("Email").fill(client.contactEmail);
    await portal.getByLabel("Password", { exact: true }).fill(NEW_PASSWORD);
    await portal.getByRole("button", { name: "Sign in" }).click();
    await expect(portal).toHaveURL(/\/portal$/, { timeout: 20_000 });
    await expect(portal.getByRole("heading", { level: 1, name: /, Casey$/ })).toBeVisible();
    // The tour was finished once, so it doesn't open again on its own...
    await expect(portal.getByRole("dialog")).toHaveCount(0);
    // ...and a client can't wander into the staff app.
    await portal.goto("/dashboard");
    await expect(portal).toHaveURL(/\/portal/);
  });

  await test.step("the tour can be reopened from the sidebar", async () => {
    await portal.goto("/portal");
    await portal.getByRole("button", { name: "Take the tour" }).click();
    const tour = portal.getByRole("dialog");
    await expect(tour.getByText("Welcome, Casey", { exact: true })).toBeVisible();
    await tour.getByRole("button", { name: "Skip tour" }).click();
    await expect(tour).toHaveCount(0);
  });

  await context.close();
});
