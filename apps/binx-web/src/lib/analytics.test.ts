import { describe, expect, it } from "vitest";

import {
  gaMeasurementId,
  isTrackedHost,
  isTrackedPath,
  parseQueuedEvents,
  scrubReferrer,
  scrubUrl,
} from "./analytics";

const ID = "0b8f6c3a-1d2e-4f5a-9b7c-123456789abc";

describe("analytics", () => {
  it("accepts only a well-formed measurement id", () => {
    expect(gaMeasurementId(" G-ZSS84L7L3Q ")).toBe("G-ZSS84L7L3Q");
    expect(gaMeasurementId("G-ABC');alert(1)//")).toBeNull();
    expect(gaMeasurementId("")).toBeNull();
  });

  it("never tracks client, lead, public signing or admin pages", () => {
    for (const path of ["/portal", "/portal/login", "/auth/portal-invite", "/lead-portal", "/s/acme",
      "/proposals/public", "/contracts/public", "/admin/errors"]) {
      expect(isTrackedPath(path), path).toBe(false);
    }
    for (const path of ["/", "/pricing", "/auth/signup", "/onboarding/two", "/proposals", "/settings/plan"]) {
      expect(isTrackedPath(path), path).toBe(true);
    }
  });

  it("only tracks Binx's own host", () => {
    expect(isTrackedHost("www.binxportal.com", "https://binxportal.com")).toBe(true);
    expect(isTrackedHost("acme.binxportal.com", "https://binxportal.com")).toBe(false);
  });

  it("removes ids, tokens and addresses from URLs, keeping campaign tags", () => {
    expect(scrubUrl(`https://binxportal.com/clients/${ID}/settings?tab=x`)).toBe(
      "https://binxportal.com/clients/:id/settings",
    );
    expect(scrubUrl("https://binxportal.com/auth/verify-email?token=secret&email=a%40b.com&utm_source=li")).toBe(
      "https://binxportal.com/auth/verify-email?utm_source=li",
    );
    expect(scrubReferrer("https://mail.example.com/inbox/abc", "https://binxportal.com")).toBe(
      "https://mail.example.com/",
    );
  });

  it("drops anything in a queued event that isn't a plain label", () => {
    const raw = JSON.stringify([
      { name: "sign_up", params: { method: "email", who: "a@b.com" } },
      { name: "Not Valid" },
    ]);
    expect(parseQueuedEvents(raw)).toEqual([{ name: "sign_up", params: { method: "email" } }]);
    expect(parseQueuedEvents("nonsense")).toEqual([]);
  });
});
