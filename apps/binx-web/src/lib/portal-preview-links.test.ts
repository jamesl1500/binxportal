import { describe, expect, it } from "vitest";

import {
  portalPreviewFrameHref,
  portalPreviewHref,
  safePortalPath,
  safeReturnPath,
} from "@/lib/portal-preview-links";

describe("safePortalPath", () => {
  it.each([
    "/portal",
    "/portal/invoices",
    "/portal/projects/p1/canvas?board=b2",
    "/portal?tab=x",
  ])("keeps the portal page %s", (path) => {
    expect(safePortalPath(path)).toBe(path);
  });

  it.each([
    null,
    "",
    "/dashboard",
    "https://evil.example/portal",
    "//evil.example/portal",
    "/portalevil",
    "/portal/..\\evil",
    // Never the preview routes themselves (no frame inside a frame).
    "/portal/preview",
    "/portal/preview?device=phone",
    "/portal/preview/start?client=x",
  ])("falls back to the portal home for %s", (path) => {
    expect(safePortalPath(path)).toBe("/portal");
  });
});

describe("safeReturnPath", () => {
  it("keeps a staff page", () => {
    expect(safeReturnPath("/clients/c1/settings")).toBe("/clients/c1/settings");
  });

  it.each([
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "/portal",
    "/portal/invoices",
    "relative",
    null,
  ])("refuses %s", (path) => {
    expect(safeReturnPath(path)).toBeNull();
  });
});

describe("portalPreviewHref", () => {
  it("names the client and only what was given", () => {
    expect(portalPreviewHref({ clientId: "c1" })).toBe(
      "/portal/preview/start?client=c1",
    );
    const href = new URL(
      portalPreviewHref({
        clientId: "c1",
        contactId: "new",
        to: "/portal/invoices/i1",
        returnTo: "/invoices/i1",
        device: "phone",
      }),
      "https://x.test",
    );
    expect(Object.fromEntries(href.searchParams)).toEqual({
      client: "c1",
      contact: "new",
      to: "/portal/invoices/i1",
      return: "/invoices/i1",
      device: "phone",
    });
  });

  it("leaves desktop out — it's the default", () => {
    expect(portalPreviewHref({ clientId: "c1", device: "desktop" })).not.toContain(
      "device",
    );
  });
});

describe("portalPreviewFrameHref", () => {
  it("frames only a portal page", () => {
    expect(portalPreviewFrameHref("tablet", "/portal/meetings")).toBe(
      "/portal/preview?device=tablet&path=%2Fportal%2Fmeetings",
    );
    expect(portalPreviewFrameHref("phone", "https://evil.example")).toBe(
      "/portal/preview?device=phone&path=%2Fportal",
    );
  });
});
