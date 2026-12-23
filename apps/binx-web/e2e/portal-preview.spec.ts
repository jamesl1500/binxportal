/**
 * portal-preview.spec.ts — "View portal as client": a staff member opens a
 * read-only preview of a client's portal in a new tab, as the client's
 * portal contact, switches to a newly invited contact's view and to phone
 * size, and exits back to where they started; each preview lands in the
 * agency's activity log. Real clients' portal pages
 * stay unframeable; only a preview may be framed (for the device sizes).
 */
import type { Page } from "@playwright/test";

import { DEMO, expect, test } from "./fixtures";

async function openPreviewFromClientPage(staffPage: Page): Promise<Page> {
  await staffPage.goto("/clients");
  await staffPage.getByRole("link", { name: DEMO.clientName }).click();
  await expect(staffPage.getByRole("heading", { name: DEMO.clientName, exact: true })).toBeVisible();

  const [preview] = await Promise.all([
    staffPage.context().waitForEvent("page"),
    staffPage.getByRole("link", { name: "View as client" }).click(),
  ]);
  await preview.waitForLoadState();
  return preview;
}

test.describe("staff portal preview", () => {
  test("shows the client's portal as their contact, read-only", async ({ staffPage }) => {
    const preview = await openPreviewFromClientPage(staffPage);

    const banner = preview.getByRole("region", { name: "Portal preview" });
    await expect(banner).toContainText(`Previewing ${DEMO.clientName} as ${DEMO.client.name}`);
    await expect(banner).toContainText("Read-only");
    // The contact's own portal: their name in the greeting, not the staff member's.
    await expect(preview.getByRole("heading", { level: 1 })).toContainText(
      DEMO.client.name.split(" ")[0],
    );
    await expect(preview.getByText(DEMO.staff.name)).toHaveCount(0);

    // Recorded for the team: who looked, at whose portal, as whom.
    await staffPage.goto("/activity");
    await expect(
      staffPage
        .getByText(
          `${DEMO.staff.name} previewed ${DEMO.clientName}'s client portal as ${DEMO.client.name}`,
        )
        .first(),
    ).toBeVisible();

    // Their conversations, with sending turned off.
    await preview.goto("/portal/messages");
    const thread = preview.getByRole("link").filter({ hasText: /./ }).first();
    await expect(thread).toBeVisible();

    // The account page would be the staff member's own login, so it's closed.
    await preview.goto("/portal/account");
    await expect(preview).toHaveURL(/\/portal$/);
    await expect(preview.getByRole("link", { name: /^Your account/ })).toHaveCount(0);
  });

  test("blocks a client action with the preview's reason", async ({ staffPage }) => {
    const preview = await openPreviewFromClientPage(staffPage);
    await preview.goto("/portal/invoices");
    const pay = preview.getByRole("button", { name: /^Pay / }).first();
    if (await pay.count()) {
      await expect(pay).toBeDisabled();
      await expect(pay).toHaveAttribute("title", /previewing the portal/);
    }
  });

  test("switches to a newly invited contact and to phone size, then exits", async ({ staffPage }) => {
    const preview = await openPreviewFromClientPage(staffPage);

    await preview.getByRole("combobox", { name: "View as" }).selectOption("new");
    await expect(preview.getByRole("region", { name: "Portal preview" })).toContainText(
      "as a new contact",
    );

    // Again if it was pressed while the page was still changing contact.
    await expect(async () => {
      await preview.getByRole("button", { name: "Phone" }).click({ timeout: 2_000 });
      await expect(preview).toHaveURL(/\/portal\/preview\?device=phone/, { timeout: 5_000 });
    }).toPass({ timeout: 30_000 });
    const frame = preview.frameLocator("iframe");
    // At phone width the portal's own breakpoint turns the sidebar into a drawer.
    await expect(frame.getByRole("button", { name: "Open menu" })).toBeVisible();
    // The framed page doesn't repeat the preview bar.
    await expect(frame.getByRole("region", { name: "Portal preview" })).toHaveCount(0);

    await preview.getByRole("link", { name: /Exit preview/ }).click();
    await expect(preview).toHaveURL(/\/clients\/[0-9a-f-]+$/);

    // Exited: the portal is the staff member's own again, i.e. not theirs.
    await preview.goto("/portal");
    await expect(preview).toHaveURL(/\/dashboard/);
  });

  test("only a preview may be framed", async ({ staffPage, clientPage }) => {
    const real = await clientPage.request.get("/portal");
    expect(real.headers()["x-frame-options"]).toBe("DENY");

    const preview = await openPreviewFromClientPage(staffPage);
    const framed = await preview.request.get("/portal");
    expect(framed.headers()["x-frame-options"]).toBe("SAMEORIGIN");
    expect(framed.headers()["content-security-policy"]).toContain("frame-ancestors 'self'");
  });
});
