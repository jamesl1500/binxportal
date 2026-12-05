"use server";

import { refresh } from "next/cache";
import { cookies } from "next/headers";

import { setupDismissedCookie } from "@/lib/setup-checklist";

/** Hides the setup checklist for this agency in this browser. */
export async function dismissSetupChecklistAction(agencyId: string): Promise<void> {
  (await cookies()).set(setupDismissedCookie(agencyId), "1", {
    maxAge: 60 * 60 * 24 * 365,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  });
  refresh();
}
