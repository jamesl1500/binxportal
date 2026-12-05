/**
 * ContractAuditTrail.tsx
 *
 * The staff view of a sent contract's history: when it was sent, each time
 * it was opened, and when it was signed, countersigned or declined, with
 * the IP and browser behind each. Also shows the document's fingerprint.
 * Mirrors ProposalAuditTrail, reusing its `utcStamp` helper and scss.
 *
 * @module apps/binx-web/src/components/contracts/ContractAuditTrail/ContractAuditTrail.tsx
 * @author Binx Portal
 */
import type { ContractEvent } from "@/lib/contracts";
import { utcStamp } from "@/components/proposals/SigningCertificate/SigningCertificate";

import styles from "./ContractAuditTrail.module.scss";

interface ContractAuditTrailProps {
  events: ContractEvent[];
  documentHash: string | null;
}

const LABELS: Record<string, string> = {
  sent: "Sent",
  viewed: "Opened",
  signed: "Signed",
  countersigned: "Countersigned",
  declined: "Declined",
};

const ContractAuditTrail = ({ events, documentHash }: ContractAuditTrailProps) => (
  <section className={styles.panel} aria-labelledby="contract-history">
    <div className={styles.head}>
      <h2 id="contract-history" className={styles.title}>
        History
      </h2>
      {documentHash && (
        <p className={styles.fingerprint}>
          Document fingerprint <code>{documentHash}</code>
        </p>
      )}
    </div>
    {events.length === 0 ? (
      <p className={styles.empty}>Nothing recorded yet.</p>
    ) : (
      <ol className={styles.list}>
        {events.map((event, index) => (
          <li key={index} className={styles.item} data-kind={event.kind}>
            <span className={styles.kind}>{LABELS[event.kind] ?? event.kind}</span>
            <div className={styles.body}>
              <p className={styles.line}>
                {event.actor_label ?? "Someone"}
                {event.detail ? ` · ${event.detail}` : ""}
              </p>
              <p className={styles.meta}>
                {utcStamp(event.occurred_at)}
                {event.ip_address ? ` · ${event.ip_address}` : ""}
                {event.user_agent ? ` · ${event.user_agent}` : ""}
              </p>
            </div>
          </li>
        ))}
      </ol>
    )}
  </section>
);

export default ContractAuditTrail;
