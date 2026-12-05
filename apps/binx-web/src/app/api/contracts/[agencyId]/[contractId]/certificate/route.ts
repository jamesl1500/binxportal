/**
 * route.ts - Signed Contract PDF (staff)
 *
 * Proxies the signed-record PDF for a signed contract to a signed-in agency member.
 *
 * @module apps/binx-web/src/app/api/contracts/[agencyId]/[contractId]/certificate/route.ts
 * @route GET /api/contracts/{agencyId}/{contractId}/certificate
 */
import axios from "axios";
import { NextRequest, NextResponse } from "next/server";

import { api } from "@/lib/api";
import { extractDetailMessage, getAccessToken } from "@/lib/auth";
import { apiPath, fileResponseHeaders, upstreamErrorBody } from "@/lib/file-proxy";

interface RouteParams {
  params: Promise<{ agencyId: string; contractId: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { agencyId, contractId } = await params;
  const accessToken = await getAccessToken();
  if (!accessToken) {
    return NextResponse.json({ message: "Not authenticated" }, { status: 401 });
  }
  try {
    const upstream = await api.get<ArrayBuffer>(apiPath`/agencies/${agencyId}/contracts/${contractId}/certificate.pdf`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      responseType: "arraybuffer",
    });
    return new NextResponse(upstream.data, {
      status: 200,
      headers: fileResponseHeaders(upstream.headers, { fallbackType: "application/pdf", defaultDisposition: "attachment" }),
    });
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      const message = extractDetailMessage(upstreamErrorBody(error.response.data), "Unable to download the PDF");
      return NextResponse.json({ message }, { status: error.response.status });
    }
    return NextResponse.json({ message: "Unable to download the PDF" }, { status: 500 });
  }
}
