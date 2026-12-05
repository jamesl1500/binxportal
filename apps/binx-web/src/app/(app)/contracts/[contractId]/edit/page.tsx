/**
 * page.tsx - Edit Contract
 *
 * Loads a draft contract into the form. A contract that has been sent is
 * frozen, so it goes back to its detail page; a bad :contractId 404s.
 *
 * @module apps/binx-web/src/app/(app)/contracts/[contractId]/edit/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { AuthApiError } from "@/lib/auth";
import { getCurrentAgencyContext } from "@/lib/agencies";
import { getAgencyClients } from "@/lib/clients";
import { getContract } from "@/lib/contracts";
import ContractForm from "@/components/contracts/ContractForm/ContractForm";

import styles from "../../page.module.scss";

export const metadata: Metadata = { title: "Edit contract" };

interface EditContractPageProps {
  params: Promise<{ contractId: string }>;
}

const EditContractPage = async ({ params }: EditContractPageProps) => {
  const { contractId } = await params;
  const { currentAgency } = await getCurrentAgencyContext();

  if (!currentAgency) {
    redirect("/onboarding/two");
  }

  let contract;
  try {
    contract = await getContract(currentAgency.id, contractId);
  } catch (error) {
    if (error instanceof AuthApiError && error.status === 404) {
      notFound();
    }
    throw error;
  }

  if (contract.status !== "draft") {
    redirect(`/contracts/${contractId}`);
  }

  const clients = await getAgencyClients(currentAgency.id);

  return (
    <div>
      <Link href={`/contracts/${contractId}`} className={styles.backLink}>
        ← Back to {contract.title}
      </Link>
      <div className={styles.header}>
        <div>
          <span className={styles.eyebrow}>Contracts</span>
          <h1 className={styles.title}>Edit {contract.title}</h1>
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
          contract={contract}
        />
      </div>
    </div>
  );
};

export default EditContractPage;
