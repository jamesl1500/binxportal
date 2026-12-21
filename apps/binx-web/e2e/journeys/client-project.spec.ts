/**
 * client-project.spec.ts — journey, from the client's side: getting a
 * project started and signing off the work.
 *
 *   1. The agency starts a project and sends a kickoff questionnaire
 *   2. The client is emailed, and the portal invites them to start it
 *   3. They answer (a required question is enforced) and submit; the form
 *      becomes a read-only record, and the agency sees their answers
 *   4. On the project canvas the agency asks them to approve a note
 *   5. The client requests changes with a reason, and comments on the card;
 *      the agency sees both
 *   6. The agency asks again and the client approves
 *   7. The client adds an idea of their own, which the agency sees as theirs
 *
 * Runs in Cedar Works (Scale plan, see DEMO.journeys).
 */
import type { Page } from "@playwright/test";

import { test, expect, DEMO, readEmail } from "../fixtures";
import { clientWithPortalContact, startProject, uniqueStamp } from "./helpers";

// A stuck click (a card toolbar under an overlay) fails fast, with its line.
test.use({ actionTimeout: 15_000 });

const QUESTION_GOALS = "What does a great launch look like for you?";
const QUESTION_CHANNEL = "How should we reach you day to day?";
const HERO_COPY = "Homepage hero: Fresh flowers, every Friday.";
const CHANGES_NOTE = "Can we say something about local growers?";

/** Selects a canvas card by its text, so its toolbar shows. */
async function selectCard(view: Page, text: string): Promise<void> {
  await view.getByText(text, { exact: true }).click();
}

