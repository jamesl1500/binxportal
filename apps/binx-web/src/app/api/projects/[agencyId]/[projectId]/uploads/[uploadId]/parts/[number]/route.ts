/**
 * route.ts - One part of a staff member's upload, as raw bytes.
 *
 * @module apps/binx-web/src/app/api/projects/[agencyId]/[projectId]/uploads/[uploadId]/parts/[number]/route.ts
 * @author Binx Portal
 * @route PUT /api/projects/{agencyId}/{projectId}/uploads/{uploadId}/parts/{number}
 */
import type { NextRequest } from "next/server";

import { apiPath } from "@/lib/file-proxy";
import { sendPart } from "@/lib/upload-proxy";

interface RouteParams {
  params: Promise<{ agencyId: string; projectId: string; uploadId: string; number: string }>;
}

export async function PUT(req: NextRequest, { params }: RouteParams) {
  const { agencyId, projectId, uploadId, number } = await params;
  return sendPart(req, apiPath`/agencies/${agencyId}/projects/${projectId}/uploads/${uploadId}/parts/${number}`);
}
