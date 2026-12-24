/**
 * client-files.spec.ts — journey: a client sends photos, videos and
 * documents to a project whenever they like, and the team uses them.
 *
 * The agency starts with files of its own on the project, one too large to
 * send in a single request.
 *
 *   1. From the portal home, "Send files" leads to the project's Files tab
 *   2. A 20MB video goes up in parts while they read their messages, through
 *      a dropped connection; a photo and a document go with it
 *   3. The project's team hears about it once, and plays the video
 *   4. The agency's own files on the same project stay out of the portal
 *   5. The client removes one, and it's gone for the team too
 *
 * Runs in Cedar Works (see DEMO.journeys).
 */
import type { Page } from "@playwright/test";

import { test, expect } from "../fixtures";
import { clientWithPortalContact, startProject, uniqueStamp } from "./helpers";

test.use({ actionTimeout: 15_000 });

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** A second of real video, padded so it takes three parts to send. */
async function recordVideo(view: Page): Promise<Buffer> {
  const base64 = await view.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 160;
    const paint = canvas.getContext("2d")!;
    const recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: "video/webm" });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const stopped = new Promise((resolve) => (recorder.onstop = resolve));
    recorder.start();
    for (let frame = 0; frame < 25; frame++) {
      paint.fillStyle = `hsl(${frame * 14} 80% 50%)`;
      paint.fillRect(0, 0, 160, 160);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    recorder.stop();
    await stopped;
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
    return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
  });
  return Buffer.concat([Buffer.from(base64, "base64"), Buffer.alloc(20 * 1024 * 1024)]);
}

test("client files: send a video, a photo and a document to a project", async ({ journeysOwnerPage: page, browser }) => {
  test.setTimeout(180_000);
  const client = await clientWithPortalContact(page, browser, "Files Test");
  const { portal } = client;
  const projectName = `Spring campaign ${uniqueStamp()}`;
  const projectId = await startProject(page, client, projectName);
  const staffRow = (name: string) => page.getByRole("row").filter({ hasText: name });

  await test.step("the agency keeps files of its own on the project, one of them large", async () => {
    await page.goto(`/projects/${projectId}/files`);
    // Again if the page wasn't listening yet, hence first() from here on.
    await expect(async () => {
      await page.getByLabel("Upload files").setInputFiles([
        { name: "margins.csv", mimeType: "text/csv", buffer: Buffer.from("a,b") },
        { name: "footage.mov", mimeType: "video/quicktime", buffer: Buffer.alloc(12 * 1024 * 1024) },
      ]);
      await expect(staffRow("margins.csv").first()).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByText("Up to 1 GB a file.")).toBeVisible();
    await expect(staffRow("footage.mov").first()).toContainText("12.0 MB", { timeout: 30_000 });
  });

  await test.step("the client sends three files from the portal home", async () => {
    await portal.goto("/portal");
    await portal.getByRole("link", { name: "Send files" }).click();
    await expect(portal.getByRole("heading", { name: /^Send files to / })).toBeVisible();
    await expect(portal.getByText(/margins.csv|footage.mov/)).toHaveCount(0);

    // The connection drops once, and the video is held up halfway.
    let dropped = false;
    let letGo = () => {};
    const held = new Promise<void>((resolve) => (letGo = resolve));
    await portal.route("**/uploads/*/parts/2", async (route) => {
      if (!dropped) {
        dropped = true;
        return route.abort("connectionreset");
      }
      await held;
      return route.continue();
    });
    await portal.getByLabel("Files to send").setInputFiles([
      { name: "beach.webm", mimeType: "video/webm", buffer: await recordVideo(portal) },
      { name: "team photo.png", mimeType: "image/png", buffer: PNG },
      { name: "Brand brief.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") },
    ]);
    await expect(portal.getByRole("progressbar", { name: "Uploading beach.webm" })).toBeVisible();

    // Elsewhere in the portal, the uploads carry on.
    await portal.getByRole("link", { name: /^Messages/ }).first().click();
    const tray = portal.getByRole("complementary", { name: "Uploads" });
    await expect(tray).toContainText("Uploading 3 files");
    letGo();
    await expect(tray).toHaveCount(0, { timeout: 30_000 });
    expect(dropped).toBe(true);

    await portal.goto(`/portal/projects/${projectId}/files`);
    for (const name of ["beach.webm", "team photo.png", "Brand brief.pdf"]) {
      await expect(portal.getByRole("link", { name: `Download ${name}` })).toBeVisible();
    }
    await expect(portal.getByText("margins.csv")).toHaveCount(0);
  });

  await test.step("the team hears once, and plays the video", async () => {
    await page.goto("/notifications");
    const news = page.getByRole("main").getByText(new RegExp(`Casey Morgan added files to .*${projectName}`));
    await expect(news).toHaveCount(1);
    await expect(page.getByText("3 files, including Brand brief.pdf")).toBeVisible();

    await page.goto(`/projects/${projectId}/files`);
    await expect(staffRow("beach.webm")).toContainText("From client");
    await expect(staffRow("margins.csv").first()).not.toContainText("From client");
    await page.getByRole("button", { name: "beach.webm", exact: true }).click();
    const video = page.getByRole("dialog", { name: "beach.webm" }).locator("video");
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2);
    expect(await video.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(160);
    await page.getByRole("button", { name: "Close" }).click();
  });

  await test.step("the client takes the photo back", async () => {
    await portal.getByRole("button", { name: "Remove team photo.png" }).click();
    await portal.getByRole("button", { name: "Remove file" }).click();
    await expect(portal.getByText("team photo.png")).toHaveCount(0);
    await page.reload();
    await expect(staffRow("beach.webm")).toBeVisible();
    await expect(staffRow("team photo.png")).toHaveCount(0);
  });

  await client.context.close();
});
