/**
 * CookieConsent.tsx
 *
 * The cookie banner, and the footer's "Cookie settings"
 * button that reopens it. Rendered by Analytics, only where analytics
 * runs (production): with no analytics there's nothing to consent to.
 *
 * - Shown until the visitor chooses; the choice lives in the `binx_consent`
 *   cookie (lib/consent.ts) and is applied to Consent Mode right away, and
 *   on later visits before gtag.js loads (components/analytics).
 * - "Decline" is exactly as easy as "Accept": same size, same weight, side
 *   by side, as EU guidance on consent banners expects.
 * - A fixed card, not a page-wide bar, so it never shifts the layout
 *   (no CLS) and doesn't cover the hero's call to action on a phone.
 * - Not a modal: the page stays usable and focus isn't trapped. It's a
 *   labelled region, announced politely when it appears.
 * - While it's open it reserves its own height at the bottom of the page
 *   (`--consent-banner-space`, read by the marketing, auth and staff
 *   layouts), so it can never sit on top of the last thing on a page —
 *   a form's Save button, or the sign-up form's Privacy Policy link.
 * - Rendered in the browser only, because the server can't know the
 *   cookie's value for a statically rendered page.
 *
 * @module apps/binx-web/src/components/marketing/CookieConsent/CookieConsent.tsx
 */
"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { analyticsRunsHere } from "@/lib/analytics";
import { CONSENT_EVENT, openConsentSettings, readConsent, saveConsent, type ConsentChoice } from "@/lib/consent";
import { SITE_URL } from "@/lib/site";

import styles from "./CookieConsent.module.scss";

function subscribe(onChange: () => void) {
  window.addEventListener(CONSENT_EVENT, onChange);
  return () => window.removeEventListener(CONSENT_EVENT, onChange);
}

/** The stored choice; `undefined` during the server render and hydration. */
/** The CSS variable the layouts pad their bottom edge with while the banner is open. */
export const BANNER_SPACE_VAR = "--consent-banner-space";

function useStoredConsent(): ConsentChoice | null | undefined {
  return useSyncExternalStore(subscribe, () => readConsent(), () => undefined);
}

const CookieConsent = () => {
  const stored = useStoredConsent();
  const [reopened, setReopened] = useState(false);
  const acceptRef = useRef<HTMLButtonElement>(null);
  const bannerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const onEvent = (event: Event) => {
      if ((event as CustomEvent<{ open?: boolean }>).detail?.open) setReopened(true);
    };
    window.addEventListener(CONSENT_EVENT, onEvent);
    return () => window.removeEventListener(CONSENT_EVENT, onEvent);
  }, []);

  // When reopened from the footer, move focus into the banner so keyboard
  // and screen-reader users land on the choice they asked to change.
  useEffect(() => {
    if (reopened) acceptRef.current?.focus();
  }, [reopened]);

  const open = stored === null || reopened;
  const shown = stored !== undefined && open;

  // Reserve the banner's footprint (its height plus its gap from the bottom
  // edge) so the page can scroll its last controls clear of it.
  useEffect(() => {
    const banner = bannerRef.current;
    if (!shown || !banner) return;
    const root = document.documentElement;
    const update = () => {
      const bottom = Number.parseFloat(window.getComputedStyle(banner).bottom) || 0;
      root.style.setProperty(BANNER_SPACE_VAR, `${Math.ceil(banner.offsetHeight + bottom)}px`);
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(banner);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      root.style.removeProperty(BANNER_SPACE_VAR);
    };
  }, [shown]);

  if (!shown) return null;

  const choose = (choice: ConsentChoice) => {
    saveConsent(choice);
    setReopened(false);
  };

  return (
    <section ref={bannerRef} className={styles.banner} aria-label="Cookie preferences" aria-live="polite">
      <p className={styles.title}>Can we use analytics cookies?</p>
      <p className={styles.text}>
        They tell us which pages are useful so we can improve the site. No advertising cookies, ever. You can change
        this any time from the footer. <Link href="/privacy">Privacy policy</Link>
      </p>
      {stored && reopened && (
        <p className={styles.current}>
          Currently: analytics cookies are {stored === "granted" ? "allowed" : "off"}.
        </p>
      )}
      <div className={styles.actions}>
        <button type="button" className={styles.button} onClick={() => choose("denied")}>
          Decline
        </button>
        <button ref={acceptRef} type="button" className={styles.button} onClick={() => choose("granted")}>
          Accept
        </button>
      </div>
    </section>
  );
};

const noSubscription = () => () => {};

/**
 * The footer link that reopens the banner. Renders only where the banner
 * itself can appear (analytics configured, Binx's own host, a tracked page),
 * so it never shows up as a button that does nothing. Decided in the
 * browser, since the server can't see the host the page is served on.
 */
export const CookieSettingsButton = ({ className }: { className?: string }) => {
  const pathname = usePathname();
  const available = useSyncExternalStore(
    noSubscription,
    () => analyticsRunsHere(window.location.hostname, pathname, SITE_URL),
    () => false,
  );
  if (!available) return null;
  return (
    <button type="button" className={className} onClick={openConsentSettings}>
      Cookie settings
    </button>
  );
};

export default CookieConsent;
