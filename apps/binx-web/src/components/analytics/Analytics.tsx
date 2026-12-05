/**
 * Analytics.tsx
 *
 * Google Analytics 4 for the marketing site, sign-up, onboarding and the staff
 * app. Rendered once from the root layout; lib/analytics.ts decides which
 * pages count and what is removed from their URLs.
 *
 * - Page views are sent here, with scrubbed URLs, not by gtag itself.
 * - Consent Mode: analytics waits for an opt-in in the EEA, UK and
 *   Switzerland; advertising storage and personalization are always off.
 * - `cta_click` is any link to sign-up. `checkout_complete` is the return from
 *   Stripe. Everything else comes from server actions (lib/analytics-server.ts).
 * - Only the production build sets NEXT_PUBLIC_GA_ID, so dev, CI and staging
 *   send nothing.
 *
 * @module apps/binx-web/src/components/analytics/Analytics.tsx
 */
"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

import CookieConsent from "@/components/marketing/CookieConsent/CookieConsent";
import {
  EVENT_COOKIE,
  gaMeasurementId,
  isPublicPage,
  isTrackedHost,
  isTrackedPath,
  parseQueuedEvents,
  scrubPath,
  scrubReferrer,
  scrubUrl,
} from "@/lib/analytics";
import { OPT_IN_REGIONS, readConsent } from "@/lib/consent";
import { SITE_URL } from "@/lib/site";

type GaWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
} & Record<string, unknown>;

function load(id: string): void {
  const w = window as unknown as GaWindow;
  if (w.gtag) return;
  const layer = (w.dataLayer = w.dataLayer ?? []);
  w.gtag = function gtag() {
    // gtag.js only understands the `arguments` object, not an array.
    // eslint-disable-next-line prefer-rest-params
    layer.push(arguments);
  };
  const ads = { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" };
  w.gtag("consent", "default", { analytics_storage: "denied", ...ads, region: OPT_IN_REGIONS, wait_for_update: 500 });
  w.gtag("consent", "default", { analytics_storage: "granted", ...ads });
  const choice = readConsent();
  if (choice) w.gtag("consent", "update", { analytics_storage: choice });
  w.gtag("js", new Date());
  setPage(window.location.pathname);
  w.gtag("config", id, { send_page_view: false, allow_google_signals: false });

  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.appendChild(script);
}

/** Overrides what gtag would otherwise read from the address bar and title. */
function setPage(pathname: string): void {
  (window as unknown as GaWindow).gtag?.("set", {
    page_location: scrubUrl(window.location.href),
    page_title: isPublicPage(pathname) ? document.title : scrubPath(pathname),
    page_referrer: scrubReferrer(document.referrer, window.location.origin),
  });
}

function send(name: string, params: Record<string, string> = {}): void {
  (window as unknown as GaWindow).gtag?.("event", name, params);
}

function drainQueuedEvents(): void {
  const match = new RegExp(`(?:^|;\\s*)${EVENT_COOKIE}=([^;]*)`).exec(document.cookie);
  if (!match) return;
  document.cookie = `${EVENT_COOKIE}=; Max-Age=0; Path=/`;
  for (const event of parseQueuedEvents(decodeURIComponent(match[1]))) send(event.name, event.params);
}

const Analytics = ({ measurementId = gaMeasurementId() }: { measurementId?: string | null }) => {
  const pathname = usePathname();
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!measurementId) return;
    const tracked = isTrackedHost(window.location.hostname, SITE_URL) && isTrackedPath(pathname);
    // gtag's own kill switch: covers a client-side move to an untracked page.
    (window as unknown as GaWindow)[`ga-disable-${measurementId}`] = !tracked;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- depends on the browser's host
    setActive(tracked);
    if (!tracked) return;

    load(measurementId);
    setPage(pathname);
    send("page_view");
    if (new URLSearchParams(window.location.search).get("checkout") === "success") send("checkout_complete");
    drainQueuedEvents();
  }, [measurementId, pathname]);

  useEffect(() => {
    if (!active) return;
    // Actions that don't navigate still leave their event in the cookie.
    const timer = window.setInterval(drainQueuedEvents, 1000);
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.('a[href*="/auth/signup"]');
      if (link) send("cta_click", { cta_page: scrubPath(window.location.pathname) });
    };
    document.addEventListener("click", onClick, true);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("click", onClick, true);
    };
  }, [active]);

  return active ? <CookieConsent /> : null;
};

export default Analytics;
