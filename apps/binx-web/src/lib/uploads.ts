/**
 * uploads.ts
 *
 * Files going up to a project, from the staff Files tab or the portal's.
 * Kept outside React so they carry on while people move around the app. Files go one at a time, each in parts: a dropped
 * connection costs one part, which is sent again by itself, and "Try again"
 * picks up from the part that failed.
 *
 * Read with `useUploads()`, or `useProjectUploads()` on a Files tab. Browser-only.
 *
 * @module apps/binx-web/src/lib/uploads.ts
 * @author Binx Portal
 */
"use client";

import { startTransition, useEffect, useSyncExternalStore } from "react";

/** Where files are going. One object per Files tab; `page` is its path. */
export interface UploadTarget {
  /** Route handler that starts an upload; its steps are below it. */
  endpoint: string;
  page: string;
}

export const portalUploads = (projectId: string): UploadTarget => ({
  endpoint: `/api/portal/projects/${projectId}/uploads`,
  page: `/portal/projects/${projectId}/files`,
});

export const staffUploads = (agencyId: string, projectId: string): UploadTarget => ({
  endpoint: `/api/projects/${agencyId}/${projectId}/uploads`,
  page: `/projects/${projectId}/files`,
});

export interface Upload {
  id: string;
  target: UploadTarget;
  name: string;
  size: number;
  /** Bytes sent so far. */
  sent: number;
  status: "waiting" | "uploading" | "failed" | "done";
  error?: string;
  /** Once done: the saved file, as that Files tab lists it. */
  file?: { id: string };
}

interface Job {
  file: File;
  /** Set once binx-api knows about it. */
  remote?: { id: string; partSize: number };
  nextPart: number;
  abort: AbortController;
}

class UploadError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Waits between attempts at one request: about half a minute in all. */
const RETRY_DELAYS_MS = [1_000, 3_000, 8_000, 20_000];
const CONNECTION_LOST = "The connection dropped. Check your internet and try again.";

const EMPTY: Upload[] = [];
let uploads: Upload[] = EMPTY;
const jobs = new Map<string, Job>();
const listeners = new Set<() => void>();
let running = false;

export const isActive = (upload: Upload) =>
  upload.status === "waiting" || upload.status === "uploading";

// Closing the tab would lose what's still going up.
const warnBeforeLeaving = (event: BeforeUnloadEvent) => event.preventDefault();

function set(next: Upload[]) {
  const wasActive = uploads.some(isActive);
  uploads = next;
  const active = uploads.some(isActive);
  if (active && !wasActive) window.addEventListener("beforeunload", warnBeforeLeaving);
  if (!active && wasActive) window.removeEventListener("beforeunload", warnBeforeLeaving);
  listeners.forEach((listener) => listener());
}

const patch = (id: string, change: Partial<Upload>) =>
  set(uploads.map((upload) => (upload.id === id ? { ...upload, ...change } : upload)));

/** XMLHttpRequest because fetch can't report how much has been sent. */
function sendOnce<T>(
  method: string,
  url: string,
  body: Blob | string | null,
  signal: AbortSignal,
  onProgress?: (bytes: number) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const cancel = () => xhr.abort();
    signal.addEventListener("abort", cancel);
    xhr.open(method, url);
    xhr.setRequestHeader(
      "Content-Type",
      typeof body === "string" ? "application/json" : "application/octet-stream",
    );
    if (onProgress) xhr.upload.onprogress = (event) => onProgress(event.loaded);
    xhr.onloadend = () => {
      signal.removeEventListener("abort", cancel);
      let data: { message?: string } | undefined;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // No body, or a proxy's error page.
      }
      if (signal.aborted) reject(signal.reason);
      else if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
      else reject(new UploadError((xhr.status > 0 && data?.message) || CONNECTION_LOST, xhr.status));
    };
    xhr.send(body);
  });
}

/** Cut short by cancelling, so the next file doesn't wait for this one. */
const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });

/** Tries again after a dropped connection or a server hiccup, not a refusal. */
async function send<T>(...args: Parameters<typeof sendOnce>): Promise<T> {
  const signal = args[3];
  for (let attempt = 0; ; attempt++) {
    try {
      return await sendOnce<T>(...args);
    } catch (error) {
      const worthRetrying =
        error instanceof UploadError &&
        (error.status === 0 || error.status === 429 || error.status >= 500);
      if (!worthRetrying || attempt === RETRY_DELAYS_MS.length) throw error;
      await pause(RETRY_DELAYS_MS[attempt], signal);
      signal.throwIfAborted();
    }
  }
}

