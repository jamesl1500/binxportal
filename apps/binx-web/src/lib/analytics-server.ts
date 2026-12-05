/**
 * analytics-server.ts
 *
 * Lets a server action report that something really happened (an account was
 * created, a proposal was sent). The event rides to the browser in a
 * short-lived cookie, which survives the redirect many actions end with, and
 * components/analytics/Analytics.tsx sends and clears it.
 *
 * Parameters must be plain labels such as a plan name, never anything a
 * person typed.
 *
 * @module apps/binx-web/src/lib/analytics-server.ts
 */
import { cookies } from "next/headers";

import { EVENT_COOKIE, gaMeasurementId, parseQueuedEvents } from "@/lib/analytics";

export async function queueAnalyticsEvent(name: string, params?: Record<string, string>): Promise<void> {
  if (!gaMeasurementId()) return;
  try {
    const store = await cookies();
    const queued = parseQueuedEvents(store.get(EVENT_COOKIE)?.value ?? "[]");
    store.set(EVENT_COOKIE, JSON.stringify([...queued, { name, params }].slice(-10)), {
      path: "/",
      maxAge: 300,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      httpOnly: false,
    });
  } catch {
    // Analytics must never fail the action it is reporting on.
  }
}
