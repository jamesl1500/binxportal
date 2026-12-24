/**
 * plan-pages.ts — the copy and limits behind /pricing/[plan], one page per
 * paid plan. Price, blurb and feature list come from PLANS in lib/site.ts.
 * The limits mirror binx-api's billing/models.py::PLANS; change them together.
 *
 * @module apps/binx-web/src/lib/plan-pages.ts
 */
import { PLANS } from "@/lib/site";

/** The rows of the limits table, in display order. */
export const LIMIT_LABELS = {
  agencies: "Agency workspaces",
  clients: "Clients",
  projects: "Active projects",
  leads: "Leads",
  team: "Team members",
  files: "Project files",
  ai: "AI usage per month",
} as const;

type Limits = Record<keyof typeof LIMIT_LABELS, string>;

export const PLAN_LIMITS: Record<"free" | "starter" | "pro" | "scale", Limits> = {
  free: { agencies: "1", clients: "3", projects: "3", leads: "25", team: "3", files: "100 MB each, 2 GB in all", ai: "$10" },
  starter: { agencies: "2", clients: "15", projects: "25", leads: "250", team: "10", files: "1 GB each", ai: "$50" },
  pro: { agencies: "5", clients: "60", projects: "150", leads: "2,000", team: "40", files: "1 GB each", ai: "$200" },
  scale: {
    agencies: "Unlimited",
    clients: "Unlimited",
    projects: "Unlimited",
    leads: "Unlimited",
    team: "150",
    files: "1 GB each",
    ai: "$750",
  },
};

export const PLAN_PAGES = [
  {
    slug: "starter",
    previous: "free",
    seoTitle: "Starter plan for small studios",
    metaDescription:
      "Starter is $49 a month: 15 clients, 25 active projects, 10 team members, lead portals and your own portal subdomain. 14 days free, no card.",
    heading: "Starter, for a small studio finding its rhythm.",
    intro:
      "When three clients stops being enough. Starter raises every limit and adds the two things that make the portal feel like yours.",
    highlights: [
      {
        title: "Your own portal subdomain",
        text: "Give your agency its own address, such as yourstudio.binxportal.com, with a branded landing page.",
      },
      {
        title: "Lead portals",
        text: "A branded page for each prospect, so they can review and sign before they become a client.",
      },
      {
        title: "Room to grow the team",
        text: "Up to 10 team members at one flat price. Client-portal contacts never count and are never billed.",
      },
    ],
  },
  {
    slug: "pro",
    previous: "starter",
    seoTitle: "Pro plan for growing agencies",
    metaDescription:
      "Pro is $149 a month: 60 clients, 150 active projects, 2,000 leads, 40 team members and $200 of AI usage. Try it 14 days free, no card.",
    heading: "Pro, for an agency running many clients at once.",
    intro:
      "Everything in Starter with far more headroom, for an agency with a full roster and several projects per client.",
    highlights: [
      {
        title: "A full client roster",
        text: "60 clients and 150 active projects, four to six times what Starter holds.",
      },
      {
        title: "A bigger pipeline",
        text: "2,000 leads, so prospecting doesn't stop because the list is full.",
      },
      {
        title: "More AI work",
        text: "$200 of AI usage a month for finding prospects, scoring leads, drafting reminders and summarising projects.",
      },
    ],
  },
  {
    slug: "scale",
    previous: "pro",
    seoTitle: "Scale plan for large teams",
    metaDescription:
      "Scale is $399 a month: unlimited clients, projects, leads and agency workspaces, 150 team members and onboarding help. 14 days free, no card.",
    heading: "Scale, for a large team with no room for limits.",
    intro:
      "Stop counting clients and projects. Scale removes those caps and adds help getting your team set up.",
    highlights: [
      {
        title: "No caps on the work",
        text: "Unlimited agency workspaces, clients, projects and leads.",
      },
      {
        title: "150 team members",
        text: "Bring the whole company in at one flat price, with no per-seat charge.",
      },
      {
        title: "Onboarding help",
        text: "A hand with getting your agency set up and your team working in it.",
      },
    ],
  },
] as const;

/** The page copy plus its plan from PLANS, or undefined for an unknown slug. */
export function findPlanPage(slug: string) {
  const page = PLAN_PAGES.find((p) => p.slug === slug);
  const plan = PLANS.find((p) => p.name.toLowerCase() === slug);
  return page && plan ? { page, plan } : undefined;
}
