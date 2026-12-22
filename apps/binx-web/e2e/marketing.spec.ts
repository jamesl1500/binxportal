/**
 * marketing.spec.ts — the public site: no auth, no backend data.
 */
import { clickUntilVisible, test, expect } from "./fixtures";

test.describe("marketing site", () => {
  test("home renders the hero and primary CTAs", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Get a clear yes from every client.",
    );
    await expect(page).toHaveTitle(/Binx/);

    await expect(
      page.getByRole("link", { name: /get started free/i }).first(),
    ).toHaveAttribute("href", "/auth/signup");
    await expect(
      page.getByRole("link", { name: "Try it as your client" }),
    ).toHaveAttribute("href", "/demo");
  });

  const pages = [
    { path: "/features", heading: "One tool, the whole agency" },
    { path: "/pricing", heading: "Plans that grow with the agency" },
    { path: "/pricing/starter", heading: "Starter, for a small studio" },
    { path: "/pricing/pro", heading: "Pro, for an agency" },
    { path: "/pricing/scale", heading: "Scale, for a large team" },
    { path: "/how-it-works", heading: "From first contact" },
    { path: "/how-it-works/get-paid", heading: "Invoice and get paid" },
    { path: "/about", heading: "Built for the agencies" },
    { path: "/contact", heading: "Talk to a human" },
    { path: "/investors", heading: "one place to run from" },
    // SEO landing pages (alternatives / comparison / use-case / free-portal) —
    // not in the primary nav, but still real pages that need to load.
    { path: "/alternatives/dubsado", heading: "Dubsado alternative" },
    { path: "/alternatives/honeybook", heading: "HoneyBook alternative" },
    {
      path: "/alternatives/copilot-assembly",
      heading: "client portal, plus everything",
    },
    { path: "/alternatives/bloom", heading: "Bloom alternative" },
    { path: "/alternatives/milanote", heading: "Milanote alternative" },
    // Feature deep-dives.
    { path: "/proposal-software", heading: "clients can sign, for real" },
    { path: "/client-onboarding", heading: "onboarded, in one signature" },
    { path: "/client-approvals", heading: "clear yes from clients" },
    { path: "/visual-canvas", heading: "way creative people think" },
    {
      path: "/compare/notion-stripe-drive",
      heading: "Running client work on Notion, Stripe and Drive",
    },
    { path: "/for/design-studios", heading: "Review work with clients" },
    { path: "/for/marketing-teams", heading: "Run every client" },
    { path: "/for/branding-agencies", heading: "brand engagement deserves" },
    { path: "/for/freelance-collectives", heading: "Shared clients" },
    { path: "/free-client-portal", heading: "Actually free" },
    { path: "/alternatives/approval-studio", heading: "Approval Studio alternative" },
    { path: "/alternatives/filestage", heading: "Filestage alternative" },
    { path: "/alternatives/manyrequests", heading: "ManyRequests alternative" },
    { path: "/demo", heading: "Be the client" },
    { path: "/templates", heading: "Paperwork for studios" },
    { path: "/templates/design-approval-form", heading: "design approval form" },
    { path: "/templates/revision-policy", heading: "revision policy" },
    { path: "/templates/creative-brief", heading: "creative brief" },
    { path: "/founding-studios", heading: "Six months free" },
  ];

  for (const { path, heading } of pages) {
    test(`${path} loads with its heading and a suffixed title`, async ({
      page,
    }) => {
      const res = await page.goto(path);
      expect(res?.status()).toBeLessThan(400);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(
        heading,
      );
      await expect(page).toHaveTitle(/· Binx Portal$/);
    });
  }

  test("primary nav moves between pages and marks the active link", async ({
    page,
  }) => {
    await page.goto("/");
    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link", { name: "Pricing" })
      .click();
    await expect(page).toHaveURL(/\/pricing$/);
    await expect(
      page
        .getByRole("navigation", { name: "Primary" })
        .getByRole("link", { name: "Pricing" }),
    ).toHaveAttribute("data-active", "true");
  });

  test("the homepage feature panels show real product screenshots", async ({
    page,
  }) => {
    await page.goto("/");
    const shots = page.locator('img[src*="marketing"]');
    await expect(shots.first()).toBeVisible();
    expect(await shots.count()).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < (await shots.count()); i++) {
      // next/image lazy-loads, so an image far below the fold never starts loading until scrolled to.
      await shots.nth(i).scrollIntoViewIfNeeded();
      await expect(shots.nth(i)).toHaveJSProperty("complete", true);
      expect(
        await shots.nth(i).evaluate((el: HTMLImageElement) => el.naturalWidth),
      ).toBeGreaterThan(0);
    }
  });

  test("the demo runs from review to the studio's side", async ({ page }) => {
    await page.goto("/demo");
    await clickUntilVisible(
      page.getByRole("button", { name: "Approve Direction A, Sprig" }),
      page.getByText("Approved · version 1"),
    );
    await page.getByRole("button", { name: "Request changes to Direction B, Stamp" }).click();
    await page.getByLabel("What should change?").fill("Too heavy at small sizes");
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByRole("button", { name: /Next: the proposal/ }).click();
    await page.getByLabel("Type any name to sign").fill("Robin Fennel");
    await page.getByRole("button", { name: "Sign the proposal" }).click();
    await expect(page.getByText("Robin Fennel approved Direction A, Sprig")).toBeVisible();
    await expect(page.getByText("“Too heavy at small sizes”")).toBeVisible();
    await expect(page.getByRole("link", { name: /Use it with a real client/ })).toHaveAttribute("href", "/auth/signup");
  });

  test("a template downloads as a Word document", async ({ page }) => {
    await page.goto("/templates/revision-policy");
    // Retried because the button does nothing until the page has hydrated.
    await expect(async () => {
      const download = page.waitForEvent("download", { timeout: 2_000 });
      await page.getByRole("button", { name: "Download for Word" }).click();
      expect((await download).suggestedFilename()).toBe("revision-policy.doc");
    }).toPass();
  });

  test("robots.txt and sitemap.xml are served", async ({ page }) => {
    expect((await page.goto("/robots.txt"))?.status()).toBe(200);
    const sitemap = await page.goto("/sitemap.xml");
    expect(sitemap?.status()).toBe(200);
    expect(await sitemap?.text()).toContain("/pricing");
  });

  test("app routes are noindex", async ({ page }) => {
    await page.goto("/auth/login");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
  });
});

test.describe("marketing site — mobile menu", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the disclosure menu opens and navigates", async ({ page }) => {
    await page.goto("/");
    const toggle = page.getByRole("button", { name: /open menu/i });
    await expect(toggle).toBeVisible();
    await toggle.click();
    await page
      .getByRole("banner")
      .getByRole("link", { name: "Features" })
      .click();
    await expect(page).toHaveURL(/\/features$/);
  });
});
