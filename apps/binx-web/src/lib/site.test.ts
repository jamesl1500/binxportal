import { describe, expect, it } from "vitest";

import { breadcrumbJsonLd, marketingOpenGraph, planProductsJsonLd, PLANS, SITE, SITE_URL, softwareApplicationJsonLd } from "@/lib/site";

describe("marketingOpenGraph", () => {
  it("builds a full openGraph/twitter object with the page's own title, description and url", () => {
    const result = marketingOpenGraph("Pricing", "Simple plans that scale.", "/pricing");

    expect(result.openGraph).toMatchObject({
      type: "website",
      siteName: SITE.name,
      title: "Pricing",
      description: "Simple plans that scale.",
      url: `${SITE_URL}/pricing`,
      locale: "en_US",
    });
    expect(result.twitter).toMatchObject({
      card: "summary_large_image",
      title: "Pricing",
      description: "Simple plans that scale.",
      site: SITE.twitter,
      creator: SITE.twitter,
    });
  });

  // A page that sets its own `openGraph` replaces the root layout's object
  // wholesale rather than merging into it — confirmed against the actual
  // rendered <head> — so the shared file-convention OG/Twitter images must
  // be referenced explicitly here or a page loses its share-card image
  // entirely.
  it("explicitly includes the shared opengraph-image/twitter-image routes", () => {
    const result = marketingOpenGraph("About", "About Binx.", "/about");

    expect(result.openGraph.images).toEqual([
      { url: `${SITE_URL}/opengraph-image`, width: 1200, height: 630, alt: SITE.ogImageAlt },
    ]);
    expect(result.twitter.images).toEqual([`${SITE_URL}/twitter-image`]);
  });
});

describe("softwareApplicationJsonLd", () => {
  it("summarises the plan prices as an aggregate offer", () => {
    const result = softwareApplicationJsonLd(["Proposals"]);

    expect(result.featureList).toEqual(["Proposals"]);
    expect(result.offers).toMatchObject({
      lowPrice: Math.min(...PLANS.map((plan) => plan.price)),
      highPrice: Math.max(...PLANS.map((plan) => plan.price)),
      offerCount: PLANS.length,
      url: `${SITE_URL}/pricing`,
    });
  });
});

describe("breadcrumbJsonLd", () => {
  it("links Home to the page", () => {
    expect(breadcrumbJsonLd("Pricing", "/pricing").itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
      { "@type": "ListItem", position: 2, name: "Pricing", item: `${SITE_URL}/pricing` },
    ]);
  });
});

describe("planProductsJsonLd", () => {
  it("lists each paid plan at its shown price, leaving out Free", () => {
    const products = planProductsJsonLd();
    const paid = PLANS.filter((plan) => plan.price > 0);

    expect(products.map((p) => p.name)).toEqual(paid.map((plan) => `${SITE.name} ${plan.name} plan`));
    expect(products.map((p) => p.offers.price)).toEqual(paid.map((plan) => plan.price));
    expect(products.map((p) => p.offers.priceSpecification.price)).toEqual(paid.map((plan) => plan.price));
  });

  it("claims no ratings or reviews", () => {
    for (const product of planProductsJsonLd()) {
      expect(product).not.toHaveProperty("aggregateRating");
      expect(product).not.toHaveProperty("review");
    }
  });
});
