/**
 * route.ts - Project File Download
 *
 * Streams a project file's bytes from binx-api. Downloads can't hit binx-api
 * directly from the browser — there's no bearer token to send there, only
 * this app's own httpOnly session cookie, which this route reads.
 *
 * @module apps/binx-web/src/app/api/projects/[agencyId]/[projectId]/files/[fileId]/route.ts
 * @author Binx Portal
 * @route GET /api/projects/{agencyId}/{projectId}/files/{fileId}
 */
import type { NextRequest } from "next/server";

import { apiPath } from "@/lib/file-proxy";
import { streamFile } from "@/lib/file-stream";

interface RouteParams {
  params: Promise<{ agencyId: string; projectId: string; fileId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { agencyId, projectId, fileId } = await params;
  return streamFile(
    req,
    apiPath`/agencies/${agencyId}/projects/${projectId}/files/${fileId}/download`,
  );
}
