/**
 * layout.tsx - Client Portal
 *
 * Shell for the client-facing `/portal` area. Guards: an unauthenticated
 * visitor goes to the portal's own login; a signed-in user who isn't a client contact is a
 * staff member and belongs on `/dashboard`. Everyone else gets the portal
 * chrome — a branded sidebar with live badges (see PortalSidebar) — plus the
 * client onboarding layer: the first-visit welcome tour and the state the
 * home page's getting-started checklist reads (PortalOnboardingProvider).
 *
 * The badge lists are the same `cache()`-wrapped fetches the pages below
 * use, so a page that also needs them doesn't pay for a second request. A
 * failed badge fetch just means no badge — never a broken shell.
 *
 * A staff member's "View portal as client" preview (lib/portal-preview.ts)
 * renders this same shell: binx-api answers every read as the previewed
 * client and contact, so the layout only adds the preview banner and keeps
 * what's personal to the signed-in user out of it — their tutorial
 * progress (the contact's is shown, and nothing is saved), the feedback
 * pulse, feedback itself, and Sign out (Exit preview instead).
 *
 * @module apps/binx-web/src/app/(portal)/layout.tsx
 * @author Binx Portal
 */
import React from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Toaster } from "sonner";

import { getCurrentUser } from "@/lib/auth";
import { getDuePulse } from "@/lib/feedback";
import {
  getPortalAccess,
  getPortalContext,
  getPortalConversations,
  getPortalInvoices,
  getPortalMeetings,
  getPortalPendingKickoffs,
  getPortalProposals,
  hasPortalAccessEnded,
} from "@/lib/portal";
import { buildBadges, firstName, PORTAL_TOUR_ID } from "@/lib/portal-insights";
import { getTutorialProgress } from "@/lib/users";
import {
  getPortalPreviewOptions,
  getPortalPreviewState,
} from "@/lib/portal-preview";
import { PREVIEW_LOCKED_MESSAGE } from "@/lib/portal-preview-links";
import FeedbackProvider from "@/components/feedback/FeedbackProvider/FeedbackProvider";
import FeedbackPulse from "@/components/feedback/FeedbackPulse/FeedbackPulse";
import PortalBrandVars from "@/components/portal/PortalBrandVars/PortalBrandVars";
import PortalKickoffInvite from "@/components/portal/PortalKickoffInvite/PortalKickoffInvite";
import PortalOnboardingProvider from "@/components/portal/PortalOnboardingProvider/PortalOnboardingProvider";
import PortalPreviewBanner from "@/components/portal/PortalPreview/PortalPreviewBanner";
import {
  PortalPreviewProvider,
  type PortalPreviewValue,
} from "@/components/portal/PortalPreview/PortalPreviewProvider";
import UploadTray from "@/components/files/UploadTray/UploadTray";
import PortalSidebar from "@/components/portal/PortalSidebar/PortalSidebar";
import PortalWelcomeTour from "@/components/portal/PortalWelcomeTour/PortalWelcomeTour";

import styles from "./layout.module.scss";

/**
 * Tab titles carry the agency's name ("Invoices · Foundry Frame"), like the
 * rest of the portal's branding. getPortalContext is cache()-wrapped and the
 * layout below reads it anyway, so this costs no extra request.
 */
export async function generateMetadata(): Promise<Metadata> {
  const context = await getPortalContext().catch(() => null);
  const brand = context?.agency.name ?? "Binx";
  return {
    // Every portal page sets its own title; the default is only a fallback.
    title: { default: "Client portal", template: `%s · ${brand}` },
    robots: { index: false, follow: false },
  };
}

