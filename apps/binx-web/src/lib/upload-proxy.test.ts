import { AxiosError, type AxiosResponse } from "axios";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ api: { request: vi.fn() } }));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  getAccessToken: vi.fn(async () => "token"),
}));
vi.mock("@/lib/portal-preview", () => ({ portalPreviewHeaders: vi.fn(async () => ({})) }));

import { POST as start } from "@/app/api/projects/[agencyId]/[projectId]/uploads/route";
import { DELETE as cancel, POST as finish } from "@/app/api/projects/[agencyId]/[projectId]/uploads/[uploadId]/route";
import { PUT as part } from "@/app/api/projects/[agencyId]/[projectId]/uploads/[uploadId]/parts/[number]/route";
import { POST as portalStart } from "@/app/api/portal/projects/[projectId]/uploads/route";
import { api } from "@/lib/api";
import { getAccessToken } from "@/lib/auth";

const request = vi.mocked(api.request);
const req = (init: { method: string; body?: string; headers?: Record<string, string> }) =>
  new NextRequest("http://localhost/x", init);
const at = <T extends object>(params: T) => ({ params: Promise.resolve(params) });
const project = { agencyId: "a1", projectId: "../p1" };
const upload = { ...project, uploadId: "u1" };

beforeEach(() => {
  vi.clearAllMocks();
  request.mockResolvedValue({ status: 204, data: null });
});

describe("upload routes", () => {
  it("pass each step to binx-api as the person, with the path encoded", async () => {
    request.mockResolvedValueOnce({ status: 201, data: { id: "u1", part_size: 8 } });
    const started = await start(req({ method: "POST", body: '{"file_name":"a"}' }), at(project));
    expect([started.status, await started.json()]).toEqual([201, { id: "u1", part_size: 8 }]);
    await part(req({ method: "PUT", body: "abc", headers: { "content-length": "3" } }), at({ ...upload, number: "2" }));
    await finish(req({ method: "POST" }), at(upload));
    await cancel(req({ method: "DELETE" }), at(upload));

    const base = "/agencies/a1/projects/..%2Fp1/uploads";
    expect(request.mock.calls.map(([config]) => [config.method, config.url])).toEqual([
      ["POST", base],
      ["PUT", `${base}/u1/parts/2`],
      ["POST", `${base}/u1/finish`],
      ["DELETE", `${base}/u1`],
    ]);
    expect(request.mock.calls[1][0]).toMatchObject({ data: Buffer.from("abc"), headers: { Authorization: "Bearer token" } });
    await portalStart(req({ method: "POST", body: "{}" }), at({ projectId: "p1" }));
    expect(request.mock.lastCall![0].url).toBe("/portal/projects/p1/uploads");
  });

  it("pass on why a file was refused", async () => {
    const response = { status: 402, data: { detail: "Files can be up to 100 MB" } } as AxiosResponse;
    request.mockRejectedValueOnce(new AxiosError("no", "x", undefined, undefined, response));
    const refused = await start(req({ method: "POST", body: "{}" }), at(project));
    expect([refused.status, await refused.json()]).toEqual([402, { message: "Files can be up to 100 MB" }]);
  });

  it("turn down oversized parts, bad requests and signed-out people themselves", async () => {
    const big = req({ method: "PUT", body: "x", headers: { "content-length": String(8 * 1024 ** 2 + 1) } });
    expect((await part(big, at({ ...upload, number: "1" }))).status).toBe(413);
    expect((await start(req({ method: "POST", body: "nope" }), at(project))).status).toBe(400);
    vi.mocked(getAccessToken).mockResolvedValueOnce(undefined);
    expect((await finish(req({ method: "POST" }), at(upload))).status).toBe(401);
    expect(request).not.toHaveBeenCalled();
  });
});
