import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { GUIDES } from "@/lib/guides";

describe("guides", () => {
  it("has a unique slug, title and description per guide, within search limits", () => {
    for (const key of ["slug", "seoTitle", "metaDescription"] as const) {
      expect(new Set(GUIDES.map((g) => g[key])).size).toBe(GUIDES.length);
    }
    for (const guide of GUIDES) {
      // The layout appends " · Binx Portal" (14 characters) to a 60 limit.
      expect(guide.seoTitle.length).toBeLessThanOrEqual(46);
      expect(guide.metaDescription.length).toBeGreaterThanOrEqual(70);
      expect(guide.metaDescription.length).toBeLessThanOrEqual(160);
    }
  });

  it("only shows screenshots that exist", () => {
    for (const guide of GUIDES) {
      expect(existsSync(path.join(__dirname, "../../public", guide.image.src))).toBe(true);
    }
  });
});
