/**
 * PublicContractActions.tsx
 *
 * The sign / decline form a recipient sees on the public share-token page.
 * Signing needs the e-sign consent ticked (SignatureConsent) and sends the
 * fingerprint of the version shown, so the signature is tied to it. Only
 * rendered for a contract that's still awaiting a decision (sent or
 * viewed). Mirrors PublicProposalActions.
 *
 * @module apps/binx-web/src/components/contracts/PublicContractActions/PublicContractActions.tsx
 * @author Binx Portal
 */
"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import {
  declinePublicContractAction,
  signPublicContractAction,
} from "@/app/contracts/public/actions";
import SignatureConsent from "@/components/proposals/SignatureConsent/SignatureConsent";

import styles from "./PublicContractActions.module.scss";

interface PublicContractActionsProps {
  token: string;
  recipientName?: string | null;
  consentText: string;
  documentHash: string | null;
}

type Mode = "choose" | "sign" | "decline";

const PublicContractActions = ({
  token,
  recipientName,
  consentText,
  documentHash,
}: PublicContractActionsProps) => {
  const [isPending, startTransition] = useTransition();
  const [mode, setMode] = useState<Mode>("choose");
  const [signerName, setSignerName] = useState(recipientName ?? "");
  const [signerEmail, setSignerEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [reason, setReason] = useState("");

  const handleSign = (event: React.FormEvent) => {
    event.preventDefault();
    if (
      signerName.trim() === "" ||
      signerEmail.trim() === "" ||
      !consent ||
      isPending
    )
      return;
    startTransition(async () => {
      const result = await signPublicContractAction(
        token,
        signerName.trim(),
        signerEmail.trim(),
        consent,
        documentHash,
      );
      if (result.error) {
        toast.error(result.error);
        return;
      }
    });
  };

  const handleDecline = (event: React.FormEvent) => {
    event.preventDefault();
    if (isPending) return;
    startTransition(async () => {
      const result = await declinePublicContractAction(
        token,
        reason.trim() || null,
      );
      if (result.error) {
        toast.error(result.error);
        return;
      }
    });
  };

  if (mode === "choose") {
    return (
      <div className={styles.choose}>
        <button
          type="button"
          className={styles.primary}
          onClick={() => setMode("sign")}
        >
          Sign this contract
        </button>
        <button
          type="button"
          className={styles.ghost}
          onClick={() => setMode("decline")}
        >
          Decline
        </button>
      </div>
    );
  }

  if (mode === "sign") {
    return (
      <form className={styles.form} onSubmit={handleSign}>
        <label className={styles.field}>
          <span className={styles.label}>Your name</span>
          <input
            className={styles.input}
            value={signerName}
            onChange={(event) => setSignerName(event.target.value)}
            required
          />
        </label>
        <label className={styles.field}>
          <span className={styles.label}>Your email</span>
          <input
            type="email"
            className={styles.input}
            value={signerEmail}
            onChange={(event) => setSignerEmail(event.target.value)}
            required
          />
        </label>
        <SignatureConsent
          consentText={consentText}
          documentHash={documentHash}
          checked={consent}
          onChange={setConsent}
        />
        <div className={styles.formActions}>
          <button
            type="button"
            className={styles.ghost}
            onClick={() => setMode("choose")}
          >
            Back
          </button>
          <button
            type="submit"
            className={styles.primary}
            disabled={
              isPending ||
              !consent ||
              signerName.trim() === "" ||
              signerEmail.trim() === ""
            }
          >
            {isPending ? "Signing…" : "Sign contract"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form className={styles.form} onSubmit={handleDecline}>
      <label className={styles.field}>
        <span className={styles.label}>Reason (optional)</span>
        <textarea
          className={styles.textarea}
          rows={3}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      <div className={styles.formActions}>
        <button
          type="button"
          className={styles.ghost}
          onClick={() => setMode("choose")}
        >
          Back
        </button>
        <button
          type="submit"
          className={styles.dangerSolid}
          disabled={isPending}
        >
          {isPending ? "Declining…" : "Decline contract"}
        </button>
      </div>
    </form>
  );
};

export default PublicContractActions;
