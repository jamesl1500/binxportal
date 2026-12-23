/**
 * UploadTray.tsx
 *
 * A small progress note in the corner while files are uploading and the
 * person is somewhere else in the app or portal. Also where they learn that
 * one failed. On the project's Files tab the page itself shows all this.
 *
 * @module apps/binx-web/src/components/files/UploadTray/UploadTray.tsx
 * @author Binx Portal
 */
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { isActive, useUploads } from "@/lib/uploads";

import styles from "./UploadTray.module.scss";

const files = (count: number) => `${count} file${count === 1 ? "" : "s"}`;

const UploadTray = () => {
  const pathname = usePathname();
  const uploads = useUploads();
  const active = uploads.filter(isActive);
  const failed = uploads.filter(({ status }) => status === "failed");

  const first = active[0] ?? failed[0];
  if (!first) return null;
  const href = first.target.page;
  if (pathname === href) return null;

  const total = active.reduce((sum, { size }) => sum + size, 0);
  const sent = active.reduce((sum, entry) => sum + entry.sent, 0);
  const percent = total > 0 ? Math.round((sent / total) * 100) : 0;

  return (
    <aside className={styles.tray} aria-label="Uploads">
      <div className={styles.head}>
        <span className={styles.label}>
          {active.length > 0
            ? `Uploading ${files(active.length)}`
            : `${files(failed.length)} didn't upload`}
        </span>
        <Link href={href} className={styles.link}>
          View
        </Link>
      </div>
      {active.length > 0 && (
        <progress
          className={styles.progress}
          value={percent}
          max={100}
          aria-label="Upload progress"
        />
      )}
    </aside>
  );
};

export default UploadTray;
