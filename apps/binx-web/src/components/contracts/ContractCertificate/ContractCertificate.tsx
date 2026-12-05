/**
 * ContractCertificate.tsx
 *
 * The record of a signed contract: the document as it was sent (from
 * binx-api's frozen snapshot), its fingerprint and whether it is intact, the
 * signature and countersignature with their evidence, the attachments and
 * the audit trail. Times are UTC. Shared by the staff and share-link
 * certificate pages.
 *
 * @module apps/binx-web/src/components/contracts/ContractCertificate/ContractCertificate.tsx
 * @author Binx Portal
 */
import { CheckCircle2, Download, ShieldAlert } from "lucide-react";

import { formatBytes } from "@/lib/boards-client";
import type { ContractCertificate as Certificate } from "@/lib/contracts";
import { utcStamp } from "@/components/proposals/SigningCertificate/SigningCertificate";

import styles from "./ContractCertificate.module.scss";

type Signature = Certificate["signature"];

interface ContractCertificateProps {
  certificate: Certificate;
  /** The signed-record PDF, through this page's own download route. */
  pdfHref?: string;
}

const EVENT_LABELS: Record<string, string> = {
  sent: "Sent",
  viewed: "Opened",
  signed: "Signed",
  countersigned: "Countersigned",
  declined: "Declined",
};

const METHOD_LABELS: Record<string, string> = {
  portal: "Client portal (signed-in account)",
  link: "Share link sent to the recipient",
  agency: "Agency account (countersignature)",
};

const SignatureBlock = ({ title, signature }: { title: string; signature: Signature }) => (
  <section className={styles.section}>
    <h2 className={styles.heading}>{title}</h2>
    <dl className={styles.facts}>
      <dt>Name</dt>
      <dd>{signature.signer_name}</dd>
      <dt>Email</dt>
      <dd>{signature.signer_email}</dd>
      <dt>Signed</dt>
      <dd>{utcStamp(signature.signed_at)}</dd>
      <dt>Method</dt>
      <dd>{METHOD_LABELS[signature.signed_via ?? ""] ?? "Not recorded"}</dd>
      <dt>IP address</dt>
      <dd>{signature.ip_address ?? "Not recorded"}</dd>
      <dt>Browser</dt>
      <dd>{signature.user_agent ?? "Not recorded"}</dd>
    </dl>
    {signature.consent_text && (
      <blockquote className={styles.consent}>
        {signature.consent_text}
        {signature.consent_version && (
          <span className={styles.consentVersion}> (wording version {signature.consent_version})</span>
        )}
      </blockquote>
    )}
  </section>
);

const ContractCertificate = ({ certificate, pdfHref }: ContractCertificateProps) => {
  const intact = certificate.document_intact && certificate.signature_matches_document;
  return (
    <article className={styles.certificate}>
      <header className={styles.header}>
        <span className={styles.eyebrow}>Signing certificate</span>
        <h1 className={styles.title}>{certificate.title}</h1>
        <p className={styles.subtitle}>
          {certificate.agency_name}
          {certificate.recipient_name && <> · for {certificate.recipient_name}</>}
        </p>
        <p className={intact ? styles.intact : styles.tampered} role="status">
          {intact ? <CheckCircle2 aria-hidden="true" /> : <ShieldAlert aria-hidden="true" />}
          {intact
            ? "The record is intact: it matches what was signed."
            : "Warning: this record does not match what was signed."}
        </p>
        {pdfHref && (
          <a href={pdfHref} className={styles.download}>
            <Download aria-hidden="true" /> Download PDF
          </a>
        )}
      </header>

      <section className={styles.section}>
        <h2 className={styles.heading}>Document</h2>
        <p className={styles.content}>{certificate.content || "No content."}</p>
        <p className={styles.hash}>
          Fingerprint (SHA-256): <code>{certificate.document_hash}</code>
        </p>
        {certificate.attachments.length > 0 && (
          <ul className={styles.attachments}>
            {certificate.attachments.map((attachment) => (
              <li key={attachment.sha256}>
                {attachment.file_name} ·{" "}
                {formatBytes(attachment.size)} · <code>{attachment.sha256.slice(0, 16)}…</code>
              </li>
            ))}
          </ul>
        )}
      </section>

      <SignatureBlock title="Signature" signature={certificate.signature} />
      {certificate.countersignature && (
        <SignatureBlock title="Countersignature" signature={certificate.countersignature} />
      )}

      <section className={styles.section}>
        <h2 className={styles.heading}>Audit trail</h2>
        {certificate.events.length === 0 ? (
          <p className={styles.empty}>Nothing recorded.</p>
        ) : (
          <ol className={styles.events}>
            {certificate.events.map((event, index) => (
              <li key={`${event.kind}-${event.occurred_at}-${index}`}>
                <strong>{EVENT_LABELS[event.kind] ?? event.kind}</strong> · {utcStamp(event.occurred_at)}
                {event.actor_label && <> · {event.actor_label}</>}
              </li>
            ))}
          </ol>
        )}
      </section>
    </article>
  );
};

export default ContractCertificate;
