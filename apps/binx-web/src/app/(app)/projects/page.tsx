/**
 * page.tsx - Projects
 *
 * The current agency's project roster: a searchable, status-filterable
 * table plus a "New project" link to the dedicated `/projects/new` page.
 * The (app) layout above this page already guards for a signed-in session
 * with a current agency.
 *
 * @module apps/binx-web/src/app/(app)/projects/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentAgencyContext } from "@/lib/agencies";
import { getAgencyClients } from "@/lib/clients";
import { getAgencyProjects } from "@/lib/projects";
import ProjectsTable from "@/components/forms/projects/ProjectsTable/ProjectsTable";
import NewProjectButton from "@/components/forms/projects/NewProjectButton/NewProjectButton";
import PageEnter from "@/components/ui/PageEnter/PageEnter";

import styles from "./page.module.scss";

export const metadata: Metadata = { title: "Projects" };

const ProjectsPage = async () => {
  const { currentAgency } = await getCurrentAgencyContext();

  if (!currentAgency) {
    redirect("/onboarding/two");
  }

  const [projects, clients] = await Promise.all([
    getAgencyProjects(currentAgency.id),
    getAgencyClients(currentAgency.id),
  ]);
  const activeCount = projects.filter(
    (project) => project.status === "active",
  ).length;

  return (
    <PageEnter>
      <div>
        <div className={styles.header}>
          <div>
            <span className={styles.eyebrow}>Projects</span>
            <h1 className={styles.title}>Your projects</h1>
            <p className={styles.subtitle}>
              {activeCount} active {activeCount === 1 ? "project" : "projects"} at{" "}
              {currentAgency.name}.
            </p>
          </div>

          <NewProjectButton hasClient={clients.length > 0} />
        </div>

        {clients.length === 0 && (
          <p className={styles.notice}>
            Every project belongs to a client, so you&apos;ll need one first.{" "}
          <Link href="/clients/new" className={styles.noticeLink}>
            Add a client
          </Link>
          </p>
        )}

        <div className={styles.tableWrapper}>
          <ProjectsTable projects={projects} />
        </div>
      </div>
    </PageEnter>
  );
};

export default ProjectsPage;
