/**
 * SendFilesButton.tsx
 *
 * "Send files" on the portal home: straight to the project's Files tab, or
 * a quick "which project?" first when there's more than one.
 *
 * @module apps/binx-web/src/components/portal/SendFilesButton/SendFilesButton.tsx
 * @author Binx Portal
 */
"use client";

import { Dialog } from "@base-ui/react/dialog";
import { ArrowRight, Upload } from "lucide-react";
import Link from "next/link";

import type { PortalProject } from "@/lib/portal";

import styles from "./SendFilesButton.module.scss";

const filesHref = (project: PortalProject) =>
  `/portal/projects/${project.id}/files`;

const SendFilesButton = ({ projects }: { projects: PortalProject[] }) => {
  const current = projects.filter(({ status }) => status !== "archived");
  if (current.length === 0) return null;

  const label = (
    <>
      <Upload className={styles.icon} aria-hidden="true" />
      Send files
    </>
  );
  if (current.length === 1) {
    return (
      <Link href={filesHref(current[0])} className={styles.trigger}>
        {label}
      </Link>
    );
  }
  return (
    <Dialog.Root>
      <Dialog.Trigger className={styles.trigger}>{label}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.dialog}>
          <Dialog.Title className={styles.title}>
            Which project are they for?
          </Dialog.Title>
          <ul className={styles.list}>
            {current.map((project) => (
              <li key={project.id}>
                <Link href={filesHref(project)} className={styles.project}>
                  {project.name}
                  <ArrowRight className={styles.icon} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
          <Dialog.Close className={styles.cancel}>Cancel</Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default SendFilesButton;
