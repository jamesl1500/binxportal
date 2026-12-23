/**
 * route.ts - Finish a client's upload once every part is in (POST),
 * or drop it (DELETE).
 *
 * @module apps/binx-web/src/app/api/portal/projects/[projectId]/uploads/[uploadId]/route.ts
 * @author Binx Portal
 * @route POST|DELETE /api/portal/projects/{projectId}/uploads/{uploadId}
 */
import type { NextRequest } from "next/server";

import { apiPath } from "@/lib/file-proxy";
import { cancelUpload, finishUpload } from "@/lib/upload-proxy";

interface RouteParams {
  params: Promise<{ projectId: string; uploadId: string }>;
}

export async function POST(_req: NextRequest, { params }: RouteParams) {
  const { projectId, uploadId } = await params;
  return finishUpload(apiPath`/portal/projects/${projectId}/uploads/${uploadId}`);
}

export async function DELETE(_req: NextRequest, { params }: RouteParams) {
  const { projectId, uploadId } = await params;
  return cancelUpload(apiPath`/portal/projects/${projectId}/uploads/${uploadId}`);
}
