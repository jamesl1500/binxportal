import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import robots, { APP_SEGMENTS } from "@/app/robots";
import sitemap from "@/app/sitemap";
import { SITE_URL } from "@/lib/site";

describe("robots", () => {
  it("disallows every top-level route in the (app) group", () => {
    const appDir = path.join(__dirname, "(app)");
    const segments = readdirSync(appDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    expect(segments.length).toBeGreaterThan(0);
    for (const segment of segments) {
      expect(APP_SEGMENTS).toContain(segment);
    }
  });

  it("disallows the public proposal share page", () => {
    const rules = robots().rules;
    const disallow = Array.isArray(rules) ? rules.flatMap((r) => r.disallow ?? []) : rules.disallow;
    expect(disallow).toContain("/proposals");
  });

  it("disallows the token-scoped lead portal", () => {
    const rules = robots().rules;
    const disallow = Array.isArray(rules) ? rules.flatMap((r) => r.disallow ?? []) : rules.disallow;
    expect(disallow).toContain("/lead-portal");
  });

  it("never blocks the sitemap or any page listed in it", () => {
    const rules = robots().rules;
    const disallow = Array.isArray(rules) ? rules.flatMap((r) => r.disallow ?? []) : [rules.disallow ?? []].flat();
    const paths = ["/sitemap.xml", ...sitemap().map((entry) => entry.url.slice(SITE_URL.length))];

    // Crawlers match Disallow rules by prefix.
    const blocked = paths.filter((p) => disallow.some((rule) => p.startsWith(rule)));
    expect(blocked).toEqual([]);
  });
});
