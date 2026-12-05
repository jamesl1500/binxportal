/**
 * Public Contract Page
 *
 * The unauthenticated, token-scoped page a contract's recipient opens from
 * their share link: `/contracts/public?token=...`. Renders the contract
 * read-only, plus a sign/decline form while it's still awaiting a
 * decision. Not under `(app)`: it needs no session at all, the opaque
 * token alone scopes the request. Mirrors the public proposal page,
 * without pricing/documents/deposit (a contract carries none).
 *
 * @module apps/binx-web/src/app/contracts/public/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import Link from "next/link";

import { formatBytes } from "@/lib/boards-client";
import { getPublicContract } from "@/lib/contracts";
import { contractStatusLabel } from "@/lib/contracts";
import PublicContractActions from "@/components/contracts/PublicContractActions/PublicContractActions";

import styles from "./page.module.scss";

export const metadata: Metadata = {
  title: "Contract",
  robots: { index: false, follow: false },
};

interface PublicContractPageProps {
  searchParams: Promise<{ token?: string }>;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

const PublicContractPage = async ({ searchParams }: PublicContractPageProps) => {
  const { token } = await searchParams;

  let contract: Awaited<ReturnType<typeof getPublicContract>> | null = null;
  let tokenError: string | null = null;

  if (!token) {
    tokenError = "This contract link is missing its token.";
  } else {
    try {
      contract = await getPublicContract(token);
    } catch (error) {
      tokenError =
        error instanceof Error
          ? error.message
          : "This contract link is invalid or has expired.";
    }
  }

  if (!token || !contract) {
    return (
      <div className={styles.page}>
        <div className={styles.card}>
          <span className={styles.eyebrow}>Contract</span>
          <h1 className={styles.title}>Link unavailable</h1>
          <p className={styles.error}>{tokenError}</p>
        </div>
      </div>
    );
  }

  const awaitingDecision =
    contract.display_status === "sent" || contract.display_status === "viewed";

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <span className={styles.eyebrow}>{contract.agency_name}</span>
        <header className={styles.header}>
          <h1 className={styles.title}>{contract.title}</h1>
          <span className={styles.status} data-status={contract.display_status}>
            {contractStatusLabel(contract.display_status)}
          </span>
        </header>

        {contract.recipient_name && (
          <p className={styles.subtitle}>Prepared for {contract.recipient_name}</p>
        )}
        {contract.valid_until && (
          <p className={styles.subtitle}>
            Valid until {formatDate(contract.valid_until)}
          </p>
        )}

        {contract.content && <p className={styles.content}>{contract.content}</p>}

        {contract.attachments.length > 0 && (
          <ul className={styles.attachments} aria-label="Attachments">
            {contract.attachments.map((attachment) => (
              <li key={attachment.id}>
                <a
                  href={`/api/contracts/public/${encodeURIComponent(token)}/attachments/${attachment.id}`}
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
          <div className={styles.decision}>
            <p className={styles.decisionTitle}>
              Signed by {contract.signature.signer_name}
            </p>
            <p className={styles.decisionLine}>
              {contract.signature.signer_email} ·{" "}
              {formatDate(contract.signature.signed_at)}
            </p>
            {contract.countersignature ? (
              <p className={styles.decisionLine}>
                Countersigned by {contract.countersignature.signer_name} for{" "}
                {contract.agency_name} ·{" "}
                {formatDate(contract.countersignature.signed_at)}
              </p>
            ) : (
              contract.requires_countersign && (
                <p className={styles.decisionLine}>
                  {contract.agency_name} will countersign next.
                </p>
              )
            )}
          </div>
        )}

        {contract.status === "signed" && (
          <Link
            href={`/contracts/public/certificate?token=${encodeURIComponent(token)}`}
            className={styles.certificateLink}
          >
            View the signing certificate →
          </Link>
        )}

        {contract.status === "declined" && (
          <div className={styles.decision}>
            <p className={styles.decisionTitle}>This contract was declined.</p>
          </div>
        )}

        {contract.display_status === "expired" && (
          <div className={styles.decision}>
            <p className={styles.decisionTitle}>This contract has expired.</p>
            <p className={styles.decisionLine}>
              Ask {contract.agency_name} to resend it.
            </p>
          </div>
        )}

        {awaitingDecision && (
          <div className={styles.actions}>
            <PublicContractActions
              token={token}
              recipientName={contract.recipient_name}
              consentText={contract.consent_text}
              documentHash={contract.document_hash}
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default PublicContractPage;
