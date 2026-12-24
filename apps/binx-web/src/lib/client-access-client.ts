/**
 * client-access-client.ts
 *
 * Client-safe types and wording for the accounts a client shares with the
 * agency, used by both the staff page and the portal. No `next/headers`, so
 * Client Components can import it. Requests live in `lib/client-access.ts`
 * (staff) and `lib/portal.ts` (client).
 *
 * @module apps/binx-web/src/lib/client-access-client.ts
 * @author Binx Portal
 */
import type { Schemas } from "@/lib/api-types";

export type AccessPlatform = Schemas["AccessPlatformRead"];
export type AccessItem = Schemas["AccessItemRead"];
export type AccessItemInput = Schemas["AccessItemInput"];
export type AccessItemUpdate = Schemas["AccessItemUpdate"];
export type PortalAccessItem = Schemas["PortalAccessItemRead"];
export type AccessStatus = AccessItem["status"];

/** Staff-side wording; the client's page has its own. */
export const ACCESS_STATUS_LABELS: Record<AccessStatus, string> = {
  requested: "Waiting on client",
  shared: "Ready to check",
  confirmed: "Working",
  removing: "Being removed",
  removed: "Removed",
};

export const needsClient = (item: { status: AccessStatus }): boolean =>
  item.status === "requested" || item.status === "removing";

export const isShared = (item: { status: AccessStatus }): boolean =>
  item.status === "shared" || item.status === "confirmed";

/** "Google Ads (Northwind Labs)" */
export const accessLabel = (item: {
  name: string;
  account: string | null;
}): string => (item.account ? `${item.name} (${item.account})` : item.name);

/** "Jan 22, 2027" in the viewer's timezone: render it through LocalTime. */
export const accessDay = (iso: string): string =>
  new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
