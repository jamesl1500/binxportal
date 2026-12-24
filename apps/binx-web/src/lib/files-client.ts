/**
 * files-client.ts - What to call a file, and what can be shown of it.
 * Shared by the staff Files tab and the client portal's.
 *
 * @module apps/binx-web/src/lib/files-client.ts
 */

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/** A plan's size limit, which is always a round number: "100 MB", "1 GB". */
export function formatSizeLimit(bytes: number): string {
  return bytes < 1024 ** 3
    ? `${Math.round(bytes / 1024 ** 2)} MB`
    : `${Math.round(bytes / 1024 ** 3)} GB`;
}

const KINDS: Record<string, string> = {
  "application/pdf": "PDF",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "Word document",
  "application/msword": "Word document",
  "application/zip": "Archive",
  "application/x-zip-compressed": "Archive",
  "application/octet-stream": "File",
  "text/plain": "Text",
  "text/csv": "CSV",
  "video/quicktime": "MOV video",
};

/** A short, human label for a MIME type: "PDF", "PNG image", "Word document". */
export function fileKind(mimeType: string): string {
  if (KINDS[mimeType]) return KINDS[mimeType];
  const [type, subtype] = mimeType.split("/");
  if (!subtype) return "File";
  return type === "image" || type === "video"
    ? `${subtype.toUpperCase()} ${type}`
    : subtype.toUpperCase();
}

export type PreviewKind = "image" | "video" | "audio";

/**
 * How a file can be shown in the page, or null if it can only be downloaded.
 * A browser may still not play it (a HEIC photo outside Safari, some MOVs),
 * which the preview says when it happens.
 */
export function previewKind(mimeType: string): PreviewKind | null {
  if (/^image\/(png|jpe?g|gif|webp|avif|hei[cf])$/.test(mimeType)) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  return null;
}
