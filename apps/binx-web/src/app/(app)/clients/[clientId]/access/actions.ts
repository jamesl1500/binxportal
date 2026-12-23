/**
 * actions.ts - Client Access (staff)
 *
 * Server actions for a client's Access tab. Each one re-renders the page in
 * the same response, also after an error: the client may have changed the
 * item in the meantime, and the list should show that.
 *
 * @module apps/binx-web/src/app/(app)/clients/[clientId]/access/actions.ts
 * @author Binx Portal
 */
"use server";

import { refresh } from "next/cache";

import { AuthApiError } from "@/lib/auth";
import {
  confirmClientAccess,
  deleteClientAccess,
  markClientAccessRemoved,
  remindClientAccess,
  requestClientAccess,
  requestClientAccessRemoval,
  sendBackClientAccess,
  updateClientAccess,
} from "@/lib/client-access";
import type {
  AccessItemInput,
  AccessItemUpdate,
} from "@/lib/client-access-client";

export interface AccessActionResult {
  error?: string;
}

async function run(
  change: () => Promise<unknown>,
  fallback: string,
): Promise<AccessActionResult> {
  try {
    await change();
    refresh();
    return {};
  } catch (error) {
    refresh();
    return { error: error instanceof AuthApiError ? error.message : fallback };
  }
}

export async function requestAccessAction(
  agencyId: string,
  clientId: string,
  items: AccessItemInput[],
): Promise<AccessActionResult> {
  return run(
    () => requestClientAccess(agencyId, clientId, items),
    "Unable to send the request",
  );
}

export async function updateAccessAction(
  agencyId: string,
  clientId: string,
  itemId: string,
  input: AccessItemUpdate,
): Promise<AccessActionResult> {
  return run(
    () => updateClientAccess(agencyId, clientId, itemId, input),
    "Unable to save these details",
  );
}

export async function confirmAccessAction(
  agencyId: string,
  clientId: string,
  itemId: string,
): Promise<AccessActionResult> {
  return run(
    () => confirmClientAccess(agencyId, clientId, itemId),
    "Unable to confirm this access",
  );
}

export async function sendBackAccessAction(
  agencyId: string,
  clientId: string,
  itemId: string,
  note: string,
): Promise<AccessActionResult> {
  return run(
    () => sendBackClientAccess(agencyId, clientId, itemId, note),
    "Unable to send this back",
  );
}

export async function remindAccessAction(
  agencyId: string,
  clientId: string,
): Promise<AccessActionResult> {
  return run(
    () => remindClientAccess(agencyId, clientId),
    "Unable to send the reminder",
  );
}

export async function requestRemovalAction(
  agencyId: string,
  clientId: string,
  itemIds: string[],
): Promise<AccessActionResult> {
  return run(
    () => requestClientAccessRemoval(agencyId, clientId, itemIds),
    "Unable to ask for this",
  );
}

export async function markRemovedAction(
  agencyId: string,
  clientId: string,
  itemId: string,
): Promise<AccessActionResult> {
  return run(
    () => markClientAccessRemoved(agencyId, clientId, itemId),
    "Unable to mark this as removed",
  );
}

export async function deleteAccessAction(
  agencyId: string,
  clientId: string,
  itemId: string,
): Promise<AccessActionResult> {
  return run(
    () => deleteClientAccess(agencyId, clientId, itemId),
    "Unable to delete this",
  );
}
