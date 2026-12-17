/**
 * portal-preview-links.ts
 *
 * The pure, client-safe half of "View portal as client": building links
 * into a staff preview of a client's portal, and the path checks the
 * preview routes use so they can never be turned into an open redirect. The
 * server half (the cookie, the API header) is lib/portal-preview.ts.
 *
 * A preview starts at `/portal/preview/start`, which checks the staff
 * member may see that client, sets an httpOnly cookie and redirects into the
 * real portal pages; `/portal/preview/exit` clears it and goes back.
 *
 * @module apps/binx-web/src/lib/portal-preview-links.ts
 * @author Binx Portal
 */

export const PORTAL_PREVIEW_START = "/portal/preview/start";
export const PORTAL_PREVIEW_EXIT = "/portal/preview/exit";
/** The device-size frame page (phone / tablet). */
export const PORTAL_PREVIEW_FRAME = "/portal/preview";

/**
 * What a preview says when someone tries to act — the same words binx-api
 * answers a preview's writes with (client_portal/dependencies.py).
 */
export const PREVIEW_LOCKED_MESSAGE =
  "You're previewing the portal, so this is turned off. Your client can do it when they sign in.";

/** `contact` value meaning "as a newly invited contact". */
export const NEW_CONTACT = "new";

export type PreviewDevice = "desktop" | "tablet" | "phone";

/** Frame widths for the smaller devices — a common phone and a portrait tablet. */
export const DEVICE_WIDTHS: Record<
  Exclude<PreviewDevice, "desktop">,
  number
> = {
  tablet: 820,
  phone: 390,
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function isPreviewDevice(value: unknown): value is PreviewDevice {
  return value === "desktop" || value === "tablet" || value === "phone";
}

/**
 * A portal page to land on: `/portal` or below it, same-origin, and never
 * the preview routes themselves. Anything else becomes the portal home.
 */
export function safePortalPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/portal") || value.startsWith("//")) {
    return "/portal";
  }
  // "/portalfoo" isn't the portal; "/portal?x" and "/portal/x" are.
  const rest = value.slice("/portal".length);
  if (rest !== "" && !/^[/?#]/.test(rest)) return "/portal";
  if (value.includes("\\")) return "/portal";
  if (
    value === PORTAL_PREVIEW_FRAME ||
    value.startsWith(`${PORTAL_PREVIEW_FRAME}/`) ||
    value.startsWith(`${PORTAL_PREVIEW_FRAME}?`)
  ) {
    return "/portal";
  }
  return value;
}

/**
 * Where Exit goes: a staff page on this site (a same-origin path outside
 * the portal), or null when `value` isn't one.
 */
export function safeReturnPath(
  value: string | null | undefined,
): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return null;
  if (value.includes("\\")) return null;
  if (value === "/portal" || /^\/portal[/?#]/.test(value)) return null;
  return value;
}

export interface PreviewStartOptions {
  clientId: string;
  /** A contact id, NEW_CONTACT, or omitted for the default (primary) contact. */
  contactId?: string | null;
  /** The portal page to open — `/portal` when omitted. */
  to?: string;
  /** The staff page Exit returns to — the client's page when omitted. */
  returnTo?: string;
  device?: PreviewDevice;
}

/** The link that starts (or switches) a preview. */
export function portalPreviewHref({
  clientId,
  contactId,
  to,
  returnTo,
  device,
}: PreviewStartOptions): string {
  const params = new URLSearchParams({ client: clientId });
  if (contactId) params.set("contact", contactId);
  if (to) params.set("to", to);
  if (returnTo) params.set("return", returnTo);
  if (device && device !== "desktop") params.set("device", device);
  return `${PORTAL_PREVIEW_START}?${params.toString()}`;
}

/** The device frame page showing `path` at a device's width. */
export function portalPreviewFrameHref(
  device: Exclude<PreviewDevice, "desktop">,
  path: string,
): string {
  const params = new URLSearchParams({
    device,
    path: safePortalPath(path),
  });
  return `${PORTAL_PREVIEW_FRAME}?${params.toString()}`;
}
