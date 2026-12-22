/**
 * robots.ts
 *
 * Crawlers may index the marketing site; everything behind auth (the app, the
 * client portal, the auth flow itself) is disallowed. Those areas also send
 * `robots: { index: false }` via their layout metadata ((app)/layout.tsx,
 * (auth)/auth/layout.tsx, (auth)/onboarding/layout.tsx, (portal)/layout.tsx)
 * — this is belt and braces. The (app) segments below are every top-level
 * route under that group; robots.test.ts fails if a new one is added without
 * being listed here. `/proposals` covers both the staff proposals area and the
 * token-scoped public share page (and its signing certificate); `/contracts`
 * does the same for Contracts.
 *
 * @module apps/binx-web/src/app/robots.ts
 * @author Binx Portal
 *
 * `/s` (the agency subdomain landing page, app/s/[subdomain]/page.tsx) is
 * also disallowed here: it's reachable both at the apex domain and at each
 * agency's own subdomain, and noindex'd in its own metadata too (belt and
 * braces, same as the (app)/(auth)/(portal) areas above).
 */
import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/site";

export const APP_SEGMENTS = [
  "account",
  "activity",
  // The Binx team's admin console (/admin/*: overview, errors, feedback,
  // support tools) — platform admins only.
  "admin",
  "agencies",
  "ai",
  "billing",
  "clients",
  "contracts",
  "dashboard",
  // Import & export (/data, /data/import/[kind]).
  "data",
  "feedback",
  // Server actions only (no page) today — listed so robots.test.ts stays
  // happy and a future /imports page is covered without anyone remembering.
  "imports",
  "invoices",
  "leads",
  "meetings",
  "messages",
  "notifications",
  "profile",
  "projects",
  "proposals",
  // Global search's server actions (no page) — listed for the same reason
  // as "imports".
  "search",
  "settings",
  "team",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        ...APP_SEGMENTS.map((segment) => `/${segment}`),
        "/portal",
        // A lead's token-scoped portal (app/lead-portal): private to them,
        // noindex'd in its own metadata too.
        "/lead-portal",
        // A client's token-scoped approval link (app/approvals/public).
        "/approvals",
        "/auth",
        "/onboarding",
        "/api",
        // Trailing slash matters: rules match by prefix, so a bare "/s" also
        // blocks /sitemap.xml.
        "/s/",
      ],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
