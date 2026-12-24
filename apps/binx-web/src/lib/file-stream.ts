/**
 * file-stream.ts - Passes a stored file from binx-api to the browser as it
 * arrives, never holding it whole: a client's video can be a gigabyte.
 *
 * Forwards `Range` too, so a video can start before it has all arrived and be
 * skipped through (Safari plays nothing otherwise). Same hardening as every
 * other file route, from lib/file-proxy.ts. Server-only.
 *
 * @module apps/binx-web/src/lib/file-stream.ts
 */
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { api } from "@/lib/api";
import { extractDetailMessage, getAccessToken } from "@/lib/auth";
import { clientIpHeaders } from "@/lib/client-ip";
import { fileResponseHeaders, hasDotSegment } from "@/lib/file-proxy";

export async function streamFile(
  req: NextRequest,
  /** Built with `apiPath`, so its values are encoded. */
  path: string,
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    return NextResponse.json({ message: "Not authenticated" }, { status: 401 });
  }
  if (hasDotSegment(path)) {
    return NextResponse.json({ message: "File not found" }, { status: 404 });
  }

  const range = req.headers.get("range");
  let upstream: Response;
  try {
    upstream = await fetch(api.getUri({ url: path }), {
      headers: {
        ...(await clientIpHeaders()),
        ...extraHeaders,
        Authorization: `Bearer ${accessToken}`,
        // As stored, so the lengths below are the ones the browser gets.
        "Accept-Encoding": "identity",
        ...(range ? { Range: range } : {}),
      },
      cache: "no-store",
      // The viewer closing the video ends the download from storage too.
      signal: req.signal,
    });
  } catch {
    return NextResponse.json(
      { message: "Unable to download file" },
      { status: 502 },
    );
  }

  if (!upstream.ok) {
    const body = await upstream.json().catch(() => undefined);
    return NextResponse.json(
      { message: extractDetailMessage(body, "Unable to download file") },
      { status: upstream.status },
    );
  }

  const headers = new Headers(
    fileResponseHeaders(Object.fromEntries(upstream.headers), {
      fallbackType: "application/octet-stream",
    }),
  );
  if (!upstream.headers.has("content-encoding")) {
    for (const name of ["content-length", "content-range", "accept-ranges"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
