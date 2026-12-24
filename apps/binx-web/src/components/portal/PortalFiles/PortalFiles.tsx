/**
 * PortalFiles.tsx
 *
 * The portal's Files tab: drop or choose files, watch them go up, and see
 * everything this client has added. The uploads themselves live in
 * lib/uploads.ts, so leaving this page doesn't stop them.
 *
 * @module apps/binx-web/src/components/portal/PortalFiles/PortalFiles.tsx
 * @author Binx Portal
 */
"use client";

import { useRef, useState, useTransition } from "react";
import {
  Download,
  File as FileIcon,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";

import {
  deletePortalFileAction,
  refreshPortalFilesAction,
} from "@/app/(portal)/portal/projects/[projectId]/files/actions";
import FilePreviewDialog from "@/components/files/FilePreviewDialog/FilePreviewDialog";
import UploadList from "@/components/files/UploadList/UploadList";
import LocalTime from "@/components/portal/LocalTime/LocalTime";
import { usePreviewLock } from "@/components/portal/PortalPreview/PortalPreviewProvider";
import { useConfirmDialog } from "@/components/ui/ConfirmDialog/ConfirmDialog";
import { fileKind, formatFileSize, formatSizeLimit, previewKind } from "@/lib/files-client";
import type { PortalFile } from "@/lib/portal";
import { addUploads, portalUploads, useProjectUploads } from "@/lib/uploads";

import styles from "./PortalFiles.module.scss";

interface PortalFilesProps {
  projectId: string;
  files: PortalFile[];
  /** The largest file that can be added, from the agency's plan. */
  maxFileBytes: number;
  agencyName: string;
}

const KindIcon = ({ mimeType }: { mimeType: string }) => {
  const kind = previewKind(mimeType);
  if (kind === "image") return <ImageIcon />;
  if (kind === "video") return <Film />;
  if (kind === "audio") return <Music />;
  return /pdf|word|text|document/.test(mimeType) ? <FileText /> : <FileIcon />;
};

/** The files in a drop, and whether folders had to be left out: a browser
 * hands those over as one unreadable item. */
function droppedFiles(data: DataTransfer): { files: File[]; folders: boolean } {
  const files: File[] = [];
  let folders = false;
  for (const item of data.items) {
    if (item.kind !== "file") continue;
    if (item.webkitGetAsEntry?.()?.isDirectory) {
      folders = true;
      continue;
    }
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  return { files, folders };
}

const PortalFiles = ({
  projectId,
  files,
  maxFileBytes,
  agencyName,
}: PortalFilesProps) => {
  const target = portalUploads(projectId);
  const { pending, files: shown } = useProjectUploads(
    target,
    files,
    refreshPortalFilesAction,
  );
  const { locked, reason, lockProps } = usePreviewLock();
  const { confirm, dialog } = useConfirmDialog();
  const [previewing, setPreviewing] = useState<PortalFile | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const picker = useRef<HTMLInputElement>(null);

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setIsDragging(false);
    if (locked) return;
    const { files: dropped, folders } = droppedFiles(event.dataTransfer);
    if (folders) {
      toast.error("Folders can't be added. Open the folder and choose the files inside.");
    }
    if (dropped.length > 0) addUploads(target, dropped);
  };

  const handleRemove = async (file: PortalFile) => {
    const confirmed = await confirm({
      title: `Remove ${file.file_name}?`,
      description: `${agencyName} won't be able to use it anymore. This can't be undone.`,
      confirmLabel: "Remove file",
      tone: "danger",
    });
    if (!confirmed) return;
    setRemovingId(file.id);
    startTransition(async () => {
      const { error } = await deletePortalFileAction(projectId, file.id);
      setRemovingId(null);
      if (error) toast.error(error);
    });
  };

  const urlFor = (file: PortalFile) =>
    `/api/portal/projects/${projectId}/files/${file.id}`;

  return (
    <div className={styles.wrap}>
      {dialog}
      <FilePreviewDialog
        file={previewing}
        url={previewing ? urlFor(previewing) : ""}
        onClose={() => setPreviewing(null)}
      />

      <section
        className={styles.drop}
        data-dragging={isDragging || undefined}
        aria-labelledby="add-files-title"
        onDragOver={(event) => {
          event.preventDefault();
          if (!locked) setIsDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setIsDragging(false);
          }
        }}
        onDrop={handleDrop}
      >
        <h2 id="add-files-title" className={styles.title}>
          Send files to {agencyName}
        </h2>
        <p className={styles.hint}>
          Photos, videos and documents, up to {formatSizeLimit(maxFileBytes)} each.
          <span className={styles.dragHint}> You can also drop them here.</span>
        </p>
        <button
          type="button"
          className={styles.choose}
          onClick={() => picker.current?.click()}
          {...lockProps}
        >
          <Upload aria-hidden="true" />
          Choose files
        </button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          aria-label="Files to send"
          disabled={locked}
          title={reason}
          onChange={(event) => {
            const chosen = [...(event.target.files ?? [])];
            event.target.value = "";
            if (chosen.length > 0) addUploads(target, chosen);
          }}
        />
      </section>

      <UploadList uploads={pending} />

      <section className={styles.section} aria-labelledby="sent-title">
        <h2 id="sent-title" className={styles.title}>
          Files you&apos;ve sent
        </h2>
        {shown.length === 0 ? (
          <p className={styles.empty}>
            Nothing yet. Whatever you add here goes straight to the team.
          </p>
        ) : (
          <ul className={styles.list}>
            {shown.map((file) => (
              <li key={file.id} className={styles.row}>
                <span className={styles.icon} aria-hidden="true">
                  <KindIcon mimeType={file.mime_type} />
                </span>
                <div className={styles.text}>
                  {previewKind(file.mime_type) ? (
                    <button
                      type="button"
                      className={`${styles.name} ${styles.nameButton}`}
                      onClick={() => setPreviewing(file)}
                    >
                      {file.file_name}
                    </button>
                  ) : (
                    <span className={styles.name}>{file.file_name}</span>
                  )}
                  <span className={styles.meta}>
                    {fileKind(file.mime_type)} · {formatFileSize(file.size)}
                    {!file.is_mine &&
                      file.uploaded_by_name &&
                      ` · ${file.uploaded_by_name}`}
                    {" · "}
                    <LocalTime iso={file.created_at} />
                  </span>
                </div>
                <a
                  href={urlFor(file)}
                  download={file.file_name}
                  className={styles.iconButton}
                  aria-label={`Download ${file.file_name}`}
                  title="Download"
                >
                  <Download aria-hidden="true" />
                </a>
                {file.is_mine && (
                  <button
                    type="button"
                    className={styles.iconButton}
                    onClick={() => handleRemove(file)}
                    disabled={removingId === file.id}
                    aria-label={`Remove ${file.file_name}`}
                    title="Remove"
                  >
                    <Trash2 aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};

export default PortalFiles;
