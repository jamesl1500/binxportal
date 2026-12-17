/**
 * portal-preview.ts
 *
 * Server-only half of "View portal as client" (links and path checks live
 * in lib/portal-preview-links.ts). A staff member's preview is an httpOnly
 * cookie naming the client and contact; while it's set, every `/portal/*`
 * call to binx-api carries the `X-Binx-Portal-Preview` header built from it.
 * binx-api decides everything else: that the caller is staff of that
 * client's agency (404 if not), whose view to answer with, and that nothing
 * may be written — see client_portal/dependencies.py. So the cookie is only
 * a hint: forging one grants nothing.
 *
 * @module apps/binx-web/src/lib/portal-preview.ts
 * @author Binx Portal
 */
import axios from "axios";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { api } from "@/lib/api";
import type { Schemas } from "@/lib/api-types";
import { AuthApiError, extractDetailMessage, getAccessToken } from "@/lib/auth";
import { isUuid, safeReturnPath } from "@/lib/portal-preview-links";

export const PORTAL_PREVIEW_COOKIE = "binx_portal_preview";
export const PORTAL_PREVIEW_HEADER = "X-Binx-Portal-Preview";
/** A working session's worth; Exit clears it sooner. */
export const PORTAL_PREVIEW_MAX_AGE = 8 * 60 * 60;

export type PortalPreviewOptions = Schemas["PortalPreviewOptionsRead"];
export type PortalPreviewContact = Schemas["PortalPreviewContactRead"];
export type PortalPreviewStarted = Schemas["PortalPreviewStartRead"];

export interface PortalPreviewState {
  clientId: string;
  /** null = as a newly invited contact. */
  contactId: string | null;
  /** The staff page Exit returns to. */
  returnTo: string | null;
}

export function parsePreviewCookie(
  raw: string | undefined,
): PortalPreviewState | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const { clientId, contactId, returnTo } = value as Record<string, unknown>;
    if (!isUuid(clientId)) return null;
    if (contactId !== null && !isUuid(contactId)) return null;
    return {
      clientId,
      contactId,
      returnTo: typeof returnTo === "string" ? safeReturnPath(returnTo) : null,
    };
  } catch {
    return null;
  }
}

export function serializePreviewCookie(state: PortalPreviewState): string {
  return JSON.stringify(state);
}

/** The header value binx-api expects: "<client>" or "<client>:<contact>". */
export function previewHeaderValue(state: PortalPreviewState): string {
  return state.contactId
    ? `${state.clientId}:${state.contactId}`
    : state.clientId;
}

export const previewCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: PORTAL_PREVIEW_MAX_AGE,
};

/**
 * A redirect to a path on this site, for the preview routes. The Location is
 * relative on purpose: behind the proxy, `req.url` carries the server's own
 * bind address (`0.0.0.0:3000` in the standalone build), not the public
 * host, so an absolute URL built from it sends people nowhere. The browser
 * resolves a relative Location against the page it's actually on, and no
 * Host header can steer it. Callers pass only checked same-site paths.
 */
export function previewRedirect(path: string): NextResponse {
  return new NextResponse(null, {
    status: 307,
    // Never cached: where it goes depends on who's asking.
    headers: { Location: path, "Cache-Control": "no-store" },
  });
}

/** This request's preview, or null when it isn't one. */
export async function getPortalPreviewState(): Promise<PortalPreviewState | null> {
  const store = await cookies();
  return parsePreviewCookie(store.get(PORTAL_PREVIEW_COOKIE)?.value);
}

/** The preview header to add to a `/portal/*` call — empty outside a preview. */
export async function portalPreviewHeaders(): Promise<Record<string, string>> {
  const state = await getPortalPreviewState();
  return state ? { [PORTAL_PREVIEW_HEADER]: previewHeaderValue(state) } : {};
}

/**
 * Headers for the `/api/portal/*` file proxies (logo, avatars, images): the
 * signed-in user's token plus the preview header. null when signed out.
 */
export async function portalProxyHeaders(): Promise<Record<
  string,
  string
> | null> {
  const accessToken = await getAccessToken();
  if (!accessToken) return null;
  return {
    Authorization: `Bearer ${accessToken}`,
    ...(await portalPreviewHeaders()),
  };
}

/**
 * Who a staff member can preview a client's portal as. Throws AuthApiError
 * (404 when they aren't staff of that client's agency).
 */
export async function getPortalPreviewOptions(
  clientId: string,
): Promise<PortalPreviewOptions> {
  const accessToken = await getAccessToken();
  if (!accessToken) throw new AuthApiError("Not authenticated", 401);
  try {
    const { data } = await api.get<PortalPreviewOptions>(
      `/portal/preview/clients/${clientId}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    return data;
  } catch (error) {
    previewError(error);
  }
}

/**
 * Starts (or switches) a preview: binx-api settles who it's as — `contactId`
 * if it's this client's, none for `asNewContact`, else the default contact —
 * and records it in the agency's activity log. Throws AuthApiError (404
 * when they aren't staff of that client's agency).
 */
export async function startPortalPreview(
  clientId: string,
  choice: { contactId?: string | null; asNewContact?: boolean },
): Promise<PortalPreviewStarted> {
  const accessToken = await getAccessToken();
  if (!accessToken) throw new AuthApiError("Not authenticated", 401);
  try {
    const { data } = await api.post<PortalPreviewStarted>(
      `/portal/preview/clients/${clientId}/start`,
      {
        contact_id: choice.contactId ?? null,
        as_new_contact: choice.asNewContact ?? false,
      },
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    return data;
  } catch (error) {
    previewError(error);
  }
}

function previewError(error: unknown): never {
  if (axios.isAxiosError(error) && error.response) {
    throw new AuthApiError(
      extractDetailMessage(error.response.data, "Unable to preview this portal"),
      error.response.status,
    );
  }
  throw error;
}
