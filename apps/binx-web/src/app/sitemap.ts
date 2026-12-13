/**
 * sitemap.ts
 *
 * The public marketing routes. Authenticated areas are intentionally absent —
 * they're disallowed in robots.ts and noindex'd in their layouts.
 *
 * @module apps/binx-web/src/app/sitemap.ts
 * @author Binx Portal
 */
import type { MetadataRoute } from "next";

import { GUIDES, HOW_IT_WORKS_PATH } from "@/lib/guides";
import { INVESTORS_PATH } from "@/lib/investors";
import { PLAN_PAGES } from "@/lib/plan-pages";
import {
  FEATURE_PAGES,
  MARKETING_LAST_UPDATED,
  MARKETING_NAV,
  SEO_LANDING_PAGES,
  SITE_URL,
  USE_CASE_PAGES,
} from "@/lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = MARKETING_LAST_UPDATED;

  return [
    {
      url: `${SITE_URL}/`,
      lastModified,
      changeFrequency: "weekly",
      priority: 1,
    },
    ...MARKETING_NAV.map((item) => ({
      url: `${SITE_URL}${item.href}`,
      lastModified,
      changeFrequency: "monthly" as const,
      priority: item.href === "/pricing" ? 0.9 : 0.7,
    })),
    ...GUIDES.map((guide) => ({
      url: `${SITE_URL}${HOW_IT_WORKS_PATH}/${guide.slug}`,
      lastModified,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
    ...PLAN_PAGES.map((page) => ({
      url: `${SITE_URL}/pricing/${page.slug}`,
      lastModified,
      changeFrequency: "monthly" as const,
      priority: 0.8,
    })),
    ...FEATURE_PAGES.map((item) => ({
      url: `${SITE_URL}${item.href}`,
      lastModified,
      changeFrequency: "monthly" as const,
      priority: 0.8,
    })),
    ...[...SEO_LANDING_PAGES, ...USE_CASE_PAGES].map((item) => ({
      url: `${SITE_URL}${item.href}`,
      lastModified,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
    {
      url: `${SITE_URL}${INVESTORS_PATH}`,
      lastModified,
      changeFrequency: "monthly" as const,
      priority: 0.5,
    },
    ...["/privacy", "/terms"].map((path) => ({
      url: `${SITE_URL}${path}`,
      lastModified,
      changeFrequency: "yearly" as const,
      priority: 0.3,
    })),
  ];
}
