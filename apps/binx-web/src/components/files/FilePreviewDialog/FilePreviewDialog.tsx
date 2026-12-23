/**
 * FilePreviewDialog.tsx
 *
 * Shows a stored image, video or sound without downloading it first. If the
 * browser can't show that kind, it says so and offers the download.
 *
 * @module apps/binx-web/src/components/files/FilePreviewDialog/FilePreviewDialog.tsx
 * @author Binx Portal
 */
"use client";

import { useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Download, X } from "lucide-react";

import { previewKind } from "@/lib/files-client";

import styles from "./FilePreviewDialog.module.scss";

interface PreviewFile {
  id: string;
  file_name: string;
  mime_type: string;
}

interface FilePreviewDialogProps {
  /** null = closed. */
  file: PreviewFile | null;
  /** Where its bytes are. */
  url: string;
  onClose: () => void;
}

const Preview = ({ file, url }: { file: PreviewFile; url: string }) => {
  const [failed, setFailed] = useState(false);
  const kind = previewKind(file.mime_type);
  const onError = () => setFailed(true);

  if (failed || !kind) {
    return (
      <p className={styles.message}>
        This browser can&apos;t show this file. Download it to open it.
      </p>
    );
  }
  if (kind === "image") {
    // eslint-disable-next-line @next/next/no-img-element -- a private file, streamed with the viewer's session
    return <img src={url} alt={file.file_name} className={styles.media} onError={onError} />;
  }
  if (kind === "audio") {
    return <audio src={url} controls className={styles.audio} onError={onError} />;
  }
  return (
    <video
      src={url}
      controls
      playsInline
      preload="metadata"
      aria-label={file.file_name}
      className={styles.media}
      onError={onError}
    />
  );
};

const FilePreviewDialog = ({ file, url, onClose }: FilePreviewDialogProps) => (
  <Dialog.Root open={file !== null} onOpenChange={(open) => !open && onClose()}>
    <Dialog.Portal>
      <Dialog.Backdrop className={styles.backdrop} />
      <Dialog.Popup className={styles.dialog}>
        {file && (
          <>
            <div className={styles.head}>
              <Dialog.Title className={styles.title}>{file.file_name}</Dialog.Title>
              <a href={url} download={file.file_name} className={styles.action} aria-label={`Download ${file.file_name}`}>
                <Download aria-hidden="true" />
              </a>
              <Dialog.Close className={styles.action} aria-label="Close">
                <X aria-hidden="true" />
              </Dialog.Close>
            </div>
            <Preview key={file.id} file={file} url={url} />
          </>
        )}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
);

export default FilePreviewDialog;
