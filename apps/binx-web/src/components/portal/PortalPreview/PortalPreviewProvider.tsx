/**
 * PortalPreviewProvider.tsx
 *
 * Client-side state for a staff member's "View portal as client" preview,
 * mounted by the (portal) layout only while one is running. Portal
 * components read it with usePortalPreview() to turn their actions off
 * (binx-api refuses a preview's writes anyway — this just says so up front
 * instead of after a click) and the preview banner reads it for the
 * contact switcher.
 *
 * @module apps/binx-web/src/components/portal/PortalPreview/PortalPreviewProvider.tsx
 * @author Binx Portal
 */
"use client";

import { createContext, useContext } from "react";

import { PREVIEW_LOCKED_MESSAGE } from "@/lib/portal-preview-links";

export interface PortalPreviewContactOption {
  id: string;
  full_name: string;
  title: string | null;
  is_primary: boolean;
}

export interface PortalPreviewValue {
  clientId: string;
  clientName: string;
  /** null = as a newly invited contact. */
  contactId: string | null;
  contactName: string;
  staffName: string;
  contacts: PortalPreviewContactOption[];
}

const PortalPreviewContext = createContext<PortalPreviewValue | null>(null);

export const PortalPreviewProvider = ({
  value,
  children,
}: {
  value: PortalPreviewValue | null;
  children: React.ReactNode;
}) => (
  <PortalPreviewContext.Provider value={value}>
    {children}
  </PortalPreviewContext.Provider>
);

/** The running preview, or null for a real client (and outside the portal). */
export function usePortalPreview(): PortalPreviewValue | null {
  return useContext(PortalPreviewContext);
}

/**
 * For an action a client can take: `locked` while previewing, with the
 * reason to show as the control's tooltip. Spread `lockProps` onto a button
 * (it adds `disabled` + `title`), or check `locked` in a handler.
 */
export function usePreviewLock(): {
  locked: boolean;
  reason: string | undefined;
  lockProps: { disabled?: true; title?: string; "data-preview-locked"?: true };
} {
  const locked = usePortalPreview() !== null;
  return locked
    ? {
        locked,
        reason: PREVIEW_LOCKED_MESSAGE,
        lockProps: {
          disabled: true,
          title: PREVIEW_LOCKED_MESSAGE,
          "data-preview-locked": true,
        },
      }
    : { locked, reason: undefined, lockProps: {} };
}
