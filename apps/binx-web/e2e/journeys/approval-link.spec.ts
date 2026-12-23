/**
 * approval-link.spec.ts — a client signs off work with no account: staff
 * share a link from a canvas card, a signed-out visitor asks for changes,
 * then approves the next version, and a turned-off link stops working.
 *
 * Runs in Cedar Works (Scale plan, see DEMO.journeys).
 */
import { test, expect, DEMO } from "../fixtures";
import { clientWithPortalContact, startProject, uniqueStamp } from "./helpers";

test.use({ actionTimeout: 15_000 });

const COPY = "Shop window: Bread worth waking up for.";

test("approval link: a visitor answers without an account", async ({ journeysOwnerPage: page, browser }) => {
  test.setTimeout(180_000);
  const client = await clientWithPortalContact(page, browser, "Oat & Ember");
  const projectId = await startProject(page, client, `Shopfront ${uniqueStamp()}`);
  const visitor = await (await browser.newContext()).newPage();
  let url = "";

  const openLink = async () => {
    await page.getByText(COPY, { exact: true }).click();
    await page.getByRole("button", { name: "Share link" }).click();
    const dialog = page.getByRole("dialog", { name: "Approval link" });
    await expect(dialog.getByRole("textbox", { name: "Approval link" })).toHaveValue(/\/approvals\/public\?token=/);
    return dialog;
  };

  await test.step("staff share a card by link", async () => {
    await page.goto(`/projects/${projectId}/canvas`);
    await page.getByRole("navigation", { name: "Add to board" }).getByRole("button", { name: "Add note" }).click();
    const text = page.getByRole("textbox", { name: "Note text" });
    await text.fill(COPY);
    await text.blur();
    const dialog = await openLink();
    url = await dialog.getByRole("textbox", { name: "Approval link" }).inputValue();
    await dialog.getByRole("button", { name: "Done" }).click();
    await page.reload();
    await expect(page.getByText("Awaiting approval")).toBeVisible();
  });

  await test.step("a signed-out visitor asks for changes", async () => {
    await visitor.goto(url);
    await expect(visitor.getByText(DEMO.journeys.agency).first()).toBeVisible();
    await expect(visitor.getByText(COPY)).toBeVisible();
    await expect(visitor.locator('meta[name="robots"]').first()).toHaveAttribute("content", /noindex/);
    await visitor.getByLabel("Your name").fill("Sam Ember");
    await visitor.getByRole("button", { name: "Request changes" }).click();
    await visitor.getByLabel("What should change?").fill("Can it mention the cafe?");
    await visitor.getByRole("button", { name: "Send" }).click();
    await expect(visitor.getByText("Changes requested · version 1")).toBeVisible();
  });

  await test.step("staff see who asked, and ask again with the same link", async () => {
    await page.reload();
    await expect(page.getByText("Changes requested by Sam Ember (by link)")).toBeVisible();
    await expect(page.getByText("“Can it mention the cafe?”")).toBeVisible();
    const dialog = await openLink();
    await expect(dialog.getByRole("textbox", { name: "Approval link" })).toHaveValue(url);
    await dialog.getByRole("button", { name: "Done" }).click();
  });

  await test.step("the visitor approves the new version", async () => {
    await visitor.reload();
    await visitor.getByLabel("Your name").fill("Sam Ember");
    await visitor.getByRole("button", { name: "Approve" }).click();
    await expect(visitor.getByText("Approved · version 2")).toBeVisible();
    // By its text: `next dev` has a status of its own.
    await expect(visitor.getByRole("status").filter({ hasText: "has your answer" })).toBeVisible();
    await page.reload();
    await expect(page.getByText("Approved by Sam Ember (by link)")).toBeVisible();
  });

  await test.step("a turned-off link stops working", async () => {
    const dialog = await openLink();
    await dialog.getByRole("button", { name: "Turn off link" }).click();
    await expect(dialog).toBeHidden();
    // Opening the link again must not reopen the client's yes.
    await page.reload();
    await expect(page.getByText("Approved by Sam Ember (by link)")).toBeVisible();
    await visitor.reload();
    await expect(visitor.getByText(COPY)).toHaveCount(0);
  });

  await visitor.context().close();
});
