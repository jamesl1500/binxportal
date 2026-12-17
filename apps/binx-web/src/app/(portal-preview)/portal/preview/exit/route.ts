/**
 * route.ts - End a portal preview
 *
 * The preview banner's Exit (and lib/portal.ts when binx-api stops serving
 * a preview): clears the preview cookie and goes back to the staff page the
 * preview started from — the client's page by default, else the dashboard.
 *
 * @module apps/binx-web/src/app/(portal-preview)/portal/preview/exit/route.ts
 * @route GET /portal/preview/exit
 */
import { NextResponse, type NextRequest } from "next/server";

import {
  getPortalPreviewState,
  PORTAL_PREVIEW_COOKIE,
  previewCookieOptions,
} from "@/lib/portal-preview";

export async function GET(req: NextRequest) {
  const state = await getPortalPreviewState();
  const destination =
    state?.returnTo ?? (state ? `/clients/${state.clientId}` : "/dashboard");

  const response = NextResponse.redirect(new URL(destination, req.url));
  response.cookies.set(PORTAL_PREVIEW_COOKIE, "", {
    ...previewCookieOptions,
    maxAge: 0,
  });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
