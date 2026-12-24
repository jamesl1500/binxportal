/**
 * ProjectFilesTable.tsx
 *
 * A project's file library as a sortable, searchable table: name, type, size,
 * who uploaded it and when, a download link, and a delete button — plus a
 * picker to upload more (lib/uploads.ts, so leaving doesn't stop them). Downloads go through this app's own
 * `/api/projects/.../files/[fileId]` proxy route (see `getProjectFileDownloadUrl`),
 * not binx-api directly, since a plain `<a>` can't attach the session's bearer
 * token. Search and sort are client-side — the page already fetches the whole
 * list once.
 *
 * Files attached to a task also show up here (binx-api mirrors every task
 * attachment into the project's files — see ProjectFile.source_task_file_id).
 * Those rows are badged with the task name and their delete button is
 * disabled: they're removed by detaching them from the task. Files the client
 * added from their portal are badged too, and images and videos open in a
 * preview.
 *
 * @module apps/binx-web/src/components/forms/projects/ProjectFilesTable/ProjectFilesTable.tsx
 * @author Binx Portal
 */
"use client";

import { useMemo, useState, useTransition } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  Download,
  Trash2,
  Upload,
} from "lucide-react";

import {
  deleteProjectFileAction,
  refreshProjectFilesAction,
} from "@/app/(app)/projects/[projectId]/actions";
import { useConfirmDialog } from "@/components/ui/ConfirmDialog/ConfirmDialog";
import FilePreviewDialog from "@/components/files/FilePreviewDialog/FilePreviewDialog";
import UploadList from "@/components/files/UploadList/UploadList";
import {
  fileKind,
  formatFileSize,
  formatSizeLimit,
  previewKind,
} from "@/lib/files-client";
import { getProjectFileDownloadUrl } from "@/lib/projects-client";
import type { ProjectFile } from "@/lib/projects";
import { addUploads, staffUploads, useProjectUploads } from "@/lib/uploads";

import styles from "./ProjectFilesTable.module.scss";

interface ProjectFilesTableProps {
  agencyId: string;
  projectId: string;
  files: ProjectFile[];
  /** From the agency's plan; left out if it couldn't be loaded. */
  allowance?: { maxFileBytes: number; maxBytes: number | null; usedBytes: number };
}

type SortKey = "file_name" | "size" | "uploaded_by" | "created_at";
type SortDirection = "asc" | "desc";

