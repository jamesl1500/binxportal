import { describe, expect, it } from "vitest";

import { fileKind, formatFileSize, previewKind } from "./files-client";

describe("files-client", () => {
  it("writes sizes people can read", () => {
    expect([512, 2048, 5 * 1024 ** 2, 1.5 * 1024 ** 3].map(formatFileSize)).toEqual(["512 B", "2.0 KB", "5.0 MB", "1.5 GB"]);
  });

  it("names kinds plainly", () => {
    expect(["application/pdf", "image/png", "video/quicktime", "video/mp4", "application/octet-stream", "odd"].map(fileKind)).toEqual([
      "PDF",
      "PNG image",
      "MOV video",
      "MP4 video",
      "File",
      "File",
    ]);
  });

  it("only previews what can't carry script", () => {
    expect(["image/jpeg", "video/mp4", "audio/mpeg"].map(previewKind)).toEqual(["image", "video", "audio"]);
    expect(["image/svg+xml", "text/html", "application/pdf"].map(previewKind)).toEqual([null, null, null]);
  });
});
