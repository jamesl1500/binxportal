/**
 * page.tsx - Contract Detail
 *
 * A single contract: the status-aware action bar, a read view of its
 * content, the countersign panel (while it's signed and needs one), and
 * the audit trail once it's sent. A bad :contractId 404s.
 *
 * @module apps/binx-web/src/app/(app)/contracts/[contractId]/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { AuthApiError, getCurrentUser } from "@/lib/auth";
import { getCurrentAgencyContext } from "@/lib/agencies";
import { formatBytes } from "@/lib/boards-client";
import { getContract, getContractEvents } from "@/lib/contracts";
import ContractActions from "@/components/contracts/ContractActions/ContractActions";
import ContractCountersignPanel from "@/components/contracts/ContractCountersignPanel/ContractCountersignPanel";
import ContractAuditTrail from "@/components/contracts/ContractAuditTrail/ContractAuditTrail";

import listStyles from "../page.module.scss";
import styles from "./page.module.scss";

interface ContractPageProps {
  params: Promise<{ contractId: string }>;
}

export async function generateMetadata({
  params,
}: ContractPageProps): Promise<Metadata> {
  const { contractId } = await params;
  try {
    const { currentAgency } = await getCurrentAgencyContext();
    if (!currentAgency) return { title: "Contract" };
    const contract = await getContract(currentAgency.id, contractId);
    return { title: contract.title };
  } catch {
    return { title: "Contract" };
  }
}

const ContractPage = async ({ params }: ContractPageProps) => {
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

  return (
    <div>
      <Link href="/contracts" className={listStyles.backLink}>
        ← All contracts
      </Link>

      <ContractActions agencyId={currentAgency.id} contract={contract} />

      {contract.display_status === "awaiting_countersign" && (
        <ContractCountersignPanel
          agencyId={currentAgency.id}
          contractId={contract.id}
          clientName={
            contract.signature?.signer_name ??
            contract.recipient_name ??
            "The client"
          }
          consentText={contract.consent_text}
          documentHash={contract.document_hash}
          canSign={
            currentAgency.role === "owner" || currentAgency.role === "admin"
          }
          signerName={(await getCurrentUser())?.full_name ?? "you"}
        />
      )}

      <div className={styles.card}>
        <div className={styles.meta}>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Recipient</span>
            <span>{contract.recipient_name ?? "—"}</span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Email</span>
            <span>{contract.recipient_email ?? "—"}</span>
          </div>
          {contract.valid_until && (
            <div className={styles.metaItem}>
              <span className={styles.metaLabel}>Valid until</span>
              <span>{new Date(contract.valid_until).toLocaleDateString()}</span>
            </div>
          )}
          {contract.requires_countersign && (
            <div className={styles.metaItem}>
              <span className={styles.metaLabel}>Countersignature</span>
              <span>Required</span>
            </div>
          )}
        </div>

        <p className={styles.content}>{contract.content || "No content yet."}</p>

        {contract.attachments.length > 0 && (
          <ul className={styles.attachments} aria-label="Attachments">
            {contract.attachments.map((attachment) => (
              <li key={attachment.id}>
                <a
                  href={`/api/contracts/${currentAgency.id}/${contract.id}/attachments/${attachment.id}`}
                >
                  {attachment.file_name}
                </a>{" "}
                <span className={styles.attachmentSize}>
                  {formatBytes(attachment.size)}
                </span>
              </li>
            ))}
          </ul>
        )}

        {contract.signature && (
          <div className={styles.signature}>
            Signed by {contract.signature.signer_name} (
            {contract.signature.signer_email})
            {contract.countersignature &&
              ` · Countersigned by ${contract.countersignature.signer_name}`}
            {contract.completed_at && (
              <>
                <br />
                <Link
                  href={`/contracts/${contract.id}/certificate`}
                  className={styles.certificateLink}
                >
                  View signing certificate →
                </Link>
              </>
            )}
          </div>
        )}
      </div>

      {contract.status !== "draft" && (
        <ContractAuditTrail
          events={await getContractEvents(currentAgency.id, contract.id)}
          documentHash={contract.document_hash}
        />
      )}
    </div>
  );
};

export default ContractPage;
