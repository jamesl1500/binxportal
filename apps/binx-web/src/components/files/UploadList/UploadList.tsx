/**
 * UploadList.tsx
 *
 * A Files tab's uploads that aren't in yet: how far along each one is, a way
 * to stop it, and what went wrong with a way to try again.
 *
 * @module apps/binx-web/src/components/files/UploadList/UploadList.tsx
 * @author Binx Portal
 */
"use client";

import { RotateCcw, X } from "lucide-react";

import { formatFileSize } from "@/lib/files-client";
import {
  canRetry,
  isActive,
  removeUpload,
  retryUpload,
  type Upload,
} from "@/lib/uploads";

import styles from "./UploadList.module.scss";

const UploadRow = ({ upload }: { upload: Upload }) => {
  const percent = Math.round((upload.sent / upload.size) * 100) || 0;
  return (
    <li className={styles.row}>
      <div className={styles.text}>
        <span className={styles.name}>{upload.name}</span>
        {upload.status === "failed" ? (
          <span className={styles.failed} role="alert">
            {upload.error}
          </span>
        ) : (
          <>
            <progress
              className={styles.progress}
              value={percent}
              max={100}
              aria-label={`Uploading ${upload.name}`}
            />
            <span className={styles.meta}>
              {upload.status === "waiting"
                ? `Waiting · ${formatFileSize(upload.size)}`
                : `${percent}% of ${formatFileSize(upload.size)}`}
            </span>
          </>
        )}
      </div>
      {upload.status === "failed" && canRetry(upload.id) && (
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => retryUpload(upload.id)}
          aria-label={`Try ${upload.name} again`}
          title="Try again"
        >
          <RotateCcw aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        className={styles.iconButton}
        onClick={() => removeUpload(upload.id)}
        aria-label={
          upload.status === "failed"
            ? `Dismiss ${upload.name}`
            : `Cancel ${upload.name}`
        }
        title={upload.status === "failed" ? "Dismiss" : "Cancel"}
      >
        <X aria-hidden="true" />
      </button>
    </li>
  );
};

const UploadList = ({ uploads }: { uploads: Upload[] }) => {
  if (uploads.length === 0) return null;
  const isUploading = uploads.some(isActive);
  return (
    <section className={styles.section} aria-labelledby="uploading-title">
      <h2 id="uploading-title" className={styles.title}>
        {isUploading ? "Uploading" : "Not uploaded"}
      </h2>
      {isUploading && (
        <p className={styles.hint}>
          You can go to other pages meanwhile. Just keep this tab open.
        </p>
      )}
      <ul className={styles.list}>
        {uploads.map((upload) => (
          <UploadRow key={upload.id} upload={upload} />
        ))}
      </ul>
    </section>
  );
};

export default UploadList;
