/**
 * page.tsx - Project Files
 *
 * The project's full file library — a sortable, searchable table split out
 * from the dashboard (which only teases the first few files) so there's room
 * for the whole list plus the upload control.
 *
 * @module apps/binx-web/src/app/(app)/projects/[projectId]/files/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getCurrentAgencyContext } from "@/lib/agencies";
import { getSubscription } from "@/lib/billing";
import { getAgencyProject, getProjectFiles } from "@/lib/projects";
import ProjectFilesTable from "@/components/forms/projects/ProjectFilesTable/ProjectFilesTable";
import PageEnter from "@/components/ui/PageEnter/PageEnter";

import styles from "./page.module.scss";

export const metadata: Metadata = { title: "Files" };

interface ProjectFilesPageProps {
  params: Promise<{ projectId: string }>;
}

const ProjectFilesPage = async ({ params }: ProjectFilesPageProps) => {
  const { projectId } = await params;
  const { currentAgency } = await getCurrentAgencyContext();

  if (!currentAgency) {
    redirect("/onboarding/two");
  }

  // Cache-deduped against the layout's fetch — see getAgencyProject in lib/projects.ts.
  const [project, files, plan] = await Promise.all([
    getAgencyProject(currentAgency.id, projectId),
    getProjectFiles(currentAgency.id, projectId),
    // Only for the size limits, so never worth failing the page.
    getSubscription(currentAgency.id).catch(() => null),
  ]);

  return (
    <PageEnter>
      <div>
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Files</h2>
          <p className={styles.sectionSubtitle}>
            Briefs, assets, and deliverables shared for {project.name}.
          </p>
          <ProjectFilesTable
            agencyId={currentAgency.id}
            projectId={project.id}
            files={files}
            allowance={
              plan
                ? {
                    maxFileBytes: plan.limits.max_file_bytes,
                    maxBytes: plan.limits.max_storage_bytes,
                    usedBytes: plan.usage.storage_bytes,
                  }
                : undefined
            }
          />
        </section>
      </div>
    </PageEnter>
  );
};

export default ProjectFilesPage;
