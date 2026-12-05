/**
 * contracts-client.ts
 *
 * Client-safe slice of the contracts data layer: just the status display
 * label. Kept out of `lib/contracts.ts` so Client Components (the table)
 * can import it without dragging in `next/headers` via `lib/auth.ts` —
 * same reasoning as `lib/proposals-client.ts`.
 *
 * @module apps/binx-web/src/lib/contracts-client.ts
 * @author Binx Portal
 */

/** Keep in sync with binx-api's contracts/service.py display_status(). */
export function contractStatusLabel(status: string): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "sent":
      return "Sent";
    case "viewed":
      return "Viewed";
    case "awaiting_countersign":
      return "Awaiting countersignature";
    case "signed":
      return "Signed";
    case "declined":
      return "Declined";
    case "expired":
      return "Expired";
    default:
      return status;
  }
}
