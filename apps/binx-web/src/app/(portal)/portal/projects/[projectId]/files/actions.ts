/**
 * actions.ts - Portal Project Files
 *
 * Uploading isn't here: it goes through route handlers so it can carry on in
 * the background (lib/uploads.ts).
 *
 * @module apps/binx-web/src/app/(portal)/portal/projects/[projectId]/files/actions.ts
 * @author Binx Portal
 */
"use server";

import { refresh } from "next/cache";

import { AuthApiError } from "@/lib/auth";
import { deletePortalFile } from "@/lib/portal";

/** After uploads finish, so the page lists them itself. */
export async function refreshPortalFilesAction(): Promise<void> {
  refresh();
}

export async function deletePortalFileAction(
  projectId: string,
  fileId: string,
): Promise<{ error?: string }> {
  try {
    await deletePortalFile(projectId, fileId);
    refresh();
    return {};
  } catch (error) {
    return {
      error:
        error instanceof AuthApiError
          ? error.message
          : "Unable to remove the file",
    };
  }
}
