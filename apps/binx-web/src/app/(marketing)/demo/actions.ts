/**
 * actions.ts - Live demo
 *
 * Counts demo starts and finishes for /admin/funnel: a daily total and where
 * the visitor came from, nothing about them. Never fails the demo.
 *
 * @module apps/binx-web/src/app/(marketing)/demo/actions.ts
 */
"use server";

import { recordDemoEvent } from "@/lib/auth";
import { clientIpHeaders } from "@/lib/client-ip";

export async function recordDemoEventAction(step: "started" | "finished", source?: string): Promise<void> {
  try {
    await recordDemoEvent(step, source, await clientIpHeaders());
  } catch {
    // Counting is best effort.
  }
}
