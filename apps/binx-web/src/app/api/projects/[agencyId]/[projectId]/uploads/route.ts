/**
 * route.ts - Start a staff member's upload.
 *
 * @module apps/binx-web/src/app/api/projects/[agencyId]/[projectId]/uploads/route.ts
 * @author Binx Portal
 * @route POST /api/projects/{agencyId}/{projectId}/uploads
 */
import type { NextRequest } from "next/server";

import { apiPath } from "@/lib/file-proxy";
import { startUpload } from "@/lib/upload-proxy";

interface RouteParams {
  params: Promise<{ agencyId: string; projectId: string }>;
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { agencyId, projectId } = await params;
  return startUpload(req, apiPath`/agencies/${agencyId}/projects/${projectId}/uploads`);
}
