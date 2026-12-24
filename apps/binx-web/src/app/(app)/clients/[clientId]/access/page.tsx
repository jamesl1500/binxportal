/**
 * page.tsx - Client Access
 *
 * Which of the client's accounts (ads, social profiles, website, hosting)
 * the agency has asked for, which work, and which should be handed back.
 * Binx keeps track; the access itself is granted on each platform, so no
 * password is ever stored here.
 *
 * @module apps/binx-web/src/app/(app)/clients/[clientId]/access/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getCurrentAgencyContext } from "@/lib/agencies";
import { getAccessPlatforms, getClientAccess } from "@/lib/client-access";
import { getAgencyClient } from "@/lib/clients";
import { getAgencyProjects } from "@/lib/projects";
import ClientAccessPanel from "@/components/clients/ClientAccessPanel/ClientAccessPanel";
import RequestAccessDialog from "@/components/clients/RequestAccessDialog/RequestAccessDialog";

import styles from "./page.module.scss";

export const metadata: Metadata = { title: "Access" };

interface ClientAccessPageProps {
  params: Promise<{ clientId: string }>;
}

const ClientAccessPage = async ({ params }: ClientAccessPageProps) => {
  const { clientId } = await params;
  const { currentAgency } = await getCurrentAgencyContext();

  if (!currentAgency) {
    redirect("/onboarding/two");
  }

  const [client, items, platforms, projects] = await Promise.all([
    getAgencyClient(currentAgency.id, clientId),
    getClientAccess(currentAgency.id, clientId),
    getAccessPlatforms(currentAgency.id),
    getAgencyProjects(currentAgency.id),
  ]);
  const theirs = projects.filter((project) => project.client_id === client.id);
  const workHasEnded =
    theirs.length > 0 &&
    theirs.every(
      (project) =>
        project.status === "completed" || project.status === "archived",
    );

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <h2 className={styles.title}>Account access</h2>
          <p className={styles.subtitle}>
            Ask {client.name} to add your team to their accounts. They get
            steps for each one, and nobody shares a password.
          </p>
        </div>
        <RequestAccessDialog
          agencyId={currentAgency.id}
          clientId={client.id}
          clientName={client.name}
          platforms={platforms}
        />
      </div>

      <ClientAccessPanel
        agencyId={currentAgency.id}
        clientId={client.id}
        clientName={client.name}
        items={items}
        workHasEnded={workHasEnded}
      />
    </div>
  );
};

export default ClientAccessPage;
