/**
 * route.ts - Contract Attachment (share link)
 *
 * Proxies a contract attachment for the share link recipient. The token alone scopes it.
 *
 * @module apps/binx-web/src/app/api/contracts/public/[token]/attachments/[attachmentId]/route.ts
 * @route GET /api/contracts/public/{token}/attachments/{attachmentId}
 */
import axios from "axios";
import { NextRequest, NextResponse } from "next/server";

import { api } from "@/lib/api";
import { extractDetailMessage } from "@/lib/auth";
import { apiPath, fileResponseHeaders, upstreamErrorBody } from "@/lib/file-proxy";

interface RouteParams {
  params: Promise<{ token: string; attachmentId: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { token, attachmentId } = await params;
  try {
    const upstream = await api.get<ArrayBuffer>(apiPath`/contracts/public/${token}/attachments/${attachmentId}`, {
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
