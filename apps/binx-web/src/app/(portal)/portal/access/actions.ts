/**
 * actions.ts - Portal Account Access
 *
 * The two things a client can say about an account: "I've shared it" and
 * "I've removed your access". The page re-renders either way, since the
 * agency may have changed the item in the meantime.
 *
 * @module apps/binx-web/src/app/(portal)/portal/access/actions.ts
 * @author Binx Portal
 */
"use server";

import { refresh } from "next/cache";

import { AuthApiError } from "@/lib/auth";
import { updatePortalAccess } from "@/lib/portal";

export async function updatePortalAccessAction(
  itemId: string,
  change: "shared" | "removed",
): Promise<{ error?: string }> {
  try {
    await updatePortalAccess(itemId, change);
    refresh();
    return {};
  } catch (error) {
    refresh();
    return {
      error:
        error instanceof AuthApiError
          ? error.message
          : "Unable to update this account",
    };
  }
}
