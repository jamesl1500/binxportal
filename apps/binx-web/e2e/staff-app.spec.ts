/**
 * staff-app.spec.ts — the authenticated staff area, driven with the seeded
 * demo agency. Uses the `staffPage` fixture (pre-signed-in storage state).
 */
import { test, expect } from "./fixtures";
import { DEMO, STRIPE_CONFIGURED } from "./fixtures";

test.describe("staff app", () => {
  test("dashboard shows the agency roll-up", async ({ staffPage }) => {
    await staffPage.goto("/dashboard");
    await expect(staffPage.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await expect(staffPage.getByText(/active projects/i).first()).toBeVisible();
  });

  test("primary nav reaches each top-level section", async ({ staffPage }) => {
    await staffPage.goto("/dashboard");
    const nav = staffPage.getByRole("navigation", { name: "Primary" });
    for (const [label, url, heading] of [
      ["Clients", /\/clients$/, /your clients/i],
      ["Projects", /\/projects$/, /your projects/i],
      ["Leads", /\/leads$/, /your pipeline/i],
    ] as const) {
      await nav.getByRole("link", { name: label }).click();
      await expect(staffPage).toHaveURL(url);
      await expect(staffPage.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    }
    await nav.getByRole("link", { name: "Messages" }).click();
    await expect(staffPage).toHaveURL(/\/messages$/);
    await expect(staffPage.getByText(/conversation|no messages|inbox/i).first()).toBeVisible();
  });

  test("the Manage menu reaches invoices", async ({ staffPage }) => {
    await staffPage.goto("/dashboard");
    await staffPage.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "Manage" }).click();
    await staffPage.getByRole("menuitem", { name: "Invoices" }).click();
    await expect(staffPage).toHaveURL(/\/invoices$/);
  });

  test("clients list shows the seeded client and opens its record", async ({ staffPage }) => {
    await staffPage.goto("/clients");
    await expect(staffPage.getByRole("heading", { name: /your clients/i })).toBeVisible();
    await staffPage.getByRole("link", { name: DEMO.clientName }).click();
    await expect(
      staffPage.getByRole("heading", { level: 1, name: DEMO.clientName }),
    ).toBeVisible();
  });

  test("the seeded project opens its board with tasks", async ({ staffPage }) => {
    await staffPage.goto("/projects");
    await staffPage.getByRole("link", { name: DEMO.projectName }).click();
    await expect(staffPage.getByRole("heading", { name: DEMO.projectName })).toBeVisible();
    await staffPage
      .getByRole("navigation", { name: "Project" })
      .getByRole("link", { name: "Board", exact: true })
      .click();
    await expect(staffPage).toHaveURL(/\/board$/);
    await expect(staffPage.getByText("Homepage wireframe")).toBeVisible();
  });

  test("creating a lead shows the AI follow-up card", async ({ staffPage }) => {
    await staffPage.goto("/leads");
    await staffPage.getByRole("link", { name: "New lead" }).click();
    await staffPage.getByLabel("Lead / company name").fill("Riverside Outfitters");
    await staffPage.getByRole("button", { name: "Add lead" }).click();

    // The create page lands straight on the new lead's own page.
    await expect(staffPage).toHaveURL(/\/leads\/[0-9a-f-]{36}$/);
    await expect(staffPage.getByRole("heading", { level: 1, name: "Riverside Outfitters" })).toBeVisible();
    // The follow-up card lives in the lead page's AI analysis tab.
    await staffPage.getByRole("tab", { name: "AI analysis" }).click();
    await expect(staffPage.getByText("AI follow-up")).toBeVisible();
    await expect(staffPage.getByRole("button", { name: "Draft follow-up" })).toBeVisible();
  });

  test("the new-project wizard sets up tags, roles, and team, then offers AI starter tasks", async ({ staffPage }) => {
    // Visits four pages the dev server compiles on first hit, which can pass the
    // 30s default in CI. A retry cannot recover: the first attempt has already
    // used the Free plan's last project slot.
    test.slow();

    await staffPage.goto("/projects");
    await staffPage.getByRole("link", { name: "New project" }).click();
    await staffPage.getByLabel("Project name").fill("Seasonal Campaign");
    await staffPage.getByRole("button", { name: "Continue" }).click();

    // Task tags and roles come pre-selected; the creator starts as Project Manager.
    await expect(staffPage.getByRole("heading", { name: "Task tags" })).toBeVisible();
    await staffPage.getByRole("button", { name: "Continue" }).click();
    await expect(staffPage.getByRole("heading", { name: "Member roles" })).toBeVisible();
    await staffPage.getByRole("button", { name: "Continue" }).click();
    await expect(staffPage.getByRole("heading", { name: "Team", exact: true })).toBeVisible();
    await staffPage.getByRole("button", { name: "Continue" }).click();

    await expect(staffPage.getByRole("heading", { name: "Review" })).toBeVisible();
    await staffPage.getByRole("button", { name: "Create project" }).click();

    await expect(staffPage.getByRole("heading", { name: "Seasonal Campaign is ready" })).toBeVisible();
    await expect(staffPage.getByText("Set up a starter task list with AI?")).toBeVisible();
    await staffPage.getByRole("button", { name: "Skip" }).click();
    await expect(staffPage.getByRole("heading", { name: "Seasonal Campaign is ready" })).not.toBeVisible();

    // Landed on the project's dashboard, already set up for the team.
    await staffPage.waitForURL(/\/projects\/[0-9a-f-]{36}$/);
    await staffPage.goto(`${staffPage.url()}/settings`);
    await staffPage.getByRole("button", { name: "Task tags" }).click();
    await expect(staffPage.getByText("Bug", { exact: true })).toBeVisible();
  });

  test("clients can be bulk-imported from a CSV, skipping duplicates and stopping at the plan limit", async ({
    staffPage,
  }) => {
    // The seeded demo agency is on Free (3 clients) and already has 2,
    // including Fjord & Field — so exactly one new client fits.
    await staffPage.goto("/clients");
    await staffPage.getByRole("link", { name: "Import" }).click();

    const csv = [
      "Company,Email",
      "Harbor Lights,hello@harborlights.example.com",
      "fjord & field,",
      "Northwind Co,",
      "Extra Co,",
    ].join("\n");
    await staffPage
      .getByLabel("Upload a clients spreadsheet")
      .setInputFiles({ name: "clients.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });

    await expect(staffPage.getByRole("heading", { name: "Match your columns" })).toBeVisible();
    await staffPage.getByRole("button", { name: "Review rows" }).click();

    await expect(staffPage.getByRole("heading", { name: "Review" })).toBeVisible();
    await expect(staffPage.getByText(/Your Free plan allows 3 clients and has room for 1 more/)).toBeVisible();
    await staffPage.getByRole("button", { name: "Import 1 client" }).click();

    await expect(staffPage.getByRole("heading", { name: "Imported 1 client" })).toBeVisible();
    await expect(staffPage.getByRole("cell", { name: "fjord & field", exact: true })).toBeVisible(); // skipped: duplicate
    await expect(staffPage.getByRole("cell", { name: "Northwind Co", exact: true })).toBeVisible(); // skipped: over the limit
    await staffPage.getByRole("link", { name: "View clients" }).click();
    await expect(staffPage.getByRole("link", { name: "Harbor Lights" })).toBeVisible();
    await expect(staffPage.getByRole("link", { name: "Northwind Co" })).not.toBeVisible();
  });

  test("the message composer offers an AI draft-reply button", async ({ staffPage }) => {
    await staffPage.goto("/messages");
    await staffPage.getByRole("button", { name: /Refresh — internal/ }).click();
    await expect(staffPage.getByLabel("Draft a reply with AI")).toBeVisible();
  });

  test("invoices list shows the issued invoice and its total", async ({ staffPage }) => {
    await staffPage.goto("/invoices");
    await expect(staffPage.getByRole("heading", { name: /invoices/i })).toBeVisible();
    // 2,800.00 + 4,200.00 + 18 * 125.00 = 9,250.00
    await expect(staffPage.getByRole("cell", { name: "$9,250.00", exact: true })).toBeVisible();
  });

  test("settings pages load", async ({ staffPage }) => {
    for (const path of ["/settings/general", "/settings/invoicing", "/settings/plan"]) {
      const res = await staffPage.goto(path);
      expect(res?.status()).toBeLessThan(400);
      await expect(staffPage.getByRole("heading", { level: 1 })).toBeVisible();
    }
  });

  test("plan page offers a real Checkout redirect for a paid tier", async ({ staffPage }) => {
    await staffPage.goto("/settings/plan");
    await expect(staffPage.getByText("Current plan")).toBeVisible();
    const switchButtons = staffPage.getByRole("button", { name: "Switch to this plan" });
    await expect(switchButtons.first()).toBeVisible();
    await switchButtons.first().click();
    if (STRIPE_CONFIGURED) {
      // The API has Stripe keys (typical on a dev machine): the click really
      // creates a Checkout Session and sends the browser to Stripe.
      await staffPage.waitForURL(/checkout\.stripe\.com/, { timeout: 20_000 });
    } else {
      // No Stripe in this environment (CI), so clicking surfaces the clean
      // 503 from billing/service.py — not a fake success, and not a raw
      // network error either.
      await expect(staffPage.getByText(/stripe isn.t configured/i)).toBeVisible();
    }
  });

  test("invoicing page shows the Stripe Connect panel, not connected", async ({ staffPage }) => {
    await staffPage.goto("/settings/invoicing");
    await expect(staffPage.getByText(/not connected to stripe/i)).toBeVisible();
    const connectButton = staffPage.getByRole("button", { name: "Connect Stripe" });
    await expect(connectButton).toBeVisible();
    // With real Stripe keys the click would create a connected account in
    // Stripe on every run — only exercise it where Stripe is off.
    if (STRIPE_CONFIGURED) return;
    await connectButton.click();
    await expect(staffPage.getByText(/stripe isn.t configured/i)).toBeVisible();
  });

  test("a new agency activity event live-updates an already-open /activity tab", async ({ staffPage }) => {
    // Two tabs in the same signed-in browser context: one just watches
    // /activity (proving the *push* actually reaches an idle page over its
    // websocket — not just that the actor's own request re-rendered
    // something), the other performs the action that logs it. A second real
    // tab (its own hydration, its own websocket) is heavier than this
    // suite's other single-tab tests, so give it real headroom rather than
    // the global 7.5s default — CI runners are meaningfully slower than a
    // dev machine even running this suite serially (playwright.config.ts's
    // `workers: CI ? 1 : undefined`), and this was seen timing out there.
    //
    // The trigger is a (reverted) agency rename, not "create a project" —
    // the seeded agency is on the Free plan (3 active projects), and other
    // tests in this file already create projects, so creation here silently
    // no-ops behind a plan-limit banner once that cap is hit. Renaming isn't
    // plan-limited, and the name is restored in `finally` so no other test
    // (several assert on DEMO.agency's exact name) ever observes it changed.
    test.slow();
    const watcher = staffPage;
    await watcher.goto("/activity");

    const actor = await watcher.context().newPage();
    await actor.goto("/settings/general");
    const tempName = `Realtime Check ${Date.now()}`;
    try {
      await actor.getByLabel("Agency name").fill(tempName);
      await actor.getByRole("button", { name: /save changes/i }).click();
      await expect(actor.getByText("Agency updated.")).toBeVisible({ timeout: 20_000 });

      await expect(watcher.getByText(`renamed the agency`)).toBeVisible({ timeout: 20_000 });
    } finally {
      await actor.getByLabel("Agency name").fill(DEMO.agency);
      await actor.getByRole("button", { name: /save changes/i }).click();
      await expect(actor.getByText("Agency updated.")).toBeVisible({ timeout: 20_000 });
      await actor.close();
    }
  });

  test("account settings tabs switch between Preferences and Security", async ({ staffPage }) => {
    await staffPage.goto("/account");
    const tabs = staffPage.getByRole("navigation", { name: "Account settings" });
    await expect(tabs.getByRole("link", { name: "Preferences" })).toHaveAttribute("data-active", "true");
    await expect(staffPage.getByRole("heading", { name: "Notifications" })).toBeVisible();
    await expect(staffPage.getByRole("heading", { name: "Danger zone" })).not.toBeVisible();

    await tabs.getByRole("link", { name: "Security" }).click();
    await expect(staffPage).toHaveURL(/\/account\/security$/);
    await expect(tabs.getByRole("link", { name: "Security" })).toHaveAttribute("data-active", "true");
    await expect(staffPage.getByRole("heading", { name: "Email" })).toBeVisible();
    await expect(staffPage.getByRole("heading", { name: "Danger zone" })).toBeVisible();
    await expect(staffPage.getByRole("heading", { name: "Notifications" })).not.toBeVisible();
  });
});
