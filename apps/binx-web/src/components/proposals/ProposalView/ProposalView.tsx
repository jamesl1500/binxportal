/**
 * ProposalView.tsx
 *
 * The read layout for a proposal: title, status, recipient info, the
 * line-item table (with each line's details), totals, the content block,
 * attached documents, and — once decided — signature details or a decline
 * reason. Shared by staff and the client portal; each passes the
 * `attachmentHrefBase` for its own download route. Without it the documents
 * section is left out (the staff draft page manages them separately).
 *
 * @module apps/binx-web/src/components/proposals/ProposalView/ProposalView.tsx
 * @author Binx Portal
 */
"use client";

import type { ProposalDetail } from "@/lib/proposals";
import {
  PER_MONTH,
  proposalStatusLabel,
  proposalTotalRows,
} from "@/lib/proposals-client";
import Link from "next/link";

import { formatMoneyCents } from "@/lib/money";
import ProposalAttachmentList from "@/components/proposals/ProposalAttachmentList/ProposalAttachmentList";
import ProposalLines, {
  type ChooseTarget,
} from "@/components/proposals/ProposalLines/ProposalLines";

import styles from "./ProposalView.module.scss";

interface ProposalViewProps {
  proposal: ProposalDetail;
  /** Download URL prefix for attachments (`${base}/${id}`). Omit to hide
   * the documents section. */
  attachmentHrefBase?: string;
  /** Where the signing certificate is, once signed. */
  certificateHref?: string;
  /** Set while the recipient can still pick a package / add-ons. */
  choose?: ChooseTarget;
  /** The title's heading level. A page that already has its own h1 (the
   * portal's page header) passes "h2", so the page has one h1. */
  titleAs?: "h1" | "h2";
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

const SIGNED_VIA: Record<string, string> = {
  portal: " in the client portal",
  link: " from the share link",
};

const ProposalView = ({
  proposal,
  attachmentHrefBase,
  certificateHref,
  choose,
  titleAs: Title = "h1",
}: ProposalViewProps) => {
  const currency = proposal.currency;

  return (
    <article className={styles.proposal}>
      <header className={styles.header}>
        <div>
          <Title className={styles.title}>{proposal.title}</Title>
          <span className={styles.status} data-status={proposal.display_status}>
            {proposalStatusLabel(proposal.display_status)}
          </span>
        </div>
        <dl className={styles.meta}>
          {proposal.client_name && (
            <div>
              <dt>Client</dt>
              <dd>{proposal.client_name}</dd>
            </div>
          )}
          {proposal.lead_name && (
            <div>
              <dt>Lead</dt>
              <dd>{proposal.lead_name}</dd>
            </div>
          )}
          {proposal.valid_until && (
            <div>
              <dt>Valid until</dt>
              <dd>{formatDate(proposal.valid_until)}</dd>
            </div>
          )}
          {proposal.sent_at && (
            <div>
              <dt>Sent</dt>
              <dd>{formatDate(proposal.sent_at)}</dd>
            </div>
          )}
        </dl>
      </header>

      <section>
        <h2 className={styles.sectionLabel}>Recipient</h2>
        <p className={styles.partyName}>{proposal.recipient_name ?? "—"}</p>
        {proposal.recipient_email && (
          <p className={styles.partyLine}>{proposal.recipient_email}</p>
        )}
      </section>

      {proposal.content && (
        <section>
          <h2 className={styles.sectionLabel}>Proposal</h2>
          <p className={styles.content}>{proposal.content}</p>
        </section>
      )}

      <ProposalLines
        currency={currency}
        lineItems={proposal.line_items}
        packages={proposal.packages}
        choose={choose}
      />

      <dl className={styles.totals}>
        {proposalTotalRows(proposal).map((row) => (
          <div
            key={`${row.label}-${row.perMonth}`}
            className={row.grand ? styles.grandTotal : undefined}
          >
            <dt>{row.label}</dt>
            <dd>
              {formatMoneyCents(row.cents, currency)}
              {row.perMonth ? PER_MONTH : ""}
            </dd>
          </div>
        ))}
      </dl>

      {attachmentHrefBase && proposal.attachments.length > 0 && (
        <section>
          <h2 className={styles.sectionLabel}>Documents</h2>
          <ProposalAttachmentList
            attachments={proposal.attachments}
            hrefBase={attachmentHrefBase}
          />
        </section>
      )}

      {proposal.signature && (
        <section className={styles.decision}>
          <h2 className={styles.sectionLabel}>Signature</h2>
          <p className={styles.partyName}>
            {proposal.signature.signer_name} · {proposal.signature.signer_email}
          </p>
          <p className={styles.partyLine}>
            Signed {formatDate(proposal.signature.signed_at)}
            {SIGNED_VIA[proposal.signature.signed_via ?? ""] ?? ""}
          </p>
          {proposal.countersignature && (
            <p className={styles.partyLine}>
              Countersigned by {proposal.countersignature.signer_name} for the
              agency, {formatDate(proposal.countersignature.signed_at)}
            </p>
          )}
          {proposal.requires_countersign && !proposal.countersignature && (
            <p className={styles.partyLine}>
              Awaiting the agency&apos;s countersignature.
            </p>
          )}
          {certificateHref && (
            <Link href={certificateHref} className={styles.certificateLink}>
              View the signing certificate →
            </Link>
          )}
        </section>
      )}

      {proposal.status === "declined" && (
        <section className={styles.decision}>
          <h2 className={styles.sectionLabel}>Decline reason</h2>
          <p className={styles.content}>
            {proposal.decline_reason ?? "No reason was given."}
          </p>
          {proposal.decided_at && (
            <p className={styles.partyLine}>
              Declined {formatDate(proposal.decided_at)}
            </p>
          )}
        </section>
      )}
    </article>
  );
};

export default ProposalView;
