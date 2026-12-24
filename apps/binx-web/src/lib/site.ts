/**
 * site.ts
 *
 * Single source of truth for the marketing/brand copy and URLs used across
 * metadata, JSON-LD, the sitemap, and the marketing pages themselves. Keeping
 * it here means a tagline or nav tweak is a one-file change.
 *
 * `NEXT_PUBLIC_SITE_URL` is the canonical origin (no trailing slash) — set it
 * per environment; it falls back to localhost for dev.
 *
 * @module apps/binx-web/src/lib/site.ts
 * @author Binx Portal
 */

export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"
).replace(/\/$/, "");

/**
 * The bare apex domain/host (e.g. "binxportal.com", or "localhost:3000" in
 * dev), derived from SITE_URL by dropping the protocol and a leading
 * "www.". Used to preview an agency's custom subdomain
 * (`${subdomain}.${ROOT_DOMAIN}`) in settings, and by proxy.ts to detect one
 * on the way in — see AgencySubdomainForm and proxy.ts.
 */
export const ROOT_DOMAIN = SITE_URL.replace(/^https?:\/\//, "").replace(
  /^www\./,
  "",
);

export const SITE = {
  name: "Binx Portal",
  legalName: "Binx Portal, LLC",
  /** ~55 chars — used as the homepage <title>. */
  title: "Binx Portal: client approvals and portal for studios",
  tagline: "Get a clear yes from every client.",
  /** ~155 chars — default meta description. */
  description:
    "Client approvals without the email chain. A branded portal, e-signed proposals and invoicing in one place, for small design and branding studios.",
  url: SITE_URL,
  ogImageAlt: "Binx Portal: get a clear yes from every client",
  twitter: "@binxhq",
  email: "hello@binxportal.com",
  /** Dedicated inbox for privacy/data-rights requests — used on the Privacy Policy only. */
  privacyEmail: "privacy@binxportal.com",
  /** The studio behind Binx — credited in the footer and named as the
   * parentOrganization in the Organization JSON-LD. */
  parent: { name: "Foundry Frame", url: "https://www.foundryframe.com" },
  keywords: [
    "client approval software",
    "design approval software",
    "client portal for design studios",
    "agency management software",
    "creative agency operations",
    "client portal",
    "agency CRM",
    "project management for agencies",
    "agency invoicing",
    "studio management",
    "proposal software for agencies",
    "proposal software with e-signature",
    "client onboarding software",
    "lead portal",
    "AI lead generation",
    "client approval workflow",
    "creative approval software",
    "design feedback and sign-off",
    "visual project canvas",
    "moodboard tool for agencies",
    "Milanote alternative",
    "agency dashboard",
  ],
  social: {
    twitter: "https://x.com/BinxPortal",
    linkedin: "https://www.linkedin.com/company/binx-portal/",
    instagram: "https://www.instagram.com/binxportal/",
  },
} as const;

/**
 * When the marketing copy last materially changed — the sitemap's
 * `lastModified`. A per-request `new Date()` tells crawlers every page
 * changes on every fetch, which teaches them to ignore lastmod entirely.
 */
export const MARKETING_LAST_UPDATED = new Date("2026-12-22");

/** Shared pricing tiers — rendered on /pricing and summarised in JSON-LD offers. */
export const PLANS = [
  {
    name: "Free",
    price: 0,
    blurb: "For a solo operator or a first project.",
    features: [
      "1 agency workspace",
      "Up to 3 clients & 3 active projects",
      "25 leads",
      "3 team members",
      "2 GB of project files, up to 100 MB each",
      "Client portal, proposals & invoicing",
      "Client approvals & e-signatures",
      "Automatic client setup",
      "$10/mo of AI usage",
    ],
    cta: "Get started",
    featured: false,
  },
  {
    name: "Starter",
    price: 49,
    blurb: "For a small studio finding its rhythm.",
    features: [
      "Everything in Free",
      "No Binx fee on invoice payments",
      "2 agency workspaces",
      "Custom portal subdomain",
      "Lead portals",
      "15 clients & 25 active projects",
      "250 leads",
      "10 team members",
      "Files up to 1 GB each",
      "Priority email support",
      "$50/mo of AI usage",
    ],
    cta: "Start free trial",
    featured: false,
  },
  {
    name: "Pro",
    price: 149,
    blurb: "For an agency running many clients at once.",
    features: [
      "Everything in Starter",
      "5 agency workspaces",
      "60 clients & 150 active projects",
      "2,000 leads",
      "40 team members",
      "$200/mo of AI usage",
    ],
    cta: "Start free trial",
    featured: true,
  },
  {
    name: "Scale",
    price: 399,
    blurb: "For a large team with no room for limits.",
    features: [
      "Everything in Pro",
      "Unlimited agency workspaces",
      "Unlimited clients, projects & leads",
      "150 team members",
      "$750/mo of AI usage",
      "Onboarding help",
    ],
    cta: "Start free trial",
    featured: false,
  },
] as const;

