/**
 * page.tsx - Portal preview device frame
 *
 * The Tablet / Phone sizes of a staff member's "View portal as client"
 * preview: the preview banner above the real portal pages in a same-origin
 * iframe at that device's width, so the portal's own breakpoints (the
 * sidebar becoming a drawer below 900px, and so on) apply exactly as they
 * would on the device. Framing is allowed only for requests that carry the
 * preview cookie — next.config.ts keeps every real client's portal
 * unframeable.
 *
 * Query: `device` (tablet | phone), `path` (the /portal page to show).
 *
 * @module apps/binx-web/src/app/(portal-preview)/portal/preview/page.tsx
 */
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getPortalContext } from "@/lib/portal";
import {
  getPortalPreviewOptions,
  getPortalPreviewState,
} from "@/lib/portal-preview";
import { safePortalPath } from "@/lib/portal-preview-links";
import PortalPreviewFrame from "@/components/portal/PortalPreview/PortalPreviewFrame";

export const metadata: Metadata = {
  title: "Portal preview",
  robots: { index: false, follow: false },
};

interface PortalPreviewFramePageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

const PortalPreviewFramePage = async ({
  searchParams,
}: PortalPreviewFramePageProps) => {
  const query = await searchParams;
  const path = safePortalPath(first(query.path));
  const device = first(query.device) === "tablet" ? "tablet" : "phone";

  const state = await getPortalPreviewState();
  if (!state) {
    // No preview running (it ended, or this link was shared): the page
    // itself, as whoever this is.
    redirect(path);
  }
  const [context, options] = await Promise.all([
    getPortalContext(),
    getPortalPreviewOptions(state.clientId).catch(() => null),
  ]);
  if (!context?.preview) {
    redirect(path);
  }

  return (
    <PortalPreviewFrame
      device={device}
      initialPath={path}
      preview={{
        clientId: context.client.id,
        clientName: context.client.name,
        contactId: context.preview.contact_id ?? null,
        contactName: context.contact.full_name,
        staffName: context.preview.staff_name,
        contacts: options?.contacts ?? [],
      }}
    />
  );
};

export default PortalPreviewFramePage;
