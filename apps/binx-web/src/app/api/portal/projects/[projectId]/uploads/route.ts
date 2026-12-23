/**
 * route.ts - Start a client's upload.
 *
 * @module apps/binx-web/src/app/api/portal/projects/[projectId]/uploads/route.ts
 * @author Binx Portal
 * @route POST /api/portal/projects/{projectId}/uploads
 */
import type { NextRequest } from "next/server";

import { apiPath } from "@/lib/file-proxy";
import { startUpload } from "@/lib/upload-proxy";

interface RouteParams {
  params: Promise<{ projectId: string }>;
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { projectId } = await params;
  return startUpload(req, apiPath`/portal/projects/${projectId}/uploads`);
}
