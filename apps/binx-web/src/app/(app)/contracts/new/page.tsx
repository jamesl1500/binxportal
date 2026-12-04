/**
 * page.tsx - New Contract
 *
 * Draft-contract editor. binx-api assigns the share token on creation.
 * `?lead=` starts it for a lead, `?client=` for a client, and
 * `?fromProposal=` carries a proposal's scope over ("Convert to contract").
 *
 * @module apps/binx-web/src/app/(app)/contracts/new/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentAgencyContext } from "@/lib/agencies";
import { getAgencyClients } from "@/lib/clients";
import { getLead } from "@/lib/leads";
import ContractForm from "@/components/contracts/ContractForm/ContractForm";

import styles from "../page.module.scss";

export const metadata: Metadata = { title: "New contract" };

interface NewContractPageProps {
  searchParams: Promise<{
    client?: string;
    lead?: string;
    fromProposal?: string;
  }>;
}

const NewContractPage = async ({ searchParams }: NewContractPageProps) => {
  const { currentAgency } = await getCurrentAgencyContext();

  if (!currentAgency) {
    redirect("/onboarding/two");
  }

  const [{ client, lead: leadId, fromProposal }, clients] = await Promise.all([
    searchParams,
    getAgencyClients(currentAgency.id),
  ]);
  const lead = leadId
    ? await getLead(currentAgency.id, leadId).catch(() => null)
    : null;

  return (
    <div>
      <Link href="/contracts" className={styles.backLink}>
        ← All contracts
      </Link>
      <div className={styles.header}>
        <div>
          <span className={styles.eyebrow}>Contracts</span>
          <h1 className={styles.title}>New contract</h1>
          <p className={styles.subtitle}>
            Draft it here. You can review it before sending.
          </p>
        </div>
      </div>

      <div className={styles.formCard}>
        <ContractForm
          agencyId={currentAgency.id}
          clients={clients.map((c) => ({
            id: c.id,
            name: c.name,
            primaryContactName: c.primary_contact_name,
            primaryContactEmail: c.primary_contact_email,
          }))}
          initialClientId={client ?? null}
          sourceProposalId={fromProposal ?? null}
          lead={
            lead
              ? {
                  id: lead.id,
                  name: lead.name,
                  contactName: lead.contact_name,
                  contactEmail: lead.contact_email,
                }
              : null
          }
        />
      </div>
    </div>
  );
};

export default NewContractPage;
