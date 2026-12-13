import { describe, expect, it } from "vitest";

import { findPlanPage, PLAN_LIMITS, PLAN_PAGES } from "@/lib/plan-pages";
import { PLANS } from "@/lib/site";

describe("plan pages", () => {
  it("has a page for every paid plan and none for Free", () => {
    const paid = PLANS.filter((plan) => plan.price > 0).map((plan) => plan.name.toLowerCase());
    expect(PLAN_PAGES.map((page) => page.slug)).toEqual(paid);
    expect(findPlanPage("free")).toBeUndefined();
  });

  it("states the shown price and AI allowance", () => {
    for (const page of PLAN_PAGES) {
      const { plan } = findPlanPage(page.slug)!;
      expect(page.metaDescription).toContain(`$${plan.price} a month`);
      expect(page.metaDescription.length).toBeLessThanOrEqual(160);
      expect(plan.features).toContain(`${PLAN_LIMITS[page.slug].ai}/mo of AI usage`);
    }
  });
});