async function upload({ id, target }: Upload, job: Job): Promise<void> {
  const { file, abort } = job;
  const base = target.endpoint;
  patch(id, { status: "uploading", error: undefined });
  try {
    if (!job.remote) {
      const started = await send<{ id: string; part_size: number }>(
        "POST",
        base,
        JSON.stringify({ file_name: file.name, mime_type: file.type, size: file.size }),
        abort.signal,
      );
      job.remote = { id: started.id, partSize: started.part_size };
      job.nextPart = 1;
    }
    const { id: remoteId, partSize } = job.remote;
    while ((job.nextPart - 1) * partSize < file.size) {
      const start = (job.nextPart - 1) * partSize;
      await send(
        "PUT",
        `${base}/${remoteId}/parts/${job.nextPart}`,
        file.slice(start, start + partSize),
        abort.signal,
        (bytes) => patch(id, { sent: Math.min(file.size, start + bytes) }),
      );
      job.nextPart += 1;
    }
    const saved = await send<{ id: string }>("POST", `${base}/${remoteId}`, null, abort.signal);
    jobs.delete(id);
    patch(id, { status: "done", sent: file.size, file: saved });
  } catch (error) {
    if (abort.signal.aborted) return;
    // Gone, missing parts or no room: "Try again" has to start this one over.
    if (error instanceof UploadError && [402, 404, 409, 413].includes(error.status)) {
      job.remote = undefined;
    }
    patch(id, {
      status: "failed",
      error: error instanceof UploadError ? error.message : "Unable to upload the file",
    });
  }
}

async function run() {
  if (running) return;
  running = true;
  for (;;) {
    const next = uploads.find(({ status }) => status === "waiting");
    const job = next && jobs.get(next.id);
    if (!next || !job) break;
    await upload(next, job);
  }
  running = false;
}

export function addUploads(target: UploadTarget, files: File[]) {
  const added = files.map((file): Upload => {
    const id = crypto.randomUUID();
    // An empty file has nothing to send. Try again can't help, so no job.
    if (file.size > 0) jobs.set(id, { file, nextPart: 1, abort: new AbortController() });
    return {
      id,
      target,
      name: file.name,
      size: file.size,
      sent: 0,
      ...(file.size > 0
        ? { status: "waiting" }
        : { status: "failed", error: "This file is empty." }),
    };
  });
  set([...uploads, ...added]);
  void run();
}

export const canRetry = (id: string) => jobs.has(id);

export function retryUpload(id: string) {
  if (!jobs.has(id)) return;
  patch(id, { status: "waiting", error: undefined });
  void run();
}

/** Stops an upload if it's still going, and takes it off the list. */
export function removeUpload(id: string) {
  const entry = uploads.find((upload) => upload.id === id);
  const job = jobs.get(id);
  jobs.delete(id);
  set(uploads.filter((entry) => entry.id !== id));
  if (!job || !entry) return;
  job.abort.abort();
  if (job.remote) {
    // If this doesn't get through, binx-api drops it within a day anyway.
    void fetch(`${entry.target.endpoint}/${job.remote.id}`, {
      method: "DELETE",
    }).catch(() => {});
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useUploads = (): Upload[] =>
  useSyncExternalStore(
    subscribe,
    () => uploads,
    () => EMPTY,
  );

/**
 * One Files tab's uploads, joined to the files the page loaded with. A
 * finished upload shows at once from its own copy; then the page catches up
 * and that copy is let go. One `refresh` for the whole batch.
 */
export function useProjectUploads<F extends { id: string }>(
  { endpoint }: UploadTarget,
  files: F[],
  refresh: () => Promise<void>,
) {
  const mine = useUploads().filter((entry) => entry.target.endpoint === endpoint);
  const isUploading = mine.some(isActive);
  const listed = new Set(files.map((file) => file.id));
  const finished = mine.flatMap(({ id, file }) => (file ? [{ id, file: file as F }] : []));
  const caughtUp = finished.filter(({ file }) => listed.has(file.id)).map(({ id }) => id).join();
  const arrived = finished.map(({ file }) => file).filter((file) => !listed.has(file.id)).reverse();
  const needsRefresh = !isUploading && arrived.length > 0;

  useEffect(() => {
    if (caughtUp) caughtUp.split(",").forEach((id) => removeUpload(id));
  }, [caughtUp]);
  useEffect(() => {
    if (needsRefresh) startTransition(refresh);
  }, [needsRefresh, refresh]);

  return {
    pending: mine.filter(({ status }) => status !== "done"),
    isUploading,
    files: [...arrived, ...files],
  };
}
