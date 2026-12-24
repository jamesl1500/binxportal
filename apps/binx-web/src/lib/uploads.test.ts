import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addUploads, canRetry, portalUploads, removeUpload, retryUpload, staffUploads, useProjectUploads, useUploads } from "./uploads";

type Reply = { status: number; body?: unknown };
type Sent = { method: string; url: string; size: number };

let sent: Sent[];
/** What the server says to each request; hang = never answer. */
let reply: (request: Sent) => Reply | "hang";

class FakeXhr {
  status = 0;
  responseText = "";
  upload: { onprogress?: (event: { loaded: number }) => void } = {};
  onloadend?: () => void;
  private method = "";
  private url = "";
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader() {}
  abort() {
    this.status = 0;
    this.onloadend?.();
  }
  send(body: Blob | string | null) {
    const request = { method: this.method, url: this.url, size: body instanceof Blob ? body.size : 0 };
    sent.push(request);
    const answer = reply(request);
    if (answer === "hang") return;
    queueMicrotask(() => {
      if (body instanceof Blob) this.upload.onprogress?.({ loaded: body.size });
      this.status = answer.status;
      this.responseText = answer.body === undefined ? "" : JSON.stringify(answer.body);
      this.onloadend?.();
    });
  }
}

const base = "/api/portal/projects/p1/uploads";
const happy = ({ method, url }: Sent): Reply => {
  if (url === base) return { status: 201, body: { id: "u1", part_size: 10 } };
  if (method === "PUT") return { status: 204 };
  return { status: 200, body: { id: "f1", file_name: "clip.mp4" } };
};
const clip = (size = 25, name = "clip.mp4") => new File(["x".repeat(size)], name, { type: "video/mp4" });
const view = () => renderHook(() => useUploads()).result;
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  reply = happy;
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
});

