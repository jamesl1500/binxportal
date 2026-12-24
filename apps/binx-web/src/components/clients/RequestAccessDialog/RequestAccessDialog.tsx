/**
 * RequestAccessDialog.tsx
 *
 * "Request access" on a client's Access tab: tick the accounts, say who the
 * client should add, and send it all as one request. Details the agency has
 * entered before are filled in, and an email typed for one platform is
 * offered for the next.
 *
 * @module apps/binx-web/src/components/clients/RequestAccessDialog/RequestAccessDialog.tsx
 * @author Binx Portal
 */
"use client";

import { useState, useTransition } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import { requestAccessAction } from "@/app/(app)/clients/[clientId]/access/actions";
import type { AccessPlatform } from "@/lib/client-access-client";

import styles from "./RequestAccessDialog.module.scss";

interface RequestAccessDialogProps {
  agencyId: string;
  clientId: string;
  clientName: string;
  platforms: AccessPlatform[];
}

interface Draft {
  name: string;
  account: string;
  grantTo: string;
  note: string;
}

const OTHER = "other";

const RequestAccessDialog = ({
  agencyId,
  clientId,
  clientName,
  platforms,
}: RequestAccessDialogProps) => {
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const groups = [...new Set(platforms.map((platform) => platform.group))];
  const chosen = platforms.filter((platform) => drafts[platform.key]);

  /** What they gave this platform before, else what they give similar ones. */
  const suggestion = (platform: AccessPlatform): string => {
    if (platform.last_grant_to) return platform.last_grant_to;
    const similar = platforms.filter(
      (other) => other.grant_label === platform.grant_label,
    );
    return (
      similar.map((other) => drafts[other.key]?.grantTo.trim()).find(Boolean) ??
      similar.map((other) => other.last_grant_to).find(Boolean) ??
      ""
    );
  };

  const toggle = (platform: AccessPlatform) =>
    setDrafts((current) => {
      const next = { ...current };
      if (next[platform.key]) {
        delete next[platform.key];
      } else {
        next[platform.key] = {
          name: "",
          account: "",
          grantTo: suggestion(platform),
          note: "",
        };
      }
      return next;
    });

  const change = (key: string, patch: Partial<Draft>) =>
    setDrafts((current) => ({
      ...current,
      [key]: { ...current[key], ...patch },
    }));

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setDrafts({});
      setError(null);
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (chosen.length === 0) {
      setError("Choose at least one account.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await requestAccessAction(
        agencyId,
        clientId,
        chosen.map(({ key }) => ({
          platform: key,
          name: key === OTHER ? drafts[key].name.trim() : null,
          account: drafts[key].account.trim() || null,
          grant_to: drafts[key].grantTo.trim(),
          note: drafts[key].note.trim() || null,
        })),
      );
      if (result.error) {
        setError(result.error);
        return;
      }
      setOpen(false);
      toast.success(`Added to ${clientName}'s list`);
    });
  };

  return (
    <>
      <button
        type="button"
        className={styles.trigger}
        onClick={() => handleOpenChange(true)}
      >
        <Plus className={styles.plusIcon} aria-hidden="true" />
        Request access
      </button>

      <Dialog.Root open={open} onOpenChange={handleOpenChange}>
        <Dialog.Portal>
          <Dialog.Backdrop className={styles.backdrop} />
          <Dialog.Popup className={styles.dialog}>
            <Dialog.Title className={styles.dialogTitle}>
              Request access
            </Dialog.Title>
            <Dialog.Description className={styles.dialogDescription}>
              Choose what you need from {clientName}. They&apos;ll get one
              email, and the steps for each account in their portal.
            </Dialog.Description>

            <form onSubmit={handleSubmit} className={styles.form}>
              {groups.map((group) => (
                <fieldset key={group} className={styles.group}>
                  <legend className={styles.legend}>{group}</legend>
                  {platforms
                    .filter((platform) => platform.group === group)
                    .map((platform) => {
                      const draft = drafts[platform.key];
                      const id = `access-${platform.key}`;
                      return (
                        <div
                          key={platform.key}
                          className={styles.platform}
                          data-chosen={Boolean(draft)}
                        >
                          <label className={styles.check}>
                            <input
                              type="checkbox"
                              checked={Boolean(draft)}
                              onChange={() => toggle(platform)}
                            />
                            {platform.name}
                          </label>
                          {draft && (
                            <div className={styles.fields}>
                              {platform.key === OTHER && (
                                <div className={styles.field}>
                                  <label htmlFor={`${id}-name`}>
                                    What is it?
                                  </label>
                                  <input
                                    id={`${id}-name`}
                                    value={draft.name}
                                    maxLength={120}
                                    required
                                    placeholder="e.g. Pinterest"
                                    onChange={(event) =>
                                      change(platform.key, {
                                        name: event.target.value,
                                      })
                                    }
                                  />
                                </div>
                              )}
                              <div className={styles.field}>
                                <label htmlFor={`${id}-grant`}>
                                  {platform.grant_label}
                                </label>
                                <input
                                  id={`${id}-grant`}
                                  value={draft.grantTo}
                                  maxLength={255}
                                  required
                                  aria-describedby={`${id}-help`}
                                  onChange={(event) =>
                                    change(platform.key, {
                                      grantTo: event.target.value,
                                    })
                                  }
                                />
                                <p id={`${id}-help`} className={styles.help}>
                                  {platform.grant_help}
                                </p>
                              </div>
                              <div className={styles.field}>
                                <label htmlFor={`${id}-account`}>
                                  Which account? (optional)
                                </label>
                                <input
                                  id={`${id}-account`}
                                  value={draft.account}
                                  maxLength={255}
                                  placeholder="If they have more than one"
                                  onChange={(event) =>
                                    change(platform.key, {
                                      account: event.target.value,
                                    })
                                  }
                                />
                              </div>
                              <div className={styles.field}>
                                <label htmlFor={`${id}-note`}>
                                  Note for the client (optional)
                                </label>
                                <textarea
                                  id={`${id}-note`}
                                  value={draft.note}
                                  maxLength={1000}
                                  rows={2}
                                  placeholder="e.g. We need Administrator access. Don't put passwords here."
                                  onChange={(event) =>
                                    change(platform.key, {
                                      note: event.target.value,
                                    })
                                  }
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                </fieldset>
              ))}

              <div className={styles.footer}>
                {error && (
                  <p className={styles.error} role="alert">
                    {error}
                  </p>
                )}
                <button
                  type="button"
                  className={styles.cancel}
                  onClick={() => setOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={styles.submit}
                  disabled={isPending}
                >
                  {isPending
                    ? "Sending…"
                    : chosen.length > 1
                      ? `Request ${chosen.length} accounts`
                      : "Send request"}
                </button>
              </div>
            </form>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
};

export default RequestAccessDialog;