/**
 * Public uptime status page (external, so it stays reachable even if the
 * single production EC2 instance itself is down). Hosted by the uptime
 * monitor — see the "Uptime alerting and status page" thread for the
 * provider setup and DNS CNAME.
 */
export const STATUS_URL = "https://status.binxportal.com";

/** Every paid tier's card-free trial — see binx-api's billing/service.py::start_trial. */
export const TRIAL_DAYS = 14;
export const TRIAL_DISCOUNT_PERCENT_OFF = 20;
/**
 * Whether to advertise the launch conversion discount on marketing pages.
 * The backend's own eligibility window (billing/service.py's
 * trial_discount_eligible) applies regardless, but the discount only
 * actually lands on a Checkout session once a real Stripe coupon is
 * configured (STRIPE_LAUNCH_DISCOUNT_COUPON_ID) — this is the matching
 * public flag so unauthenticated marketing copy doesn't promise it before
 * that coupon exists. Set it once the coupon is live.
 */
export const LAUNCH_DISCOUNT_ENABLED =
  process.env.NEXT_PUBLIC_LAUNCH_DISCOUNT_ENABLED === "true";

/** SoftwareApplication JSON-LD — lets search engines show Binx as an app with a price range. */
export function softwareApplicationJsonLd(featureList: readonly string[]) {
  const prices = PLANS.map((plan) => plan.price);
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: SITE.name,
    url: SITE_URL,
    description: SITE.description,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    featureList: [...featureList],
    offers: {
      "@type": "AggregateOffer",
      priceCurrency: "USD",
      lowPrice: Math.min(...prices),
      highPrice: Math.max(...prices),
      offerCount: PLANS.length,
      url: `${SITE_URL}/pricing`,
    },
  };
}

/**
 * The Product for one paid plan's page (/pricing/[plan]), in the shape Google's merchant listings read:
 * a single Offer (not AggregateOffer) with a price above zero, which is why
 * Free has none. Everything here must match what that page shows and what
 * the Terms promise. No ratings or reviews until real ones are on the page.
 */
export function planProductJsonLd(plan: (typeof PLANS)[number]) {
  const slug = plan.name.toLowerCase();
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    "@id": `${SITE_URL}/pricing/${slug}#plan`,
    name: `${SITE.name} ${plan.name} plan`,
    description: `${plan.blurb} Includes: ${plan.features.join(", ")}.`,
    image: [`${SITE_URL}/marketing/dashboard.webp`, `${SITE_URL}/marketing/portal.webp`],
    sku: `binx-portal-${slug}`,
    brand: { "@type": "Brand", name: SITE.name },
    offers: {
      "@type": "Offer",
      url: `${SITE_URL}/pricing/${slug}`,
      price: plan.price,
      priceCurrency: "USD",
      // Says the price is per month, not a one-off.
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        price: plan.price,
        priceCurrency: "USD",
        referenceQuantity: { "@type": "QuantitativeValue", value: 1, unitCode: "MON" },
      },
      availability: "https://schema.org/InStock",
      // Terms: cancelling stops renewal; the current period isn't refunded.
      hasMerchantReturnPolicy: {
        "@type": "MerchantReturnPolicy",
        applicableCountry: "US",
        returnPolicyCategory: "https://schema.org/MerchantReturnNotPermitted",
      },
    },
  };
}