afterEach(async () => {
  const uploads = view();
  act(() => uploads.current.forEach(({ id }) => removeUpload(id)));
  await settle();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("uploads", () => {
  it("sends a file in parts, then finishes it", async () => {
    const uploads = view();
    act(() => addUploads(portalUploads("p1"), [clip()]));
    await settle();
    expect(sent.map(({ method, url, size }) => [method, url, size])).toEqual([
      ["POST", base, 0],
      ["PUT", `${base}/u1/parts/1`, 10],
      ["PUT", `${base}/u1/parts/2`, 10],
      ["PUT", `${base}/u1/parts/3`, 5],
      ["POST", `${base}/u1`, 0],
    ]);
    expect(uploads.current).toMatchObject([{ status: "done", sent: 25, file: { id: "f1" } }]);
  });

  it("sends a staff member's to the project in their agency, and starts over once there's room", async () => {
    let full = true;
    const staff = "/api/projects/a1/p1/uploads";
    reply = ({ method, url }) => {
      if (url === staff) return { status: 201, body: { id: "u1", part_size: 10 } };
      if (method === "PUT") return { status: 204 };
      return full ? { status: 402, body: { message: "This file doesn't fit" } } : { status: 200, body: { id: "f1" } };
    };
    const uploads = view();
    act(() => addUploads(staffUploads("a1", "p1"), [clip(5)]));
    await settle();
    expect(uploads.current[0]).toMatchObject({ status: "failed", error: "This file doesn't fit" });
    full = false;
    sent = [];
    act(() => retryUpload(uploads.current[0].id));
    await settle();
    expect(sent.map(({ url }) => url)).toEqual([staff, `${staff}/u1/parts/1`, `${staff}/u1`]);
    expect(uploads.current[0].status).toBe("done");
  });

  it("sends a part again by itself when the connection drops", async () => {
    let drops = 2;
    reply = (request) => (request.url.endsWith("/parts/2") && drops-- > 0 ? { status: 0 } : happy(request));
    const uploads = view();
    act(() => addUploads(portalUploads("p1"), [clip()]));
    await settle(5_000);
    expect(sent.filter(({ url }) => url.endsWith("/parts/2"))).toHaveLength(3);
    expect(sent.filter(({ url }) => url.endsWith("/parts/1"))).toHaveLength(1);
    expect(uploads.current[0].status).toBe("done");
  });

  it("picks up from the part that failed when asked to try again", async () => {
    let online = false;
    reply = (request) => (!online && request.url.endsWith("/parts/2") ? { status: 0 } : happy(request));
    const uploads = view();
    act(() => addUploads(portalUploads("p1"), [clip()]));
    await settle(60_000);
    expect(uploads.current[0]).toMatchObject({ status: "failed", error: expect.stringContaining("connection dropped") });

    online = true;
    sent = [];
    act(() => retryUpload(uploads.current[0].id));
    await settle();
    expect(sent.map(({ url }) => url)).toEqual([`${base}/u1/parts/2`, `${base}/u1/parts/3`, `${base}/u1`]);
    expect(uploads.current[0].status).toBe("done");
  });

  it("doesn't repeat a refusal, and carries on with the next file", async () => {
    reply = (request) =>
      request.url === base && sent.filter(({ url }) => url === base).length === 1
        ? { status: 413, body: { message: "Files must be 1GB or smaller" } }
        : happy(request);
    const uploads = view();
    act(() => addUploads(portalUploads("p1"), [clip(), clip(5, "small.mp4")]));
    await settle();
    expect(uploads.current).toMatchObject([
      { status: "failed", error: "Files must be 1GB or smaller" },
      { status: "done", name: "small.mp4" },
    ]);
  });

  it("cancels the one going up, tells the server, and moves on", async () => {
    reply = (request) => (request.url === `${base}/u1/parts/1` && request.size === 10 ? "hang" : happy(request));
    const uploads = view();
    act(() => addUploads(portalUploads("p1"), [clip(), clip(5, "small.mp4")]));
    await settle();
    expect(uploads.current.map(({ status }) => status)).toEqual(["uploading", "waiting"]);
    act(() => removeUpload(uploads.current[0].id));
    await settle();
    expect(fetch).toHaveBeenCalledWith(`${base}/u1`, { method: "DELETE" });
    expect(uploads.current).toMatchObject([{ name: "small.mp4", status: "done" }]);
  });

  it("isn't held up by cancelling one that's waiting to retry", async () => {
    reply = (request) => (request.size === 10 ? { status: 503 } : happy(request));
    const uploads = view();
    act(() => addUploads(portalUploads("p1"), [clip(), clip(5, "small.mp4")]));
    await settle(5_000);
    act(() => removeUpload(uploads.current[0].id));
    await settle();
    expect(uploads.current).toMatchObject([{ name: "small.mp4", status: "done" }]);
  });

  it("turns down an empty file without asking the server", async () => {
    const uploads = view();
    act(() => addUploads(portalUploads("p1"), [clip(0)]));
    await settle();
    expect(uploads.current).toMatchObject([{ status: "failed", error: "This file is empty." }]);
    expect(canRetry(uploads.current[0].id)).toBe(false);
    expect(sent).toEqual([]);
  });

  it("warns before leaving only while something is going up", async () => {
    const leave = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    reply = () => "hang";
    const uploads = view();
    act(() => addUploads(portalUploads("p1"), [clip()]));
    await settle();
    expect(leave()).toBe(true);
    act(() => removeUpload(uploads.current[0].id));
    expect(leave()).toBe(false);
  });

  it("joins a Files tab's uploads to its files, with one refresh for a batch", async () => {
    let held = true;
    let count = 0;
    reply = (request) => {
      if (held && request.size === 5) return "hang";
      return request.method === "POST" && request.url !== base ? { status: 200, body: { id: `f${++count}` } } : happy(request);
    };
    const refresh = vi.fn(async () => {});
    const target = portalUploads("p1");
    const { result, rerender } = renderHook(({ files }) => useProjectUploads(target, files, refresh), {
      initialProps: { files: [{ id: "old" }] },
    });
    act(() => {
      addUploads(target, [clip(20), clip(5, "next.mp4")]);
      addUploads(portalUploads("p2"), [clip(5, "elsewhere.mp4")]);
    });
    await settle();
    // The first is in and listed already; the page waits for the second.
    expect(result.current.files).toMatchObject([{ id: "f1" }, { id: "old" }]);
    expect(result.current.pending.map(({ name }) => name)).toEqual(["next.mp4"]);
    expect(result.current.isUploading).toBe(true);
    expect(refresh).not.toHaveBeenCalled();

    held = false;
    act(() => removeUpload(result.current.pending[0].id));
    await settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    rerender({ files: [{ id: "f1" }, { id: "old" }] });
    expect(result.current.files).toEqual([{ id: "f1" }, { id: "old" }]);
    expect(view().current.map(({ name }) => name)).toEqual(["elsewhere.mp4"]);
  });
});
