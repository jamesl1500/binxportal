/**
 * route.ts - Portal Project File Download
 *
 * Streams a file the client added to a project back to them. The agency's
 * own files answer 404 here (binx-api's project_files/service.py).
 *
 * @module apps/binx-web/src/app/api/portal/projects/[projectId]/files/[fileId]/route.ts
 * @author Binx Portal
 * @route GET /api/portal/projects/{projectId}/files/{fileId}
 */
import type { NextRequest } from "next/server";

import { apiPath } from "@/lib/file-proxy";
import { streamFile } from "@/lib/file-stream";
import { portalPreviewHeaders } from "@/lib/portal-preview";

interface RouteParams {
  params: Promise<{ projectId: string; fileId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { projectId, fileId } = await params;
  return streamFile(
    req,
    apiPath`/portal/projects/${projectId}/files/${fileId}/download`,
    // In a staff preview, answer as the previewed client.
    await portalPreviewHeaders(),
  );
}
