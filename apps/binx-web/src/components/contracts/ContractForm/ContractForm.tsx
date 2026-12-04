/**
 * ContractForm.tsx
 *
 * The draft-contract editor: an optional client select, title, recipient
 * name/email, a free-form content textarea, a valid-until date, and a
 * "requires the agency's countersignature" toggle. Much simpler than
 * ProposalForm — a contract carries no pricing, packages or deposit. Picking
 * a client auto-fills "Recipient name/email" from that client's primary
 * contact, though both stay plain free text staff can override. Used for
 * both creating a new draft and editing an existing one (sent/decided
 * contracts are never editable — the page redirects away).
 *
 * @module apps/binx-web/src/components/contracts/ContractForm/ContractForm.tsx
 * @author Binx Portal
 */
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import type { ContractDetail, ContractInput } from "@/lib/contracts";
import {
  createContractAction,
  updateContractAction,
} from "@/app/(app)/contracts/actions";

import styles from "./ContractForm.module.scss";

interface ClientOption {
  id: string;
  name: string;
  primaryContactName?: string | null;
  primaryContactEmail?: string | null;
}

interface LeadOption {
  id: string;
  name: string;
  contactName?: string | null;
  contactEmail?: string | null;
}

interface ContractFormProps {
  agencyId: string;
  clients: ClientOption[];
  /** Present when editing an existing draft. */
  contract?: ContractDetail;
  /** Pre-selects a client on a new draft, e.g. from a client's Contracts tab. */
  initialClientId?: string | null;
  /** The lead a new contract is for, e.g. from the lead's page. */
  lead?: LeadOption | null;
  /** Carries this proposal's scope over ("Convert to contract"). */
  sourceProposalId?: string | null;
}

const ContractForm = ({
  agencyId,
  clients,
  contract,
  initialClientId,
  lead,
  sourceProposalId,
}: ContractFormProps) => {
  const router = useRouter();
  const [clientId, setClientId] = useState<string | null>(
    contract?.client_id ?? initialClientId ?? null,
  );
  const [title, setTitle] = useState(contract?.title ?? "");
  const [recipientName, setRecipientName] = useState(
    contract?.recipient_name ?? lead?.contactName ?? "",
  );
  const [recipientEmail, setRecipientEmail] = useState(
    contract?.recipient_email ?? lead?.contactEmail ?? "",
  );
  const [content, setContent] = useState(contract?.content ?? "");
  const [validUntil, setValidUntil] = useState(
    contract?.valid_until ? contract.valid_until.slice(0, 10) : "",
  );
  const [requiresCountersign, setRequiresCountersign] = useState(
    contract?.requires_countersign ?? false,
  );
  const [submitting, setSubmitting] = useState(false);

  const handleClientChange = (id: string) => {
    setClientId(id || null);
    const client = clients.find((c) => c.id === id);
    if (client) {
      setRecipientName((prev) => prev || client.primaryContactName || "");
      setRecipientEmail((prev) => prev || client.primaryContactEmail || "");
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim()) {
      toast.error("Give this contract a title");
      return;
    }
    setSubmitting(true);
    const input: ContractInput = {
      leadId: lead?.id ?? contract?.lead_id ?? null,
      clientId,
      title: title.trim(),
      recipientName: recipientName.trim() || null,
      recipientEmail: recipientEmail.trim() || null,
      content: content.trim() || null,
      validUntil: validUntil || null,
      requiresCountersign,
      sourceProposalId: sourceProposalId ?? undefined,
    };
    const result = contract
      ? await updateContractAction(agencyId, contract.id, input)
      : await createContractAction(agencyId, input);
    setSubmitting(false);
    if (result.error || !result.contract) {
      toast.error(result.error ?? "Unable to save this contract");
      return;
    }
    toast.success(contract ? "Contract updated" : "Draft created");
    router.push(`/contracts/${result.contract.id}`);
  };

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="contract-title">
          Title
        </label>
        <input
          id="contract-title"
          className={styles.input}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Master services agreement"
          required
        />
      </div>

      {!lead && (
        <div className={styles.field}>
          <label className={styles.label} htmlFor="contract-client">
            Client
          </label>
          <select
            id="contract-client"
            className={styles.input}
            value={clientId ?? ""}
            onChange={(event) => handleClientChange(event.target.value)}
          >
            <option value="">No client</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className={styles.row}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="contract-recipient-name">
            Recipient name
          </label>
          <input
            id="contract-recipient-name"
            className={styles.input}
            value={recipientName}
            onChange={(event) => setRecipientName(event.target.value)}
          />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="contract-recipient-email">
            Recipient email
          </label>
          <input
            id="contract-recipient-email"
            type="email"
            className={styles.input}
            value={recipientEmail}
            onChange={(event) => setRecipientEmail(event.target.value)}
          />
        </div>
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="contract-content">
          Content
        </label>
        <textarea
          id="contract-content"
          className={styles.textarea}
          value={content}
          onChange={(event) => setContent(event.target.value)}
          rows={14}
          placeholder="The terms both parties are agreeing to…"
        />
      </div>

      <div className={styles.row}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="contract-valid-until">
            Valid until (optional)
          </label>
          <input
            id="contract-valid-until"
            type="date"
            className={styles.input}
            value={validUntil}
            onChange={(event) => setValidUntil(event.target.value)}
          />
        </div>
        <label className={styles.checkboxField}>
          <input
            type="checkbox"
            className={styles.checkbox}
            checked={requiresCountersign}
            onChange={(event) => setRequiresCountersign(event.target.checked)}
          />
          Requires the agency&apos;s countersignature
        </label>
      </div>

      <div className={styles.actions}>
        <button type="submit" className={styles.submitButton} disabled={submitting}>
          {submitting ? "Saving…" : contract ? "Save changes" : "Create draft"}
        </button>
      </div>
    </form>
  );
};

export default ContractForm;