test("client project: answer the kickoff, request changes, approve the work", async ({
  journeysOwnerPage: page,
  browser,
}) => {
  test.setTimeout(240_000);
  const client = await clientWithPortalContact(page, browser, "Bloom & Stem");
  const { portal } = client;
  const projectName = `Online shop launch ${uniqueStamp()}`;
  let projectId = "";

  await test.step("the agency starts the project and sends a kickoff", async () => {
    projectId = await startProject(page, client, projectName);
    await page.goto(`/projects/${projectId}/kickoff`);
    await page.getByLabel("Title").fill("Getting to know you");
    await page.getByLabel("Intro message (optional)").fill("Five minutes now saves a week later.");
    await page.getByPlaceholder("Question", { exact: true }).first().fill(QUESTION_GOALS);
    await page.getByRole("checkbox", { name: "Required" }).first().check();
    await page.getByRole("button", { name: "Add question" }).click();
    const types = page.getByRole("main").getByRole("combobox");
    await types.nth(1).selectOption({ label: "Multiple choice" });
    await page.getByPlaceholder("Question", { exact: true }).nth(1).fill(QUESTION_CHANNEL);
    await page.getByPlaceholder(/Options, comma separated/).fill("Email, Phone, Video call");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Kickoff draft created")).toBeVisible();

    await page.getByRole("button", { name: "Send to client" }).click();
    const dialog = page.getByRole("dialog", { name: "Send this kickoff?" });
    await dialog.getByRole("button", { name: "Send kickoff" }).click();
    await expect(page.getByText("Kickoff sent to your client")).toBeVisible();
  });

  await test.step("the client is emailed, and the portal asks them to start it", async () => {
    await readEmail(
      client.contactEmail,
      new RegExp(`^${DEMO.journeys.agency} needs a few answers to kick off ${projectName}$`),
    );
    await portal.goto("/portal");
    const invite = portal.getByRole("dialog", { name: `Let's kick off ${projectName}` });
    await expect(invite).toContainText("Five minutes now saves a week later.");
    await expect(invite).toContainText("Getting to know you");
    await invite.getByRole("link", { name: "Start kickoff" }).click();
    await expect(portal).toHaveURL(new RegExp(`/portal/projects/${projectId}/kickoff$`));
  });

  await test.step("they answer it; the required question is enforced", async () => {
    await expect(portal.getByRole("heading", { name: "Getting to know you" })).toBeVisible();
    await portal.getByRole("radio", { name: "Video call" }).check();
    await portal.getByRole("button", { name: "Submit answers" }).click();
    await expect(portal.getByText(`“${QUESTION_GOALS}” is required`)).toBeVisible();

    await portal.getByRole("textbox").fill("Two hundred orders in the first month, mostly wedding florals.");
    await portal.getByRole("button", { name: "Submit answers" }).click();
    await expect(portal.getByText("Thanks — your answers were submitted")).toBeVisible();
    await expect(portal.getByText("You've completed this kickoff. Thanks!")).toBeVisible();
    await expect(portal.getByRole("textbox")).toBeDisabled();
    await expect(portal.getByRole("button", { name: "Submit answers" })).toHaveCount(0);
  });

  await test.step("the agency sees the answers", async () => {
    await page.reload();
    await expect(page.locator("[data-status=completed]")).toHaveText("Completed");
    await expect(page.getByText("Two hundred orders in the first month, mostly wedding florals.")).toBeVisible();
    await expect(page.getByText("Video call")).toBeVisible();
  });

  await test.step("on the canvas, the agency asks the client to approve a note", async () => {
    await page.goto(`/projects/${projectId}/canvas`);
    await page.getByRole("navigation", { name: "Add to board" }).getByRole("button", { name: "Add note" }).click();
    const text = page.getByRole("textbox", { name: "Note text" });
    await text.fill(HERO_COPY);
    await text.blur();
    await selectCard(page, HERO_COPY);
    await page.getByRole("button", { name: "Request approval" }).click();
    await expect(page.getByText("Awaiting approval")).toBeVisible();
  });

  await test.step("the client requests changes, with a reason and a comment", async () => {
    await portal.goto(`/portal/projects/${projectId}/canvas`);
    await expect(portal.getByText(HERO_COPY, { exact: true })).toBeVisible();
    await expect(portal.getByText("Awaiting approval")).toBeVisible();
    await selectCard(portal, HERO_COPY);
    await portal.getByRole("button", { name: "Request changes" }).click();
    await portal.getByPlaceholder("What needs to change? (optional)").fill(CHANGES_NOTE);
    // The card sits low and right at this window size, so its toolbar wraps
    // into the minimap's corner; the minimap steps aside while it's selected.
    await expect(portal.getByLabel(/^Canvas overview/)).toBeHidden();
    await portal.getByRole("button", { name: "Send", exact: true }).click();
    await expect(portal.getByText(`Changes requested by ${client.contactName}`)).toBeVisible();
    await expect(portal.getByText(`“${CHANGES_NOTE}”`)).toBeVisible();

    await selectCard(portal, HERO_COPY);
    await portal.getByRole("button", { name: "Comments (0)" }).click();
    const comments = portal.getByRole("dialog", { name: "Comments", exact: true });
    await comments.getByPlaceholder("Write a comment…").fill("Our growers are all within forty miles, if that helps.");
    await comments.getByRole("button", { name: "Comment" }).click();
    await expect(comments.getByText("Our growers are all within forty miles, if that helps.")).toBeVisible();
    await comments.getByRole("button", { name: "Close" }).click();
  });

  await test.step("the agency sees the request and the comment", async () => {
    await page.reload();
    await expect(page.getByText(`Changes requested by ${client.contactName}`)).toBeVisible();
    await expect(page.getByText(`“${CHANGES_NOTE}”`)).toBeVisible();
    await selectCard(page, HERO_COPY);
    await page.getByRole("button", { name: "Comments (1)" }).click();
    const comments = page.getByRole("dialog", { name: "Comments", exact: true });
    await expect(comments.getByText("Our growers are all within forty miles, if that helps.")).toBeVisible();
    await comments.getByRole("button", { name: "Close" }).click();
  });

  await test.step("asked again, the client approves", async () => {
    await selectCard(page, HERO_COPY);
    await page.getByRole("button", { name: "Request re-approval" }).click();
    await expect(page.getByText("Awaiting approval")).toBeVisible();

    await portal.reload();
    await selectCard(portal, HERO_COPY);
    await portal.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(portal.getByText(`Approved by ${client.contactName}`)).toBeVisible();
    await page.reload();
    await expect(page.getByText(`Approved by ${client.contactName}`)).toBeVisible();
  });

  await test.step("the client adds an idea of their own; the agency sees it", async () => {
    await portal.getByRole("navigation", { name: "Add to board" }).getByRole("button", { name: "Add note" }).click();
    const text = portal.getByRole("textbox", { name: "Note text" });
    await text.fill("Idea: a weekly subscription box?");
    await text.blur();
    await expect(portal.getByText("Idea: a weekly subscription box?", { exact: true })).toBeVisible();
    // A client's own card can't be sent to themselves for approval.
    await selectCard(portal, "Idea: a weekly subscription box?");
    await expect(portal.getByRole("button", { name: "Request approval" })).toHaveCount(0);

    await page.reload();
    await expect(page.getByText("Idea: a weekly subscription box?", { exact: true })).toBeVisible();
  });

  await client.context.close();
});
