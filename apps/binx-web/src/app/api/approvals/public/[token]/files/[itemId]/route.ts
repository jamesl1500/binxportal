/**
 * route.ts - Approval Link File
 *
 * Proxies the image or file on a card that's out for review, for whoever has
 * the approval link. The token scopes it to that link's own cards.
 *
 * @module apps/binx-web/src/app/api/approvals/public/[token]/files/[itemId]/route.ts
 * @route GET /api/approvals/public/{token}/files/{itemId}
 */
import axios from "axios";
import { NextRequest, NextResponse } from "next/server";

import { api } from "@/lib/api";
import { apiPath, fileResponseHeaders } from "@/lib/file-proxy";

interface RouteParams {
  params: Promise<{ token: string; itemId: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { token, itemId } = await params;
  try {
    const upstream = await api.get<ArrayBuffer>(apiPath`/approvals/public/${token}/files/${itemId}`, {
      responseType: "arraybuffer",
    });
    return new NextResponse(upstream.data, {
      status: 200,
      headers: fileResponseHeaders(upstream.headers, { fallbackType: "application/octet-stream" }),
    });
  } catch (error) {
    const status = axios.isAxiosError(error) && error.response ? error.response.status : 500;
    return NextResponse.json({ message: "File not available" }, { status });
  }
}