const PortalLayout = async ({ children }: { children: React.ReactNode }) => {
  // None of the badge/tour data depends on the portal context, so it all
  // starts in parallel with the auth + context checks — one round trip to
  // binx-api instead of three. Every fetch has its own fallback, so a
  // request redirected below never leaves an unhandled rejection.
  const portalContext = getPortalContext();
  portalContext.catch(() => undefined);
  // The cookie is read up front only to skip fetches that are the signed-in
  // user's own; whether this really is a preview is binx-api's answer
  // (context.preview) below.
  const previewState = await getPortalPreviewState();
  const shellData = Promise.all([
    getPortalConversations().catch(() => []),
    getPortalInvoices().catch(() => []),
    getPortalProposals().catch(() => []),
    getPortalMeetings().catch(() => []),
    getPortalPendingKickoffs().catch(() => []),
    getPortalAccess().catch(() => []),
    // Default to "tour already seen" on failure — better to skip a tour than
    // to pop it on every page load while the API is unhappy. A preview uses
    // the contact's progress instead (from the context below).
    previewState
      ? null
      : getTutorialProgress().catch(() => ({
          tour_completed: true,
          dismissed_popups: [PORTAL_TOUR_ID],
        })),
    previewState ? null : getDuePulse().catch(() => null),
    previewState
      ? getPortalPreviewOptions(previewState.clientId).catch(() => null)
      : null,
  ]);

  const user = await getCurrentUser();
  if (!user) {
    redirect("/portal/login");
  }

  const context = await portalContext;
  if (!context) {
    redirect((await hasPortalAccessEnded()) ? "/portal-access-ended" : "/dashboard");
  }

  const [
    conversations,
    invoices,
    proposals,
    meetings,
    pendingKickoffs,
    access,
    ownTutorialProgress,
    pulseKey,
    previewOptions,
  ] = await shellData;

  const preview: PortalPreviewValue | null = context.preview
    ? {
        clientId: context.client.id,
        clientName: context.client.name,
        contactId: context.preview.contact_id ?? null,
        contactName: context.contact.full_name,
        staffName: context.preview.staff_name,
        contacts: previewOptions?.contacts ?? [],
      }
    : null;
  // In a preview: the contact's own onboarding state (so the home checklist
  // is theirs). The tour doesn't open by itself — the banner replays it.
  const tutorialProgress = context.preview
    ? {
        tour_completed: true,
        dismissed_popups: context.preview.dismissed_popups,
      }
    : (ownTutorialProgress ?? {
        tour_completed: true,
        dismissed_popups: [PORTAL_TOUR_ID],
      });
  const contactName = context.contact.full_name;
  const badges = buildBadges({
    access,
    conversations,
    invoices,
    proposals,
    meetings,
    now: new Date(),
  });

  // A client's own branding overrides the agency's; unset falls back to the
  // agency's own AgencyProfile brand_color/logo, then the app default — see
  // client_portal/service.py::portal_client_read / portal_logo_path.
  const primaryColor =
    context.client.primary_color ?? context.agency.brand_color ?? undefined;
  const accentColor = context.client.accent_color ?? undefined;
  const hasLogo = context.client.has_logo || context.agency.has_logo;
  const logoVersion =
    (context.client.has_logo
      ? context.client.logo_version
      : context.agency.logo_version) ?? null;
  const logoSrc = hasLogo
    ? `/api/portal/logo${logoVersion ? `?v=${encodeURIComponent(logoVersion)}` : ""}`
    : null;

  const shell = (
    <PortalOnboardingProvider
      initialProgress={tutorialProgress}
      persist={!preview}
      autoOpenTour={!preview}
    >
      <FeedbackProvider
        surface="portal"
        agencyName={context.agency.name}
        disabledReason={preview ? PREVIEW_LOCKED_MESSAGE : undefined}
      >
        {preview && (
          <PortalPreviewBanner preview={preview} mode="page" device="desktop" />
        )}
        <div
          className={styles.root}
          style={
            {
              "--portal-primary": primaryColor,
              "--portal-accent": accentColor,
            } as React.CSSProperties
          }
        >
          <PortalBrandVars primary={primaryColor} accent={accentColor} />
          <PortalSidebar
            agencyName={context.agency.name}
            clientName={context.client.name}
            contactName={contactName}
            contactDetail={
              context.contact.title ||
              context.contact.email ||
              (preview ? "Newly invited contact" : null)
            }
            logoSrc={logoSrc}
            badges={badges}
            isPreview={!!preview}
          />
          <main className={styles.main}>
            <div className={styles.content}>{children}</div>
          </main>
          <PortalWelcomeTour
            agencyName={context.agency.name}
            clientName={context.client.name}
            contactFirstName={firstName(contactName)}
            logoSrc={logoSrc}
          />
          {/* Waits for the welcome tour above to close before it opens. */}
          <PortalKickoffInvite
            kickoffs={pendingKickoffs}
            agencyName={context.agency.name}
            contactFirstName={firstName(contactName)}
            logoSrc={logoSrc}
          />
          {!preview && <FeedbackPulse pulseKey={pulseKey} />}
          <UploadTray />
          <Toaster position="bottom-right" richColors />
        </div>
      </FeedbackProvider>
    </PortalOnboardingProvider>
  );

  return (
    <PortalPreviewProvider value={preview}>
      {preview ? <div className={styles.previewShell}>{shell}</div> : shell}
    </PortalPreviewProvider>
  );
};

export default PortalLayout;
