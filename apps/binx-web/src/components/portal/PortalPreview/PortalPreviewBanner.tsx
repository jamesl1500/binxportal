/**
 * PortalPreviewBanner.tsx
 *
 * The bar across the top of a staff member's "View portal as client"
 * preview: whose portal this is and as whom, a contact switcher, Desktop /
 * Tablet / Phone sizes, a replay of the client's welcome tour, and Exit.
 * Deliberately the staff app's dark chrome, not the client's branding, so
 * it never reads as part of what the client sees.
 *
 * Two places render it:
 * - "page": the (portal) layout, at desktop size. Inside the device frame
 *   (an iframe of the same pages) it hides itself — the frame page shows
 *   its own — and only listens for the frame's "play the tour" message.
 * - "frame": the device frame page (/portal/preview), around that iframe.
 *
 * @module apps/binx-web/src/components/portal/PortalPreview/PortalPreviewBanner.tsx
 * @author Binx Portal
 */
"use client";

import {
  Eye,
  LogOut,
  Monitor,
  PlayCircle,
  Smartphone,
  Tablet,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useSyncExternalStore } from "react";

import { useOptionalPortalOnboarding } from "@/components/portal/PortalOnboardingProvider/PortalOnboardingProvider";
import {
  NEW_CONTACT,
  PORTAL_PREVIEW_EXIT,
  portalPreviewFrameHref,
  portalPreviewHref,
  type PreviewDevice,
} from "@/lib/portal-preview-links";

import type { PortalPreviewValue } from "./PortalPreviewProvider";
import styles from "./PortalPreviewBanner.module.scss";

/** posted by the frame page to the framed portal to replay the tour. */
export const PLAY_TOUR_MESSAGE = "binx:portal-preview:play-tour";

const DEVICES: { id: PreviewDevice; label: string; icon: LucideIcon }[] = [
  { id: "desktop", label: "Desktop", icon: Monitor },
  { id: "tablet", label: "Tablet", icon: Tablet },
  { id: "phone", label: "Phone", icon: Smartphone },
];

const noopSubscribe = () => () => {};

function useIsFramed(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => window.self !== window.top,
    () => false,
  );
}

function currentPortalPath(): string {
  return `${window.location.pathname}${window.location.search}`;
}

interface PortalPreviewBannerProps {
  preview: PortalPreviewValue;
  mode: "page" | "frame";
  device: PreviewDevice;
  /** Frame mode: the framed portal page now showing. */
  getPath?: () => string;
  /** Frame mode: replays the tour inside the frame. */
  onPlayTour?: () => void;
}

const PortalPreviewBanner = ({
  preview,
  mode,
  device,
  getPath = currentPortalPath,
  onPlayTour,
}: PortalPreviewBannerProps) => {
  const isFramed = useIsFramed();
  const onboarding = useOptionalPortalOnboarding();
  const selectId = useId();
  const openTour = onboarding?.openTour;

  // Inside the device frame: no bar of our own; the frame page asks for
  // the tour by message (same origin only).
  useEffect(() => {
    if (mode !== "page" || !openTour) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin === window.location.origin && event.data === PLAY_TOUR_MESSAGE) {
        openTour();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [mode, openTour]);

  if (mode === "page" && isFramed) return null;

  // Navigations leave the frame (if any) — they change the whole preview.
  const go = (href: string) => {
    (window.top ?? window).location.assign(href);
  };

  const switchContact = (contactId: string) => {
    go(
      portalPreviewHref({
        clientId: preview.clientId,
        contactId,
        to: getPath(),
        device,
      }),
    );
  };

  const switchDevice = (next: PreviewDevice) => {
    if (next === device) return;
    go(next === "desktop" ? getPath() : portalPreviewFrameHref(next, getPath()));
  };

  const playTour = onPlayTour ?? openTour;
  const asWhom = preview.contactId ? preview.contactName : "a new contact";

  return (
    <div className={styles.banner} role="region" aria-label="Portal preview">
      <p className={styles.summary}>
        <Eye className={styles.eye} aria-hidden="true" />
        <span>
          Previewing <strong>{preview.clientName}</strong>
          <span className={styles.asWhom}> as {asWhom}</span>
        </span>
        <span className={styles.readOnly}>Read-only</span>
      </p>

      <div className={styles.controls}>
        <label className={styles.visuallyHidden} htmlFor={selectId}>
          View as
        </label>
        <select
          id={selectId}
          className={styles.select}
          value={preview.contactId ?? NEW_CONTACT}
          onChange={(event) => switchContact(event.target.value)}
        >
          {preview.contacts.map((contact) => (
            <option key={contact.id} value={contact.id}>
              {contact.full_name}
              {contact.is_primary ? " (primary)" : ""}
            </option>
          ))}
          <option value={NEW_CONTACT}>A newly invited contact</option>
        </select>

        <div className={styles.devices} role="group" aria-label="Screen size">
          {DEVICES.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={styles.device}
              aria-pressed={device === id}
              aria-label={label}
              title={label}
              onClick={() => switchDevice(id)}
            >
              <Icon aria-hidden="true" />
            </button>
          ))}
        </div>

        {playTour && (
          <button
            type="button"
            className={styles.action}
            onClick={playTour}
            title="Show the welcome tour a client sees on their first visit"
          >
            <PlayCircle aria-hidden="true" />
            <span className={styles.actionLabel}>Welcome tour</span>
          </button>
        )}

        <a className={styles.exit} href={PORTAL_PREVIEW_EXIT} target="_top">
          <LogOut aria-hidden="true" />
          <span>Exit preview</span>
        </a>
      </div>
    </div>
  );
};

export default PortalPreviewBanner;
