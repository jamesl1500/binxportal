/**
 * upload-proxy.ts - Passes the steps of an upload on to binx-api with the
 * person's session: start, each part, then finish or cancel. The staff and
 * portal routes differ only in the binx-api path they give. Route handlers
 * rather than server actions: those run one at a time and hold up navigation,
 * and an upload carries on while people use the rest of the app. Server-only.
 *
 * @module apps/binx-web/src/lib/upload-proxy.ts
 */
import axios from "axios";
import { NextResponse, type NextRequest } from "next/server";

import { api } from "@/lib/api";
import { extractDetailMessage, getAccessToken } from "@/lib/auth";
import { portalPreviewHeaders } from "@/lib/portal-preview";

async function passOn(
  method: "POST" | "PUT" | "DELETE",
  path: string,
  body?: { data: unknown; contentType: string },
): Promise<NextResponse> {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    return NextResponse.json(
      { message: "You've been signed out. Sign in again to finish uploading." },
      { status: 401 },
    );
  }
  try {
    const { data, status } = await api.request({
      method,
      url: path,
      data: body?.data,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        // Only the portal reads this: binx-api refuses uploads in a preview.
        ...(await portalPreviewHeaders()),
        ...(body ? { "Content-Type": body.contentType } : {}),
      },
    });
    return status === 204
      ? new NextResponse(null, { status })
      : NextResponse.json(data, { status });
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      return NextResponse.json(
        {
          message: extractDetailMessage(
            error.response.data,
            "Unable to upload the file",
          ),
        },
        { status: error.response.status },
      );
    }
    return NextResponse.json(
      { message: "Unable to upload the file" },
      { status: 502 },
    );
  }
}

// binx-api's PART_BYTES (core/storage.py). Next cuts bodies off at 10MB.
const MAX_PART_BYTES = 8 * 1024 * 1024;

// Every `path` below is built with `apiPath`, so its values are encoded.

/** Answers with the upload's id and part size. */
export async function startUpload(req: NextRequest, path: string) {
  const data = await req.json().catch(() => null);
  if (!data) {
    return NextResponse.json({ message: "Invalid request" }, { status: 400 });
  }
  return passOn("POST", path, { data, contentType: "application/json" });
}

export async function sendPart(req: NextRequest, path: string) {
  const length = Number(req.headers.get("content-length"));
  if (!(length > 0 && length <= MAX_PART_BYTES)) {
    return NextResponse.json({ message: "That part is too large" }, { status: 413 });
  }
  return passOn("PUT", path, {
    data: Buffer.from(await req.arrayBuffer()),
    contentType: "application/octet-stream",
  });
}

export const finishUpload = (path: string) => passOn("POST", `${path}/finish`);

export const cancelUpload = (path: string) => passOn("DELETE", path);
