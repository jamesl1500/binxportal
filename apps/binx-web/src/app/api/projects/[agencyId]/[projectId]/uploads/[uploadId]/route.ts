/**
 * route.ts - Finish a staff member's upload once every part is in (POST),
 * or drop it (DELETE).
 *
 * @module apps/binx-web/src/app/api/projects/[agencyId]/[projectId]/uploads/[uploadId]/route.ts
 * @author Binx Portal
 * @route POST|DELETE /api/projects/{agencyId}/{projectId}/uploads/{uploadId}
 */
import type { NextRequest } from "next/server";

import { apiPath } from "@/lib/file-proxy";
import { cancelUpload, finishUpload } from "@/lib/upload-proxy";

interface RouteParams {
  params: Promise<{ agencyId: string; projectId: string; uploadId: string }>;
}

export async function POST(_req: NextRequest, { params }: RouteParams) {
  const { agencyId, projectId, uploadId } = await params;
  return finishUpload(apiPath`/agencies/${agencyId}/projects/${projectId}/uploads/${uploadId}`);
}

export async function DELETE(_req: NextRequest, { params }: RouteParams) {
  const { agencyId, projectId, uploadId } = await params;
  return cancelUpload(apiPath`/agencies/${agencyId}/projects/${projectId}/uploads/${uploadId}`);
}
