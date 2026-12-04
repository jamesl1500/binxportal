/**
 * ContractCountersignPanel.tsx
 *
 * On a contract the client has signed that needs the agency's
 * countersignature: owners and admins sign for the agency (same consent and
 * document fingerprint as the client), which completes the contract.
 * Members see who can sign instead. Mirrors proposals' CountersignPanel,
 * reusing its SignatureConsent component.
 *
 * @module apps/binx-web/src/components/contracts/ContractCountersignPanel/ContractCountersignPanel.tsx
 * @author Binx Portal
 */
"use client";

import { useState, useTransition } from "react";
import { PenLine } from "lucide-react";
import { toast } from "sonner";

import SignatureConsent from "@/components/proposals/SignatureConsent/SignatureConsent";
import { countersignContractAction } from "@/app/(app)/contracts/actions";

import styles from "./ContractCountersignPanel.module.scss";

interface ContractCountersignPanelProps {
  agencyId: string;
  contractId: string;
  clientName: string;
  consentText: string;
  documentHash: string | null;
  /** Owners and admins can countersign; members can't. */
  canSign: boolean;
  /** The signed-in person, whose name becomes the signature. */
  signerName: string;
}

const ContractCountersignPanel = ({
  agencyId,
  contractId,
  clientName,
  consentText,
  documentHash,
  canSign,
  signerName,
}: ContractCountersignPanelProps) => {
  const [consent, setConsent] = useState(false);
  const [isPending, startTransition] = useTransition();

  const handleSign = (event: React.FormEvent) => {
    event.preventDefault();
    if (!consent || isPending) return;
    startTransition(async () => {
      const result = await countersignContractAction(
        agencyId,
        contractId,
        consent,
        documentHash,
      );
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success("Countersigned. The contract is now complete.");
    });
  };

  return (
    <section className={styles.panel} aria-labelledby="contract-countersign-title">
      <div className={styles.head}>
        <PenLine aria-hidden="true" />
        <div>
          <h2 id="contract-countersign-title" className={styles.title}>
            Ready for your countersignature
          </h2>
          <p className={styles.subtitle}>
            {clientName} has signed. Countersign for the agency to complete
            the contract.
          </p>
        </div>
      </div>

      {canSign ? (
        <form className={styles.form} onSubmit={handleSign}>
          <SignatureConsent
            consentText={consentText}
            documentHash={documentHash}
            checked={consent}
            onChange={setConsent}
          />
          <div className={styles.actions}>
            <span className={styles.as}>Signing as {signerName}</span>
            <button
              type="submit"
              className={styles.primary}
              disabled={!consent || isPending}
            >
              {isPending ? "Countersigning…" : "Countersign contract"}
            </button>
          </div>
        </form>
      ) : (
        <p className={styles.note}>
          An owner or admin of the agency needs to countersign.
        </p>
      )}
    </section>
  );
};

export default ContractCountersignPanel;
