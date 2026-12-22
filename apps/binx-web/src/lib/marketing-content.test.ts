import { describe, expect, it } from "vitest";

import { COMPARISONS } from "./comparisons";
import { FOUNDING, FOUNDING_MAILTO } from "./founding";
import { SEO_LANDING_PAGES } from "./site";
import { findTemplate, TEMPLATES } from "./templates";

describe("comparison pages", () => {
  it.each(Object.entries(COMPARISONS))("%s is linked, sourced and dated", (key, page) => {
    expect(page.slug).toBe(key);
    expect(SEO_LANDING_PAGES.map(({ href }) => href)).toContain(`/alternatives/${page.slug}`);
    expect(page.source).toMatch(/^https:\/\//);
    expect(page.checked).toMatch(/\d{4}$/);
    expect(page.chooseThem.length).toBeGreaterThan(0);
  });
});

describe("templates", () => {
  it("finds each by slug, with titles that fit a search result", () => {
    for (const template of TEMPLATES) {
      expect(findTemplate(template.slug)).toBe(template);
      expect(`${template.title} · Binx Portal`.length).toBeLessThanOrEqual(60);
    }
    expect(findTemplate("nope")).toBeUndefined();
  });
});

describe("founding offer", () => {
  it("fits the admin trial tool and opens an email", () => {
    // binx-api modules/admin/schemas.py::TrialGrant.days
    expect(FOUNDING.trialDays).toBeLessThanOrEqual(184);
    expect(FOUNDING_MAILTO).toMatch(/^mailto:[^?]+\?subject=Founding%20studio&body=/);
  });
});
