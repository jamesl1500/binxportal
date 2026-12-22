/**
 * ApprovalLinkDialog.tsx
 *
 * Opens from a card's (or column's) "Share link" button: a link the client
 * can approve from without a portal account. Opening it creates the link,
 * which also sends the card for review; staff copy it into an email or chat,
 * or turn it off.
 *
 * @module apps/binx-web/src/components/boards/BoardCanvas/ApprovalLinkDialog.tsx
 * @author Binx Portal
 */
"use client";

import { useEffect, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";

import dialogStyles from "./BoardVersionsDialog.module.scss";
import styles from "./ApprovalLinkDialog.module.scss";
import type { BoardCanvasActions } from "./BoardCanvasContext";

interface ApprovalLinkDialogProps {
  itemId: string;
  actions: BoardCanvasActions;
  onClose: () => void;
}

const ApprovalLinkDialog = ({ itemId, actions, onClose }: ApprovalLinkDialogProps) => {
  const [link, setLink] = useState<{ url: string; expires_at: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const result = await actions.createApprovalLink!(itemId);
      if (cancelled) return;
      if (result.link) setLink(result.link);
      else setError(result.error ?? "Unable to create the link");
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- create once on open
  }, [itemId]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link!.url);
      setCopied(true);
    } catch {
      setError("Couldn't copy it. Select the link and copy it yourself.");
    }
  };

  const turnOff = async () => {
    const result = await actions.deleteApprovalLink!(itemId);
    if (result.error) setError(result.error);
    else onClose();
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className={dialogStyles.backdrop} />
        <Dialog.Popup className={dialogStyles.dialog}>
          <Dialog.Title className={dialogStyles.title}>Approval link</Dialog.Title>
          <Dialog.Description className={dialogStyles.subtitle}>
            Your client can approve this or ask for changes from the link, with no account. Anyone who has it can
            answer, so send it only to them.
          </Dialog.Description>
          {link ? (
            <>
              <div className={styles.row}>
                <input
                  className={styles.url}
                  readOnly
                  value={link.url}
                  aria-label="Approval link"
                  onFocus={(event) => event.target.select()}
                />
                <button type="button" className={styles.copy} onClick={() => void copy()}>
                  {copied ? "Copied" : "Copy link"}
                </button>
              </div>
              <p className={styles.meta}>
                Works until {new Date(link.expires_at).toLocaleDateString()}. Open this again to extend it.
              </p>
            </>
          ) : (
            !error && <p className={dialogStyles.empty}>Creating the link…</p>
          )}
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          <div className={dialogStyles.footer}>
            {link && (
              <button type="button" className={styles.off} onClick={() => void turnOff()}>
                Turn off link
              </button>
            )}
            <Dialog.Close className={dialogStyles.close}>Done</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default ApprovalLinkDialog;
