/**
 * route.ts - Start a portal preview ("View portal as client")
 *
 * Every "View as client" link in the staff app points here (see
 * lib/portal-preview-links.ts::portalPreviewHref). It starts the preview in
 * binx-api — which proves they're staff of the client's agency, settles who
 * it's as, and records it in the agency's activity log — then saves that in
 * the httpOnly preview cookie and redirects into the real portal page. No
 * cookie without the log entry: if binx-api says no, nothing is set.
 * Switching contact or device from the preview banner comes back through
 * here too, and is recorded again.
 *
 * Query: `client` (required), `contact` (a contact id, or "new" for a newly
 * invited contact; default: the primary contact), `to` (a /portal path),
 * `return` (the staff page Exit goes back to), `device` (tablet | phone).
 *
 * @module apps/binx-web/src/app/(portal-preview)/portal/preview/start/route.ts
 * @route GET /portal/preview/start
 */
import { NextResponse, type NextRequest } from "next/server";

import { AuthApiError, getAccessToken } from "@/lib/auth";
import {
  getPortalPreviewState,
  PORTAL_PREVIEW_COOKIE,
  previewCookieOptions,
  serializePreviewCookie,
  startPortalPreview,
} from "@/lib/portal-preview";
import {
  isPreviewDevice,
  isUuid,
  NEW_CONTACT,
  portalPreviewFrameHref,
  safePortalPath,
  safeReturnPath,
} from "@/lib/portal-preview-links";

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const clientId = params.get("client");
  const to = safePortalPath(params.get("to"));
  const back = (path: string) => NextResponse.redirect(new URL(path, req.url));

  // proxy.ts has already refreshed a lapsed access token if it could.
  if (!(await getAccessToken())) {
    return back("/auth/login");
  }
  if (!isUuid(clientId)) {
    return back("/clients");
  }

  const asked = params.get("contact");
  let contactId: string | null;
  try {
    const started = await startPortalPreview(clientId, {
      contactId: isUuid(asked) ? asked : null,
      asNewContact: asked === NEW_CONTACT,
    });
    contactId = started.contact_id ?? null;
  } catch (error) {
    // Not their agency's client (404), or it's on its deletion hold.
    const status = error instanceof AuthApiError ? error.status : 500;
    return back(status === 401 ? "/auth/login" : "/clients");
  }

  // Switching contact or device keeps the original way back.
  const previous = await getPortalPreviewState();
  const returnTo =
    safeReturnPath(params.get("return")) ??
    (previous?.clientId === clientId ? previous.returnTo : null) ??
    `/clients/${clientId}`;

  const device = params.get("device");
  const destination =
    isPreviewDevice(device) && device !== "desktop"
      ? portalPreviewFrameHref(device, to)
      : to;

  const response = back(destination);
  response.cookies.set(
    PORTAL_PREVIEW_COOKIE,
    serializePreviewCookie({ clientId, contactId, returnTo }),
    previewCookieOptions,
  );
  // Never cache a redirect that depends on who's asking.
  response.headers.set("Cache-Control", "no-store");
  return response;
}