/** BreadcrumbList JSON-LD for a page below Home, optionally under `parent`. */
export function breadcrumbJsonLd(name: string, path: string, parent?: { name: string; path: string }) {
  const trail = [{ name: "Home", path: "/" }, ...(parent ? [parent] : []), { name, path }];
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: `${SITE_URL}${crumb.path}`,
    })),
  };
}

/** Primary marketing nav — also drives the sitemap. */
export const MARKETING_NAV = [
  { href: "/features", label: "Features" },
  { href: "/demo", label: "Live demo" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/pricing", label: "Pricing" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
] as const;

/**
 * SEO landing pages (alternative/comparison/use-case pages) — deliberately
 * not in MARKETING_NAV (they'd clutter the header), but still real pages
 * that belong in the sitemap and get linked from the footer and homepage.
 */
export const SEO_LANDING_PAGES = [
  { href: "/alternatives/approval-studio", label: "Approval Studio alternative" },
  { href: "/alternatives/filestage", label: "Filestage alternative" },
  { href: "/alternatives/manyrequests", label: "ManyRequests alternative" },
  { href: "/alternatives/dubsado", label: "Dubsado alternative" },
  { href: "/alternatives/honeybook", label: "HoneyBook alternative" },
  {
    href: "/alternatives/copilot-assembly",
    label: "Assembly (Copilot) alternative",
  },
  { href: "/alternatives/bloom", label: "Bloom.io alternative" },
  { href: "/alternatives/milanote", label: "Milanote alternative" },
  {
    href: "/compare/notion-stripe-drive",
    label: "vs. Notion + Stripe + Drive",
  },
  { href: "/free-client-portal", label: "Free client portal" },
] as const;

/**
 * Deep-dive pages for the flagship features — linked from the footer's
 * Product column, the homepage and /features, and weighted above the
 * comparison pages in the sitemap.
 */
export const FEATURE_PAGES = [
  { href: "/proposal-software", label: "Proposals & e-sign" },
  { href: "/client-onboarding", label: "Lead portals & onboarding" },
  { href: "/client-approvals", label: "Client approvals" },
  { href: "/visual-canvas", label: "Visual canvas" },
] as const;

/** The four segments named on the homepage trust bar — each gets its own use-case page. */
export const USE_CASE_PAGES = [
  { href: "/for/design-studios", label: "Design studios" },
  { href: "/for/marketing-teams", label: "Marketing teams" },
  { href: "/for/branding-agencies", label: "Branding agencies" },
  { href: "/for/freelance-collectives", label: "Freelance collectives" },
] as const;

/**
 * marketingOpenGraph
 *
 * A page's own `openGraph`/`twitter` metadata, so sharing e.g. /pricing on
 * Slack or X shows that page's title/description instead of the root
 * layout's homepage defaults — Next.js metadata doesn't deep-merge these
 * objects, so a page that sets `openGraph` at all must supply the whole
 * thing, `images` included: setting `openGraph` without `images` does NOT
 * fall back to the file-convention `opengraph-image` route (verified against
 * the actual rendered `<head>` — the auto-detected image only applies when a
 * route defines no `openGraph`/`twitter` of its own at all), so the shared
 * brand card (apps/binx-web/src/app/opengraph-image.tsx / twitter-image.tsx)
 * is referenced explicitly here instead.
 *
 * @function marketingOpenGraph
 */
export function marketingOpenGraph(
  title: string,
  description: string,
  path: string,
) {
  const url = `${SITE_URL}${path}`;
  const image = {
    url: `${SITE_URL}/opengraph-image`,
    width: 1200,
    height: 630,
    alt: SITE.ogImageAlt,
  };
  return {
    openGraph: {
      type: "website" as const,
      siteName: SITE.name,
      title,
      description,
      url,
      locale: "en_US",
      images: [image],
    },
    twitter: {
      card: "summary_large_image" as const,
      title,
      description,
      site: SITE.twitter,
      creator: SITE.twitter,
      images: [`${SITE_URL}/twitter-image`],
    },
  };
}
