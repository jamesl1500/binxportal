/**
 * ContractActions.tsx
 *
 * The status-aware control bar above a contract. Draft: Edit / Send /
 * Delete. Once sent (or later), those are gone — the contract is frozen,
 * and this bar shows a status hint plus a "Copy link" control for the
 * public share-token URL instead. Mirrors ProposalActions, without the
 * save-as-template action (contracts have no templates UI yet).
 *
 * @module apps/binx-web/src/components/contracts/ContractActions/ContractActions.tsx
 * @author Binx Portal
 */
"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Dialog } from "@base-ui/react/dialog";
import { Copy } from "lucide-react";
import { toast } from "sonner";

import type { ContractDetail } from "@/lib/contracts";
import {
  deleteContractAction,
  sendContractAction,
} from "@/app/(app)/contracts/actions";

import styles from "./ContractActions.module.scss";

interface ContractActionsProps {
  agencyId: string;
  contract: ContractDetail;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const STATUS_HINTS: Record<string, string> = {
  sent: "Sent — waiting on the recipient.",
  viewed: "Viewed — waiting on the recipient.",
  awaiting_countersign: "Signed by the client — waiting on your countersignature.",
  signed: "This contract is complete.",
  declined: "This contract was declined.",
  expired: "This contract expired before it was decided.",
};

const ContractActions = ({ agencyId, contract }: ContractActionsProps) => {
  const [isPending, startTransition] = useTransition();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [recipientEmail, setRecipientEmail] = useState(
    contract.recipient_email ?? "",
  );

  const isDraft = contract.status === "draft";

  const run = (action: () => Promise<{ error?: string }>) => {
    startTransition(async () => {
      const result = await action();
      if (result?.error) {
        toast.error(result.error);
        return;
      }
    });
  };

  const handleCopyLink = async () => {
    const ok = await copyToClipboard(contract.share_url);
    toast[ok ? "success" : "error"](
      ok ? "Share link copied" : "Couldn't copy the link",
    );
  };

  return (
    <div className={styles.bar}>
      <div className={styles.left}>
        {!isDraft && (
          <button
            type="button"
            className={styles.ghost}
            onClick={handleCopyLink}
          >
            <Copy aria-hidden="true" /> Copy share link
          </button>
        )}
      </div>

      <div className={styles.right}>
        {isDraft && (
          <Link
            href={`/contracts/${contract.id}/edit`}
            className={styles.ghost}
          >
            Edit
          </Link>
        )}
        {isDraft && (
          <button
            type="button"
            className={styles.ghostDanger}
            disabled={isPending}
            onClick={() => setDeleteOpen(true)}
          >
            Delete
          </button>
        )}
        {isDraft && (
          <button
            type="button"
            className={styles.primary}
            onClick={() => setSendOpen(true)}
          >
            Send contract
          </button>
        )}

        {!isDraft && STATUS_HINTS[contract.display_status] && (
          <span className={styles.hint}>
            {STATUS_HINTS[contract.display_status]}
          </span>
        )}
      </div>

      <Dialog.Root open={deleteOpen} onOpenChange={setDeleteOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className={styles.backdrop} />
          <Dialog.Popup
            className={styles.dialog}
            aria-label="Delete this contract"
          >
            <Dialog.Title className={styles.dialogTitle}>
              Delete {contract.title}?
            </Dialog.Title>
            <Dialog.Description className={styles.dialogDescription}>
              This can&apos;t be undone. The draft will be gone for good.
            </Dialog.Description>
            <div className={styles.dialogActions}>
              <button
                type="button"
                className={styles.ghost}
                onClick={() => setDeleteOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.dangerSolid}
                disabled={isPending}
                onClick={() =>
                  run(() => deleteContractAction(agencyId, contract.id))
                }
              >
                Delete contract
              </button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root open={sendOpen} onOpenChange={setSendOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className={styles.backdrop} />
          <Dialog.Popup
            className={styles.dialog}
            aria-label="Send this contract"
          >
            <Dialog.Title className={styles.dialogTitle}>
              Send {contract.title}?
            </Dialog.Title>
            <Dialog.Description className={styles.dialogDescription}>
              Once sent, the contract can&apos;t be edited — the recipient
              signs or declines it from a share link.
            </Dialog.Description>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Recipient email</span>
              <input
                type="email"
                className={styles.input}
                value={recipientEmail}
                onChange={(event) => setRecipientEmail(event.target.value)}
                placeholder="jamie@example.com"
                required
              />
            </label>
            <div className={styles.dialogActions}>
              <button
                type="button"
                className={styles.ghost}
                onClick={() => setSendOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.primary}
                disabled={isPending || recipientEmail.trim() === ""}
                onClick={() =>
                  run(async () => {
                    const result = await sendContractAction(
                      agencyId,
                      contract.id,
                      recipientEmail.trim(),
                    );
                    if (!result.error) setSendOpen(false);
                    return result;
                  })
                }
              >
                Send contract
              </button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
};

export default ContractActions;