function formatUploadedAt(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

const ProjectFilesTable = ({
  agencyId,
  projectId,
  files: saved,
  allowance,
}: ProjectFilesTableProps) => {
  const target = staffUploads(agencyId, projectId);
  const { pending, files } = useProjectUploads(
    target,
    saved,
    refreshProjectFilesAction,
  );
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<ProjectFile | null>(null);
  const { confirm, dialog } = useConfirmDialog();

  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("created_at");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();

    const filtered = files.filter((file) => {
      if (!query) return true;
      return (
        file.file_name.toLowerCase().includes(query) ||
        (file.uploaded_by_name ?? "").toLowerCase().includes(query) ||
        (file.source_task_title ?? "").toLowerCase().includes(query) ||
        fileKind(file.mime_type).toLowerCase().includes(query) ||
        (file.from_client && "from client".includes(query))
      );
    });

    const direction = sortDirection === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      let compared: number;
      if (sortKey === "size") {
        compared = a.size - b.size;
      } else if (sortKey === "created_at") {
        compared =
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      } else if (sortKey === "uploaded_by") {
        compared = (a.uploaded_by_name ?? "")
          .toLowerCase()
          .localeCompare((b.uploaded_by_name ?? "").toLowerCase());
      } else {
        compared = a.file_name
          .toLowerCase()
          .localeCompare(b.file_name.toLowerCase());
      }
      if (compared !== 0) return compared * direction;
      return a.file_name.toLowerCase().localeCompare(b.file_name.toLowerCase());
    });
  }, [files, search, sortKey, sortDirection]);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
      return;
    }
    setSortKey(key);
    setSortDirection(key === "created_at" || key === "size" ? "desc" : "asc");
  };

  const ariaSort = (key: SortKey): "ascending" | "descending" | "none" =>
    key === sortKey
      ? sortDirection === "asc"
        ? "ascending"
        : "descending"
      : "none";

  const sortIcon = (column: SortKey) => {
    if (column !== sortKey)
      return <ChevronsUpDown className={styles.sortIcon} aria-hidden="true" />;
    return sortDirection === "asc" ? (
      <ArrowUp className={styles.sortIcon} aria-hidden="true" />
    ) : (
      <ArrowDown className={styles.sortIcon} aria-hidden="true" />
    );
  };

  const handleUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = [...(event.target.files ?? [])];
    event.target.value = "";
    if (chosen.length > 0) addUploads(target, chosen);
  };

  const handleDelete = async (fileId: string, fileName: string) => {
    const confirmed = await confirm({
      title: `Delete ${fileName}?`,
      description:
        "The file is removed from this project. This can't be undone.",
      confirmLabel: "Delete file",
      tone: "danger",
    });
    if (!confirmed) return;

    setError(null);
    setBusyId(fileId);
    startTransition(async () => {
      const result = await deleteProjectFileAction(agencyId, projectId, fileId);
      setBusyId(null);
      if (result.error) {
        setError(result.error);
      }
    });
  };

  return (
    <div className={styles.wrapper}>
      {dialog}
      <FilePreviewDialog
        file={previewing}
        url={
          previewing
            ? getProjectFileDownloadUrl(agencyId, projectId, previewing.id)
            : ""
        }
        onClose={() => setPreviewing(null)}
      />
      <div className={styles.toolbar}>
        <input
          type="search"
          className={styles.search}
          placeholder="Search files…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label="Search files"
        />

        <label className={styles.uploadTrigger}>
          <Upload aria-hidden="true" />
          Upload files
          <input
            type="file"
            multiple
            className={styles.uploadInput}
            onChange={handleUpload}
          />
        </label>
      </div>

      {allowance && (
        <p className={styles.allowance}>
          Up to {formatSizeLimit(allowance.maxFileBytes)} a file.
          {allowance.maxBytes !== null &&
            ` ${formatFileSize(allowance.usedBytes)} of ${formatSizeLimit(allowance.maxBytes)} used across your projects.`}
        </p>
      )}

      <UploadList uploads={pending} />

      {files.length === 0 ? (
        <div className={styles.emptyState}>
          <p className={styles.emptyTitle}>No files yet</p>
          <p className={styles.emptyText}>
            Upload briefs, assets, or deliverables to share them with the team.
          </p>
        </div>
      ) : visible.length === 0 ? (
        <div className={styles.emptyState}>
          <p className={styles.emptyTitle}>No matching files</p>
          <p className={styles.emptyText}>Try a different search.</p>
        </div>
      ) : (
        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th
                  className={`${styles.headCell} ${styles.sortable}`}
                  aria-sort={ariaSort("file_name")}
                >
                  <button
                    type="button"
                    className={styles.sortButton}
                    onClick={() => toggleSort("file_name")}
                  >
                    Name {sortIcon("file_name")}
                  </button>
                </th>
                <th className={styles.headCell}>Type</th>
                <th
                  className={`${styles.headCell} ${styles.sortable}`}
                  aria-sort={ariaSort("size")}
                >
                  <button
                    type="button"
                    className={styles.sortButton}
                    onClick={() => toggleSort("size")}
                  >
                    Size {sortIcon("size")}
                  </button>
                </th>
                <th
                  className={`${styles.headCell} ${styles.sortable}`}
                  aria-sort={ariaSort("uploaded_by")}
                >
                  <button
                    type="button"
                    className={styles.sortButton}
                    onClick={() => toggleSort("uploaded_by")}
                  >
                    Uploaded by {sortIcon("uploaded_by")}
                  </button>
                </th>
                <th
                  className={`${styles.headCell} ${styles.sortable}`}
                  aria-sort={ariaSort("created_at")}
                >
                  <button
                    type="button"
                    className={styles.sortButton}
                    onClick={() => toggleSort("created_at")}
                  >
                    Added {sortIcon("created_at")}
                  </button>
                </th>
                <th className={styles.headCell}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((file) => {
                const isBusy = isPending && busyId === file.id;
  
                // A mirror of a task attachment: binx-api rejects deleting it
                // here, so the button is disabled with a hint to detach it from
                // the task instead.
                const fromTask = file.source_task_id !== null;
  
                return (
                  <tr key={file.id} className={styles.row}>
                    <td className={styles.cell}>
                      {previewKind(file.mime_type) ? (
                        <button
                          type="button"
                          className={`${styles.name} ${styles.previewButton}`}
                          onClick={() => setPreviewing(file)}
                        >
                          {file.file_name}
                        </button>
                      ) : (
                        <span className={styles.name}>{file.file_name}</span>
                      )}
                      {file.from_client && (
                        <span className={styles.sourceBadge}>From client</span>
                      )}
                      {fromTask && (
                        <span className={styles.sourceBadge}>
                          Task · {file.source_task_title ?? "Untitled task"}
                        </span>
                      )}
                    </td>
                    <td className={styles.cell}>{fileKind(file.mime_type)}</td>
                    <td className={`${styles.cell} ${styles.nowrap}`}>
                      {formatFileSize(file.size)}
                    </td>
                    <td className={styles.cell}>
                      {file.uploaded_by_name || (
                        <span className={styles.muted}>—</span>
                      )}
                    </td>
                    <td className={`${styles.cell} ${styles.nowrap}`}>
                      {formatUploadedAt(file.created_at)}
                    </td>
                    <td className={styles.cell}>
                      <div className={styles.actions}>
                        <a
                          className={styles.download}
                          href={getProjectFileDownloadUrl(
                            agencyId,
                            projectId,
                            file.id,
                          )}
                          aria-label={`Download ${file.file_name}`}
                        >
                          <Download aria-hidden="true" />
                        </a>
                        <button
                          type="button"
                          className={styles.delete}
                          onClick={() => handleDelete(file.id, file.file_name)}
                          disabled={isBusy || fromTask}
                          aria-label={`Delete ${file.file_name}`}
                          title={
                            fromTask
                              ? `Attached to the task “${file.source_task_title ?? "Untitled task"}” — remove it there`
                              : undefined
                          }
                        >
                          <Trash2 aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
};

export default ProjectFilesTable;
