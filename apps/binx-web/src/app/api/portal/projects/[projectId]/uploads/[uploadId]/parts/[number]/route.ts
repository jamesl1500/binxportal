/**
 * route.ts - One part of a client's upload, as raw bytes.
 *
 * @module apps/binx-web/src/app/api/portal/projects/[projectId]/uploads/[uploadId]/parts/[number]/route.ts
 * @author Binx Portal
 * @route PUT /api/portal/projects/{projectId}/uploads/{uploadId}/parts/{number}
 */
import type { NextRequest } from "next/server";

import { apiPath } from "@/lib/file-proxy";
import { sendPart } from "@/lib/upload-proxy";

interface RouteParams {
  params: Promise<{ projectId: string; uploadId: string; number: string }>;
}

export async function PUT(req: NextRequest, { params }: RouteParams) {
  const { projectId, uploadId, number } = await params;
  return sendPart(req, apiPath`/portal/projects/${projectId}/uploads/${uploadId}/parts/${number}`);
}
