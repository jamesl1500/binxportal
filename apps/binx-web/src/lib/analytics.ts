/**
 * analytics.ts
 *
 * What may be sent to Google Analytics, and where. Everything here is pure so
 * it can be tested: components/analytics/Analytics.tsx does the loading.
 *
 * Rules:
 * - Only on Binx's own hosts, never on an agency's subdomain.
 * - Never on pages for an agency's clients or leads (portal, public signing),
 *   or in the platform admin.
 * - Record ids, tokens, email addresses and query strings are removed from
 *   URLs. Only campaign parameters survive.
 * - Page titles are only sent for public pages; elsewhere they can carry
 *   client and project names.
 *
 * @module apps/binx-web/src/lib/analytics.ts
 */

const GA_ID_PATTERN = /^G-[A-Z0-9]{6,14}$/;

/** The configured measurement id, or null when unset or malformed. */
export function gaMeasurementId(raw: string | undefined = process.env.NEXT_PUBLIC_GA_ID): string | null {
  const id = raw?.trim();
  return id && GA_ID_PATTERN.test(id) ? id : null;
}

/** Short-lived cookie that carries events from server actions to the browser. */
export const EVENT_COOKIE = "binx_events";

const UNTRACKED_PREFIXES = [
  "/portal",
  "/portal-unavailable",
  "/portal-access-ended",
  "/auth/portal-invite",
  "/lead-portal",
  "/proposals/public",
  "/contracts/public",
  "/approvals",
  "/s",
  "/admin",
];

export function isTrackedPath(pathname: string): boolean {
  return !UNTRACKED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function isTrackedHost(hostname: string, siteUrl: string): boolean {
  const bare = (host: string) => host.replace(/^www\./, "");
  return bare(hostname) === bare(new URL(siteUrl).hostname);
}

/**
 * Whether analytics (and so the cookie banner) runs on this page: a
 * measurement id is configured, the host is Binx's own, and the path is
 * tracked. components/analytics/Analytics.tsx and the footers' "Cookie
 * settings" button both go by this.
 */
export function analyticsRunsHere(
  hostname: string,
  pathname: string,
  siteUrl: string,
  measurementId: string | null = gaMeasurementId(),
): boolean {
  return Boolean(measurementId) && isTrackedHost(hostname, siteUrl) && isTrackedPath(pathname);
}

const PUBLIC_PREFIXES = [
  "/about",
  "/alternatives",
  "/client-approvals",
  "/client-onboarding",
  "/compare",
  "/contact",
  "/demo",
  "/features",
  "/for",
  "/founding-studios",
  "/free-client-portal",
  "/investors",
  "/pricing",
  "/privacy",
  "/proposal-software",
  "/templates",
  "/terms",
  "/visual-canvas",
];

export function isPublicPage(pathname: string): boolean {
  return pathname === "/" || PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function scrubPath(pathname: string): string {
  return pathname
    .split("/")
    .map((part) => (UUID.test(part) || part.includes("@") || part.includes("%40") || /^\d+$/.test(part) ? ":id" : part))
    .join("/");
}

const KEPT_PARAMS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid"];

/** A URL that is safe to report: ids replaced, only campaign parameters kept. */
export function scrubUrl(url: string): string {
  const parsed = new URL(url);
  const kept = new URLSearchParams();
  for (const name of KEPT_PARAMS) {
    const value = parsed.searchParams.get(name);
    if (value && !value.includes("@")) kept.set(name, value);
  }
  const query = kept.toString();
  return `${parsed.origin}${scrubPath(parsed.pathname)}${query ? `?${query}` : ""}`;
}

/** Same-site referrers are scrubbed; other sites are reduced to their origin. */
export function scrubReferrer(referrer: string, origin: string): string {
  if (!referrer) return "";
  try {
    const parsed = new URL(referrer);
    return parsed.origin === origin ? scrubUrl(referrer) : `${parsed.origin}/`;
  } catch {
    return "";
  }
}

export interface QueuedEvent {
  name: string;
  params?: Record<string, string>;
}

const SAFE_TOKEN = /^[a-z0-9_]{1,40}$/;

/** Reads the event cookie's value, dropping anything that isn't a plain token. */
export function parseQueuedEvents(raw: string): QueuedEvent[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((entry) => {
    const { name, params } = (entry ?? {}) as QueuedEvent;
    if (typeof name !== "string" || !SAFE_TOKEN.test(name)) return [];
    const safe = Object.entries(params ?? {}).filter(
      ([key, value]) => SAFE_TOKEN.test(key) && typeof value === "string" && SAFE_TOKEN.test(value),
    );
    return [{ name, params: Object.fromEntries(safe) }];
  });
}
