/**
 * page.tsx - Contract Signing Certificate (staff)
 *
 * The signing certificate for a signed contract: the document as sent, the
 * signature evidence and the audit trail. A contract that isn't signed yet
 * goes back to its detail page; a bad :contractId 404s.
 *
 * @module apps/binx-web/src/app/(app)/contracts/[contractId]/certificate/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { AuthApiError } from "@/lib/auth";
import { getCurrentAgencyContext } from "@/lib/agencies";
import { getContractCertificate } from "@/lib/contracts";
import ContractCertificate from "@/components/contracts/ContractCertificate/ContractCertificate";

import styles from "../../page.module.scss";

export const metadata: Metadata = { title: "Signing certificate" };

interface PageProps {
  params: Promise<{ contractId: string }>;
}

const ContractCertificatePage = async ({ params }: PageProps) => {
  const { contractId } = await params;
  const { currentAgency } = await getCurrentAgencyContext();
  if (!currentAgency) {
    redirect("/onboarding/two");
  }

  let certificate;
  try {
    certificate = await getContractCertificate(currentAgency.id, contractId);
  } catch (error) {
    if (error instanceof AuthApiError && error.status === 404) notFound();
    if (error instanceof AuthApiError && error.status === 409) {
      redirect(`/contracts/${contractId}`);
    }
    throw error;
  }

  return (
    <div>
      <Link href={`/contracts/${contractId}`} className={styles.backLink}>
        ← Back to {certificate.title}
      </Link>
      <ContractCertificate
        certificate={certificate}
        pdfHref={`/api/contracts/${currentAgency.id}/${contractId}/certificate`}
      />
    </div>
  );
};

export default ContractCertificatePage;
