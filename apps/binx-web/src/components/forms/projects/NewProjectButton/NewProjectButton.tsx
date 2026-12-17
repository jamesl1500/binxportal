/**
 * NewProjectButton.tsx
 *
 * The "New project" link on the projects list page — points at the
 * dedicated `/projects/new` page rather than opening a modal. Every project
 * belongs to a client, so with no client yet it becomes "Add a client"
 * (to `/clients/new`) and its tip says why, rather than urging a step that
 * can't be done yet. Its own small
 * client component purely so it can hold a ref for PageCoachmark to anchor
 * to — same pattern as `invoices/NewInvoiceButton`.
 *
 * @module apps/binx-web/src/components/forms/projects/NewProjectButton/NewProjectButton.tsx
 * @author Binx Portal
 */
"use client";

import { useRef } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";

import PageCoachmark from "@/components/tutorial/PageCoachmark/PageCoachmark";

import styles from "./NewProjectButton.module.scss";

const NewProjectButton = ({ hasClient = true }: { hasClient?: boolean }) => {
  const linkRef = useRef<HTMLAnchorElement | null>(null);

  return (
    <>
      <Link
        href={hasClient ? "/projects/new" : "/clients/new"}
        ref={linkRef}
        className={styles.newButton}
      >
        <Plus aria-hidden="true" />
        {hasClient ? "New project" : "Add a client"}
      </Link>

      <PageCoachmark
        id={hasClient ? "projects-new" : "projects-needs-client"}
        anchorRef={linkRef}
        title={hasClient ? "New project" : "Add a client first"}
        body={
          hasClient
            ? "Projects come with a board, files, and a team automatically."
            : "Every project belongs to a client. Add one, then start its first project."
        }
      />
    </>
  );
};

export default NewProjectButton;
