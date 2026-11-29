/**
 * search-client.ts
 *
 * Client-safe pieces of global search: the result shapes, kind labels,
 * status labels, and the static "Go to" pages the search box offers next to
 * records. No `next/headers`, so the browser-side GlobalSearch component
 * imports this directly.
 *
 * @module apps/binx-web/src/lib/search-client.ts
 * @author Binx Portal
 */

export type SearchKind =
  | "client"
  | "project"
  | "lead"
  | "task"
  | "invoice"
  | "proposal"
  | "service"
  | "member"
  | "file";

export interface SearchHit {
  kind: SearchKind;
  id: string;
  title: string;
  subtitle?: string | null;
  status?: string | null;
  url: string;
  amount_cents?: number | null;
  currency?: string | null;
  due_date?: string | null;
}

export interface SearchResults {
  query: string;
  hits: SearchHit[];
  can_interpret: boolean;
}

export interface InterpretedResults {
  query: string;
  interpreted: boolean;
  summary?: string | null;
  hits: SearchHit[];
}

export const SEARCH_KIND_LABEL: Record<SearchKind, string> = {
  client: "Clients",
  project: "Projects",
  lead: "Leads",
  task: "Tasks",
  invoice: "Invoices",
  proposal: "Proposals",
  service: "Services",
  member: "Team",
  file: "Files",
};

const STATUS_LABEL: Record<string, string> = {
  on_hold: "On hold",
  waiting_on_client: "Waiting on client",
};

/**
 * The status chip to show for a hit, or null when it isn't worth calling
 * out (an open task, an active client, a teammate's role).
 */
export function searchStatusLabel(hit: SearchHit): string | null {
  const { kind, status } = hit;
  if (!status || kind === "member" || kind === "file") return null;
  if ((kind === "client" || kind === "service") && status === "active") return null;
  if (kind === "task" && status === "open") return null;
  return STATUS_LABEL[status] ?? status.charAt(0).toUpperCase() + status.slice(1);
}

export interface SearchPage {
  label: string;
  href: string;
  keywords: string;
}

/** Destinations matched by name in the search box ("Go to Invoices"). */
export const SEARCH_PAGES: SearchPage[] = [
  { label: "Dashboard", href: "/dashboard", keywords: "home overview briefing" },
  { label: "My work", href: "/dashboard/my-work", keywords: "my tasks assigned" },
  { label: "Leads", href: "/leads", keywords: "prospects pipeline crm" },
  { label: "Clients", href: "/clients", keywords: "customers accounts" },
  { label: "Projects", href: "/projects", keywords: "work jobs" },
  { label: "Messages", href: "/messages", keywords: "inbox chat conversations" },
  { label: "Invoices", href: "/invoices", keywords: "billing payments" },
  {
    label: "Recurring invoices",
    href: "/invoices/recurring",
    keywords: "retainers subscriptions billing",
  },
  { label: "Proposals", href: "/proposals", keywords: "quotes estimates contracts" },
  { label: "Meetings", href: "/meetings", keywords: "calendar calls booking" },
  { label: "Team", href: "/team", keywords: "members people staff invite" },
  { label: "Activity", href: "/activity", keywords: "log history audit" },
  { label: "Import & export", href: "/data", keywords: "csv import export data" },
  { label: "Agency settings", href: "/settings", keywords: "preferences configuration" },
  { label: "Services", href: "/settings/services", keywords: "catalog offerings pricing" },
  { label: "Plan & billing", href: "/settings/plan", keywords: "subscription upgrade" },
  { label: "Payouts", href: "/settings/payouts", keywords: "stripe balance" },
  { label: "Profile", href: "/profile", keywords: "me account avatar" },
  { label: "Account settings", href: "/account", keywords: "password email security" },
];

/** Pages whose name or keywords contain every word of the query. */
export function matchSearchPages(query: string, limit = 3): SearchPage[] {
  const words = query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter((word) => word.length >= 2);
  if (words.length === 0) return [];
  return SEARCH_PAGES.filter((page) => {
    const haystack = `${page.label} ${page.keywords}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  }).slice(0, limit);
}
