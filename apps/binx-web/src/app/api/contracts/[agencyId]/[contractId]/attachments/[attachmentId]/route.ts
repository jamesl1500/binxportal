/**
 * route.ts - Contract Attachment (staff)
 *
 * Proxies a contract attachment download for a signed-in agency member.
 *
 * @module apps/binx-web/src/app/api/contracts/[agencyId]/[contractId]/attachments/[attachmentId]/route.ts
 * @route GET /api/contracts/{agencyId}/{contractId}/attachments/{attachmentId}
 */
import axios from "axios";
import { NextRequest, NextResponse } from "next/server";

import { api } from "@/lib/api";
import { extractDetailMessage, getAccessToken } from "@/lib/auth";
import { apiPath, fileResponseHeaders, upstreamErrorBody } from "@/lib/file-proxy";

interface RouteParams {
  params: Promise<{ agencyId: string; contractId: string; attachmentId: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { agencyId, contractId, attachmentId } = await params;
  const accessToken = await getAccessToken();
  if (!accessToken) {
    return NextResponse.json({ message: "Not authenticated" }, { status: 401 });
  }
  try {
    const upstream = await api.get<ArrayBuffer>(apiPath`/agencies/${agencyId}/contracts/${contractId}/attachments/${attachmentId}/download`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      responseType: "arraybuffer",
    });
    return new NextResponse(upstream.data, {
      status: 200,
      headers: fileResponseHeaders(upstream.headers, { fallbackType: "application/octet-stream", defaultDisposition: "attachment" }),
    });
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      const message = extractDetailMessage(upstreamErrorBody(error.response.data), "Unable to download file");
      return NextResponse.json({ message }, { status: error.response.status });
    }
    return NextResponse.json({ message: "Unable to download file" }, { status: 500 });
  }
}
