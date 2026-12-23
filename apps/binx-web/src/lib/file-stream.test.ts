// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({
  getAccessToken: vi.fn(async () => "token"),
  extractDetailMessage: (data: { detail?: string } | undefined, fallback: string) => data?.detail ?? fallback,
}));
vi.mock("@/lib/client-ip", () => ({ clientIpHeaders: async () => ({}) }));

import { api } from "@/lib/api";
import { getAccessToken } from "@/lib/auth";
import { streamFile } from "./file-stream";

const upstream = vi.fn();
const get = (headers?: HeadersInit) => new NextRequest("http://localhost/api/x", { headers });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", upstream);
});

describe("streamFile", () => {
  it("passes on the piece of a video the player asked for", async () => {
    upstream.mockResolvedValue(
      new Response("abcde", {
        status: 206,
        headers: {
          "Content-Type": "video/mp4",
          "Content-Length": "5",
          "Content-Range": "bytes 10-14/25",
          "Accept-Ranges": "bytes",
          "Content-Disposition": 'attachment; filename="clip.mp4"',
        },
      }),
    );
    const response = await streamFile(get({ Range: "bytes=10-14" }), "/files/1");
    expect(upstream.mock.calls[0][1].headers).toMatchObject({ Range: "bytes=10-14", Authorization: "Bearer token" });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 10-14/25");
    expect(response.headers.get("content-length")).toBe("5");
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe("abcde");
  });

  it("reaches the API whether or not its address ends in a slash", async () => {
    upstream.mockImplementation(async () => new Response("x"));
    for (const baseURL of ["http://api.test", "http://api.test/"]) {
      api.defaults.baseURL = baseURL;
      await streamFile(get(), "/files/a%2Fb");
      expect(upstream).toHaveBeenLastCalledWith("http://api.test/files/a%2Fb", expect.anything());
    }
  });

  it("explains a refusal, and a lost connection", async () => {
    upstream.mockResolvedValueOnce(Response.json({ detail: "File not found" }, { status: 404 }));
    const missing = await streamFile(get(), "/files/1");
    expect([missing.status, await missing.json()]).toEqual([404, { message: "File not found" }]);
    upstream.mockRejectedValueOnce(new Error("down"));
    expect((await streamFile(get(), "/files/1")).status).toBe(502);
  });

  it("asks nothing of the API without a session or with a path that walks", async () => {
    vi.mocked(getAccessToken).mockResolvedValueOnce(undefined as never);
    expect((await streamFile(get(), "/files/1")).status).toBe(401);
    expect((await streamFile(get(), "/files/%2e%2e/users")).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});
