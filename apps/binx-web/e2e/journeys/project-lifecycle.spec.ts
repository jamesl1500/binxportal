/**
 * project-lifecycle.spec.ts — journey: an agency owner runs a client project.
 *
 *   1. From the client's setup checklist → New project (client preselected) → wizard
 *   2. The board: add tasks, assign one to a teammate, move it along, comment
 *   3. Track time against the project
 *   4. Upload a file
 *   5. The client sees the project and its progress in the portal
 *   6. Bill it: an invoice tied to the project
 *
 * Runs in Cedar Works (Scale plan, see DEMO.journeys).
 */
import type { Locator } from "@playwright/test";

import { test, expect, DEMO } from "../fixtures";
import { clientWithPortalContact, uniqueStamp } from "./helpers";

const TASKS = ["Shot list", "Product photography", "Catalogue layout"];

/** A week from today, as the date input takes it. */
const DUE = (() => {
  const date = new Date();
  date.setDate(date.getDate() + 7);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
})();

/** Yesterday, as a datetime-local input takes its date part. */
const YESTERDAY = (() => {
  const date = new Date();
  date.setDate(date.getDate() - 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
})();

const YESTERDAY_LABEL = new Date(`${YESTERDAY}T12:00`).toLocaleDateString("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

function termValue(scope: Locator, term: string): Locator {
  return scope.getByRole("term").filter({ hasText: new RegExp(`^${term}$`) }).locator("xpath=following-sibling::dd[1]");
}

test("project lifecycle: start a project for a client, work the board, track time, bill it", async ({
  journeysOwnerPage: page,
  browser,
}) => {
  test.setTimeout(240_000);
  const client = await clientWithPortalContact(page, browser, "Saltmarsh Ceramics");
  const projectName = `Spring catalogue ${uniqueStamp()}`;
  let projectUrl = "";

  await test.step("start it from the client's setup checklist", async () => {
    await page.goto(`/clients/${client.id}`);
    await page.getByRole("link", { name: /Start the first project/ }).click();
    await expect(page).toHaveURL(/\/projects\/new/);
    await expect(page.getByRole("combobox", { name: "Client" })).toHaveValue(client.id);
    await page.getByLabel("Project name").fill(projectName);
    await page.getByRole("combobox", { name: "Status" }).selectOption({ label: "Active" });
    await page.getByLabel("Default hourly rate").fill("120");
    await page.getByLabel("Description").fill("Photography, layout and print for the spring range.");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Task tags" })).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Member roles" })).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Team", exact: true })).toBeVisible();
    await expect(page.getByRole("combobox", { name: `Role for ${DEMO.journeys.owner.name}` })).toHaveValue(/.+/);
    await page.getByRole("combobox", { name: "Add a teammate" }).selectOption({ label: DEMO.journeys.member.name });
    await page.getByRole("button", { name: "Add to team" }).click();
    await page
      .getByRole("combobox", { name: `Role for ${DEMO.journeys.member.name}` })
      .selectOption({ label: "Designer" });
    await page.getByRole("button", { name: "Continue" }).click();

    await expect(page.getByRole("heading", { name: "Review" })).toBeVisible();
    await expect(page.getByText(`${DEMO.journeys.member.name} — Designer`)).toBeVisible();
    await page.getByRole("button", { name: "Create project" }).click();
    await expect(page.getByRole("heading", { name: `${projectName} is ready` })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Skip" }).click();
    await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/);
    projectUrl = new URL(page.url()).pathname;
    const overview = page.getByRole("region", { name: "Overview" });
    await expect(overview.getByRole("link", { name: client.name })).toBeVisible();
    await expect(page.getByRole("region", { name: "Team" })).toContainText(`${DEMO.journeys.member.name}Designer`);
  });

  await test.step("work the board: add tasks", async () => {
    await page.getByRole("navigation", { name: "Project" }).getByRole("link", { name: "Board", exact: true }).click();
    await expect(page).toHaveURL(/\/board$/);
    for (const title of TASKS) {
      await page.getByRole("button", { name: "Add task" }).first().click();
      await page.getByRole("textbox", { name: "Task title" }).fill(title);
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await expect(page.getByRole("main").getByText(title, { exact: true })).toBeVisible();
    }
  });

  await test.step("assign a task, schedule it, move it along, comment", async () => {
    await page.getByRole("main").getByText(TASKS[1], { exact: true }).click();
    const panel = page.getByRole("dialog", { name: `Task: ${TASKS[1]}` });
    await panel.getByRole("button", { name: "Edit details" }).click();
    await panel.getByRole("textbox", { name: "Task description" }).fill("Twelve hero products, natural light.");
    await panel.getByRole("combobox", { name: "List" }).selectOption({ label: "In Progress" });
    await panel.getByLabel("Due date").fill(DUE);
    await panel.getByRole("combobox", { name: "Assignee" }).selectOption({ label: DEMO.journeys.member.name });
    await panel.getByRole("button", { name: "Design" }).click();
    await panel.getByRole("button", { name: "Save changes" }).click();

    await expect(termValue(panel, "List")).toHaveText("In Progress");
    await expect(termValue(panel, "Assignee")).toHaveText(DEMO.journeys.member.name);
    await expect(termValue(panel, "Tags")).toHaveText("Design");
    await expect(termValue(panel, "Due date")).not.toHaveText("Not set");

    await panel.getByRole("textbox", { name: "New comment" }).fill("Jamie, can you send the shot list over before Friday?");
    await panel.getByRole("button", { name: "Post" }).click();
    await expect(panel.getByRole("tab", { name: "Comments 1" })).toBeVisible();
    await expect(panel.getByText("Jamie, can you send the shot list over before Friday?")).toBeVisible();
    await panel.getByRole("button", { name: "Close" }).click();
    await expect(panel).toHaveCount(0);

    // The board reflects the move: two left in To Do, one in progress.
    await page.reload();
    await expect(page.getByRole("button", { name: "To Do", exact: true }).locator("xpath=following-sibling::*[1]")).toHaveText("2");
    await expect(page.getByRole("button", { name: "In Progress", exact: true }).locator("xpath=following-sibling::*[1]")).toHaveText("1");
  });

  await test.step("track time on the project", async () => {
    await page.getByRole("navigation", { name: "Project" }).getByRole("link", { name: "Time" }).click();
    const entries = [
      { task: TASKS[1], description: "Studio day one", start: "09:00", end: "12:00", rate: "" }, // 3h × $120 (project rate)
      { task: TASKS[0], description: "Shot list draft", start: "13:00", end: "14:30", rate: "90" }, // 1.5h × $90 override
    ];
    for (const entry of entries) {
      await page.getByRole("button", { name: "Log time manually" }).click();
      const dialog = page.getByRole("dialog", { name: "Log time manually" });
      await dialog.getByRole("combobox", { name: "Task (optional)" }).selectOption({ label: entry.task });
      await dialog.getByLabel("Description (optional)").fill(entry.description);
      await dialog.getByLabel("Start").fill(`${YESTERDAY}T${entry.start}`);
      await dialog.getByLabel("End").fill(`${YESTERDAY}T${entry.end}`);
      if (entry.rate) await dialog.getByLabel("Hourly rate override (optional)").fill(entry.rate);
      await dialog.getByRole("button", { name: "Log time" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole("main").getByText(entry.description)).toBeVisible();
    }
    const stat = (label: string) => page.getByText(label, { exact: true }).locator("xpath=following-sibling::p[1]");
    await expect(stat("Uninvoiced entries")).toHaveText("2");
    await expect(stat("Uninvoiced hours")).toHaveText("4.5");
    await expect(stat("Uninvoiced billable amount")).toHaveText("$495.00");
    await expect(page.getByRole("row").filter({ hasText: "Studio day one" })).toContainText("3h");
    await expect(page.getByRole("row").filter({ hasText: "Studio day one" })).toContainText("$120.00/hr$360.00");
    await expect(page.getByRole("row").filter({ hasText: "Shot list draft" })).toContainText("$90.00/hr$135.00");
  });

  await test.step("bill the time: an invoice for the project, from the selected entries", async () => {
    await page.getByRole("checkbox", { name: "Select all eligible entries" }).check();
    await page.getByRole("button", { name: "Generate invoice from selected" }).click();
    await expect(page).toHaveURL(/\/invoices\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    const invoice = page.getByRole("article");
    await expect(invoice.getByRole("term").filter({ hasText: /^Project$/ }).locator("xpath=following-sibling::dd[1]")).toHaveText(
      projectName,
    );
    // Lines read the way the client should see them: what, which project, which day.
    await expect(invoice.getByRole("row", { name: new RegExp(`^Studio day one \\(${projectName}, ${YESTERDAY_LABEL}\\) 3 \\$120\\.00 \\$360\\.00$`) })).toBeVisible();
    await expect(invoice.getByRole("row", { name: /^Shot list draft .* 1\.50 \$90\.00 \$135\.00$/ })).toBeVisible();
    await expect(termValue(invoice, "Total")).toHaveText("$495.00");

    // Billed entries are locked and no longer count as uninvoiced.
    await page.goto(`${projectUrl}/time`);
    await expect(page.getByText("Uninvoiced billable amount", { exact: true }).locator("xpath=following-sibling::p[1]")).toHaveText("$0.00");
    for (const action of [/^Edit entry/, /^Delete entry/]) {
      const buttons = page.getByRole("button", { name: action });
      await expect(buttons).toHaveCount(2);
      for (const button of await buttons.all()) await expect(button).toBeDisabled();
    }
  });

  await test.step("share a file on the project", async () => {
    await page.getByRole("navigation", { name: "Project" }).getByRole("link", { name: "Files" }).click();
    await page.getByLabel("Upload a file").setInputFiles({
      name: "creative-brief.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n% Spring catalogue brief\n%%EOF\n"),
    });
    await expect(page.getByRole("main").getByText("creative-brief.pdf")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("searchbox", { name: "Search files" }).fill("brief");
    await expect(page.getByRole("main").getByText("creative-brief.pdf")).toBeVisible();
    await page.getByRole("searchbox", { name: "Search files" }).fill("invoice");
    await expect(page.getByRole("main").getByText("creative-brief.pdf")).toHaveCount(0);
  });

  await test.step("finish a task", async () => {
    await page.goto(`${projectUrl}/board`);
    await page.getByRole("main").getByText(TASKS[0], { exact: true }).click();
    const panel = page.getByRole("dialog", { name: `Task: ${TASKS[0]}` });
    await panel.getByRole("button", { name: "Edit details" }).click();
    await panel.getByRole("combobox", { name: "List" }).selectOption({ label: "Done" });
    await panel.getByRole("button", { name: "Save changes" }).click();
    await expect(termValue(panel, "List")).toHaveText("Done");
    await panel.getByRole("button", { name: "Close" }).click();
  });

  await test.step("the client follows along in the portal", async () => {
    await client.portal.goto("/portal/projects");
    const card = client.portal.getByRole("link", { name: new RegExp(`^${projectName} `) });
    await expect(card).toContainText("In progress");
    await expect(card).toContainText("1 / 3 tasks done · 33%");
    await card.click();
    await expect(client.portal.getByRole("heading", { level: 1, name: projectName })).toBeVisible();
    await expect(client.portal.getByText("1 / 3 tasks done · 33%")).toBeVisible();
    for (const [list, count] of [["To Do", 1], ["In Progress", 1], ["Done", 1]] as const) {
      await expect(client.portal.getByRole("listitem").filter({ hasText: new RegExp(`^${list} ?${count}$`) })).toBeVisible();
    }
    // Internal time and rates stay with the agency.
    await expect(client.portal.getByText(/\$120\.00\/hr|Uninvoiced/)).toHaveCount(0);
  });
});
